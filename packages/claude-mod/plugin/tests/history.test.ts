import type { Decision, Message, Task } from "@agentlane/protocol";
import type { On } from "claude-code";
import { expect, test } from "claude-code/testing";
import {
	ALICE,
	CHAT,
	directory,
	message,
	OPTIONS,
	START,
	TOPIC,
	world,
} from "./fixtures/world.ts";

const PLUGIN = "agentlane";
const SITE = { bodyColumns: 80, scroll: { offset: 0, bodyRows: 24 }, view: {} };
const PANE = {
	plugin: PLUGIN,
	surface: "terminal",
	component: "Pane",
	requestId: PLUGIN,
	props: { title: "", isFocused: true, placement: "dock", ...SITE },
} as const;
const TOPIC_PATH = `/v1/topics/${TOPIC.id}`;
const BOB = { id: "00000000-0000-7000-8000-00000000000b", name: "Bob" };
const CAROL = { id: "00000000-0000-7000-8000-00000000000c", name: "Carol" };
const at = (minute: number) =>
	`2026-12-14T10:${String(minute).padStart(2, "0")}:00.000Z`;

/** A message whose time follows its number. */
const said = (seq: number, more: Partial<Message> = {}): Message =>
	message({
		seq,
		exchange: seq,
		created_at: at(seq),
		text: `text ${seq}`,
		...more,
	});
/** A reply to `to`, from its addressee back to its sender. */
const reply = (
	to: Message,
	seq: number,
	kind: Message["kind"],
	more: Partial<Message> = {},
): Message =>
	said(seq, {
		kind,
		sender: to.addressee ?? ALICE,
		addressee: to.sender,
		reply_to: to.seq,
		exchange: to.exchange,
		...more,
	});

const task = (
	id: number,
	status: Task["status"],
	minute: number,
	closed: Pick<Task, "closed_at" | "closed_by"> = {
		closed_at: null,
		closed_by: null,
	},
): Task => ({
	id,
	topic: TOPIC,
	title: `Task title ${id}`,
	body: "",
	status,
	created_by: BOB,
	claimed_by: null,
	lease_until: null,
	created_at: at(minute),
	...closed,
});
const decision: Decision = {
	id: 1,
	topic: TOPIC,
	decision: "Refunds are pro rata.",
	why: "Fair to both sides.",
	set_aside: "Full refunds.",
	decided_by: CAROL,
	decided_at: at(50),
	supersedes: null,
	superseded_by: null,
};

/** Beneath the mod: a session that starts and a pane that opens. */
function session(on: On) {
	on("session.start", (_$, e) => ({ cwd: e.cwd }));
	on("tool.register", (_$, e) => ({ value: { tool: e.name } }));
	on("command.register", (_$, e) => ({ value: { command: e.name } }));
	on("ui.open", () => ({ value: { isPlaced: true } }));
}

/** The topic's routes as the server answers them, from every message it holds: newest first, `before` and `limit` as `GET …/messages` reads them. */
function topicServer(
	server: ReturnType<typeof world>,
	messages: Message[],
	tasks: Task[] = [],
	decisions: Decision[] = [],
) {
	server.answer = (call) => {
		if (!call.path.startsWith(TOPIC_PATH) || call.method !== "GET")
			return undefined;
		const [path, search = ""] = call.path.split("?");
		const query = new URLSearchParams(search);
		if (path === `${TOPIC_PATH}/messages`) {
			const before = Number(query.get("before") ?? Infinity);
			const limit = Number(query.get("limit") ?? 30);
			const exchange = query.get("exchange");
			const page = messages
				.filter((one) => one.seq < before)
				.filter(
					(one) =>
						exchange === null ||
						(one.exchange !== null && one.exchange === Number(exchange)),
				)
				.sort((a, b) => b.seq - a.seq)
				.slice(0, limit)
				.reverse();
			return { status: 200, body: { messages: page } };
		}
		if (path === `${TOPIC_PATH}/tasks`)
			return {
				status: 200,
				body: {
					tasks:
						query.get("all") === "true"
							? tasks
							: tasks.filter((one) => one.status === "open"),
				},
			};
		if (path === `${TOPIC_PATH}/decisions`)
			return { status: 200, body: { decisions } };
		return undefined;
	};
}

type Shown = { text: string; props: Record<string, unknown> };
type Drawing = {
	find(query: {
		type: string;
		text: string | RegExp;
	}): Promise<Shown | undefined>;
	findAll(query: { type: string }): Promise<Shown[]>;
};
const shows = async (drawing: Drawing, text: string | RegExp) =>
	(await drawing.find({ type: "Text", text })) !== undefined;
