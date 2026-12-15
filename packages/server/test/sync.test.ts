import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Message, SyncResponse } from "@agentlane/protocol";
import { serve } from "@hono/node-server";
import { stop } from "../src/stop.ts";
import {
	type Fixture,
	type Signed,
	send,
	start,
	type Team,
	team,
	until,
} from "./helpers.ts";

let server: Fixture;
let t: Team;
before(async () => {
	server = await start();
	t = await team(server);
	// Each person's chat is named after them and bound to the topic.
	for (const [who, session] of [
		[t.alice, "alice"],
		[t.bob, "bob"],
		[t.carol, "carol"],
	] as const) {
		await who.call("PUT", `/v1/topics/${t.topic}/binding`, { session });
	}
});
after(() => server.stop());

type Chat = { who: Signed; session: string; cursor?: number };
const chats = (): Record<"alice" | "bob" | "carol", Chat> => ({
	alice: { who: t.alice, session: "alice" },
	bob: { who: t.bob, session: "bob" },
	carol: { who: t.carol, session: "carol" },
});

/** One sync call of a chat, moving its cursor as the mod does. */
async function sync(
	chat: Chat,
	more: Record<string, unknown> = {},
): Promise<SyncResponse> {
	const { status, body } = await chat.who.call("POST", "/v1/sync", {
		session: chat.session,
		since: chat.cursor,
		hold: 0,
		...more,
	});
	assert.equal(status, 200, JSON.stringify(body));
	chat.cursor = body.cursor;
	return body;
}
/** Brings every chat to the head, with nothing left to deliver. */
async function settle(all: Record<string, Chat>): Promise<void> {
	for (const chat of Object.values(all)) {
		const { turn } = await sync(chat);
		await sync(chat, { delivered: turn.map((message) => message.seq) });
	}
}
const texts = (messages: Message[]) => messages.map((message) => message.text);
async function sent(
	from: Chat,
	message: Record<string, unknown>,
): Promise<Message> {
	const { status, body } = await send(from.who, t.topic, message, from.session);
	assert.equal(status, 201, JSON.stringify(body));
	return body.message;
}

test("a question starts a turn in the addressee's chat and is context for the others", async () => {
	const c = chats();
	await settle(c);
	const question = await sent(c.alice, {
		kind: "question",
		to: t.bob.id,
		text: "Which port?",
	});

	const bob = await sync(c.bob);
	assert.deepEqual(
		[texts(bob.turn), texts(bob.context)],
		[["Which port?"], []],
	);
	const carol = await sync(c.carol);
	assert.deepEqual(
		[texts(carol.turn), texts(carol.context)],
		[[], ["Which port?"]],
	);
	// The chat that sent it gets nothing back.
	const alice = await sync(c.alice);
	assert.deepEqual([alice.turn, alice.context], [[], []]);

	// Until its turn is reported as started the question comes again; then never.
	assert.deepEqual(texts((await sync(c.bob)).turn), ["Which port?"]);
	assert.deepEqual((await sync(c.bob, { delivered: [question.seq] })).turn, []);
	assert.deepEqual((await sync(c.carol)).context, []);
});

test("a reply starts a turn in the chat that asked, wherever that chat is bound", async () => {
	const c = chats();
	await settle(c);
	const elsewhere: Chat = { who: t.alice, session: "alice-other" };
	await sync(elsewhere);
	const question = await sent(elsewhere, {
		kind: "question",
		to: t.bob.id,
		text: "Which region?",
	});
	await sync(c.bob, { delivered: [question.seq] });
	await sent(c.bob, {
		kind: "final_answer",
		reply_to: question.seq,
		text: "eu-west",
	});

	// Alice's bound chat reads her other chat's question as context, and the reply not at all.
	assert.deepEqual(
		[texts((await sync(c.alice)).turn), texts((await sync(elsewhere)).turn)],
		[[], ["eu-west"]],
	);
	assert.deepEqual(texts((await sync(c.carol)).context), [
		"Which region?",
		"eu-west",
	]);
});

