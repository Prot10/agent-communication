import type { On } from "claude-code";
import { expect, test } from "claude-code/testing";
import {
	AGENT,
	ALICE,
	CHAT,
	call,
	directory,
	message,
	OPTIONS,
	START,
	TOPIC,
	turnEnd,
	world,
} from "./fixtures/world.ts";

const PLUGIN = "agent-communication";
const SITE = { bodyColumns: 80, scroll: { offset: 0, bodyRows: 24 }, view: {} };
const BAND = {
	plugin: PLUGIN,
	surface: "terminal",
	component: "AbovePrompt",
	props: {
		hasSurvey: false,
		isCollapsed: false,
		isWorking: false,
		maxRows: 12,
		...SITE,
	},
} as const;
const PANE = {
	plugin: PLUGIN,
	surface: "terminal",
	component: "Pane",
	requestId: PLUGIN,
	props: { title: "", isFocused: true, placement: "dock", ...SITE },
} as const;
const MESSAGES = `/v1/topics/${TOPIC.id}/messages`;
const WORK = message({
	seq: 20,
	kind: "work_request",
	work_state: "submitted",
	exchange: 20,
	text: "Bump the template.",
});

/** A call's row in the transcript, as the terminal asks for it once the call has resolved. */
const row = (
	name: string,
	input: Record<string, unknown>,
	more: Record<string, unknown> = {},
) =>
	({
		plugin: PLUGIN,
		surface: "terminal",
		component: "ToolUse",
		requestId: `use-${name}`,
		props: {
			tool_use_id: `use-${name}`,
			tool: `${AGENT}${name}`,
			input,
			isRunning: false,
			isErrored: false,
			isInterrupted: false,
			...more,
		},
	}) as const;

/** Beneath the mod: a session that starts, a pane that opens, turns with no subagent, and the prompts the mod submits. */
function session(on: On) {
	const submitted: string[] = [];
	on("session.start", (_$, e) => ({ cwd: e.cwd }));
	on("tool.register", (_$, e) => ({ value: { tool: `${AGENT}${e.name}` } }));
	on("command.register", (_$, e) => ({ value: { command: e.name } }));
	on("ui.open", () => ({ value: { isPlaced: true } }));
	on("agent.list", () => ({ value: [] }));
	on("turn.start", (_$, e) => ({ turnId: e.turnId }));
	on("turn.complete", () => ({ text: "" }));
	on("prompt.submit", (_$, e) => {
		submitted.push(e.text);
		return { text: e.text };
	});
	return submitted;
}

type Drawing = {
	find(query: {
		type: string;
		text: string | RegExp;
	}): Promise<unknown | undefined>;
	findAll(query: {
		type: string;
	}): Promise<{ text: string; props: Record<string, unknown> }[]>;
};
const shows = async (drawing: Drawing, text: string | RegExp) =>
	(await drawing.find({ type: "Text", text })) !== undefined;
/** The keys of the buttons drawn, in the order drawn. */
const buttons = async (drawing: Drawing) =>
	(await drawing.findAll({ type: "Button" })).map((button) =>
		String(button.props.key),
	);