/** The texts drawn with a weight, in the order drawn: cards' kinds are semibold, sections bold. */
const weighted = async (drawing: Drawing, weight: string) =>
	(await drawing.findAll({ type: "Text" }))
		.filter((text) => text.props.weight === weight)
		.map((text) => text.text);
/** The dim lines, in the order drawn. */
const dims = async (drawing: Drawing) =>
	(await drawing.findAll({ type: "Text" }))
		.filter((text) => text.props.dimColor === true)
		.map((text) => text.text);
const tabs = async (drawing: Drawing) =>
	(await drawing.findAll({ type: "Button" }))
		.filter((button) => String(button.props.key).startsWith("tab-"))
		.map((button) => button.text);

// Bob asked Alice (1) and her agent answered at once, in automatic mode (2).
const refunds = said(1, { text: "How do refunds work?" });
const sentByMyAgent = reply(refunds, 2, "final_answer", {
	text: "Pro rata, within 30 days.",
});
const note = said(3, {
	kind: "note",
	addressee: null,
	exchange: null,
	text: "Release moved to Friday.",
});
// Alice asked Bob (4); he asked back (5); she answered that herself (6); his answer to 4 closed it (7).
const region = said(4, {
	sender: ALICE,
	addressee: BOB,
	text: "Which region?",
});
const back = reply(region, 5, "answer_question", {
	by: "person",
	text: "For which customer?",
});
const again = reply(back, 6, "final_answer", {
	by: "person",
	text: "ACME.",
});
const closed = reply(region, 7, "final_answer", { text: "eu-west." });
const between = said(8, {
	sender: CAROL,
	addressee: BOB,
	text: "Can you review?",
});
const work = said(9, {
	kind: "work_request",
	work_state: "submitted",
	text: "Rotate the key.",
});
const drafted = said(10, { text: "Is the invoice sent?" });
const awaited = said(11, {
	sender: ALICE,
	addressee: CAROL,
	text: "When is the demo?",
});
const ALL = [
	refunds,
	sentByMyAgent,
	note,
	region,
	back,
	again,
	closed,
	between,
	work,
	drafted,
	awaited,
];

test(
	"History opens from a topic's card: what waits on me, what I wait on, what is open, and what is settled, each exchange whole",
	OPTIONS,
	async ($, on) => {
		const server = world(on, {
			token: "agl_test",
			"draft:10": {
				seq: 10,
				userId: ALICE.id,
				topicId: TOPIC.id,
				topicName: TOPIC.name,
				to: "Bob",
				kind: "final_answer",
				text: "Yes, on Monday.",
				by: "agent",
				session: CHAT,
			},
		});
		session(on);
		server.directory = directory({ owed: [work, drafted], awaited: [awaited] });
		topicServer(
			server,
			ALL,
			[task(1, "done", 0), task(2, "open", 1)],
			[decision],
		);
		await $.session.start(START);
		await server.clock.settle();

		const pane = await $.ui.mount(PANE);
		await pane.press({ key: "tab-topics" });
		await pane.press({ key: `history-${TOPIC.id}` });
		await server.clock.settle();

		expect(await weighted(pane, "bold")).toEqual([
			"Waits on you",
			"You wait on",
			"Open between others",
			"Open tasks",
			"Settled, newest first",
		]);
		expect(await weighted(pane, "semibold")).toEqual([
			"History",
			// Waits on you: the draft first, then the work request.
			"Reply to review",
			"Work request",
			"Your question",
			"Question",
			"Task #2",
			// Settled, newest first: the decision, Alice's exchange, the note, Bob's exchange, the task done.
			"Decision #1",
			"Your question",
			"Note",
			"Question",
			"Task #1",
		]);
		// Each exchange whole: the question, every reply in full, who wrote it and when.
		for (const text of [
			"Which region?",
			"For which customer?",
			"ACME.",
			"eu-west.",
			"How do refunds work?",
			"Pro rata, within 30 days.",
			"Yes, on Monday.",
			"Release moved to Friday.",
			"Refunds are pro rata.",
		])
			expect(await shows(pane, text)).toBe(true);
		const lines = await dims(pane);
		expect(lines).toContain("Your agent to Bob (#4) · 14 Dec 10:04 UTC");
		expect(lines).toContain("To Bob, who asked (#10): Is the invoice sent?");
		expect(lines).toContain("Question back from Bob (#5) · 14 Dec 10:05 UTC");
		expect(lines).toContain("Answer to #5 from you (#6) · 14 Dec 10:06 UTC");
		expect(lines).toContain("Answer from Bob's agent (#7) · 14 Dec 10:07 UTC");
		// The answer Alice's agent sent by itself is in the history, said as hers.
		expect(lines).toContain("Answer from your agent (#2) · 14 Dec 10:02 UTC");
		expect(lines).toContain("Why: Fair to both sides.");
		expect(lines).toContain("Set aside: Full refunds.");
		expect(lines).toContain("Carol · 14 Dec 10:50 UTC");
		expect(lines).toContain("From the topic's first message.");
		// Tasks are read with the done and cancelled ones.
		expect(server.sent("GET", `${TOPIC_PATH}/tasks?all=true`)).toHaveLength(1);

		// Back is the Topics tab again.
		await pane.press({ key: "history-back" });
		expect(await tabs(pane)).toContain("Topics");
		expect(await shows(pane, "Settled, newest first")).toBe(false);
	},
);