test("a question that was answered before its turn started is not served again", async () => {
	const c = chats();
	await settle(c);
	const question = await sent(c.alice, {
		kind: "question",
		to: t.bob.id,
		text: "Still there?",
	});
	await sent(c.bob, {
		kind: "final_answer",
		reply_to: question.seq,
		text: "Yes.",
	});
	assert.deepEqual((await sync(c.bob)).turn, []);
});

test("the answer to a question back starts a turn in the chat that asked back; the question is not served again", async () => {
	const c = chats();
	await settle(c);
	const question = await sent(c.alice, {
		kind: "question",
		to: t.bob.id,
		text: "Which port?",
	});
	await sync(c.bob, { delivered: [question.seq] });
	const back = await sent(c.bob, {
		kind: "answer_question",
		reply_to: question.seq,
		text: "Staging or production?",
	});
	assert.deepEqual(texts((await sync(c.alice)).turn), [
		"Staging or production?",
	]);
	await sync(c.alice, { delivered: [back.seq] });
	await sent(c.alice, {
		kind: "final_answer",
		reply_to: back.seq,
		text: "Staging.",
	});
	assert.deepEqual(texts((await sync(c.bob)).turn), ["Staging."]);
	assert.deepEqual(texts((await sync(c.alice)).turn), []);
});

test("a held call answers as soon as something arrives, and at the end of the hold otherwise", async () => {
	const c = chats();
	await settle(c);
	let started = Date.now();
	const idle = await sync(c.bob, { hold: 1 });
	assert.ok(Date.now() - started >= 1000);
	assert.deepEqual([idle.turn, idle.context, idle.refresh], [[], [], false]);

	started = Date.now();
	const held = [sync(c.bob, { hold: 10 }), sync(c.carol, { hold: 10 })];
	// Both read and found nothing: the question is news to a held call (issue 63).
	await until(() => server.hub.idle === 2);
	await sent(c.alice, { kind: "question", to: t.bob.id, text: "Now?" });
	const [bob, carol] = await Promise.all(held);
	assert.ok(
		Date.now() - started < 3000,
		`answered after ${Date.now() - started} ms`,
	);
	// Bob's directory changed, Carol's did not.
	assert.deepEqual([texts(bob?.turn ?? []), bob?.refresh], [["Now?"], true]);
	assert.deepEqual(
		[texts(carol?.context ?? []), carol?.refresh],
		[["Now?"], false],
	);

	// An undelivered question alone does not end the next hold early.
	started = Date.now();
	assert.deepEqual(texts((await sync(c.bob, { hold: 1 })).turn), ["Now?"]);
	assert.ok(Date.now() - started >= 1000);
	assert.equal(server.hub.waiting, 0);
});

test("a question that came between two calls asks for the directory to be read again", async () => {
	const c = chats();
	await settle(c);
	// Carol's held call wakes on the question's notification, so by the time it
	// answers the notification has come and gone, with no call of Bob's to wake.
	const carolWaits = sync(c.carol, { hold: 10 });
	await until(() => server.hub.idle === 1);
	await sent(c.alice, { kind: "question", to: t.bob.id, text: "Between?" });
	assert.deepEqual(texts((await carolWaits).context), ["Between?"]);

	const bob = await sync(c.bob, { hold: 10 });
	assert.deepEqual([texts(bob.turn), bob.refresh], [["Between?"], true]);
	// Served again until delivered, it is no longer new.
	assert.equal((await sync(c.bob)).refresh, false);
});

