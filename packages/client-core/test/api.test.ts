import assert from "node:assert/strict";
import { test } from "node:test";
import { createClient, Refused, type Transport } from "../src/index.ts";

type Sent = { url: string } & Parameters<Transport>[1];

/** A transport that records what it is asked and answers from a list. */
function fake(...answers: { status: number; text: string }[]) {
	const sent: Sent[] = [];
	const transport: Transport = async (url, init) => {
		sent.push({ url, ...init });
		return answers.shift() ?? { status: 200, text: "{}" };
	};
	return { sent, transport };
}

test("a call carries the token and its JSON body to the path of the route", async () => {
	const { sent, transport } = fake({
		status: 201,
		text: '{"message":{"seq":7},"addressee":"online"}',
	});
	const client = createClient(
		transport,
		"https://agents.example.test/",
		"agl_token",
	);
	const answer = await client.send("topic-1", {
		kind: "note",
		text: "Hello",
		by: "agent",
		session: "chat",
	});
	assert.equal(answer.addressee, "online");
	assert.deepEqual(sent, [
		{
			url: "https://agents.example.test/v1/topics/topic-1/messages",
			method: "POST",
			headers: {
				authorization: "Bearer agl_token",
				"content-type": "application/json",
			},
			body: '{"kind":"note","text":"Hello","by":"agent","session":"chat"}',
			timeoutMs: 30_000,
		},
	]);
});

test("a refusal is thrown with the server's status, code and sentence", async () => {
	const { transport } = fake(
		{
			status: 409,
			text: '{"error":"question_cap","message":"Reply with a final answer."}',
		},
		{ status: 502, text: "<html>Bad gateway</html>" },
	);
	const client = createClient(transport, "https://agents.example.test");
	await assert.rejects(client.directory(), (error: Refused) => {
		assert.deepEqual(
			[error.status, error.code, error.message],
			[409, "question_cap", "Reply with a final answer."],
		);
		return error instanceof Refused;
	});
	await assert.rejects(client.directory(), { status: 502, code: "http_error" });
});

test("a held call waits for its hold and a margin; history sends only what was asked", async () => {
	const { sent, transport } = fake();
	const client = createClient(transport, "http://localhost:8080", "t");
	await client.sync({ session: "chat" });
	await client.sync({ session: "chat", hold: 0 });
	await client.history("topic-1", { q: "refund policy", limit: 5 });
	await client.history("topic-1");
	assert.deepEqual(
		sent.map((call) => call.timeoutMs),
		[35_000, 10_000, 30_000, 30_000],
	);
	assert.deepEqual(
		sent.slice(2).map((call) => call.url),
		[
			"http://localhost:8080/v1/topics/topic-1/messages?q=refund+policy&limit=5",
			"http://localhost:8080/v1/topics/topic-1/messages",
		],
	);
	assert.equal(sent[3]?.body, undefined);
});

test("linking polls until the person approved the machine", async () => {
	const { transport } = fake(
		{
			status: 400,
			text: '{"error":"authorization_pending","message":"Not yet."}',
		},
		{ status: 200, text: '{"token":"agl_new"}' },
		{ status: 400, text: '{"error":"expired_token","message":"Start again."}' },
	);
	const client = createClient(transport, "http://localhost:8080");
	assert.equal(await client.pollLink("code"), undefined);
	assert.equal(await client.pollLink("code"), "agl_new");
	await assert.rejects(client.pollLink("code"), { code: "expired_token" });
});

test("an owner renames a topic and removes a person from a space", async () => {
	const { sent, transport } = fake(
		{ status: 204, text: "" },
		{ status: 204, text: "" },
		{
			status: 409,
			text: '{"error":"last_owner","message":"A space keeps at least one owner."}',
		},
	);
	const client = createClient(transport, "http://localhost:8080", "t");
	assert.equal(
		await client.updateTopic("topic-1", { description: "Refunds only" }),
		undefined,
	);
	assert.equal(await client.removeSpaceMember("space-1", "user-2"), undefined);
	await assert.rejects(client.removeSpaceMember("space-1", "user-1"), {
		status: 409,
		code: "last_owner",
	});
	assert.deepEqual(
		sent.map(({ method, url, body }) => [method, url, body]),
		[
			[
				"PATCH",
				"http://localhost:8080/v1/topics/topic-1",
				'{"description":"Refunds only"}',
			],
			[
				"DELETE",
				"http://localhost:8080/v1/spaces/space-1/members/user-2",
				undefined,
			],
			[
				"DELETE",
				"http://localhost:8080/v1/spaces/space-1/members/user-1",
				undefined,
			],
		],
	);
});

test("an owner lists the pending invitations of a space; a member is refused", async () => {
	const pending = {
		invitations: [
			{
				email: "gina@example.test",
				invited_by: { id: "user-1", name: "Alice" },
				created_at: "2026-12-14T10:00:00.000Z",
			},
		],
	};
	const { sent, transport } = fake(
		{ status: 200, text: JSON.stringify(pending) },
		{
			status: 403,
			text: '{"error":"owners_only","message":"Only an owner of the space can do this."}',
		},
	);
	const client = createClient(transport, "http://localhost:8080", "t");
	assert.deepEqual(await client.invitations("space-1"), pending);
	await assert.rejects(client.invitations("space-1"), {
		status: 403,
		code: "owners_only",
		message: "Only an owner of the space can do this.",
	});
	assert.deepEqual(
		sent.map(({ method, url, body }) => [method, url, body]),
		[
			["GET", "http://localhost:8080/v1/spaces/space-1/invitations", undefined],
			["GET", "http://localhost:8080/v1/spaces/space-1/invitations", undefined],
		],
	);
});