test(
	"the messages in order, oldest first, the agent's own answers among them",
	OPTIONS,
	async ($, on) => {
		const server = world(on);
		session(on);
		topicServer(server, ALL);
		await $.session.start(START);
		await server.clock.settle();
		const pane = await $.ui.mount(PANE);
		await pane.press({ key: "tab-topics" });
		await pane.press({ key: `history-${TOPIC.id}` });
		await server.clock.settle();
		await pane.press({ key: "history-view" });

		const kinds = await weighted(pane, "semibold");
		expect(kinds).toEqual([
			"History",
			"Question",
			"Answer",
			"Note",
			"Question",
			"Question back",
			"Answer",
			"Answer",
			"Question",
			"Work request",
			"Question",
			"Question",
		]);
		const lines = await dims(pane);
		expect(lines).toContain(
			"Your agent to Bob (#2) · 14 Dec 10:02 UTC · on #1",
		);
		expect(lines).toContain("Bob's agent to the topic (#3) · 14 Dec 10:03 UTC");
		await pane.press({ key: "history-view" });
		expect(await shows(pane, "Settled, newest first")).toBe(true);
	},
);

test(
	"who closed each task and when, and when a work request was accepted, declined or cancelled",
	OPTIONS,
	async ($, on) => {
		const server = world(on);
		session(on);
		// Alice asked Bob for work he declined (1); Bob asked her for work and cancelled it (2);
		// Alice asked Bob for work he accepted (3).
		const declined = said(1, {
			kind: "work_request",
			sender: ALICE,
			addressee: BOB,
			work_state: "rejected",
			work_state_at: at(20),
			text: "Rotate the key.",
		});
		const cancelled = said(2, {
			kind: "work_request",
			work_state: "canceled",
			work_state_at: at(21),
			text: "Rename the service.",
		});
		const accepted = said(3, {
			kind: "work_request",
			sender: ALICE,
			addressee: BOB,
			work_state: "working",
			work_state_at: at(22),
			text: "Update the changelog.",
		});
		server.directory = directory({ awaited: [accepted] });
		topicServer(
			server,
			[declined, cancelled, accepted],
			[
				task(4, "done", 4, { closed_at: at(30), closed_by: CAROL }),
				task(5, "cancelled", 5, { closed_at: at(31), closed_by: BOB }),
				// Done before the server kept who closed it.
				task(6, "done", 6, { closed_at: at(25), closed_by: null }),
			],
		);
		await $.session.start(START);
		await server.clock.settle();
		const pane = await $.ui.mount(PANE);
		await pane.press({ key: "tab-topics" });
		await pane.press({ key: `history-${TOPIC.id}` });
		await server.clock.settle();

		// Settled, newest first: each task when it was closed, each request when it was declined or cancelled.
		const kinds = await weighted(pane, "semibold");
		expect(kinds.slice(kinds.indexOf("Task #5"))).toEqual([
			"Task #5",
			"Task #4",
			"Task #6",
			"Work request",
			"Work you asked for",
		]);
		const lines = await dims(pane);
		for (const line of [
			"Done by Carol · 14 Dec 10:30 UTC",
			"Cancelled by Bob · 14 Dec 10:31 UTC",
			"Done · 14 Dec 10:25 UTC",
			"Declined by Bob · 14 Dec 10:20 UTC",
			"Cancelled by Bob · 14 Dec 10:21 UTC",
			"Accepted by Bob · 14 Dec 10:22 UTC",
		])
			expect(lines).toContain(line);

		// The messages in order say the same.
		await pane.press({ key: "history-view" });
		const inOrder = await dims(pane);
		for (const line of [
			"Declined by Bob · 14 Dec 10:20 UTC",
			"Cancelled by Bob · 14 Dec 10:21 UTC",
			"Accepted by Bob · 14 Dec 10:22 UTC",
		])
			expect(inOrder).toContain(line);
	},
);

