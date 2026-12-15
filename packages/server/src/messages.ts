// Sending, reading and searching messages, and the life of a work request.
import {
	HistoryQuery,
	type HistoryResponse,
	type Message,
	PostMessageRequest,
	type PostMessageResponse,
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
import { wake } from "./hub.ts";
import { messageColumns, OPEN_WORK, toMessage } from "./rows.ts";
import { type Parent, refuseReply } from "./rules.ts";
import { requireTopicMember } from "./spaces.ts";

/** Any constant: every insert of a message takes this lock until it commits, so `seq` is in commit order. */
export const MESSAGE_LOCK = 1_602_176_634;

async function readMessage(sql: Sql, seq: number): Promise<Message> {
	const [row] = await sql`
		select ${messageColumns(sql)} from messages m
		join topics t on t.id = m.topic_id join users u on u.id = m.sender_id
		where m.seq = ${seq}`;
	return toMessage(row);
}

type Sent = Extract<PostMessageRequest, { to: string }>;
type Reply = Extract<PostMessageRequest, { reply_to: number }>;
/** Whom a message goes to and the exchange it belongs to: decided here, never by the caller. */
type Route = {
	addressee: string | null;
	exchange: number | null;
	workRef: number | null;
};

/** A question or a work request: its addressee, and the sender's right to send it. */
async function routeSent(
	tx: Sql,
	topicId: string,
	me: string,
	request: Sent,
): Promise<Route> {
	if (request.to === me)
		throw new Refusal(400, "self", "The addressee must be someone else.");
	const [member] = await tx`
		select u.name, tm.mode from topic_members tm join users u on u.id = tm.user_id
		where tm.topic_id = ${topicId} and tm.user_id = ${request.to}`;
	if (!member)
		throw new Refusal(
			404,
			"not_a_member",
			"The addressee is not a member of this topic.",
		);
	if (member.mode === "off") {
		throw new Refusal(
			409,
			"addressee_off",
			`${member.name} has switched this topic off and takes no questions in it.`,
		);
	}
	const route: Route = { addressee: request.to, exchange: null, workRef: null };
	if (request.kind === "work_request") {
		const [right] = await tx`
			select 1 from topic_members
			where topic_id = ${topicId} and user_id = ${me} and can_request_work`;
		if (!right) {
			throw new Refusal(
				403,
				"no_work_right",
				"You may ask questions in this topic, not request work. An owner of the space grants that right.",
			);
		}
	} else if (request.work_ref !== undefined) {
		const [work] = await tx`
			select 1 from messages
			where seq = ${request.work_ref} and topic_id = ${topicId} and kind = 'work_request'
				and addressee_id = ${me} and sender_id = ${request.to} and work_state = 'working'`;
		if (!work) {
			throw new Refusal(
				409,
				"not_your_work",
				"A question names a work request only while you are doing it, and goes to the one who asked for it.",
			);
		}
		route.workRef = request.work_ref;
	}
	return route;
}

/**
 * A reply: checked against the message it names, which gives its addressee
 * and exchange. The row is locked, so a result and a cancel of the same work
 * request wait for each other.
 */
async function routeReply(
	tx: Sql,
	topicId: string,
	me: string,
	request: Reply,
	maxCounterQuestions: number,
): Promise<Route> {
	const [parent] = await tx<
		(Parent & { sender_id: string; exchange: number })[]
	>`
		select m.kind, m.addressee_id, m.sender_id, m.work_state,
			coalesce(m.exchange, m.seq) as exchange,
			exists (select 1 from messages r where r.reply_to = m.seq
				and r.kind in ('final_answer', 'work_result')) as is_settled,
			(select r.seq from messages r where r.reply_to = m.seq and r.kind = 'answer_question'
				and not exists (select 1 from messages f where f.reply_to = r.seq and f.kind = 'final_answer')
			) as open_question_back,
			(select count(*)::int from messages x
				where x.exchange = coalesce(m.exchange, m.seq) and x.kind = 'answer_question') as counter_questions
		from messages m where m.seq = ${request.reply_to} and m.topic_id = ${topicId}
		for update of m`;
	if (!parent)
		throw new Refusal(404, "not_found", "No such message in this topic.");
	const verdict = refuseReply(request.kind, parent, me, maxCounterQuestions);
	if (verdict) throw new Refusal(verdict.status, verdict.code, verdict.message);
	if (request.kind === "work_result") {
		await tx`update messages set work_state = ${request.outcome}, work_state_at = now() where seq = ${request.reply_to}`;
	}
	return {
		addressee: parent.sender_id,
		exchange: parent.exchange,
		workRef: null,
	};
}

export function messageRoutes(app: Hono<Env>, { sql, config }: Server): void {
	app.post("/v1/topics/:id/messages", async (c) => {
		const topicId = idParam(c, "id");
		const request = await body(c, PostMessageRequest);
		const me = c.var.me.id;
		await requireTopicMember(sql, topicId, me);

		const response = await sql.begin(async (tx) => {
			await tx`select pg_advisory_xact_lock(${MESSAGE_LOCK})`;
			const { addressee, exchange, workRef } =
				request.kind === "note"
					? { addressee: null, exchange: null, workRef: null }
					: "to" in request
						? await routeSent(tx, topicId, me, request)
						: await routeReply(
								tx,
								topicId,
								me,
								request,
								config.MAX_COUNTER_QUESTIONS,
							);

			const [{ seq }] = await tx<[{ seq: number }]>`
				insert into messages (topic_id, sender_id, by, session, kind, addressee_id, reply_to, exchange, work_state, work_state_at, work_ref, text)
				values (${topicId}, ${me}, ${request.by}, ${request.session}, ${request.kind}, ${addressee},
					${"reply_to" in request ? request.reply_to : null}, ${exchange},
					${request.kind === "work_request" ? "submitted" : null},
					${request.kind === "work_request" ? tx`now()` : null}, ${workRef}, ${request.text})
				returning seq`;
			await wake(tx, topicId, addressee);

			let status: PostMessageResponse["addressee"] = null;
			if ("to" in request) {
				const [binding] = await tx`
					select last_sync_at > now() - make_interval(secs => ${LIMITS.onlineSeconds}) as is_online
					from bindings where topic_id = ${topicId} and user_id = ${addressee}`;
				status = !binding
					? "unbound"
					: binding.is_online
						? "online"
						: "offline";
			}
			return {
				message: await readMessage(tx, seq),
				addressee: status,
			} satisfies PostMessageResponse;
		});
		return c.json(response, 201);
	});

	app.get("/v1/topics/:id/messages", async (c) => {
		const topicId = idParam(c, "id");
		const { before, limit, q, exchange } = parse(HistoryQuery, c.req.query());
		await requireTopicMember(sql, topicId, c.var.me.id);
		const rows = await sql`
			select ${messageColumns(sql)} from messages m
			join topics t on t.id = m.topic_id join users u on u.id = m.sender_id
			where m.topic_id = ${topicId}
				${before === undefined ? sql`` : sql`and m.seq < ${before}`}
				${q === undefined ? sql`` : sql`and m.search @@ websearch_to_tsquery('simple', ${q})`}
				${exchange === undefined ? sql`` : sql`and (m.exchange = ${exchange} or (m.seq = ${exchange} and m.kind in ('question', 'work_request')))`}
			order by m.seq desc limit ${limit}`;
		return c.json({
			messages: rows.map(toMessage).reverse(),
		} satisfies HistoryResponse);
	});

	// accept and decline belong to the addressee, cancel to the sender; each
	// only from the states that allow it. Nobody else's act counts (decision 10).
	const transitions = {
		accept: { who: "addressee_id", from: ["submitted"], to: "working" },
		decline: { who: "addressee_id", from: ["submitted"], to: "rejected" },
		cancel: { who: "sender_id", from: OPEN_WORK, to: "canceled" },
	} as const;

	app.post(
		"/v1/work-requests/:seq/:action{accept|decline|cancel}",
		async (c) => {
			const seq = seqParam(c, "seq");
			const step =
				transitions[c.req.param("action") as keyof typeof transitions];
			const me = c.var.me.id;
			const message = await sql.begin(async (tx) => {
				const [request] = await tx`
				select m.topic_id, m.work_state, m.sender_id, m.addressee_id from messages m
				join topic_members tm on tm.topic_id = m.topic_id and tm.user_id = ${me}
				where m.seq = ${seq} and m.kind = 'work_request' and m.${tx(step.who)} = ${me}
				for update of m`;
				if (!request)
					throw new Refusal(404, "not_found", "No such work request of yours.");
				if (!(step.from as readonly string[]).includes(request.work_state)) {
					throw new Refusal(
						409,
						"wrong_state",
						`This work request is ${request.work_state}.`,
					);
				}
				await tx`update messages set work_state = ${step.to}, work_state_at = now() where seq = ${seq}`;
				// The other side's panel reads the new state at its next sync.
				await wake(
					tx,
					request.topic_id,
					step.who === "sender_id" ? request.addressee_id : request.sender_id,
				);
				return readMessage(tx, seq);
			});
			return c.json(message);
		},
	);
}
