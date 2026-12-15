import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { DirectoryResponse, Message } from "@agentlane/protocol";
import { MESSAGE_LOCK } from "../src/messages.ts";
import {
	type Fixture,
	type Signed,
	send,
	start,
	type Team,
	team,
} from "./helpers.ts";

let server: Fixture;
let t: Team;
before(async () => {
	server = await start();
	t = await team(server);
	await t.alice.call("PUT", `/v1/topics/${t.topic}/members/${t.alice.id}`, {
		can_request_work: true,
	});
});
after(() => server.stop());

/** Sends and returns the message, failing the test when the server refuses. */
async function sent(
	from: Signed,
	message: Record<string, unknown>,
): Promise<Message> {
	const { status, body } = await send(from, t.topic, message);
	assert.equal(status, 201, JSON.stringify(body));
	return body.message;
}
const refusal = async (from: Signed, message: Record<string, unknown>) => {
	const { status, body } = await send(from, t.topic, message);
	return [status, body.error];
};
const ask = (from: Signed, to: Signed, text = "How do refunds work?") =>
	sent(from, { kind: "question", to: to.id, text });
const directory = async (who: Signed): Promise<DirectoryResponse> =>
	(await who.call("GET", "/v1/directory")).body;

test("a question has one addressee, a member whose topic is not off", async () => {
	const question = await ask(t.alice, t.bob);
	assert.deepEqual(
		[
			question.kind,
			question.sender.name,
			question.addressee?.id,
			question.exchange,
			question.reply_to,
			question.topic.name,
		],
		["question", "Alice", t.bob.id, question.seq, null, "general"],
	);
	assert.deepEqual(await refusal(t.alice, { kind: "question", text: "?" }), [
		400,
		"invalid_request",
	]);
	assert.deepEqual(
		await refusal(t.alice, { kind: "question", to: t.alice.id, text: "?" }),
		[400, "self"],
	);
	assert.deepEqual(
		await refusal(t.alice, {
			kind: "question",
			to: crypto.randomUUID(),
			text: "?",
		}),
		[404, "not_a_member"],
	);

	await t.carol.call("PUT", `/v1/topics/${t.topic}/me`, { mode: "off" });
	assert.deepEqual(
		await refusal(t.alice, { kind: "question", to: t.carol.id, text: "?" }),
		[409, "addressee_off"],
	);
	// Off refuses new questions, never a reply: Carol still answers and asks.
	await ask(t.carol, t.alice);
	await t.carol.call("PUT", `/v1/topics/${t.topic}/me`, { mode: "review" });
});

test("the sender learns whether the addressee's chat is bound and syncing", async () => {
	const status = async () =>
		(
			await send(t.alice, t.topic, {
				kind: "question",
				to: t.bob.id,
				text: "?",
			})
		).body.addressee;
	assert.equal(await status(), "unbound");
	await t.bob.call("PUT", `/v1/topics/${t.topic}/binding`, {
		session: "bob-chat",
	});
	assert.equal(await status(), "offline");
	await t.bob.call("POST", "/v1/sync", { session: "bob-chat", hold: 0 });
	assert.equal(await status(), "online");
	assert.equal(
		(await send(t.alice, t.topic, { kind: "note", text: "FYI" })).body
			.addressee,
		null,
	);
});

