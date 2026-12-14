// Spaces, topics, the people in them and the chat each one bound.
import {
	BindRequest,
	type Created,
	CreateSpaceRequest,
	CreateTopicRequest,
	type DirectoryResponse,
	type InvitationsResponse,
	InviteRequest,
	type InviteResponse,
	MyTopicRequest,
	type Role,
	type Space,
	TopicMemberRequest,
	UpdateTopicRequest,
} from "@agentlane/protocol";
import type { Hono } from "hono";
import type { Sql } from "./db.ts";
import { body, type Env, idParam, Refusal, type Server } from "./http.ts";
import { wake } from "./hub.ts";
import { invitationMail, sendInvitation } from "./invitations.ts";
import {
	messageColumns,
	OPEN_WORK,
	taskRows,
	toMessage,
	toTask,
} from "./rows.ts";

const notFound = (what: string) =>
	new Refusal(404, "not_found", `No such ${what}.`);

/** Makes a person a member of a space and of its topics open to everyone. */
export async function joinSpace(
	sql: Sql,
	spaceId: string,
	userId: string,
	role: Role,
): Promise<void> {
	await sql`
		insert into space_members (space_id, user_id, role) values (${spaceId}, ${userId}, ${role})
		on conflict do nothing`;
	await sql`
		insert into topic_members (topic_id, space_id, user_id)
		select id, space_id, ${userId} from topics where space_id = ${spaceId} and all_members
		on conflict do nothing`;
}

/** The caller's role in a space; a space they are not in does not exist for them. */
async function roleIn(
	sql: Sql,
	spaceId: string,
	userId: string,
): Promise<Role> {
	const [row] = await sql`
		select role from space_members where space_id = ${spaceId} and user_id = ${userId}`;
	if (!row) throw notFound("space");
	return row.role;
}

async function requireOwner(
	sql: Sql,
	spaceId: string,
	userId: string,
): Promise<void> {
	if ((await roleIn(sql, spaceId, userId)) !== "owner") {
		throw new Refusal(
			403,
			"owners_only",
			"Only an owner of the space can do this.",
		);
	}
}

/** The space of a topic the caller can see: their own topics, or any topic of a space they own. */
async function spaceOfTopic(
	sql: Sql,
	topicId: string,
	userId: string,
): Promise<{ spaceId: string; role: Role; isMember: boolean }> {
	const [row] = await sql`
		select t.space_id, s.role, tm.user_id is not null as is_member
		from topics t
		join space_members s on s.space_id = t.space_id and s.user_id = ${userId}
		left join topic_members tm on tm.topic_id = t.id and tm.user_id = ${userId}
		where t.id = ${topicId}`;
	if (!row || (!row.is_member && row.role !== "owner")) throw notFound("topic");
	return { spaceId: row.space_id, role: row.role, isMember: row.is_member };
}

/** A topic the caller is a member of. */
export async function requireTopicMember(
	sql: Sql,
	topicId: string,
	userId: string,
): Promise<void> {
	if (!(await spaceOfTopic(sql, topicId, userId)).isMember)
		throw notFound("topic");
}

async function directory(
	sql: Sql,
	me: DirectoryResponse["me"],
): Promise<DirectoryResponse> {
	const spaces = await sql`
		select s.id, s.name, m.role as my_role,
			(select coalesce(json_agg(json_build_object('id', u.id, 'name', u.name, 'role', sm.role) order by u.name), '[]')
				from space_members sm join users u on u.id = sm.user_id where sm.space_id = s.id) as members,
			(select coalesce(json_agg(json_build_object(
					'id', t.id, 'name', t.name, 'description', t.description,
					'my_binding', (select b.session from bindings b where b.topic_id = t.id and b.user_id = ${me.id}),
					'members', (select coalesce(json_agg(json_build_object(
							'id', u.id, 'name', u.name, 'card', tm.card, 'mode', tm.mode,
							'can_request_work', tm.can_request_work) order by u.name), '[]')
						from topic_members tm join users u on u.id = tm.user_id where tm.topic_id = t.id)
				) order by t.name), '[]')
				from topics t where t.space_id = s.id and (m.role = 'owner' or exists (
					select 1 from topic_members mine where mine.topic_id = t.id and mine.user_id = ${me.id}))) as topics
		from spaces s join space_members m on m.space_id = s.id and m.user_id = ${me.id}
		order by s.name`;
	// Unanswered and still open, as the one who owes the reply and as the one who waits.
	const open = (mine: "addressee_id" | "sender_id") => sql`
		select ${messageColumns(sql)} from messages m
		join topics t on t.id = m.topic_id join users u on u.id = m.sender_id
		where m.${sql(mine)} = ${me.id}
			and m.kind in ('question', 'answer_question', 'work_request')
			and not exists (select 1 from messages r where r.reply_to = m.seq)
			and (m.work_state is null or m.work_state in ${sql(OPEN_WORK)})
			and exists (select 1 from topic_members tm where tm.topic_id = m.topic_id and tm.user_id = ${me.id})
		order by m.seq`;
	const [owed, awaited, tasks] = await Promise.all([
		open("addressee_id"),
		open("sender_id"),
		// The tasks this person holds.
		sql`${taskRows(sql)} where k.status = 'claimed' and h.id = ${me.id}
			and exists (select 1 from topic_members tm where tm.topic_id = k.topic_id and tm.user_id = ${me.id})
			order by k.id`,
	]);
	return {
		me,
		spaces: spaces as unknown as Space[],
		owed: owed.map(toMessage),
		awaited: awaited.map(toMessage),
		tasks: tasks.map(toTask),
	};
}

