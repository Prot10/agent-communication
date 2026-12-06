import { readdirSync } from "node:fs";
import { join } from "node:path";
import postgres from "postgres";

/** The pool: transactions, LISTEN, closing. */
export type Pool = postgres.Sql;
/** What a query runs on: the pool or a transaction. */
export type Sql = postgres.ISql;

const MIGRATIONS = join(import.meta.dirname, "../migrations");
/** `uuidv7()` is new in PostgreSQL 18. */
const MIN_SERVER_VERSION = 180000;
/** Any constant shared by the copies of the server. */
const MIGRATION_LOCK = 4_815_162_342;

export function connect(url: string, password?: string): Pool {
	return postgres(url, {
		password,
		// `seq` is a bigint; it stays far below 2^53, so a number carries it.
		types: {
			bigint: { to: 20, from: [20], serialize: String, parse: Number },
		},
		onnotice: () => {},
	});
}

/** Runs the numbered files not yet applied, one copy of the server at a time. */
export async function migrate(sql: Pool): Promise<string[]> {
	const [{ version }] = await sql<[{ version: number }]>`
		select current_setting('server_version_num')::int as version`;
	if (version < MIN_SERVER_VERSION) {
		throw new Error(`PostgreSQL 18 or later is needed, found ${version}`);
	}
	return sql.begin(async (tx) => {
		await tx`select pg_advisory_xact_lock(${MIGRATION_LOCK})`;
		await tx`create table if not exists schema_migrations (
			name text primary key, applied_at timestamptz not null default now())`;
		const done = new Set(
			(await tx<{ name: string }[]>`select name from schema_migrations`).map(
				(row) => row.name,
			),
		);
		const applied: string[] = [];
		for (const name of readdirSync(MIGRATIONS).sort()) {
			if (!name.endsWith(".sql") || done.has(name)) continue;
			await tx.file(join(MIGRATIONS, name)).simple();
			await tx`insert into schema_migrations (name) values (${name})`;
			applied.push(name);
		}
		return applied;
	});
}
