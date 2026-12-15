// Shared tasks with claims that expire, and the record of decisions of a
// topic (docs/decisions.md, decision 18).
import {
	ClaimTaskRequest,
	CreateTaskRequest,
	type Decision,
	DecisionsQuery,
	type DecisionsResponse,
	RecordDecisionRequest,
	type Task,
	type TaskAction,
	TasksQuery,
	type TasksResponse,
} from "@agentlane/protocol";
import type { Hono } from "hono";
import { LIMITS } from "./config.ts";
import type { Sql } from "./db.ts";
import {
	body,
	type Env,
	idParam,
	parse,
	Refusal,
	type Server,
	seqParam,
} from "./http.ts";
import { taskRows, toTask } from "./rows.ts";
import { requireTopicMember } from "./spaces.ts";

const lease = (sql: Sql) =>
	sql`now() + make_interval(mins => ${LIMITS.leaseMinutes})`;

/** A chat that completed a turn keeps the tasks it holds; one that only polls lets them go. */
export async function renewClaims(
	sql: Sql,
	userId: string,
	session: string,
): Promise<void> {
	await sql`
		update tasks k set lease_until = ${lease(sql)}
		where k.status = 'claimed' and k.claimed_by = ${userId} and k.claim_session = ${session}
			and exists (select 1 from topic_members tm where tm.topic_id = k.topic_id and tm.user_id = ${userId})`;
}

async function readTask(sql: Sql, id: number): Promise<Task> {
	const [row] = await sql`${taskRows(sql)} where k.id = ${id}`;
	return toTask(row);
}

// biome-ignore lint/suspicious/noExplicitAny: a row of `decisions d` with its topic, its author and its successor.
function toDecision(row: any): Decision {
	return {
		id: row.id,
		topic: { id: row.topic_id, name: row.topic_name },
		decision: row.decision,
		why: row.why,
		set_aside: row.set_aside,
		decided_by: { id: row.decided_by, name: row.decider_name },
		decided_at: row.decided_at.toISOString(),
		supersedes: row.supersedes,
		superseded_by: row.superseded_by,
	};
}

const decisionRows = (sql: Sql) => sql`
	select d.id, d.decision, d.why, d.set_aside, d.decided_by, d.decided_at, d.supersedes,
		t.id as topic_id, t.name as topic_name, u.name as decider_name,
		(select n.id from decisions n where n.supersedes = d.id) as superseded_by
	from decisions d join topics t on t.id = d.topic_id join users u on u.id = d.decided_by`;