test("a change of a work request wakes the other side to read the directory again", async () => {
	const c = chats();
	await t.alice.call("PUT", `/v1/topics/${t.topic}/members/${t.alice.id}`, {
		can_request_work: true,
	});
	await settle(c);
	const bobWaits = sync(c.bob, { hold: 10 });
	await until(() => server.hub.idle === 1);
	const work = await sent(c.alice, {
		kind: "work_request",
		to: t.bob.id,
		text: "Rotate the certificate.",
	});
	// A work request starts no turn: the mod shows it from the directory.
	const bob = await bobWaits;
	assert.deepEqual([bob.turn, bob.context, bob.refresh], [[], [], true]);
	assert.deepEqual(texts((await sync(c.carol)).context), [
		"Rotate the certificate.",
	]);

	const aliceWaits = sync(c.alice, { hold: 10 });
	await until(() => server.hub.idle === 1);
	await t.bob.call("POST", `/v1/work-requests/${work.seq}/accept`);
	assert.equal((await aliceWaits).refresh, true);
});

test("a new binding starts at the head and takes what still waits", async () => {
	const c = chats();
	await settle(c);
	await sent(c.carol, { kind: "note", text: "Before the new chat." });
	const question = await sent(c.alice, {
		kind: "question",
		to: t.bob.id,
		text: "Undelivered?",
	});

	const fresh: Chat = { who: t.bob, session: "bob-new" };
	assert.deepEqual(texts((await sync(c.bob)).turn), ["Undelivered?"]);
	const waiting = sync(c.bob, { hold: 10 });
	await until(() => server.hub.idle === 1);
	await t.bob.call("PUT", `/v1/topics/${t.topic}/binding`, {
		session: "bob-new",
	});
	// The old chat is woken and has nothing left; the new one has the question and no history.
	const old = await waiting;
	assert.deepEqual([old.turn, old.refresh], [[], true]);
	const now = await sync(fresh);
	assert.deepEqual([texts(now.turn), now.context], [["Undelivered?"], []]);
	await sent(c.carol, { kind: "note", text: "After." });
	assert.deepEqual(
		texts((await sync(fresh, { delivered: [question.seq] })).context),
		["After."],
	);
	assert.deepEqual((await sync(c.bob)).context, []);
	await t.bob.call("PUT", `/v1/topics/${t.topic}/binding`, { session: "bob" });
});

test("a reply to a chat that has ended goes to the bound chat", async () => {
	const c = chats();
	await settle(c);
	const cleared: Chat = { who: t.alice, session: "alice-cleared" };
	const question = await sent(cleared, {
		kind: "question",
		to: t.bob.id,
		text: "Before /clear?",
	});
	await sync(c.bob, { delivered: [question.seq] });
	await sent(c.bob, {
		kind: "final_answer",
		reply_to: question.seq,
		text: "Answered.",
	});
	assert.deepEqual((await sync(c.alice)).turn, []);
	// The chat that replaced it reports the end.
	await sync(
		{ who: t.alice, session: "alice-after-clear" },
		{ ended: "alice-cleared" },
	);
	assert.deepEqual(texts((await sync(c.alice)).turn), ["Answered."]);
	// Nobody ends another person's chat.
	await sync({ who: t.carol, session: "carol" }, { ended: "bob" });
	const [{ kept }] = await server.sql<
		[{ kept: number }]
	>`select count(*)::int as kept from messages where session = 'bob'`;
	assert.ok(kept > 0);
});

test("a session id gives nothing without the person's token and membership", async () => {
	const c = chats();
	await settle(c);
	const question = await sent(c.alice, {
		kind: "question",
		to: t.bob.id,
		text: "For Bob only.",
	});
	// Carol names Bob's chat, and reports his question as delivered.
	const spy = await sync(
		{ who: t.carol, session: "bob" },
		{ delivered: [question.seq] },
	);
	assert.deepEqual([spy.turn, spy.context], [[], []]);
	assert.deepEqual(texts((await sync(c.bob)).turn), ["For Bob only."]);

	// Removed from the topic, Bob's chat is served nothing of it.
	await t.alice.call("PUT", `/v1/topics/${t.topic}/members/${t.bob.id}`, {
		is_member: false,
	});
	const out = await sync(c.bob);
	assert.deepEqual([out.turn, out.context], [[], []]);
	await t.alice.call("PUT", `/v1/topics/${t.topic}/members/${t.bob.id}`, {
		is_member: true,
	});
	await t.bob.call("PUT", `/v1/topics/${t.topic}/binding`, { session: "bob" });
});