test("a reply goes to the asker and closes or continues the exchange", async () => {
	const question = await ask(t.alice, t.bob);
	assert.deepEqual(
		await refusal(t.carol, {
			kind: "final_answer",
			reply_to: question.seq,
			text: "Me!",
		}),
		[403, "not_addressee"],
	);
	assert.deepEqual(
		await refusal(t.alice, {
			kind: "final_answer",
			reply_to: question.seq,
			text: "Me!",
		}),
		[403, "not_addressee"],
	);
	assert.deepEqual(
		await refusal(t.bob, {
			kind: "final_answer",
			reply_to: 999_999,
			text: "?",
		}),
		[404, "not_found"],
	);
	assert.deepEqual(
		await refusal(t.bob, {
			kind: "work_result",
			reply_to: question.seq,
			outcome: "completed",
			text: "Done",
		}),
		[409, "wrong_reply_kind"],
	);

	const counter = await sent(t.bob, {
		kind: "answer_question",
		reply_to: question.seq,
		text: "Card or transfer?",
	});
	// The addressee and the exchange come from the message replied to.
	assert.deepEqual(
		[counter.addressee?.id, counter.exchange, counter.reply_to],
		[t.alice.id, question.seq, question.seq],
	);
	// The question waits while the question back asked on it waits.
	assert.deepEqual(
		await refusal(t.bob, {
			kind: "final_answer",
			reply_to: question.seq,
			text: "Again",
		}),
		[409, "question_back_open"],
	);

	// Alice's final answer answers the question back only (issue 51).
	const back = await sent(t.alice, {
		kind: "final_answer",
		reply_to: counter.seq,
		text: "Card.",
	});
	assert.deepEqual(
		[back.addressee?.id, back.exchange],
		[t.bob.id, question.seq],
	);
	assert.deepEqual(
		await refusal(t.alice, {
			kind: "final_answer",
			reply_to: counter.seq,
			text: "Card, again.",
		}),
		[409, "already_replied"],
	);
	assert.deepEqual(
		await refusal(t.bob, {
			kind: "final_answer",
			reply_to: back.seq,
			text: "Thanks",
		}),
		[409, "wrong_reply_kind"],
	);

	// Bob then answers the question, in the same exchange; that closes it.
	const final = await sent(t.bob, {
		kind: "final_answer",
		reply_to: question.seq,
		text: "By card, within five days.",
	});
	assert.deepEqual(
		[final.addressee?.id, final.exchange, final.reply_to],
		[t.alice.id, question.seq, question.seq],
	);
	for (const kind of ["final_answer", "answer_question"]) {
		assert.deepEqual(
			await refusal(t.bob, {
				kind,
				reply_to: question.seq,
				text: "Again",
			}),
			[409, "already_replied"],
		);
	}
	const note = await sent(t.carol, { kind: "note", text: "Deploy at five." });
	assert.deepEqual([note.addressee, note.exchange], [null, null]);
	assert.deepEqual(
		await refusal(t.bob, {
			kind: "final_answer",
			reply_to: note.seq,
			text: "Ok",
		}),
		[403, "not_addressee"],
	);
});

test("an exchange takes at most three answers with a question, from both sides", async () => {
	let last = await ask(t.alice, t.bob);
	const sides = [t.bob, t.alice, t.bob];
	for (const side of sides) {
		last = await sent(side, {
			kind: "answer_question",
			reply_to: last.seq,
			text: "And then?",
		});
	}
	assert.deepEqual(
		await refusal(t.alice, {
			kind: "answer_question",
			reply_to: last.seq,
			text: "And then?",
		}),
		[409, "question_cap"],
	);
	await sent(t.alice, {
		kind: "final_answer",
		reply_to: last.seq,
		text: "That is all.",
	});
});

test("questions back nest both ways; each is answered before the one it was asked on, and only the answer to the opening closes", async () => {
	const owes = async (who: Signed, exchange: number) =>
		(await directory(who)).owed
			.filter((one) => (one.exchange ?? one.seq) === exchange)
			.map((one) => one.seq);
	const awaits = async (who: Signed, exchange: number) =>
		(await directory(who)).awaited
			.filter((one) => (one.exchange ?? one.seq) === exchange)
			.map((one) => one.seq);
	const reply = (
		from: Signed,
		to: Message,
		kind: "final_answer" | "answer_question",
	) => sent(from, { kind, reply_to: to.seq, text: `${kind} to #${to.seq}` });

	const question = await ask(t.alice, t.bob, "Which port?");
	const x = question.seq;
	// Bob asks back; Alice asks back on Bob's question back.
	const bobBack = await reply(t.bob, question, "answer_question");
	const aliceBack = await reply(t.alice, bobBack, "answer_question");
	assert.deepEqual(
		[await owes(t.bob, x), await owes(t.alice, x)],
		[[aliceBack.seq], []],
	);
	assert.deepEqual(await awaits(t.alice, x), [aliceBack.seq]);
	assert.deepEqual(
		await refusal(t.alice, {
			kind: "final_answer",
			reply_to: bobBack.seq,
			text: "Too soon",
		}),
		[409, "question_back_open"],
	);
	// Bob answers Alice's, Alice answers Bob's: the question is Bob's to answer again.
	await reply(t.bob, aliceBack, "final_answer");
	assert.deepEqual(await owes(t.alice, x), [bobBack.seq]);
	await reply(t.alice, bobBack, "final_answer");
	assert.deepEqual(
		[await owes(t.bob, x), await owes(t.alice, x), await awaits(t.alice, x)],
		[[x], [], [x]],
	);
	// A second round on the same question takes the third and last question back.
	const again = await reply(t.bob, question, "answer_question");
	assert.deepEqual(
		await refusal(t.alice, {
			kind: "answer_question",
			reply_to: again.seq,
			text: "And you?",
		}),
		[409, "question_cap"],
	);
	await reply(t.alice, again, "final_answer");
	assert.deepEqual(
		await refusal(t.bob, {
			kind: "answer_question",
			reply_to: x,
			text: "One more?",
		}),
		[409, "question_cap"],
	);
	const final = await reply(t.bob, question, "final_answer");
	assert.deepEqual([await owes(t.bob, x), await awaits(t.alice, x)], [[], []]);
	const { messages } = (
		await t.alice.call("GET", `/v1/topics/${t.topic}/messages?limit=10`)
	).body as { messages: Message[] };
	const exchange = messages.filter((one) => one.exchange === x);
	assert.deepEqual(
		exchange.map((one) => [one.kind, one.sender.name, one.reply_to]),
		[
			["question", "Alice", null],
			["answer_question", "Bob", x],
			["answer_question", "Alice", bobBack.seq],
			["final_answer", "Bob", aliceBack.seq],
			["final_answer", "Alice", bobBack.seq],
			["answer_question", "Bob", x],
			["final_answer", "Alice", again.seq],
			["final_answer", "Bob", x],
		],
	);
	assert.equal(exchange.at(-1)?.seq, final.seq);
	// One exchange whole, as a client fetches one a page has cut.
	const whole = (
		await t.alice.call(
			"GET",
			`/v1/topics/${t.topic}/messages?exchange=${x}&limit=100`,
		)
	).body as { messages: Message[] };
	assert.deepEqual(
		whole.messages.map((one) => one.seq),
		exchange.map((one) => one.seq),
	);
});