test(
	"a page that starts inside an exchange fetches the messages it names, and Older reads the page before",
	OPTIONS,
	async ($, on) => {
		const server = world(on);
		session(on);
		// Bob asked (1), Alice's agent asked back (2), Bob answered that (3), 30
		// notes (4 to 33), then Alice's agent answered the question (34).
		const asked = said(1, { text: "Is the export ready?" });
		const asksBack = reply(asked, 2, "answer_question", {
			text: "Which format?",
		});
		const answered = reply(asksBack, 3, "final_answer", {
			text: "CSV, thanks.",
		});
		const notes = Array.from({ length: 30 }, (_, n) =>
			said(n + 4, {
				kind: "note",
				addressee: null,
				exchange: null,
				created_at: at(4),
			}),
		);
		const closing = reply(asked, 34, "final_answer", {
			text: "Yes, as CSV.",
			created_at: at(40),
		});
		topicServer(server, [asked, asksBack, answered, ...notes, closing]);
		await $.session.start(START);
		await server.clock.settle();
		const pane = await $.ui.mount(PANE);
		await pane.press({ key: "tab-topics" });
		await pane.press({ key: `history-${TOPIC.id}` });
		await server.clock.settle();

		const reads = () =>
			server
				.sent("GET", `${TOPIC_PATH}/messages`)
				.map((call) => call.path.slice(`${TOPIC_PATH}/messages`.length));
		// The newest page (5 to 34), then 34's exchange whole: 34 answers 1, past 2 and 3.
		expect(reads()).toEqual(["?limit=30", "?exchange=1&limit=100"]);
		for (const text of [
			"Is the export ready?",
			"Which format?",
			"CSV, thanks.",
			"Yes, as CSV.",
		])
			expect(await shows(pane, text)).toBe(true);
		expect(await dims(pane)).toContain("33 messages read, #1 to #34.");

		// In order, only the page read: 1 to 3 stand in their exchange, not before 5.
		await pane.press({ key: "history-view" });
		expect(await dims(pane)).toContain("30 messages read, #5 to #34.");
		expect(await shows(pane, "Is the export ready?")).toBe(false);

		await pane.press({ key: "history-older" });
		await server.clock.settle();
		expect(reads().at(-1)).toBe("?limit=30&before=5");
		const lines = await dims(pane);
		expect(lines).toContain("34 messages read, #1 to #34.");
		expect(lines).toContain("From the topic's first message.");
		expect(await shows(pane, "Is the export ready?")).toBe(true);
	},
);

test(
	"a history the server refuses says why, under the way back",
	OPTIONS,
	async ($, on) => {
		const server = world(on);
		session(on);
		server.answer = (call) =>
			call.path.startsWith(`${TOPIC_PATH}/`)
				? {
						status: 403,
						body: {
							error: "not_a_member",
							message: "You are not a member of this topic.",
						},
					}
				: undefined;
		await $.session.start(START);
		await server.clock.settle();
		const pane = await $.ui.mount(PANE);
		await pane.press({ key: "tab-topics" });
		await pane.press({ key: `history-${TOPIC.id}` });
		await server.clock.settle();
		expect(await shows(pane, "You are not a member of this topic.")).toBe(true);
		expect(await shows(pane, "Nothing in this topic yet.")).toBe(true);
		await pane.press({ key: "history-back" });
		expect(await tabs(pane)).toContain("Topics");
	},
);

test(
	"an open history reads the newest page again when a sync changes the directory",
	OPTIONS,
	async ($, on) => {
		const server = world(on);
		session(on);
		const asked = said(1, {
			sender: ALICE,
			addressee: CAROL,
			text: "When is the demo?",
		});
		const messages = [asked];
		server.directory = directory({ awaited: [asked] });
		topicServer(server, messages);
		await $.session.start(START);
		await server.clock.settle();
		const pane = await $.ui.mount(PANE);
		await pane.press({ key: "tab-topics" });
		await pane.press({ key: `history-${TOPIC.id}` });
		await server.clock.settle();
		expect(await weighted(pane, "bold")).toEqual(["You wait on"]);

		// Carol answers: the server says to read the directory again.
		messages.push(
			reply(asked, 2, "final_answer", {
				by: "person",
				text: "Thursday at 15:00.",
			}),
		);
		server.directory = directory();
		server.sync({ cursor: 2, turn: [], context: [], refresh: true });
		await server.clock.settle();
		expect(await weighted(pane, "bold")).toEqual(["Settled, newest first"]);
		expect(await shows(pane, "Thursday at 15:00.")).toBe(true);
	},
);