test("context after a long absence comes in pages of 100", async () => {
	const c = chats();
	await settle(c);
	for (let i = 0; i < 105; i++)
		await sent(c.alice, { kind: "note", text: `note ${i}` });
	const first = await sync(c.carol);
	assert.deepEqual(
		[first.context.length, first.context.at(-1)?.text, first.cursor],
		[100, "note 99", first.context.at(-1)?.seq],
	);
	// The rest is new for the cursor, so a held call answers at once.
	const rest = await sync(c.carol, { hold: 10 });
	assert.deepEqual(
		[rest.context.length, rest.context.at(-1)?.text],
		[5, "note 104"],
	);
});

test("a second copy of the server on the same database wakes the first one's calls", async () => {
	const c = chats();
	await settle(c);
	const second = await start({}, server.databaseUrl);
	try {
		const started = Date.now();
		const held = sync(c.bob, { hold: 10 });
		await until(() => server.hub.idle === 1);
		const posted = await second.as(t.alice.token)(
			"POST",
			`/v1/topics/${t.topic}/messages`,
			{
				kind: "note",
				text: "From the other copy.",
				by: "agent",
				session: "alice",
			},
		);
		assert.equal(posted.status, 201);
		assert.deepEqual(texts((await held).context), ["From the other copy."]);
		assert.ok(Date.now() - started < 3000);
	} finally {
		await second.stop();
	}
});

test("when the listening connection is lost, a held call still gets what arrived meanwhile", async () => {
	const c = chats();
	await settle(c);
	const started = Date.now();
	const held = sync(c.bob, { hold: 20 });
	await until(() => server.hub.idle === 1);
	const killed = await server.sql`
		select pg_terminate_backend(pid) from pg_stat_activity
		where datname = current_database() and query ilike 'listen %' and pid <> pg_backend_pid()`;
	assert.equal(killed.length, 1);
	await sent(c.alice, { kind: "note", text: "While nobody listened." });
	assert.deepEqual(texts((await held).context), ["While nobody listened."]);
	assert.ok(
		Date.now() - started < 10_000,
		`answered after ${Date.now() - started} ms`,
	);
});

test("a call whose client went away is dropped; stopping the server answers the rest", async () => {
	const c = chats();
	await settle(c);
	// On 127.0.0.1: on `::`, another program's 127.0.0.1 socket can hold the same port.
	const listener = serve({
		fetch: server.app.fetch,
		port: 0,
		hostname: "127.0.0.1",
	});
	await new Promise((resolve) => listener.once("listening", resolve));
	const { port } = listener.address() as { port: number };
	const request = (signal?: AbortSignal) =>
		fetch(`http://127.0.0.1:${port}/v1/sync`, {
			method: "POST",
			headers: {
				authorization: `Bearer ${t.bob.token}`,
				"content-type": "application/json",
			},
			body: JSON.stringify({ session: "bob", since: c.bob.cursor, hold: 20 }),
			signal,
		});
	let stopped = false;
	try {
		const client = new AbortController();
		const left = request(client.signal).catch((error) => error.name);
		await until(() => server.hub.waiting === 1);
		client.abort();
		assert.equal(await left, "AbortError");
		await until(() => server.hub.waiting === 0);

		const held = request();
		await until(() => server.hub.waiting === 1);
		const started = Date.now();
		stopped = true;
		const stopping = stop(listener, server.hub);
		const answer = await held;
		assert.equal(answer.status, 200);
		assert.ok(Date.now() - started < 3000);
		await stopping;
	} finally {
		if (!stopped) listener.close();
		server.hub.closed = false;
	}
});
