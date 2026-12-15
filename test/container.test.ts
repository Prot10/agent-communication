// The image and compose.yaml, run as a team would run them.
//   npm run test:container
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { after, before, test } from "node:test";
import {
	ADMIN,
	call,
	down,
	link,
	MAILPIT_URL,
	SERVER_URL,
	up,
} from "./stack.ts";

before(up, { timeout: 600_000 });
after(down);

test("the server answers its health check and applied its migrations", async () => {
	assert.deepEqual(await (await fetch(`${SERVER_URL}/healthz`)).json(), {
		status: "ok",
	});
	const health = execFileSync("docker", [
		"inspect",
		"--format",
		"{{.State.Health.Status}} {{.Config.User}}",
		"agentlane-test-server-1",
	]);
	// 65532 is the image's unprivileged user.
	assert.equal(String(health).trim(), "healthy 65532");
	// Every migration of the checkout ran inside the image.
	const applied = execFileSync("docker", [
		"exec",
		"agentlane-test-postgres-1",
		"psql",
		"-U",
		"agentlane",
		"-tAc",
		"select name from schema_migrations order by name",
	]);
	assert.deepEqual(
		String(applied).trim().split("\n"),
		readdirSync(new URL("../packages/server/migrations", import.meta.url))
			.filter((name) => name.endsWith(".sql"))
			.sort(),
	);
});

test("a person signs in with the mailed code and two people exchange a question and its answer", async () => {
	const alice = await link(ADMIN, "Alice");
	const space = (await call(alice, "POST", "/v1/spaces", { name: "Team" })).body
		.id;
	const invited = await call(alice, "POST", `/v1/spaces/${space}/invitations`, {
		email: "bob@example.test",
	});
	assert.deepEqual(invited.body, { status: "invited", email: "sent" });
	const mails = await (
		await fetch(
			`${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent("to:bob@example.test")}`,
		)
	).json();
	assert.deepEqual(
		mails.messages.map((mail: { Subject: string }) => mail.Subject),
		['Alice invited you to "Team" on AgentLane'],
	);
	const bob = await link("bob@example.test", "Bob");
	const topic = (
		await call(alice, "POST", `/v1/spaces/${space}/topics`, { name: "general" })
	).body.id;
	const bobId = (await call(bob, "GET", "/v1/me")).body.person.id;
	await call(bob, "PUT", `/v1/topics/${topic}/binding`, { session: "bob" });
	const { cursor } = (
		await call(bob, "POST", "/v1/sync", { session: "bob", hold: 0 })
	).body;

	const held = call(bob, "POST", "/v1/sync", {
		session: "bob",
		since: cursor,
		hold: 10,
	});
	const asked = await call(alice, "POST", `/v1/topics/${topic}/messages`, {
		kind: "question",
		to: bobId,
		text: "Which port?",
		by: "agent",
		session: "alice",
	});
	assert.deepEqual([asked.status, asked.body.addressee], [201, "online"]);
	const [question] = (await held).body.turn;
	assert.equal(question.text, "Which port?");

	await call(bob, "POST", `/v1/topics/${topic}/messages`, {
		kind: "final_answer",
		reply_to: question.seq,
		text: "8080",
		by: "agent",
		session: "bob",
	});
	const answered = (
		await call(alice, "POST", "/v1/sync", { session: "alice", hold: 0 })
	).body.turn;
	assert.deepEqual(
		answered.map((message: { text: string }) => message.text),
		["8080"],
	);
});
