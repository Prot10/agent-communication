import assert from "node:assert/strict";
import { test } from "node:test";
import { connect, migrate } from "../src/db.ts";
import { createDatabase } from "./helpers.ts";

const MIGRATIONS = [
	"001_init.sql",
	"002_tasks_decisions.sql",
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
