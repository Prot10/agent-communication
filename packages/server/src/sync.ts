// What a chat receives: one held call that answers when something is new.
import {
	type Message,
	SyncRequest,
	type SyncResponse,
} from "@agentlane/protocol";
import type { Hono } from "hono";
import type { Sql } from "./db.ts";
import { body, type Env, type Server } from "./http.ts";
import { awaitsReply, messageColumns, toMessage } from "./rows.ts";
import { renewClaims } from "./tasks.ts";

/** Context lines in one answer, as the largest page of the history; the rest follows at the next call. */
const CONTEXT_PAGE = 100;

/**
 * One statement, so one snapshot: the head of the log and what this chat is
 * owed. Every row is filtered by the caller and their present membership; a
 * session id alone gives nothing.
 *
 * Starts a turn: an unanswered question to the caller in a topic bound to
 * this chat, and a reply to a message this chat sent (to the bound chat when
 * the sending chat has ended), until the mod reports its turn as started.
 * Context: the rest of the topics bound to this chat after the cursor,
 * except what is addressed to the caller and what this chat sent. A work
 * request is neither: the mod reads it in the directory and starts nothing
 * until the person accepts.
 */
async function read(
	sql: Sql,
	me: string,
	session: string,
	since: number | undefined,
): Promise<Omit<SyncResponse, "refresh">> {
	const rows = await sql`
		with head as (select coalesce(max(seq), 0) as head from messages),
		bound as (select topic_id, since_seq from bindings where user_id = ${me} and session = ${session}),
		picked as (
			select m.seq, true as starts_turn from messages m
			where m.addressee_id = ${me} and m.delivered_at is null
				and exists (select 1 from topic_members tm where tm.topic_id = m.topic_id and tm.user_id = ${me})
				and (m.kind not in ('question', 'answer_question')
					or ${awaitsReply(sql)})
				and case when m.reply_to is null
					then m.kind = 'question' and m.topic_id in (select topic_id from bound)
					else exists (select 1 from messages p where p.seq = m.reply_to
						and (p.session = ${session} or (p.session is null and m.topic_id in (select topic_id from bound))))
					end
			union all
			(select m.seq, false from messages m join bound b on b.topic_id = m.topic_id
				where m.seq > greatest(b.since_seq, ${since ?? 0})
					and m.addressee_id is distinct from ${me}
					and not (m.sender_id = ${me} and m.session is not distinct from ${session})
				order by m.seq limit ${CONTEXT_PAGE + 1})
		)
		select h.head, p.starts_turn, ${messageColumns(sql)}
		from head h left join (picked p join messages m on m.seq = p.seq
			join topics t on t.id = m.topic_id join users u on u.id = m.sender_id) on true
		order by m.seq`;
	const turn: Message[] = [];
	const context: Message[] = [];
	for (const row of rows) {
		if (row.seq !== null)
			(row.starts_turn ? turn : context).push(toMessage(row));
	}
	const more = context.length > CONTEXT_PAGE;
	if (more) context.pop();
	return {
		cursor: more ? (context.at(-1)?.seq ?? 0) : rows[0]?.head,
		turn,
		context,
	};
}

export function syncRoutes(app: Hono<Env>, { sql, hub }: Server): void {
	app.post("/v1/sync", async (c) => {
		const { session, since, delivered, ended, is_active, hold } = await body(
			c,
			SyncRequest,
		);
		const me = c.var.me.id;
		if (is_active) await renewClaims(sql, me, session);
		if (delivered.length > 0) {
			await sql`
				update messages set delivered_at = now()
				where seq = any(${delivered}::bigint[]) and addressee_id = ${me} and delivered_at is null`;
		}
		if (ended !== undefined) {
			await sql`update messages set session = null where sender_id = ${me} and session = ${ended}`;
		}
		const gone = c.req.raw.signal;
		const deadline = Date.now() + hold * 1000;
		const watch = hub.watch(me);
		try {
			for (;;) {
				// The client went away: nobody reads an answer, and the chat must
				// not count as online for a call it left (issue 55).
				if (gone.aborted) return c.body(null);
				// Registered before the read, so nothing committed after it is missed.
				const bound = await sql`
					update bindings set last_sync_at = now()
					where user_id = ${me} and session = ${session} returning topic_id`;
				watch.topics = new Set(bound.map((row) => row.topic_id));
				const found = await read(sql, me, session, since);
				// Undelivered turn items come again in every answer; only a new row ends the hold.
				const isNew =
					since === undefined ||
					[...found.turn, ...found.context].some(
						(message) => message.seq > since,
					);
				// A new turn item was notified with the caller's name at its commit,
				// but the read can see the row before the notification arrives, or
				// the notification came between two calls (issue 63).
				const refresh =
					watch.mine ||
					(since !== undefined &&
						found.turn.some((message) => message.seq > since));
				const left = deadline - Date.now();
				if (isNew || watch.mine || left <= 0 || hub.closed) {
					return c.json({
						...found,
						refresh,
					} satisfies SyncResponse);
				}
				await watch.next(left, gone);
			}
		} finally {
			watch.close();
		}
	});
}
