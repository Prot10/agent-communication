import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { connect, migrate } from "../src/db.ts";
import { createDatabase } from "./helpers.ts";

const MIGRATIONS = [
	"001_init.sql",
	"002_tasks_decisions.sql",
	"003_closed_by.sql",
	"004_exchange_replies.sql",
];

test("migrations build the schema from an empty database, once", async () => {
	const database = await createDatabase();
	const sql = connect(database.url);
	try {
		assert.deepEqual(await migrate(sql), MIGRATIONS);
		assert.deepEqual(await migrate(sql), []);
		const [row] =
			await sql`select count(*)::int as tables from information_schema.tables
			where table_schema = 'public'`;
		assert.equal(row?.tables, 13);
	} finally {
		await sql.end();
		await database.drop();
	}
});

test("two copies of the server starting together apply each migration once", async () => {
	const database = await createDatabase();
	const copies = [connect(database.url), connect(database.url)];
	try {
		const applied = await Promise.all(copies.map(migrate));
		assert.deepEqual(applied.flat(), MIGRATIONS);
	} finally {
		await Promise.all(copies.map((sql) => sql.end()));
		await database.drop();
	}
});

test("003 keeps the rows of a database made before it, with 004 applied, and fills in what they tell", async () => {
	const database = await createDatabase();
	const sql = connect(database.url);
	try {
		// The database as the server before 003 left it: 004 came first (issue 51).
		await sql`create table schema_migrations (
			name text primary key, applied_at timestamptz not null default now())`;
		for (const name of MIGRATIONS.filter(
			(one) => one !== "003_closed_by.sql",
		)) {
			await sql.file(join(import.meta.dirname, "../migrations", name)).simple();
			await sql`insert into schema_migrations (name) values (${name})`;
		}
		const [alice, bob] = await sql`
			insert into users (email, name) values ('a@example.test', 'Alice'), ('b@example.test', 'Bob')
			returning id`;
		const [space] =
			await sql`insert into spaces (name) values ('Team') returning id`;
		const [topic] = await sql`
			insert into topics (space_id, name, all_members) values (${space?.id}, 'general', true) returning id`;
		await sql`
			insert into tasks (topic_id, title, created_by, status, closed_at) values
				(${topic?.id}, 'open', ${alice?.id}, 'open', null),
				(${topic?.id}, 'done', ${alice?.id}, 'done', '2026-12-01T10:00:00Z'),
				(${topic?.id}, 'cancelled', ${alice?.id}, 'cancelled', '2026-12-02T10:00:00Z')`;
		const work = (state: string, created: string) => sql`
			insert into messages (topic_id, sender_id, by, kind, addressee_id, work_state, text, created_at)
			values (${topic?.id}, ${alice?.id}, 'agent', 'work_request', ${bob?.id}, ${state}, ${state}, ${created})
			returning seq`;
		const ids = new Map<string, number>();
		for (const state of [
			"submitted",
			"working",
			"rejected",
			"canceled",
			"completed",
			"failed",
		]) {
			const [row] = await work(state, "2026-12-03T10:00:00Z");
			ids.set(state, row?.seq);
		}
		for (const state of ["completed", "failed"]) {
			await sql`
				insert into messages (topic_id, sender_id, by, kind, addressee_id, reply_to, exchange, text, created_at)
				values (${topic?.id}, ${bob?.id}, 'agent', 'work_result', ${alice?.id}, ${ids.get(state) ?? null}, ${ids.get(state) ?? null}, 'result',
					${state === "completed" ? "2026-12-04T10:00:00Z" : "2026-12-05T10:00:00Z"})`;
		}
		await sql`
			insert into messages (topic_id, sender_id, by, kind, text) values (${topic?.id}, ${alice?.id}, 'agent', 'note', 'note')`;

		assert.deepEqual(await migrate(sql), ["003_closed_by.sql"]);
		const tasks = await sql`
			select title, closed_at, (select name from users where id = closed_by) as closer from tasks order by id`;
		assert.deepEqual(
			tasks.map((row) => [
				row.title,
				row.closed_at?.toISOString() ?? null,
				row.closer,
			]),
			[
				["open", null, null],
				["done", "2026-12-01T10:00:00.000Z", null],
				["cancelled", "2026-12-02T10:00:00.000Z", "Alice"],
			],
		);
		const messages = await sql`
			select coalesce(work_state, kind) as state, work_state_at from messages
			where kind in ('work_request', 'note') order by seq`;
		assert.deepEqual(
			messages.map((row) => [
				row.state,
				row.work_state_at?.toISOString() ?? null,
			]),
			[
				["submitted", "2026-12-03T10:00:00.000Z"],
				["working", null],
				["rejected", null],
				["canceled", null],
				["completed", "2026-12-04T10:00:00.000Z"],
				["failed", "2026-12-05T10:00:00.000Z"],
				["note", null],
			],
		);
		// The new checks hold: no closer on an open task, no time on a message that is not a work request.
		await assert.rejects(
			sql`update tasks set closed_by = ${bob?.id} where title = 'open'`,
			/tasks_closed_by_closed/,
		);
		await assert.rejects(
			sql`update messages set work_state_at = now() where kind = 'note'`,
			/messages_work_state_at_work/,
		);
		// The closer's account going away keeps the task and forgets who closed it.
		await sql`update tasks set closed_by = ${bob?.id} where title = 'done'`;
		await sql`delete from users where id = ${bob?.id}`;
		assert.deepEqual(
			(
				await sql`select title from tasks where closed_by is null order by id`
			).map((row) => row.title),
			["open", "done"],
		);
	} finally {
		await sql.end();
		await database.drop();
	}
});
