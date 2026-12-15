// How a message and a task are read from the database, for every route that returns one.
import type { Message, Task } from "@agentlane/protocol";
import type { Sql } from "./db.ts";

/** Work requests that still wait for something. */
export const OPEN_WORK = ["submitted", "working"];

/**
 * Is message `m` still owed its reply? It has no final answer or work result,
 * and no answer with a question that itself waits for its final answer
 * (issue 51: a question back is answered, then its addressee replies again).
 */
export const awaitsReply = (sql: Sql) => sql`
	not exists (select 1 from messages r where r.reply_to = m.seq
		and (r.kind <> 'answer_question' or not exists (
			select 1 from messages f where f.reply_to = r.seq and f.kind = 'final_answer')))`;

/**
 * The columns of a Message, for a query over `messages m` joined to
 * `topics t` and `users u` (the sender). A request that is running reads
 * input-required while a question its chat asked about it is open, since
 * the oldest such question was asked.
 */
export const messageColumns = (sql: Sql) => sql`
	m.seq, m.kind, m.by, m.addressee_id, m.reply_to,
	(select name from users where id = m.addressee_id) as addressee_name, m.work_ref, m.text, m.created_at,
	t.id as topic_id, t.name as topic_name, u.id as sender_id, u.name as sender_name,
	coalesce(m.exchange, case when m.kind in ('question', 'work_request') then m.seq end) as exchange,
	case when m.work_state = 'working' and exists (
		select 1 from messages q where q.work_ref = m.seq
			and not exists (select 1 from messages f where f.reply_to = q.seq and f.kind = 'final_answer')
	) then 'input-required' else m.work_state end as work_state,
	case when m.work_state = 'working' then coalesce((
		select min(q.created_at) from messages q where q.work_ref = m.seq
			and not exists (select 1 from messages f where f.reply_to = q.seq and f.kind = 'final_answer')
	), m.work_state_at) else m.work_state_at end as work_state_at`;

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
		work_state_at: row.work_state_at?.toISOString() ?? null,
		work_ref: row.work_ref,
		text: row.text,
		created_at: row.created_at.toISOString(),
	};
}

/**
 * A Task, from `tasks k`. A claim counts while its lease runs: after it the
 * task reads open, with nobody holding it.
 */
export const taskRows = (sql: Sql) => sql`
	select k.id, k.title, k.body, k.created_at, k.closed_at, t.id as topic_id, t.name as topic_name,
		c.id as creator_id, c.name as creator_name, h.id as holder_id, h.name as holder_name,
		x.id as closer_id, x.name as closer_name,
		case when h.id is not null then k.lease_until end as lease_until,
		case when k.status = 'claimed' and h.id is null then 'open' else k.status end as status
	from tasks k
	join topics t on t.id = k.topic_id
	join users c on c.id = k.created_by
	left join users h on h.id = k.claimed_by and k.lease_until > now()
	left join users x on x.id = k.closed_by`;

// biome-ignore lint/suspicious/noExplicitAny: a row of the query above.
export function toTask(row: any): Task {
	return {
		id: row.id,
		topic: { id: row.topic_id, name: row.topic_name },
		title: row.title,
		body: row.body,
		status: row.status,
		created_by: { id: row.creator_id, name: row.creator_name },
		claimed_by: row.holder_id && { id: row.holder_id, name: row.holder_name },
		lease_until: row.lease_until?.toISOString() ?? null,
		created_at: row.created_at.toISOString(),
		closed_at: row.closed_at?.toISOString() ?? null,
		closed_by: row.closer_id && { id: row.closer_id, name: row.closer_name },
	};
}
