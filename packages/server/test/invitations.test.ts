// The email an invitation sends, through Mailpit, and what the inviter is
// told when the mail server is down.
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { sendInvitation } from "../src/invitations.ts";
import { createMailer } from "../src/mail.ts";
import {
	ADMIN,
	type Fixture,
	MAILPIT_URL,
	type Signed,
	start,
} from "./helpers.ts";

type Received = { Subject: string; From: { Address: string }; Text: string };

/** The mails Mailpit holds for an address, each read whole, lines ending in LF. */
async function received(to: string): Promise<Received[]> {
	const found = await (
		await fetch(
			`${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`,
		)
	).json();
	return Promise.all(
		found.messages.map(async (message: { ID: string }) => {
			const whole: Received = await (
				await fetch(`${MAILPIT_URL}/api/v1/message/${message.ID}`)
			).json();
			return { ...whole, Text: whole.Text.replaceAll("\r\n", "\n") };
		}),
	);
}

const unique = (name: string) => `${name}-${Date.now()}@example.test`;

let server: Fixture;
let alice: Signed;
let space: string;
before(async () => {
	server = await start({}, undefined, createMailer);
	alice = await server.signIn(ADMIN, "Alice");
	space = (await alice.call("POST", "/v1/spaces", { name: "Payments" })).body
		.id;
});
after(() => server.stop());

test("an invitation mails who invited the person, to which space, and how to join", async () => {
	const email = unique("bruno");
	const answer = await alice.call("POST", `/v1/spaces/${space}/invitations`, {
		email,
	});
	assert.deepEqual(
		[answer.status, answer.body],
		[201, { status: "invited", email: "sent" }],
	);
	const [mail, ...more] = await received(email);
	assert.equal(more.length, 0);
	assert.equal(mail?.Subject, 'Alice invited you to "Payments" on AgentLane');
	assert.equal(mail?.From.Address, "agentlane@example.test");
	const text = mail?.Text ?? "";
	for (const line of [
		`Alice (${ADMIN}) invited you to the space "Payments" on the AgentLane server at http://agentlane.test.`,
		"claude plugin marketplace add Prot10/agentlane",
		"claude plugin install agentlane@agentlane",
		`echo '{"server_url":"http://agentlane.test"}' | claude plugin configure agentlane@agentlane --values-stdin`,
		"type /agentlane and press Link this machine",
		`type the code and this address, ${email}, then the code you receive by email.`,
		'You then belong to "Payments" and to every topic in it open to the whole space.',
	]) {
		assert.ok(text.includes(line), `missing: ${line}\nin:\n${text}`);
	}

	// The address then signs in and joins, as without the email.
	const bruno = await server.signIn(email, "Bruno");
	const { spaces } = (await bruno.call("GET", "/v1/directory")).body;
	assert.deepEqual(
		spaces.map((one: { name: string }) => one.name),
		["Payments"],
	);
});

test("an address that has an account is added at once and is sent no email", async () => {
	const email = unique("carla");
	const other = (await alice.call("POST", "/v1/spaces", { name: "Other" })).body
		.id;
	await alice.call("POST", `/v1/spaces/${other}/invitations`, { email });
	await server.signIn(email, "Carla");
	const before = (await received(email)).length;
	const answer = await alice.call("POST", `/v1/spaces/${space}/invitations`, {
		email,
	});
	assert.deepEqual(answer.body, { status: "added", email: "none" });
	assert.equal((await received(email)).length, before);
});

test("inviting a pending address again sends the email again, and keeps one invitation", async () => {
	const email = unique("dario");
	for (let i = 0; i < 2; i++) {
		const answer = await alice.call("POST", `/v1/spaces/${space}/invitations`, {
			email,
		});
		assert.deepEqual(answer.body, { status: "invited", email: "sent" });
	}
	assert.equal((await received(email)).length, 2);
	const [{ count }] = await server.sql<[{ count: number }]>`
		select count(*)::int as count from invitations where email = ${email}`;
	assert.equal(count, 1);
});

test("a team's own joining steps, from JOINING_STEPS_FILE, replace the default ones", async () => {
	const file = join(mkdtempSync(join(tmpdir(), "agentlane-")), "steps.txt");
	const steps =
		"Open a tunnel first: ssh -N -L 8780:127.0.0.1:8780 gateway.example.org\nThen follow the wiki page Joining.";
	writeFileSync(file, `${steps}\n`);
	const custom = await start(
		{ JOINING_STEPS_FILE: file },
		undefined,
		createMailer,
	);
	try {
		const owner = await custom.signIn(ADMIN, "Alice");
		const id = (await owner.call("POST", "/v1/spaces", { name: "Ops" })).body
			.id;
		const email = unique("elena");
		await owner.call("POST", `/v1/spaces/${id}/invitations`, { email });
		const text = (await received(email))[0]?.Text ?? "";
		assert.ok(text.includes(steps), text);
		assert.ok(text.includes('invited you to the space "Ops"'), text);
		assert.ok(!text.includes("claude plugin install"), text);
	} finally {
		await custom.stop();
	}
});

test("with the mail server down, the inviter is told and the invitation stands", async () => {
	const down = await start({}, undefined, (config) =>
		// Nothing listens on port 1: the connection is refused.
		createMailer({ ...config, SMTP_URL: "smtp://127.0.0.1:1" }),
	);
	try {
		const owner = await down.signIn(ADMIN, "Alice");
		const id = (await owner.call("POST", "/v1/spaces", { name: "Ops" })).body
			.id;
		const email = unique("fabio");
		const answer = await owner.call("POST", `/v1/spaces/${id}/invitations`, {
			email,
		});
		assert.deepEqual(
			[answer.status, answer.body],
			[201, { status: "invited", email: "not_sent" }],
		);
		// The address may sign in and joins the space.
		const fabio = await down.signIn(email, "Fabio");
		const { spaces } = (await fabio.call("GET", "/v1/directory")).body;
		assert.deepEqual(
			spaces.map((one: { name: string }) => one.name),
			["Ops"],
		);
	} finally {
		await down.stop();
	}
});

test("a mail server that does not answer in time counts as not sent", async () => {
	const started = Date.now();
	const result = await sendInvitation(
		{ send: () => new Promise(() => {}) },
		{ to: "x@example.test", subject: "s", text: "t" },
		50,
	);
	assert.equal(result, "not_sent");
	assert.ok(Date.now() - started < 1000);
});
