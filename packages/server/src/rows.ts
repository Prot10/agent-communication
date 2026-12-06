// How a message is read from the database, for every route that returns one.
import type { Message } from "@agentcomm/protocol";
import type { Sql } from "./db.ts";

/** Work requests that still wait for something. */
export const OPEN_WORK = ["submitted", "working"];

/**
 * The columns of a Message, for a query over `messages m` joined to
 * `topics t` and `users u` (the sender). A request that is running reads
 * input-required while a question its chat asked about it is open.
 */
export const messageColumns = (sql: Sql) => sql`
	m.seq, m.kind, m.by, m.addressee_id, m.reply_to,
	(select name from users where id = m.addressee_id) as addressee_name, m.work_ref, m.text, m.created_at,
	t.id as topic_id, t.name as topic_name, u.id as sender_id, u.name as sender_name,
	coalesce(m.exchange, case when m.kind in ('question', 'work_request') then m.seq end) as exchange,
	case when m.work_state = 'working' and exists (
		select 1 from messages q where q.work_ref = m.seq
			and not exists (select 1 from messages f where f.exchange = q.seq and f.kind = 'final_answer')
	) then 'input-required' else m.work_state end as work_state`;

// biome-ignore lint/suspicious/noExplicitAny: a row of the query above.
export function toMessage(row: any): Message {
	return {
		seq: row.seq,
		topic: { id: row.topic_id, name: row.topic_name },
		kind: row.kind,
		sender: { id: row.sender_id, name: row.sender_name },
		by: row.by,
		addressee: row.addressee_id && {
			id: row.addressee_id,
			name: row.addressee_name,
		},
		reply_to: row.reply_to,
		exchange: row.exchange,
		work_state: row.work_state,
		work_ref: row.work_ref,
		text: row.text,
		created_at: row.created_at.toISOString(),
	};
}