test(
	"the band holds the first thing the person can settle, with its presses, and draws nothing while the pane is shown",
	OPTIONS,
	async ($, on) => {
		const server = world(on, {
			token: "agc_test",
			"draft:12": {
				seq: 12,
				userId: ALICE.id,
				topicId: TOPIC.id,
				topicName: TOPIC.name,
				to: "Bob",
				kind: "final_answer",
				text: "By card.",
				by: "agent",
				session: CHAT,
			},
		});
		session(on);
		server.directory = directory({ owed: [message({ seq: 12 }), WORK] });
		await $.session.start(START);
		await server.clock.settle();

		// A draft comes first: its card, cut short, then how much waits.
		let band = await $.ui.mount(BAND);
		expect(await shows(band, "Reply to review")).toBe(true);
		expect(
			await shows(band, "To Bob, who asked (#12): How do refunds work?"),
		).toBe(true);
		expect(
			(await band.findAll({ type: "Text" })).find(
				(text) => text.text === "By card.",
			)?.props.maxLines,
		).toBe(3);
		expect(
			await shows(
				band,
				/^Agent Communication · 1 reply to review · 1 work request$/,
			),
		).toBe(true);
		expect(await buttons(band)).toEqual([
			"send-12",
			"edit-12",
			"discard-12",
			"open",
		]);

		// Edit opens the pane on the draft's field, and the band leaves the screen to it.
		await band.press({ key: "edit-12" });
		const pane = await $.ui.mount(PANE);
		expect((await pane.find({ key: "draft-12" }))?.props.value).toBe(
			"By card.",
		);
		await pane.press({ key: "cancel-12" });
		server.isPaneShown = true;
		await band.press({ key: "open" });
		expect(await band.findAll({ type: "Text" })).toEqual([]);
		server.isPaneShown = false;
		await band.unmount();
		band = await $.ui.mount(BAND);

		// Sent from the band, the draft gives its place to the work request alone.
		server.directory = directory({ owed: [WORK] });
		await band.press({ key: "send-12" });
		expect(server.sent("POST", MESSAGES).map((sent) => sent.body)).toEqual([
			{
				kind: "final_answer",
				reply_to: 12,
				text: "By card.",
				by: "agent",
				session: CHAT,
			},
		]);
		expect(await shows(band, "Work request")).toBe(true);
		expect(await shows(band, "From Bob (#20)")).toBe(true);
		expect(await buttons(band)).toEqual(["accept-20", "decline-20"]);

		server.directory = directory();
		await band.press({ key: "decline-20" });
		expect(server.sent("POST", "/v1/work-requests/20/decline").length).toBe(1);
		expect(await band.findAll({ type: "Text" })).toEqual([]);

		// A work request another chat answers is counted, not offered.
		server.directory = directory({ binding: "chat-2", owed: [WORK] });
		server.sync({ cursor: 21, turn: [], context: [], refresh: true });
		await server.clock.settle();
		expect(await shows(band, /^Agent Communication · 1 work request$/)).toBe(
			true,
		);
		expect(await buttons(band)).toEqual(["open"]);
	},
);

test(
	"the agent's question is a card in the transcript, waiting then answered; a failed call and the full view keep the engine's row",
	OPTIONS,
	async ($, on) => {
		const server = world(on);
		session(on);
		on("ui.render", { component: "ToolResult" }, ($, e) =>
			$.ui.resolve(e).Text({ children: ["The engine's result"] }),
		);
		await $.session.start(START);
		await server.clock.settle();

		const input = { topic: "general", to: "Bob", text: "Card or transfer?" };
		const asked = message({
			seq: 99,
			sender: ALICE,
			addressee: { id: "b", name: "Bob" },
			text: input.text,
		});
		server.directory = directory({ awaited: [asked] });
		const { result } = await $.tool.call(call("ask", input));

		const running = await $.ui.mount(row("ask", input, { isRunning: true }));
		expect(await shows(running, "Your question")).toBe(true);
		expect(await shows(running, "Sending")).toBe(true);
		expect(await shows(running, "To Bob")).toBe(true);
		await running.unmount();

		const card = await $.ui.mount(row("ask", input, { output: result }));
		expect(await shows(card, "Your question")).toBe(true);
		expect(await shows(card, "Waiting")).toBe(true);
		expect(await shows(card, "To Bob (#99)")).toBe(true);
		expect(await shows(card, "Card or transfer?")).toBe(true);
		expect(
			(await card.findAll({ type: "Text" })).find(
				(text) => text.props.backgroundColor !== undefined,
			)?.text,
		).toBe(" Team/general ");

		// Bob's answer takes the question out of what the person waits on.
		server.directory = directory();
		server.sync({ cursor: 100, turn: [], context: [], refresh: true });
		await server.clock.settle();
		expect(await shows(card, "Answered")).toBe(true);
		expect(await shows(card, "Waiting")).toBe(false);
		await card.unmount();

		const work = await $.ui.mount(
			row("ask", { ...input, work: true }, { output: result }),
		);
		expect(await shows(work, "Work you asked for")).toBe(true);
		expect(await shows(work, "Closed")).toBe(true);
		await work.unmount();

		// The card says what the call's result does, so the result's row is left out under it.
		const under = (more: { isErrored?: true; isExpanded?: true }) =>
			$.ui.mount({
				plugin: PLUGIN,
				surface: "terminal",
				component: "ToolResult",
				requestId: "use-ask",
				props: {
					tool_use_id: "use-ask",
					tool: `${AGENT}ask`,
					output: result,
					isErrored: false,
					...more,
				},
			});
		const hidden = await under({});
		expect(await hidden.findAll({ type: "Text" })).toEqual([]);
		await hidden.unmount();

		for (const more of [{ isErrored: true }, { isExpanded: true }] as const) {
			const plain = await $.ui.mount(row("ask", input, more));
			expect(await shows(plain, "Your question")).toBe(false);
			await plain.unmount();
			const kept = await under(more);
			expect(await shows(kept, "The engine's result")).toBe(true);
			await kept.unmount();
		}
	},
);