test("the directory lists what a person owes and awaits, until it is answered", async () => {
	const owedBefore = (await directory(t.bob)).owed.length;
	const question = await ask(t.carol, t.bob, "Which port?");
	const bob = await directory(t.bob);
	assert.equal(bob.owed.length, owedBefore + 1);
	assert.equal(bob.owed.at(-1)?.text, "Which port?");
	assert.equal((await directory(t.carol)).awaited.at(-1)?.seq, question.seq);
	await sent(t.bob, {
		kind: "final_answer",
		reply_to: question.seq,
		text: "8080",
	});
	assert.equal((await directory(t.bob)).owed.length, owedBefore);
	assert.ok(
		!(await directory(t.carol)).awaited.some(
			(message) => message.seq === question.seq,
		),
	);
});

test("history is read in pages, oldest first, and searched", async () => {
	await sent(t.carol, {
		kind: "note",
		text: "The staging certificate expires on Friday.",
	});
	const page = (
		await t.bob.call("GET", `/v1/topics/${t.topic}/messages?limit=3`)
	).body.messages as Message[];
	assert.equal(page.length, 3);
	assert.ok((page[0]?.seq ?? 0) < (page[2]?.seq ?? 0));
	const older = (
		await t.bob.call(
			"GET",
			`/v1/topics/${t.topic}/messages?limit=3&before=${page[0]?.seq}`,
		)
	).body.messages as Message[];
	assert.ok((older.at(-1)?.seq ?? 0) < (page[0]?.seq ?? 0));
	const found = (
		await t.bob.call(
			"GET",
			`/v1/topics/${t.topic}/messages?q=${encodeURIComponent("certificate staging")}`,
		)
	).body.messages as Message[];
	assert.deepEqual(
		found.map((message) => message.sender.name),
		["Carol"],
	);
	assert.equal(
		(await t.bob.call("GET", `/v1/topics/${t.topic}/messages?limit=0`)).status,
		400,
	);
});

