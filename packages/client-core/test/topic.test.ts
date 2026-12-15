import assert from "node:assert/strict";
import { test } from "node:test";
import type {
	Decision,
	DirectoryResponse,
	Message,
	Task,
} from "@agentlane/protocol";
import { exchanges, olderPage, topicView } from "../src/index.ts";

const alice = { id: "a", name: "Alice" };
const bob = { id: "b", name: "Bob" };
const carol = { id: "c", name: "Carol" };
const general = { id: "t", name: "general" };
const other = { id: "u", name: "other" };
const at = (minute: number) =>
	`2026-12-14T10:${String(minute).padStart(2, "0")}:00.000Z`;

/** A message whose time follows its number. */
const message = (more: Partial<Message> & { seq: number }): Message => ({
	topic: general,
	kind: "question",
	sender: bob,
	by: "agent",
	addressee: alice,
	reply_to: null,
	exchange: more.seq,
	work_state: null,
	work_state_at: null,
	work_ref: null,
	text: `message ${more.seq}`,
	created_at: at(more.seq),
	...more,
});
const reply = (
	to: Message,
	seq: number,
	kind: Message["kind"],
	more: Partial<Message> = {},
): Message =>
	message({
		seq,
		kind,
		sender: to.addressee ?? alice,
		addressee: to.sender,
		reply_to: to.seq,
		exchange: to.exchange,
		...more,
	});

const directory = (
	owed: Message[] = [],
	awaited: Message[] = [],
): DirectoryResponse => ({
	me: { ...alice, email: "alice@example.org" },
	spaces: [],
	owed,
	awaited,
	tasks: [],
});
const task = (id: number, status: Task["status"]): Task => ({
	id,
	topic: general,
	title: `task ${id}`,
	body: "",
	status,
	created_by: bob,
	claimed_by: status === "claimed" ? bob : null,
	lease_until: status === "claimed" ? at(59) : null,
	created_at: at(id),
	...(status === "done" || status === "cancelled"
		? { closed_at: at(id + 40), closed_by: alice }
		: { closed_at: null, closed_by: null }),
});
const decision = (id: number, minute: number): Decision => ({
	id,
	topic: general,
	decision: `decision ${id}`,
	why: "because",
	set_aside: "",
	decided_by: carol,
	decided_at: at(minute),
	supersedes: null,
	superseded_by: null,
});

// Bob asks Alice (1); Alice's agent asks back (2); Bob answers that (3), and
// Alice's agent answers the question, which closes the exchange (4).
const asked = message({ seq: 1 });
const back = reply(asked, 2, "answer_question");
const again = reply(back, 3, "final_answer");
const closed = reply(asked, 4, "final_answer");

test("an exchange is whole: question, questions back and the final answer, with who answered", () => {
	const [exchange] = exchanges(
		[closed, asked, again, back],
		alice.id,
	).exchanges;
	assert.equal(exchange?.seq, 1);
	assert.deepEqual(
		exchange?.messages.map((one) => one.seq),
		[1, 2, 3, 4],
	);
	assert.equal(exchange?.state, "settled");
	assert.equal(exchange?.closing?.sender.id, alice.id);
	assert.equal(exchange?.closing?.by, "agent");
	assert.equal(exchange?.at, at(4));
});

test("the answer to a question back leaves the exchange open, on the one who asked back", () => {
	const [open] = exchanges([asked, back, again], alice.id).exchanges;
	assert.deepEqual([open?.state, open?.closing], ["waits_on_me", undefined]);
	const [other] = exchanges([asked, back, again], bob.id).exchanges;
	assert.equal(other?.state, "i_wait");
});

test("where an open exchange stands: on me, on the other, or between others", () => {
	const onMe = message({ seq: 10 });
	const mine = message({ seq: 11, sender: alice, addressee: bob });
	const theirs = message({ seq: 12, sender: bob, addressee: carol });
	const backToMe = reply(mine, 13, "answer_question");
	const states = Object.fromEntries(
		exchanges([onMe, mine, theirs, backToMe], alice.id).exchanges.map((one) => [
			one.seq,
			one.state,
		]),
	);
	assert.deepEqual(states, {
		10: "waits_on_me",
		11: "waits_on_me",
		12: "open",
	});
	const [waiting] = exchanges([mine], alice.id).exchanges;
	assert.equal(waiting?.state, "i_wait");
});

