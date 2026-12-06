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

/** Beneath the mod: a session that starts, a pane that opens, and the prompts the mod submits. */
function session(on: On) {
	const submitted: string[] = [];
	on("session.start", (_$, e) => ({ cwd: e.cwd }));
	on("tool.register", (_$, e) => ({ value: { tool: `${AGENT}${e.name}` } }));
	on("command.register", (_$, e) => ({ value: { command: e.name } }));
	on("ui.open", () => ({ value: { isPlaced: true } }));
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