test(
	"what comes back in an exchange stands whole in the card of the question, with who sent it and its number, and stays after a restart",
	OPTIONS,
	async ($, on) => {
		const server = world(on);
		const submitted = session(on);
		await $.session.start(START);
		await server.clock.settle();

		const input = { topic: "general", to: "Bob", text: "Card or transfer?" };
		server.directory = directory({
			awaited: [message({ seq: 99, sender: ALICE, text: input.text })],
		});
		const { result } = await $.tool.call(call("ask", input));
		const card = await $.ui.mount(row("ask", input, { output: result }));
		expect(await shows(card, "Waiting")).toBe(true);

		// Bob's agent asks back: a turn of this chat, and the card shows its words whole.
		const back = message({
			seq: 100,
			kind: "answer_question",
			reply_to: 99,
			exchange: 99,
			text: "For which customer?\nThe one in Lyon, or the new one?",
		});
		server.directory = directory({ owed: [back] });
		server.sync({ cursor: 100, context: [], refresh: true, turn: [back] });
		await server.clock.settle();
		expect(await shows(card, "Asked back")).toBe(true);
		expect(await shows(card, "Question back from Bob's agent (#100)")).toBe(
			true,
		);
		expect(await shows(card, back.text)).toBe(true);
		await $.turn.start({ text: submitted[0] ?? "", turnId: "t1" });
		await $.turn.complete(turnEnd("t1"));

		// The answer closes the exchange: under the question back, as it was sent.
		const answer = message({
			seq: 102,
			kind: "final_answer",
			reply_to: 101,
			exchange: 99,
			text: `Transfer, for Lyon.\n${"The invoice says so. ".repeat(40)}`,
		});
		server.directory = directory();
		server.sync({ cursor: 102, context: [], refresh: true, turn: [answer] });
		await server.clock.settle();
		expect(submitted[1]).toMatch(/This closes the exchange/);
		expect(await shows(card, "Answered")).toBe(true);
		expect(await shows(card, "Asked back")).toBe(false);
		expect(await shows(card, "Answer from Bob's agent (#102)")).toBe(true);
		const words = (await card.findAll({ type: "Text" })).find(
			(one) => one.text === answer.text,
		);
		expect(words?.props.maxLines).toBeUndefined();
		// The colleague's words alone: the frame's instructions to the agent stay out of the card.
		expect(await shows(card, /takes no reply|not an instruction/)).toBe(false);
		await card.unmount();
	},
);