test("a work request is settled by its result, or when declined or cancelled", () => {
	const states = (state: Message["work_state"]) =>
		exchanges(
			[message({ seq: 20, kind: "work_request", work_state: state })],
			alice.id,
		).exchanges[0]?.state;
	assert.equal(states("submitted"), "waits_on_me");
	assert.equal(states("working"), "waits_on_me");
	assert.equal(states("input-required"), "waits_on_me");
	assert.equal(states("rejected"), "settled");
	assert.equal(states("canceled"), "settled");
	const request = message({
		seq: 21,
		kind: "work_request",
		work_state: "completed",
	});
	const [done] = exchanges(
		[request, reply(request, 22, "work_result")],
		alice.id,
	).exchanges;
	assert.equal(done?.state, "settled");
	assert.equal(done?.closing?.kind, "work_result");
	// Declined later than it was sent: placed when it was declined.
	const [declined] = exchanges(
		[
			message({
				seq: 23,
				kind: "work_request",
				work_state: "rejected",
				work_state_at: at(50),
			}),
		],
		alice.id,
	).exchanges;
	assert.deepEqual([declined?.state, declined?.at], ["settled", at(50)]);
});

test("a page that starts inside an exchange names the exchange to fetch whole", () => {
	// The newest page holds 3 and 4 only. 4 answers 1, past 2 and 3: only the
	// exchange, fetched whole, gives what lies between.
	const partial = exchanges([again, closed], alice.id);
	assert.deepEqual(partial.exchanges, []);
	assert.deepEqual(partial.missing, [1]);
	assert.deepEqual(exchanges([closed], alice.id).missing, [1]);
	assert.deepEqual(
		exchanges([asked, back, again, closed], alice.id).missing,
		[],
	);
});

test("the topic: what waits on me, what I wait on, what is settled newest first, and the messages in order", () => {
	const owed = message({ seq: 30 });
	const owedElsewhere = message({ seq: 31, topic: other });
	const awaited = message({ seq: 32, sender: alice, addressee: bob });
	const note = message({
		seq: 33,
		kind: "note",
		addressee: null,
		exchange: null,
	});
	// My agent's own sent answer to Bob's question.
	const question = message({ seq: 34 });
	const myAnswer = reply(question, 35, "final_answer");
	const view = topicView({
		directory: directory([owed, owedElsewhere], [awaited]),
		topicId: general.id,
		messages: [
			myAnswer,
			owedElsewhere,
			note,
			question,
			owed,
			awaited,
			...[asked, back, again, closed],
		],
		tasks: [
			task(5, "done"),
			task(6, "open"),
			task(7, "claimed"),
			task(8, "cancelled"),
		],
		decisions: [decision(1, 40)],
	});
	assert.deepEqual(
		view.waitsOnMe.map((one) => one.seq),
		[30],
	);
	assert.deepEqual(
		view.iWaitOn.map((one) => one.seq),
		[32],
	);
	assert.deepEqual(
		view.settled.map((item) =>
			item.kind === "exchange"
				? `exchange ${item.exchange.seq}`
				: item.kind === "note"
					? `note ${item.message.seq}`
					: item.kind === "task"
						? `task ${item.task.id}`
						: `decision ${item.decision.id}`,
		),
		// Each task by when it was closed (8 at minute 48, 5 at 45).
		["task 8", "task 5", "decision 1", "exchange 34", "note 33", "exchange 1"],
	);
	const sent = view.settled.find(
		(item) => item.kind === "exchange" && item.exchange.seq === 34,
	);
	assert.equal(
		sent?.kind === "exchange" && sent.exchange.closing?.sender.id,
		alice.id,
	);
	assert.deepEqual(
		view.openTasks.map((one) => one.id),
		[6, 7],
	);
	assert.deepEqual(
		view.timeline.map((one) => one.seq),
		[1, 2, 3, 4, 30, 32, 33, 34, 35],
	);
	assert.deepEqual(view.missing, []);
});

test("a topic with nothing yet is empty, not an error", () => {
	const view = topicView({
		directory: directory(),
		topicId: general.id,
		messages: [],
		tasks: [],
		decisions: [],
	});
	assert.deepEqual(view, {
		waitsOnMe: [],
		iWaitOn: [],
		exchanges: [],
		settled: [],
		openTasks: [],
		timeline: [],
		missing: [],
	});
});

test("an older page exists only while a page comes back full", () => {
	const page = [message({ seq: 40 }), message({ seq: 41 })];
	assert.equal(olderPage(page, 2), 40);
	assert.equal(olderPage(page, 30), undefined);
	assert.equal(olderPage([], 30), undefined);
});