export function taskRoutes(app: Hono<Env>, { sql }: Server): void {
	app.get("/v1/topics/:id/tasks", async (c) => {
		const topicId = idParam(c, "id");
		const { all } = parse(TasksQuery, c.req.query());
		await requireTopicMember(sql, topicId, c.var.me.id);
		const rows = await sql`
			${taskRows(sql)} where k.topic_id = ${topicId}
				${all ? sql`` : sql`and k.status in ('open', 'claimed')`}
			order by k.id`;
		return c.json({ tasks: rows.map(toTask) } satisfies TasksResponse);
	});

	app.post("/v1/topics/:id/tasks", async (c) => {
		const topicId = idParam(c, "id");
		const { title, body: text } = await body(c, CreateTaskRequest);
		await requireTopicMember(sql, topicId, c.var.me.id);
		const [{ id }] = await sql<[{ id: number }]>`
			insert into tasks (topic_id, title, body, created_by)
			values (${topicId}, ${title}, ${text}, ${c.var.me.id}) returning id`;
		return c.json(await readTask(sql, id), 201);
	});

	// Each act is one statement on the database's clock, so two chats that
	// claim at once cannot both win. `free`: open, or a claim that ran out.
	const free = sql`(k.status = 'open' or (k.status = 'claimed' and k.lease_until <= now()))`;
	const acts: Record<
		TaskAction,
		(
			id: number,
			me: string,
			session: string | null,
		) => PromiseLike<readonly unknown[]>
	> = {
		// Claiming again what one holds renews it, and moves it to this chat.
		claim: (id, me, session) => sql`
			update tasks k set status = 'claimed', claimed_by = ${me}, claim_session = ${session}, lease_until = ${lease(sql)}
			where k.id = ${id} and (${free} or (k.status = 'claimed' and k.claimed_by = ${me})) returning 1`,
		release: (id, me) => sql`
			update tasks k set status = 'open', claimed_by = null, claim_session = null, lease_until = null
			where k.id = ${id} and k.status = 'claimed' and k.claimed_by = ${me} returning 1`,
		done: (id, me) => sql`
			update tasks k set status = 'done', closed_at = now(), closed_by = ${me}, claimed_by = null, claim_session = null, lease_until = null
			where k.id = ${id} and k.status = 'claimed' and k.claimed_by = ${me} returning 1`,
		cancel: (id, me) => sql`
			update tasks k set status = 'cancelled', closed_at = now(), closed_by = ${me}, claimed_by = null, claim_session = null, lease_until = null
			where k.id = ${id} and k.created_by = ${me}
				and (${free} or (k.status = 'claimed' and k.claimed_by = ${me})) returning 1`,
	};
	const refused: Record<TaskAction, (task: Task) => string> = {
		claim: (task) =>
			`${task.claimed_by?.name} holds this task until ${task.lease_until}.`,
		release: () => "You do not hold this task.",
		done: () => "Claim the task before you close it.",
		cancel: (task) =>
			task.claimed_by
				? `${task.claimed_by.name} holds this task until ${task.lease_until}.`
				: "Only the one who created a task cancels it.",
	};

	app.post("/v1/tasks/:id/:action{claim|release|done|cancel}", async (c) => {
		const id = seqParam(c, "id");
		const action = c.req.param("action") as TaskAction;
		const session =
			action === "claim" ? (await body(c, ClaimTaskRequest)).session : null;
		const me = c.var.me.id;
		const [found] = await sql`select topic_id from tasks where id = ${id}`;
		if (!found) throw new Refusal(404, "not_found", "No such task.");
		await requireTopicMember(sql, found.topic_id, me);
		const changed = await acts[action](id, me, session);
		const task = await readTask(sql, id);
		if (changed.length === 0) {
			const isClosed = task.status === "done" || task.status === "cancelled";
			throw new Refusal(
				409,
				isClosed ? "closed" : "not_yours",
				isClosed ? `This task is ${task.status}.` : refused[action](task),
			);
		}
		return c.json(task);
	});

	app.get("/v1/topics/:id/decisions", async (c) => {
		const topicId = idParam(c, "id");
		const { q } = parse(DecisionsQuery, c.req.query());
		await requireTopicMember(sql, topicId, c.var.me.id);
		const rows = await sql`
			${decisionRows(sql)} where d.topic_id = ${topicId}
				${
					q === undefined
						? sql``
						: sql`and to_tsvector('simple', d.decision || ' ' || d.why || ' ' || d.set_aside)
							@@ websearch_to_tsquery('simple', ${q})`
				}
			order by d.id`;
		return c.json({
			decisions: rows.map(toDecision),
		} satisfies DecisionsResponse);
	});

	app.post("/v1/topics/:id/decisions", async (c) => {
		const topicId = idParam(c, "id");
		const request = await body(c, RecordDecisionRequest);
		const me = c.var.me.id;
		await requireTopicMember(sql, topicId, me);
		const id = await sql.begin(async (tx) => {
			if (request.supersedes !== undefined) {
				// The lock makes two successors of one decision wait for each other.
				const [old] = await tx`
					select (select n.id from decisions n where n.supersedes = d.id) as superseded_by
					from decisions d where d.id = ${request.supersedes} and d.topic_id = ${topicId} for update of d`;
				if (!old)
					throw new Refusal(
						404,
						"not_found",
						"No such decision in this topic.",
					);
				if (old.superseded_by !== null) {
					throw new Refusal(
						409,
						"superseded",
						`Decision #${request.supersedes} was already replaced by #${old.superseded_by}: supersede that one.`,
					);
				}
			}
			const [row] = await tx<[{ id: number }]>`
				insert into decisions (topic_id, decision, why, set_aside, decided_by, supersedes)
				values (${topicId}, ${request.decision}, ${request.why}, ${request.set_aside}, ${me}, ${request.supersedes ?? null})
				returning id`;
			return row.id;
		});
		const [row] = await sql`${decisionRows(sql)} where d.id = ${id}`;
		return c.json(toDecision(row), 201);
	});
}