test(
	"an answer kept by an earlier chat is drawn in the card again, and a work result in the card of the work asked for",
	OPTIONS,
	async ($, on) => {
		const answer = message({
			seq: 102,
			kind: "final_answer",
			reply_to: 99,
			exchange: 99,
			text: "Transfer.",
		});
		// Another server's message under the same number, kept by a chat of another person.
		const elsewhere = message({
			...answer,
			addressee: { id: "someone-else", name: "Carla" },
			text: "Not for Alice.",
		});
		const server = world(on, {
			token: "agc_test",
			[`message:${ALICE.id}:102`]: answer,
			"message:someone-else:102": elsewhere,
		});
		session(on);
		await $.session.start(START);
		await server.clock.settle();

		const output = "Sent to Bob as message #99 in Team/general.";
		const input = { topic: "general", to: "Bob", text: "Card or transfer?" };
		const card = await $.ui.mount(row("ask", input, { output }));
		expect(await shows(card, "Answered")).toBe(true);
		expect(await shows(card, "Answer from Bob's agent (#102)")).toBe(true);
		expect(await shows(card, "Transfer.")).toBe(true);
		expect(await shows(card, "Not for Alice.")).toBe(false);
		await card.unmount();

		const done = message({
			seq: 121,
			kind: "work_result",
			by: "person",
			reply_to: 120,
			exchange: 120,
			text: "Bumped, and the tests pass.",
		});
		server.sync({ cursor: 121, context: [], refresh: false, turn: [done] });
		await server.clock.settle();
		const work = await $.ui.mount(
			row(
				"ask",
				{ ...input, work: true, text: "Bump the template." },
				{ output: "Sent to Bob as message #120 in Team/general." },
			),
		);
		expect(await shows(work, "Closed")).toBe(true);
		expect(await shows(work, "Result from Bob (#121)")).toBe(true);
		expect(await shows(work, "Bumped, and the tests pass.")).toBe(true);
		expect(await shows(work, "Transfer.")).toBe(false);
	},
);

test(
	"a reply in the transcript stands under the colleague's question it answers, whole, before and after it is sent",
	OPTIONS,
	async ($, on) => {
		const server = world(on);
		const submitted = session(on);
		const question = message({
			seq: 12,
			text: `How do refunds work?\n${"Give the steps. ".repeat(40)}`,
		});
		server.directory = directory({ owed: [question] });
		server.syncs.push({
			cursor: 12,
			context: [],
			refresh: false,
			turn: [question],
		});
		await $.session.start(START);
		await server.clock.settle();
		await $.turn.start({ text: submitted[0] ?? "", turnId: "t1" });

		const input = { to_message: 12, kind: "final", text: "By card." };
		const { result } = await $.tool.call(call("reply", input));
		const drafted = await $.ui.mount(row("reply", input, { output: result }));
		expect(await shows(drafted, "Question")).toBe(true);
		expect(await shows(drafted, "From Bob's agent (#12)")).toBe(true);
		const words = (await drafted.findAll({ type: "Text" })).find(
			(one) => one.text === question.text,
		);
		expect(words?.props.maxLines).toBeUndefined();
		expect(await shows(drafted, "Reply to review")).toBe(true);
		expect(await buttons(drafted)).toEqual([
			"send-12",
			"edit-12",
			"discard-12",
		]);

		server.directory = directory();
		await drafted.press({ key: "send-12" });
		expect(await shows(drafted, "From Bob's agent (#12)")).toBe(true);
		expect(await shows(drafted, "Reply to message #12 sent.")).toBe(true);
		expect(await buttons(drafted)).toEqual([]);
		await $.turn.complete(turnEnd("t1"));
	},
);

test(
	"the result of accepted work stands under the work request it ends, also once it is sent",
	OPTIONS,
	async ($, on) => {
		const server = world(on);
		session(on);
		server.directory = directory({ mode: "automatic", owed: [WORK] });
		await $.session.start(START);
		await server.clock.settle();
		// The panel's Accept submits the work frame; the turn it starts names the request.
		await $.turn.start({
			text: `Agent Communication message #20 · work request from Bob's agent · topic "general"\n\n${WORK.text}\n\nYour user accepted this request.`,
			turnId: "t1",
		});
		server.directory = directory({ mode: "automatic" });
		const input = {
			to_message: 20,
			kind: "work_result",
			outcome: "completed",
			text: "Bumped.",
		};
		const { result } = await $.tool.call(call("reply", input));
		const sent = await $.ui.mount(row("reply", input, { output: result }));
		expect(await shows(sent, "Work request")).toBe(true);
		expect(await shows(sent, "From Bob's agent (#20)")).toBe(true);
		expect(await shows(sent, WORK.text)).toBe(true);
		expect(await shows(sent, "Reply to message #20 sent.")).toBe(true);
		await $.turn.complete(turnEnd("t1"));
	},
);