test("a work request needs the right, starts only when its addressee accepts, and ends with a result", async () => {
	const request = {
		kind: "work_request",
		to: t.alice.id,
		text: "Rotate the staging certificate.",
	};
	assert.deepEqual(await refusal(t.bob, request), [403, "no_work_right"]);

	const work = await sent(t.alice, { ...request, to: t.bob.id });
	assert.deepEqual([work.work_state, work.exchange], ["submitted", work.seq]);
	const result = {
		kind: "work_result",
		reply_to: work.seq,
		outcome: "completed",
		text: "Rotated.",
	};
	assert.deepEqual(await refusal(t.bob, result), [409, "work_not_accepted"]);
	assert.deepEqual(
		await refusal(t.bob, {
			kind: "final_answer",
			reply_to: work.seq,
			text: "No.",
		}),
		[409, "wrong_reply_kind"],
	);
	// Only the addressee accepts.
	assert.equal(
		(await t.alice.call("POST", `/v1/work-requests/${work.seq}/accept`)).status,
		404,
	);
	assert.equal(
		(await t.carol.call("POST", `/v1/work-requests/${work.seq}/accept`)).status,
		404,
	);
	const accepted = await t.bob.call(
		"POST",
		`/v1/work-requests/${work.seq}/accept`,
	);
	assert.deepEqual(
		[accepted.status, accepted.body.work_state],
		[200, "working"],
	);
	assert.equal(
		(await t.bob.call("POST", `/v1/work-requests/${work.seq}/accept`)).body
			.error,
		"wrong_state",
	);

	// A question about the work is an exchange of its own; while it is open the request waits for input.
	assert.deepEqual(
		await refusal(t.carol, {
			kind: "question",
			to: t.alice.id,
			work_ref: work.seq,
			text: "?",
		}),
		[409, "not_your_work"],
	);
	const question = await sent(t.bob, {
		kind: "question",
		to: t.alice.id,
		work_ref: work.seq,
		text: "Staging only?",
	});
	assert.deepEqual(
		[question.work_ref, question.exchange],
		[work.seq, question.seq],
	);
	const state = async () =>
		(await directory(t.bob)).owed.find((message) => message.seq === work.seq)
			?.work_state;
	assert.equal(await state(), "input-required");
	await sent(t.alice, {
		kind: "final_answer",
		reply_to: question.seq,
		text: "Yes.",
	});
	assert.equal(await state(), "working");

	const done = await sent(t.bob, result);
	assert.deepEqual(
		[done.kind, done.addressee?.id, done.exchange],
		["work_result", t.alice.id, work.seq],
	);
	const [stored] =
		await server.sql`select work_state from messages where seq = ${work.seq}`;
	assert.equal(stored?.work_state, "completed");
	assert.deepEqual(await refusal(t.bob, result), [409, "already_replied"]);
	assert.equal(
		(await t.alice.call("POST", `/v1/work-requests/${work.seq}/cancel`)).body
			.error,
		"wrong_state",
	);
});

test("the addressee declines, the sender cancels", async () => {
	const request = {
		kind: "work_request",
		to: t.bob.id,
		text: "Rename the service.",
	};
	const first = await sent(t.alice, request);
	assert.equal(
		(await t.alice.call("POST", `/v1/work-requests/${first.seq}/decline`))
			.status,
		404,
	);
	assert.equal(
		(await t.bob.call("POST", `/v1/work-requests/${first.seq}/decline`)).body
			.work_state,
		"rejected",
	);
	assert.equal(
		(await t.bob.call("POST", `/v1/work-requests/${first.seq}/accept`)).body
			.error,
		"wrong_state",
	);

	const second = await sent(t.alice, request);
	await t.bob.call("POST", `/v1/work-requests/${second.seq}/accept`);
	assert.equal(
		(await t.bob.call("POST", `/v1/work-requests/${second.seq}/cancel`)).status,
		404,
	);
	assert.equal(
		(await t.alice.call("POST", `/v1/work-requests/${second.seq}/cancel`)).body
			.work_state,
		"canceled",
	);
	assert.deepEqual(
		await refusal(t.bob, {
			kind: "work_result",
			reply_to: second.seq,
			outcome: "completed",
			text: "Done",
		}),
		[409, "work_not_accepted"],
	);
	assert.equal(
		(await t.bob.call("POST", "/v1/work-requests/abc/accept")).status,
		404,
	);
});

test("a message waits for the one being committed, so numbers follow the order of commits", async () => {
	let release = () => {};
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	const holder = server.sql.begin(async (tx) => {
		await tx`select pg_advisory_xact_lock(${MESSAGE_LOCK})`;
		await held;
	});
	const posting = send(t.alice, t.topic, { kind: "note", text: "after" });
	const first = await Promise.race([
		posting,
		new Promise((resolve) => setTimeout(resolve, 300, "waiting")),
	]);
	assert.equal(first, "waiting");
	release();
	await holder;
	assert.equal((await posting).status, 201);
});

test("a work request is cancelled or completed, never both", async () => {
	for (let round = 0; round < 10; round++) {
		const request = await sent(t.alice, {
			kind: "work_request",
			to: t.bob.id,
			text: "Rotate the key.",
		});
		await t.bob.call("POST", `/v1/work-requests/${request.seq}/accept`);
		const [cancel, result] = await Promise.all([
			t.alice.call("POST", `/v1/work-requests/${request.seq}/cancel`),
			send(t.bob, t.topic, {
				kind: "work_result",
				reply_to: request.seq,
				outcome: "completed",
				text: "Done.",
			}),
		]);
		assert.deepEqual(
			[cancel.status, result.status],
			cancel.status === 200 ? [200, 409] : [409, 201],
			`round ${round}`,
		);
		const [stored] = await server.sql`
			select work_state, exists (select 1 from messages r where r.reply_to = m.seq) as has_reply
			from messages m where seq = ${request.seq}`;
		assert.deepEqual(
			[stored?.work_state, stored?.has_reply],
			cancel.status === 200 ? ["canceled", false] : ["completed", true],
		);
	}
});