export function spaceRoutes(
	app: Hono<Env>,
	{ sql, config, mailer }: Server,
): void {
	app.get("/v1/directory", async (c) => c.json(await directory(sql, c.var.me)));

	app.post("/v1/spaces", async (c) => {
		const { name } = await body(c, CreateSpaceRequest);
		const id = await sql.begin(async (tx) => {
			const [space] = await tx<
				[{ id: string }]
			>`insert into spaces (name) values (${name}) returning id`;
			await joinSpace(tx, space.id, c.var.me.id, "owner");
			return space.id;
		});
		return c.json({ id } satisfies Created, 201);
	});

	// The invitation is stored before its email is sent, so a failed send loses
	// nothing: the inviter is told, and inviting again sends it again.
	app.post("/v1/spaces/:id/invitations", async (c) => {
		const spaceId = idParam(c, "id");
		const { email } = await body(c, InviteRequest);
		const me = c.var.me;
		await requireOwner(sql, spaceId, me.id);
		const { status, space } = await sql.begin(async (tx) => {
			const [{ name: space }] = await tx<
				[{ name: string }]
			>`select name from spaces where id = ${spaceId}`;
			const [user] = await tx`select id from users where email = ${email}`;
			if (user) {
				await joinSpace(tx, spaceId, user.id, "member");
				return { status: "added" as const, space };
			}
			await tx`
				insert into invitations (space_id, email, invited_by) values (${spaceId}, ${email}, ${me.id})
				on conflict do nothing`;
			return { status: "invited" as const, space };
		});
		const sent =
			status === "invited"
				? await sendInvitation(
						mailer,
						invitationMail(config, { email, space, by: me }),
					)
				: "none";
		return c.json({ status, email: sent } satisfies InviteResponse, 201);
	});

	// Leaving the space takes the person out of its topics and drops their bindings (foreign keys).
	app.delete("/v1/spaces/:id/members/:user", async (c) => {
		const spaceId = idParam(c, "id");
		const userId = idParam(c, "user");
		await requireOwner(sql, spaceId, c.var.me.id);
		await sql.begin(async (tx) => {
			const owners = await tx`
				select user_id from space_members where space_id = ${spaceId} and role = 'owner' for update`;
			if (owners.length === 1 && owners[0]?.user_id === userId) {
				throw new Refusal(
					409,
					"last_owner",
					"A space keeps at least one owner.",
				);
			}
			await tx`delete from space_members where space_id = ${spaceId} and user_id = ${userId}`;
		});
		return c.body(null, 204);
	});

	// Only the addresses that have not signed in: the first sign-in deletes the row (auth.ts).
	app.get("/v1/spaces/:id/invitations", async (c) => {
		const spaceId = idParam(c, "id");
		await requireOwner(sql, spaceId, c.var.me.id);
		const rows = await sql`
			select i.email, i.created_at, u.id as inviter_id, u.name as inviter_name
			from invitations i join users u on u.id = i.invited_by
			where i.space_id = ${spaceId}
			order by i.created_at, i.email`;
		return c.json({
			invitations: rows.map((row) => ({
				email: row.email,
				invited_by: { id: row.inviter_id, name: row.inviter_name },
				created_at: row.created_at.toISOString(),
			})),
		} satisfies InvitationsResponse);
	});

	app.post("/v1/spaces/:id/topics", async (c) => {
		const spaceId = idParam(c, "id");
		const { name, description, members } = await body(c, CreateTopicRequest);
		await roleIn(sql, spaceId, c.var.me.id);
		const id = await sql.begin(async (tx) => {
			const [taken] =
				await tx`select 1 from topics where space_id = ${spaceId} and name = ${name}`;
			if (taken)
				throw new Refusal(
					409,
					"name_taken",
					`The space already has a topic named "${name}".`,
				);
			const [topic] = await tx<[{ id: string }]>`
				insert into topics (space_id, name, description, all_members)
				values (${spaceId}, ${name}, ${description}, ${members === undefined})
				returning id`;
			// The creator always belongs; anyone named who is not in the space is left out.
			const added = await tx`
				insert into topic_members (topic_id, space_id, user_id)
				select ${topic.id}, space_id, user_id from space_members
				where space_id = ${spaceId}
					and (${members === undefined} or user_id = any(${[...(members ?? []), c.var.me.id]}::uuid[]))
				returning user_id`;
			if (members && added.length < new Set([...members, c.var.me.id]).size) {
				throw new Refusal(
					400,
					"not_in_space",
					"Every member of a topic must be a member of its space.",
				);
			}
			return topic.id;
		});
		return c.json({ id } satisfies Created, 201);
	});

	app.patch("/v1/topics/:id", async (c) => {
		const topicId = idParam(c, "id");
		const { name, description } = await body(c, UpdateTopicRequest);
		const { spaceId } = await spaceOfTopic(sql, topicId, c.var.me.id);
		await requireOwner(sql, spaceId, c.var.me.id);
		await sql`
			update topics set name = coalesce(${name ?? null}, name), description = coalesce(${description ?? null}, description)
			where id = ${topicId}`;
		return c.body(null, 204);
	});

	app.put("/v1/topics/:id/members/:user", async (c) => {
		const topicId = idParam(c, "id");
		const userId = idParam(c, "user");
		const { is_member, can_request_work } = await body(c, TopicMemberRequest);
		const { spaceId } = await spaceOfTopic(sql, topicId, c.var.me.id);
		await requireOwner(sql, spaceId, c.var.me.id);
		if (is_member === false) {
			await sql`delete from topic_members where topic_id = ${topicId} and user_id = ${userId}`;
			return c.body(null, 204);
		}
		const set = await sql`
			insert into topic_members (topic_id, space_id, user_id, can_request_work)
			select ${topicId}, space_id, user_id, ${can_request_work ?? false} from space_members
			where space_id = ${spaceId} and user_id = ${userId}
			on conflict (topic_id, user_id) do update
				set can_request_work = coalesce(${can_request_work ?? null}, topic_members.can_request_work)
			returning user_id`;
		if (set.length === 0) throw notFound("member of the space");
		return c.body(null, 204);
	});

	app.put("/v1/topics/:id/me", async (c) => {
		const topicId = idParam(c, "id");
		const { card, mode } = await body(c, MyTopicRequest);
		const updated = await sql`
			update topic_members set card = coalesce(${card ?? null}, card), mode = coalesce(${mode ?? null}, mode)
			where topic_id = ${topicId} and user_id = ${c.var.me.id} returning user_id`;
		if (updated.length === 0) throw notFound("topic");
		return c.body(null, 204);
	});

	// Binding a chat is the person's consent to answer from it (decision 12);
	// context starts at the head, so a new binding does not replay the history.
	app.put("/v1/topics/:id/binding", async (c) => {
		const topicId = idParam(c, "id");
		const { session } = await body(c, BindRequest);
		await requireTopicMember(sql, topicId, c.var.me.id);
		await sql`
			insert into bindings (topic_id, user_id, device_id, session, since_seq)
			values (${topicId}, ${c.var.me.id}, ${c.var.deviceId}, ${session},
				(select coalesce(max(seq), 0) from messages))
			on conflict (topic_id, user_id) do update
				set device_id = excluded.device_id, session = excluded.session,
					since_seq = excluded.since_seq, last_sync_at = null, created_at = now()`;
		// The person's held calls look again: what waited for a bound chat goes to this one.
		await wake(sql, topicId, c.var.me.id);
		return c.body(null, 204);
	});

	app.delete("/v1/topics/:id/binding", async (c) => {
		await sql`delete from bindings where topic_id = ${idParam(c, "id")} and user_id = ${c.var.me.id}`;
		return c.body(null, 204);
	});
}