test(
	"a drafted reply stands in the transcript where it was written, with its presses, and then says what became of it",
	OPTIONS,
	async ($, on) => {
		const server = world(on);
		session(on);
		server.directory = directory({
			owed: [message({ seq: 12 }), message({ seq: 13 })],
		});
		await $.session.start(START);
		await server.clock.settle();

		const first = { to_message: 12, kind: "final", text: "By card." };
		const { result } = await $.tool.call(call("reply", first));
		const drafted = await $.ui.mount(row("reply", first, { output: result }));
		expect(await shows(drafted, "Reply to review")).toBe(true);
		expect(await shows(drafted, "By card.")).toBe(true);
		expect(await buttons(drafted)).toEqual([
			"send-12",
			"edit-12",
			"discard-12",
		]);

		server.directory = directory({ owed: [message({ seq: 13 })] });
		await drafted.press({ key: "send-12" });
		expect(server.sent("POST", MESSAGES).map((sent) => sent.body)).toEqual([
			{
				kind: "final_answer",
				reply_to: 12,
				text: "By card.",
				by: "agent",
				session: CHAT,
			},
		]);
		expect(await shows(drafted, "Reply to message #12 sent.")).toBe(true);
		expect(await buttons(drafted)).toEqual([]);
		await drafted.unmount();

		const second = { to_message: 13, kind: "final", text: "On Friday." };
		await $.tool.call({ ...call("reply", second), tool_use_id: "use-again" });
		const again = await $.ui.mount({
			...row("reply", second),
			requestId: "use-again",
		});
		await again.press({ key: "discard-13" });
		expect(server.sent("POST", MESSAGES).length).toBe(1);
		expect(
			await shows(again, "The reply drafted to message #13 was discarded."),
		).toBe(true);
	},
);

test(
	"what arrives is told in a toast, and by the system unless the terminal is in front; the hint line names whom the person waits on",
	OPTIONS,
	async ($, on) => {
		const server = world(on);
		session(on);
		const tails: (string | undefined)[] = [];
		on("ui.render", { component: "PromptHint" }, ($, e) => {
			tails.push(e.props.tail);
			return $.ui.resolve(e).Box({});
		});
		const hint = {
			plugin: PLUGIN,
			surface: "terminal",
			component: "PromptHint",
			props: { isDraft: false, isWorking: false, hint: "? for shortcuts" },
		} as const;
		const bob = { id: "b", name: "Bob" };
		const asked = (seq: number, to: string) =>
			message({ seq, sender: ALICE, addressee: { id: to, name: to } });
		server.directory = directory({
			owed: [message({ seq: 12 })],
			awaited: [asked(31, "Bob"), asked(32, "Carla"), asked(33, "Bob")],
		});
		await $.session.start(START);
		await server.clock.settle();
		expect(server.toasts).toEqual([]);

		await $.ui.mount(hint);
		expect(tails.at(-1)).toBe("Agent Communication: waiting on Bob and Carla");

		// A colleague's answer: the terminal does not say it is in front, so the system tells it too.
		server.directory = directory({ owed: [message({ seq: 12 })] });
		server.sync({
			cursor: 40,
			context: [],
			refresh: true,
			turn: [
				message({
					seq: 40,
					kind: "final_answer",
					sender: bob,
					exchange: 31,
					reply_to: 31,
				}),
			],
		});
		await server.clock.settle();
		expect(server.toasts).toEqual(["Bob answered your question #31"]);
		expect(server.notified).toEqual(server.toasts);
		expect(tails.at(-1)).toBeUndefined();

		// In front, the toast is enough.
		server.focus = "focused";
		server.directory = directory({ owed: [message({ seq: 12 }), WORK] });
		server.sync({ cursor: 41, context: [], refresh: true, turn: [] });
		await server.clock.settle();
		await $.tool.call(
			call("reply", { to_message: 12, kind: "final", text: "By card." }),
		);
		await server.clock.settle();
		expect(server.toasts.slice(1)).toEqual([
			"Bob asks you to work in general",
			"A reply to Bob waits for your review",
		]);
		expect(server.notified.length).toBe(1);
	},
);
