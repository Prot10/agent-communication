// A server on a database of its own, and the people of a small team.
// PostgreSQL and Mailpit come from compose.dev.yaml (docs/testing.md).
import { randomBytes } from "node:crypto";
import type { DeviceStartResponse, MeResponse } from "@agentlane/protocol";
import type { Hono } from "hono";
import { createApp } from "../src/app.ts";
import { type Config, readConfig } from "../src/config.ts";
import { connect, migrate, type Pool } from "../src/db.ts";
import type { Env } from "../src/http.ts";
import { Hub } from "../src/hub.ts";
import type { Mail, Mailer } from "../src/mail.ts";

const ADMIN_URL =
	process.env.TEST_DATABASE_URL ??
	"postgres://agentlane:dev@127.0.0.1:54319/agentlane";
export const SMTP_URL = process.env.TEST_SMTP_URL ?? "smtp://127.0.0.1:1025";
export const MAILPIT_URL =
	process.env.TEST_MAILPIT_URL ?? "http://127.0.0.1:8025";

/** An empty database; `drop` removes it. */
export async function createDatabase(): Promise<{
	url: string;
	drop(): Promise<void>;
}> {
	const name = `test_${randomBytes(6).toString("hex")}`;
	const admin = connect(ADMIN_URL);
	await admin.unsafe(`create database ${name}`);
	await admin.end();
	const url = new URL(ADMIN_URL);
	url.pathname = `/${name}`;
	return {
		url: url.href,
		async drop() {
			const again = connect(ADMIN_URL);
			await again.unsafe(`drop database ${name} with (force)`);
			await again.end();
		},
	};
}

// biome-ignore lint/suspicious/noExplicitAny: the tests read whatever a route answers.
export type Answer = { status: number; body: any };
export type Call = (
	method: string,
	path: string,
	body?: unknown,
) => Promise<Answer>;
export type Signed = { id: string; token: string; call: Call };

export type Fixture = {
	app: Hono<Env>;
	sql: Pool;
	hub: Hub;
	config: Config;
	/** Every mail the server sent, oldest first. */
	mail: Mail[];
	databaseUrl: string;
	/** A call with no token, or with the one given. */
	as(token?: string): Call;
	form(
		path: string,
		fields: Record<string, string>,
	): Promise<{ status: number; text: string }>;
	/** Links a machine for this address through the routes a person uses. */
	signIn(email: string, name?: string): Promise<Signed>;
	stop(): Promise<void>;
};

export const ADMIN = "alice@example.test";

/**
 * A server copy; with `databaseUrl`, a second copy on the same database.
 * Every mail is kept in `mail`; with `mailer`, it is then handed to that one
 * too (a real SMTP server, or one that is down).
 */
export async function start(
	settings: Record<string, string> = {},
	databaseUrl?: string,
	mailer?: (config: Config) => Mailer,
): Promise<Fixture> {
	const database = databaseUrl ? undefined : await createDatabase();
	const url = databaseUrl ?? database?.url ?? "";
	const config = readConfig({
		PUBLIC_URL: "http://agentlane.test",
		DATABASE_URL: url,
		SMTP_URL,
		MAIL_FROM: "agentlane@example.test",
		ADMIN_EMAILS: ADMIN,
		LINK_REQUESTS_PER_HOUR: "100000",
		...settings,
	});
	const sql = connect(url);
	await migrate(sql);
	const hub = new Hub();
	await hub.listen(sql);
	const mail: Mail[] = [];
	const onward = mailer?.(config);
	const app = createApp({
		sql,
		config,
		hub,
		mailer: {
			async send(message) {
				mail.push(message);
				await onward?.send(message);
			},
		},
	});

	const as =
		(token?: string): Call =>
		async (method, path, body) => {
			const response = await app.request(path, {
				method,
				headers: {
					...(token ? { authorization: `Bearer ${token}` } : {}),
					...(body === undefined ? {} : { "content-type": "application/json" }),
				},
				body: body === undefined ? undefined : JSON.stringify(body),
			});
			const text = await response.text();
			return { status: response.status, body: text ? JSON.parse(text) : null };
		};
	const form: Fixture["form"] = async (path, fields) => {
		const response = await app.request(path, {
			method: "POST",
			headers: { "content-type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams(fields).toString(),
		});
		return { status: response.status, text: await response.text() };
	};

	return {
		app,
		sql,
		hub,
		config,
		mail,
		databaseUrl: url,
		as,
		form,
		async signIn(email, name = "") {
			const grant: DeviceStartResponse = (
				await as()("POST", "/v1/device/start", {
					device_name: `${email}'s laptop`,
				})
			).body;
			await form("/link/email", { user_code: grant.user_code, email });
			const code =
				mail.findLast((message) => message.to === email)?.subject.slice(0, 6) ??
				"";
			await form("/link/approve", {
				user_code: grant.user_code,
				email,
				code,
				name,
			});
			const { token } = (
				await as()("POST", "/v1/device/token", {
					device_code: grant.device_code,
				})
			).body;
			const call = as(token);
			const me: MeResponse = (await call("GET", "/v1/me")).body;
			return { id: me.person.id, token, call };
		},
		async stop() {
			// Held calls answer now; their last queries run before the pool
			// ends, or they fail with CONNECTION_ENDED (issue 55).
			hub.close();
			await until(() => hub.waiting === 0);
			await sql.end();
			await database?.drop();
		},
	};
}

/**
 * Waits until `condition` holds, 5 s at most: how long the server takes to
 * see a client go away depends on the machine's load (issue 55).
 */
export async function until(condition: () => boolean): Promise<void> {
	for (let i = 0; i < 250 && !condition(); i++)
		await new Promise((resolve) => setTimeout(resolve, 20));
	if (!condition()) throw new Error("not within 5 s");
}

export type Team = {
	alice: Signed;
	bob: Signed;
	carol: Signed;
	space: string;
	/** A topic with the three of them. */
	topic: string;
};

/** Alice owns a space; Bob and Carol were invited; one topic holds all three. */
export async function team(server: Fixture): Promise<Team> {
	const alice = await server.signIn(ADMIN, "Alice");
	const space: string = (
		await alice.call("POST", "/v1/spaces", { name: "Team" })
	).body.id;
	for (const email of ["bob@example.test", "carol@example.test"]) {
		await alice.call("POST", `/v1/spaces/${space}/invitations`, { email });
	}
	const bob = await server.signIn("bob@example.test", "Bob");
	const carol = await server.signIn("carol@example.test", "Carol");
	const topic: string = (
		await alice.call("POST", `/v1/spaces/${space}/topics`, { name: "general" })
	).body.id;
	return { alice, bob, carol, space, topic };
}

/** Sends a message from a chat named after its person, and returns the answer. */
export const send = (
	from: Signed,
	topic: string,
	message: Record<string, unknown>,
	session = "chat",
) =>
	from.call("POST", `/v1/topics/${topic}/messages`, {
		by: "agent",
		session,
		...message,
	});
