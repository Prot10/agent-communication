import type { DirectoryResponse } from "@agentlane/protocol";
import type { On } from "claude-code";
import { expect, test } from "claude-code/testing";
import {
	ALICE,
	CHAT,
	DESIGN,
	DEVICE,
	directory,
	message,
	OPTIONS,
	ROOT,
	SERVER,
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
const BAND = {
	plugin: PLUGIN,
	surface: "terminal",
	component: "AbovePrompt",
	props: {
		hasSurvey: false,
		isCollapsed: false,
		isWorking: false,
		maxRows: 3,
		...SITE,
	},
} as const;
const MESSAGES = `/v1/topics/${TOPIC.id}/messages`;
const DOWN = {
	status: 503,
	body: { error: "unavailable", message: "The server is restarting." },
};

/** `/agentlane`, as the person types it: it opens the panel, which reads the server again. */
const REOPEN = {
	command: "agentlane",
	args: "",
	origin: { kind: "composer" },
	presentation: { isFullscreen: false, columns: 80 },
} as const;

const draft = (seq: number, text: string) => ({
	seq,
	userId: ALICE.id,
	topicId: TOPIC.id,
	topicName: TOPIC.name,
	to: "Bob",
	kind: "final_answer",
	text,
	by: "agent",
	session: CHAT,
});

/** Beneath the mod: a session that starts, a pane that opens, and the prompts the mod submits. */
function session(on: On) {
	const submitted: string[] = [];
	on("session.start", (_$, e) => ({ cwd: e.cwd }));
	on("tool.register", (_$, e) => ({ value: { tool: e.name } }));
	on("command.register", (_$, e) => ({ value: { command: e.name } }));
	on("ui.open", () => ({ value: { isPlaced: true } }));
	on("prompt.submit", (_$, e) => {
		submitted.push(e.text);
		return { text: e.text };
	});
	return submitted;
}

type Shown = { text: string; props: Record<string, unknown> };
type Drawing = {
	find(query: {
		type: string;
		text: string | RegExp;
	}): Promise<Shown | undefined>;
	findAll(query: { type: string }): Promise<Shown[]>;
};
/** The Text that shows the words: a Box shows its children's too. */
const said = (drawing: Drawing, text: string | RegExp) =>
	drawing.find({ type: "Text", text });
const shows = async (drawing: Drawing, text: string | RegExp) =>
	(await said(drawing, text)) !== undefined;
/** The texts drawn with a prop, in the order drawn. */
const texts = async (drawing: Drawing, prop: string, value?: unknown) =>
	(await drawing.findAll({ type: "Text" })).filter((text) =>
		value === undefined
			? text.props[prop] !== undefined
			: text.props[prop] === value,
	);
/** What each card of the open tab is, in the order drawn. */
const kinds = async (drawing: Drawing) =>
	(await texts(drawing, "weight", "semibold")).map((text) => text.text);
/** The names on the tabs, in the order drawn. */
const tabs = async (drawing: Drawing) =>
	(await drawing.findAll({ type: "Button" }))
		.filter((button) => String(button.props.key).startsWith("tab-"))
		.map((button) => button.text);
/** The topics' pills on the terminal, each with the colour it is filled with. */
const pills = async (drawing: Drawing) =>
	(await texts(drawing, "backgroundColor")).map(
		(pill) => [pill.text.trim(), pill.props.backgroundColor] as const,
	);

const id = (n: number) =>
	`00000000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const person = (n: number, name: string) => ({ id: id(n), name });
const [GIULIO, MARCO, BEA, SARA, LUCA] = [
	person(2, "Giulio"),
	person(3, "Marco"),
	person(4, "Bea"),
	person(5, "Sara"),
	person(6, "Luca"),
] as const;
const [REFUNDS, RELEASES, INFRA, ON_CALL, ICONS, BRAND] = [
	person(11, "refunds"),
	person(12, "releases"),
	person(13, "infra"),
	person(14, "on-call"),
	person(15, "icons"),
	person(16, "brand"),
] as const;

/**
 * The demo: three spaces and six topics, this chat bound to two of them; a
 * draft for Marco, a work request from Giulio, a question from Sara in a
 * topic no chat answers, accepted work, two things awaited and a task held.
 */
function demo(): DirectoryResponse {
	const member = (
		one: { id: string; name: string },
		mode: "review" | "automatic" | "off" = "review",
	) => ({ ...one, card: "", mode, can_request_work: true });
	const space = (
		n: number,
		name: string,
		topics: DirectoryResponse["spaces"][number]["topics"],
	) => ({ id: id(n), name, my_role: "owner" as const, members: [], topics });
	return {
		me: ALICE,
		owed: [
			message({ seq: 12, topic: REFUNDS, sender: MARCO }),
			message({
				seq: 20,
				topic: INFRA,
				sender: GIULIO,
				kind: "work_request",
				work_state: "submitted",
				text: "Rotate the staging key.",
			}),
			message({
				seq: 21,
				topic: INFRA,
				sender: LUCA,
				kind: "work_request",
				work_state: "working",
				text: "Add the missing index.",
			}),
			message({
				seq: 24,
				topic: ICONS,
				sender: SARA,
				text: "Outline or filled icons?",
			}),
		],
		awaited: [
			message({ seq: 31, topic: REFUNDS, sender: ALICE, addressee: BEA }),
			message({
				seq: 33,
				topic: INFRA,
				sender: ALICE,
				addressee: LUCA,
				kind: "work_request",
				work_state: "submitted",
			}),
		],
		tasks: [
			{
				id: 4,
				topic: REFUNDS,
				title: "Write the migration note",
				body: "",
				status: "claimed",
				created_by: MARCO,
				claimed_by: ALICE,
				lease_until: "2026-12-06T10:30:00.000Z",
				created_at: "2026-12-06T10:00:00.000Z",
				closed_at: null,
				closed_by: null,
			},
		],
		spaces: [
			space(21, "Payments", [
				{
					...REFUNDS,
					description: "Refunds and invoices.",
					my_binding: CHAT,
					members: [member(ALICE), member(MARCO), member(BEA)],
				},
				{
					...RELEASES,
					description: "",
					my_binding: "another-chat",
					members: [member(ALICE, "automatic"), member(GIULIO)],
				},
			]),
			space(22, "Platform", [
				{
					...INFRA,
					description: "",
					my_binding: CHAT,
					members: [member(ALICE), member(GIULIO), member(LUCA)],
				},
				{
					...ON_CALL,
					description: "",
					my_binding: null,
					members: [member(ALICE, "off"), member(LUCA)],
				},
			]),
			space(23, "Design", [
				{
					...ICONS,
					description: "",
					my_binding: null,
					members: [member(ALICE), member(SARA)],
				},
				{
					...BRAND,
					description: "",
					my_binding: null,
					members: [member(SARA), member(BEA)],
				},
			]),
		],
	};
}

test(
	"the pane is five tabs, and each thing in a tab is a card under its topic's colour",
	OPTIONS,
	async ($, on) => {
		const server = world(on, {
			token: "agl_test",
			"draft:12": {
				...draft(12, "Pro rata."),
				topicId: REFUNDS.id,
				to: "Marco",
			},
		});
		session(on);
		server.directory = demo();
		await $.session.start(START);
		await server.clock.settle();

		const pane = await $.ui.mount(PANE);
		expect(await tabs(pane)).toEqual([
			"Inbox 3",
			"Waiting 2",
			"Topics",
			"Tasks 2",
			"Account",
		]);
		expect(await kinds(pane)).toEqual([
			"Reply to review",
			"Work request",
			"Question",
		]);
		expect(
			await shows(pane, "To Marco, who asked (#12): How do refunds work?"),
		).toBe(true);
		expect(await shows(pane, "From Giulio (#20)")).toBe(true);
		expect(
			await shows(
				pane,
				"No chat of yours answers in this topic. Bind one in Topics.",
			),
		).toBe(true);
		const inbox = await pills(pane);
		expect(inbox.map(([topic]) => topic)).toEqual([
			"Payments/refunds",
			"Platform/infra",
			"Design/icons",
		]);

		await pane.press({ key: "tab-waiting" });
		expect(await kinds(pane)).toEqual(["Your question", "Work you asked for"]);
		expect(await shows(pane, "To Bea (#31)")).toBe(true);
		expect((await said(pane, "submitted"))?.props.color).toBe("inactive");
		// A topic keeps its colour from tab to tab.
		expect(await pills(pane)).toEqual(inbox.slice(0, 2));

		await pane.press({ key: "tab-tasks" });
		expect(await kinds(pane)).toEqual(["Work you accepted", "Task #4"]);
		expect(await shows(pane, "From Luca (#21)")).toBe(true);
		expect(await shows(pane, "yours until 10:30 UTC")).toBe(true);

		// The topics under their spaces, this chat's first in each, and six topics in six colours.
		await pane.press({ key: "tab-topics" });
		const topics = await pills(pane);
		expect(topics.map(([topic]) => topic)).toEqual([
			"Payments/refunds",
			"Payments/releases",
			"Platform/infra",
			"Platform/on-call",
			"Design/icons",
			"Design/brand",
		]);
		expect(new Set(topics.map(([, color]) => color)).size).toBe(6);
		expect(
			(await texts(pane, "color"))
				.filter((text) => text.props.backgroundColor === undefined)
				.map((text) => text.text),
		).toEqual([
			"Your role: owner",
			"This chat answers",
			"Another chat answers",
			"Automatic",
			"Your role: owner",
			"This chat answers",
			"No chat answers",
			"Off",
			"Your role: owner",
			"No chat answers",
			"Not a member",
		]);
		expect((await said(pane, "Automatic"))?.props.color).toBe("warning");

		await pane.press({ key: "tab-account" });
		expect(await shows(pane, `${ALICE.email} on ${SERVER}`)).toBe(true);
		await pane.press({ key: "machines" });
		expect(await shows(pane, "alices-mac, this machine, last seen never")).toBe(
			true,
		);

		// The band opens the pane on what waits.
		const band = await $.ui.mount(BAND);
		await band.press({ key: "open" });
		expect(await kinds(pane)).toEqual([
			"Reply to review",
			"Work request",
			"Question",
		]);

		// The small seat of the desktop app: the state, and nothing to press.
		const widget = await $.ui.mount({
			...PANE,
			surface: "desktop",
			props: { ...PANE.props, placement: "widget" },
		});
		expect((await texts(widget, "size", "title")).map((t) => t.text)).toEqual([
			"1 reply to review, 1 work request, 1 question owed",
		]);
		expect(await shows(widget, "You wait on 2 replies.")).toBe(true);
		expect(await widget.findAll({ type: "Button" })).toEqual([]);
		await widget.unmount();

		// The desktop app frames each card in its topic's colour, fills the
		// pills and the open tab; the terminal draws no frame, since a field in
		// a frame cuts there what is typed into it.
		const desktop = await $.ui.mount({ ...PANE, surface: "desktop" });
		expect(await kinds(desktop)).toEqual(await kinds(pane));
		const boxes = await desktop.findAll({ type: "Box" });
		const frames = boxes.filter((box) => box.props.flexDirection === "column");
		expect(frames.map((box) => box.props.borderColor).filter(Boolean)).toEqual(
			inbox.map(([, color]) => color),
		);
		expect(
			boxes
				.filter(
					(box) =>
						box.props.backgroundColor !== undefined &&
						box.props.backgroundColor === box.props.borderColor,
				)
				.map((box) => [box.text, box.props.backgroundColor]),
		).toEqual(inbox);
		expect(
			(await desktop.findAll({ type: "Button" }))
				.filter((button) => button.props.plain !== true)
				.map((button) => button.text)
				.slice(0, 2),
		).toEqual(["Send", "Edit"]);
		expect(
			(await pane.findAll({ type: "Box" })).filter(
				(box) => box.props.borderStyle,
			),
		).toEqual([]);
	},
);

test(
	"in a docked pane of 39 columns the tabs break where their names do, whichever is open, and a control stays beside what it acts on",
	OPTIONS,
	async ($, on) => {
		const server = world(on);
		session(on);
		server.directory = demo();
		await $.session.start(START);
		await server.clock.settle();
		const pane = await $.ui.mount({
			...PANE,
			props: { ...PANE.props, bodyColumns: 39 },
		});
		/** The tabs a row at a time, and the one shown. */
		const strip = async (drawing: Drawing) => {
			const names = await tabs(drawing);
			const rows = (await drawing.findAll({ type: "Box" }))
				.filter(
					(box) =>
						box.props.flexDirection === "row" &&
						box.props.columnGap === 1 &&
						names.some((name) => box.text.startsWith(name)),
				)
				.map((box) => names.filter((name) => box.text.includes(name)));
			const open = (await texts(drawing, "underline", true)).map((t) => t.text);
			return { rows, open };
		};
		// "Inbox 3 Waiting 2 Topics Tasks 2 Account" is 40 cells: Account
		// goes to a second row, and stays there whichever tab is open.
		const rows = [["Inbox 3", "Waiting 2", "Topics", "Tasks 2"], ["Account"]];
		for (const [key, name] of [
			["tab-inbox", "Inbox 3"],
			["tab-waiting", "Waiting 2"],
			["tab-topics", "Topics"],
			["tab-tasks", "Tasks 2"],
			["tab-account", "Account"],
		] as const) {
			await pane.press({ key });
			expect(await strip(pane)).toEqual({ rows, open: [name] });
			// Every tab is a bare label, so the open one is no wider.
			const buttons = (await pane.findAll({ type: "Button" })).filter(
				(button) => String(button.props.key).startsWith("tab-"),
			);
			expect(buttons.every((button) => button.props.plain === true)).toBe(true);
			expect(
				buttons
					.filter((button) => button.props.dimColor !== true)
					.map((button) => button.text),
			).toEqual([name]);
		}

		// The mode is a select of short names, said in full under it.
		await pane.press({ key: "tab-topics" });
		const [mode] = await pane.findAll({ type: "Select" });
		expect(
			((mode?.props.options ?? []) as { label: string }[]).map(
				(one) => one.label,
			),
		).toEqual(["Review", "Automatic", "Off"]);
		expect(await shows(pane, "Review: you send each reply.")).toBe(true);
		expect(await shows(pane, "Automatic: replies are sent at once.")).toBe(
			true,
		);

		// Revoke stays on the line of the machine it revokes.
		const phone = {
			...DEVICE,
			id: id(209),
			name: "alices-phone",
			is_current: false,
		};
		server.answer = ({ path }) =>
			path === "/v1/me"
				? { status: 200, body: { person: ALICE, devices: [DEVICE, phone] } }
				: undefined;
		await pane.press({ key: "tab-account" });
		await pane.press({ key: "machines" });
		const lines = (await pane.findAll({ type: "Box" })).filter(
			(box) => box.props.flexWrap === "nowrap",
		);
		expect(lines.map((box) => box.text.includes("Revoke"))).toEqual([
			false,
			true,
		]);
		expect(lines[1]?.text.startsWith("alices-phone, last seen never")).toBe(
			true,
		);

		// Wide enough, one row.
		await pane.unmount();
		const wide = await $.ui.mount({
			...PANE,
			props: { ...PANE.props, bodyColumns: 40 },
		});
		expect((await strip(wide)).rows).toEqual([
			["Inbox 3", "Waiting 2", "Topics", "Tasks 2", "Account"],
		]);
		await wide.unmount();

		// The desktop underlines the open tab instead of filling it.
		const desktop = await $.ui.mount({ ...PANE, surface: "desktop" });
		await desktop.press({ key: "tab-topics" });
		expect(
			(await texts(desktop, "underline", true)).map((t) => t.text),
		).toEqual(["Topics"]);
		expect(
			(await desktop.findAll({ type: "Button" }))
				.filter((button) => String(button.props.key).startsWith("tab-"))
				.every((button) => button.props.plain === true),
		).toBe(true);
	},
);

test(
	"in a narrow pane the Inbox says what it holds first, and long words fold under More; a draft never folds",
	OPTIONS,
	async ($, on) => {
		const long = (what: string) =>
			`${what} ${"and the logs of the second machine stop at three ".repeat(4)}`.trim();
		const server = world(on, {
			token: "agl_test",
			"draft:12": draft(12, long("Pro rata, as the contract says,")),
		});
		session(on);
		server.directory = directory({
			owed: [
				message({ seq: 12 }),
				message({ seq: 13, text: long("Did the migration run?") }),
			],
			awaited: [
				message({
					seq: 31,
					sender: ALICE,
					addressee: GIULIO,
					text: long("Which database is it?"),
				}),
			],
		});
		await $.session.start(START);
		await server.clock.settle();
		const pane = await $.ui.mount({
			...PANE,
			props: { ...PANE.props, bodyColumns: 39 },
		});
		const fold = async (drawing: Drawing, seq: number) =>
			(await drawing.findAll({ type: "Button" })).find(
				(button) => button.props.key === `fold-${seq}`,
			)?.text;

		expect(await shows(pane, /^1 reply to review · 1 question owed$/)).toBe(
			true,
		);
		// The open tab's cards are the one part that scrolls; the strip stays.
		const scrolling = (await pane.findAll({ type: "Box" })).filter(
			(box) => box.props.overflowY === "scroll",
		);
		expect(scrolling.length).toBe(1);
		expect(scrolling[0]?.text.startsWith("1 reply to review")).toBe(true);
		expect(scrolling[0]?.text.includes("Waiting")).toBe(false);
		// The draft is whole: what is sent is what the card shows.
		expect(
			(await said(pane, long("Pro rata, as the contract says,")))?.props
				.maxLines,
		).toBeUndefined();
		expect(await fold(pane, 12)).toBeUndefined();
		// The question takes four rows, then More.
		const question = long("Did the migration run?");
		expect((await said(pane, question))?.props.maxLines).toBe(4);
		expect(await fold(pane, 13)).toBe("More");
		await pane.press({ key: "fold-13" });
		expect((await said(pane, question))?.props.maxLines).toBeUndefined();
		expect(await fold(pane, 13)).toBe("Less");
		await pane.press({ key: "fold-13" });
		expect((await said(pane, question))?.props.maxLines).toBe(4);

		await pane.press({ key: "tab-waiting" });
		expect(await fold(pane, 31)).toBe("More");

		// Wide enough for the words, nothing folds; one thing, no summary.
		await pane.unmount();
		server.directory = directory({ owed: [message({ seq: 13 })] });
		await $.command.run(REOPEN);
		await server.clock.settle();
		const wide = await $.ui.mount(PANE);
		await wide.press({ key: "tab-inbox" });
		await wide.press({ key: "discard-12" });
		await server.clock.settle();
		expect(await tabs(wide)).toContain("Inbox 1");
		expect(await fold(wide, 13)).toBeUndefined();
		expect(await shows(wide, /question owed/)).toBe(false);
	},
);

test(
	"a drafted reply leaves only when the person sends it, as they edited it, or is discarded",
	OPTIONS,
	async ($, on) => {
		const server = world(on, {
			token: "agl_test",
			"draft:12": draft(12, "By card."),
			"draft:13": draft(13, "On Friday."),
		});
		session(on);
		server.directory = directory({
			owed: [
				message({ seq: 12 }),
				message({ seq: 13, text: "When is the release?" }),
			],
		});
		await $.session.start(START);
		await server.clock.settle();

		const band = await $.ui.mount(BAND);
		expect(await shows(band, /^AgentLane · 2 replies to review$/)).toBe(true);
		const pane = await $.ui.mount(PANE);
		expect(await tabs(pane)).toContain("Inbox 2");
		expect(
			await shows(pane, "To Bob, who asked (#12): How do refunds work?"),
		).toBe(true);
		expect(await shows(pane, "By card.")).toBe(true);
		expect(await pane.findAll({ type: "Input" })).toEqual([]);

		// Edit opens the draft's field; Save keeps what was typed, sent or not by Enter.
		await pane.press({ key: "edit-12" });
		expect((await pane.find({ key: "draft-12" }))?.props.value).toBe(
			"By card.",
		);
		await pane.input({
			key: "draft-12",
			text: "By card only.",
			kind: "change",
		});
		await pane.press({ key: "save-12" });
		expect(await pane.findAll({ type: "Input" })).toEqual([]);
		expect(await shows(pane, "By card only.")).toBe(true);
		expect(await shows(pane, "Edited by you")).toBe(true);

		await pane.press({ key: "edit-13" });
		await pane.input({ key: "draft-13", text: "On Friday, at noon." });
		expect(await shows(pane, "On Friday, at noon.")).toBe(true);

		// Cancel leaves the draft as it was.
		await pane.press({ key: "edit-13" });
		await pane.input({ key: "draft-13", text: "Never.", kind: "change" });
		await pane.press({ key: "cancel-13" });
		expect(await shows(pane, "On Friday, at noon.")).toBe(true);
		expect(server.sent("POST", MESSAGES)).toEqual([]);

		server.directory = directory({ owed: [message({ seq: 13 })] });
		await pane.press({ key: "send-12" });
		expect(server.sent("POST", MESSAGES).map((call) => call.body)).toEqual([
			{
				kind: "final_answer",
				reply_to: 12,
				text: "By card only.",
				by: "person",
				session: CHAT,
			},
		]);
		expect(await pane.find({ key: "send-12" })).toBeUndefined();

		await pane.press({ key: "discard-13" });
		expect(server.sent("POST", MESSAGES).length).toBe(1);
		expect(await kinds(pane)).toEqual(["Question"]);
		expect(await shows(pane, "From Bob (#13)")).toBe(true);
		expect(
			await shows(pane, "No reply is drafted yet. Ask your agent to answer."),
		).toBe(true);
		expect(await shows(band, /^AgentLane · 1 question owed$/)).toBe(true);
	},
);

test(
	"requested work starts only when the person accepts it, in the chat bound to the topic",
	OPTIONS,
	async ($, on) => {
		const server = world(on);
		const submitted = session(on);
		const request = message({
			seq: 20,
			kind: "work_request",
			work_state: "submitted",
			text: "Rotate the key.",
		});
		server.directory = directory({ owed: [request] });
		await $.session.start(START);
		await server.clock.settle();

		const pane = await $.ui.mount(PANE);
		expect(await kinds(pane)).toEqual(["Work request"]);
		expect(await shows(pane, "From Bob (#20)")).toBe(true);
		expect(await shows(pane, "Rotate the key.")).toBe(true);
		expect(
			await shows(
				pane,
				"If you accept, your agent does it in this chat, under this chat's permissions.",
			),
		).toBe(true);
		expect(submitted).toEqual([]);

		await pane.press({ key: "decline-20" });
		expect(
			server.sent("POST", "/v1/work-requests").map((call) => call.path),
		).toEqual(["/v1/work-requests/20/decline"]);
		expect(submitted).toEqual([]);

		await pane.press({ key: "accept-20" });
		expect(server.sent("POST", "/v1/work-requests").at(-1)?.path).toBe(
			"/v1/work-requests/20/accept",
		);
		expect(submitted.length).toBe(1);
		expect(submitted[0]).toMatch(
			/^AgentLane message #20 · work request from Bob's agent/,
		);

		// Bound to another chat of this person, or to none: shown, not started from here.
		const elsewhere = [
			["another-chat", "Accept it in the chat you bound to this topic."],
			[
				null,
				"No chat of yours answers in this topic. Bind one in Topics to accept it.",
			],
		] as const;
		for (const [binding, hint] of elsewhere) {
			server.directory = directory({ owed: [request], binding });
			await $.command.run(REOPEN);
			await server.clock.settle();
			expect(await pane.find({ key: "accept-20" })).toBeUndefined();
			expect(await shows(pane, hint)).toBe(true);
		}
	},
);

test(
	"the Topics tab says what this chat exposes and to whom; its mode and its binding are the person's presses",
	OPTIONS,
	async ($, on) => {
		const server = world(on);
		session(on);
		const asked: string[] = [];
		on("tool.call", { tool: "AskUserQuestion" }, (_$, e) => {
			const [{ question }] = e.questions as [{ question: string }];
			asked.push(question);
			return { result: { answers: { [question]: "Bind" } } };
		});
		await $.session.start(START);
		await server.clock.settle();
		const pane = await $.ui.mount(PANE);
		expect(await shows(pane, "Nothing waits on you.")).toBe(true);

		await pane.press({ key: "tab-topics" });
		const exposed = `The agents of Bob can ask this chat questions. It answers from this conversation and from the files of ${ROOT}, which it reads but does not change.`;
		expect((await pills(pane)).map(([topic]) => topic)).toEqual([
			"Team/general",
		]);
		expect((await said(pane, "This chat answers"))?.props.color).toBe(
			"permission",
		);
		expect(await shows(pane, exposed)).toBe(true);
		expect(await shows(pane, "Automatic")).toBe(false);

		server.directory = directory({ mode: "automatic" });
		await pane.select({ key: `mode-${TOPIC.id}`, value: "automatic" });
		expect(server.sent("PUT", `/v1/topics/${TOPIC.id}/me`)[0]?.body).toEqual({
			mode: "automatic",
		});
		expect((await said(pane, "Automatic"))?.props.color).toBe("warning");

		server.directory = directory({ binding: null });
		await pane.press({ key: `unbind-${TOPIC.id}` });
		expect(server.sent("DELETE", `/v1/topics/${TOPIC.id}/binding`).length).toBe(
			1,
		);
		expect(await shows(pane, "No chat answers")).toBe(true);
		expect(await shows(pane, "Members: Alice (you) and Bob.")).toBe(true);
		expect(await shows(pane, exposed)).toBe(false);

		// Binding from the pane asks with the sentence the pane then shows.
		server.directory = directory();
		await pane.press({ key: `bind-${TOPIC.id}` });
		expect(asked.length).toBe(1);
		expect(asked[0]?.startsWith(exposed)).toBe(true);
		expect(
			server.sent("PUT", `/v1/topics/${TOPIC.id}/binding`)[0]?.body,
		).toEqual({ session: CHAT });
		expect(await shows(pane, exposed)).toBe(true);

		// With nothing in them the tabs say what to do next.
		server.directory = { ...directory(), spaces: [] };
		await $.command.run(REOPEN);
		await server.clock.settle();
		expect(
			await shows(
				pane,
				"You are in no space yet. Ask your agent to create a space and a topic.",
			),
		).toBe(true);
		await pane.press({ key: "tab-waiting" });
		expect(await shows(pane, "You wait on no one.")).toBe(true);
		await pane.press({ key: "tab-tasks" });
		expect(
			await shows(pane, "Your agent holds no task and no accepted work."),
		).toBe(true);
	},
);

test(
	"a machine is linked by a code the person types or copies with a press, and unlinked by a press",
	OPTIONS,
	async ($, on) => {
		const server = world(on, {});
		session(on);
		on("process.run", () => ({
			value: {
				exitCode: 0,
				stdout: "alices-mac\n",
				stderr: "",
				isStdoutTruncated: false,
				isStderrTruncated: false,
			},
		}));
		let isApproved = false;
		let isCopied = true;
		const copies: { text: string; surface?: string }[] = [];
		on("ui.copy", (_$, e) => {
			copies.push({ text: e.text, surface: e.surface });
			return {
				value: isCopied
					? { isCopied: true }
					: { isCopied: false, reason: "no-clipboard" },
			};
		});
		server.answer = ({ path }) => {
			if (path === "/v1/device/start")
				return {
					status: 200,
					body: {
						device_code: "dc",
						user_code: "BCDF-GHJK",
						verification_uri: `${SERVER}/link`,
						expires_in: 600,
						interval: 5,
					},
				};
			if (path === "/v1/device/token")
				return isApproved
					? { status: 200, body: { token: "agl_new" } }
					: {
							status: 400,
							body: {
								error: "authorization_pending",
								message: "Not approved yet.",
							},
						};
			return undefined;
		};
		await $.session.start(START);
		await server.clock.settle();
		expect(server.calls).toEqual([]);

		const band = await $.ui.mount(BAND);
		const pane = await $.ui.mount(PANE);
		expect(await shows(band, /^AgentLane · this machine is not linked$/)).toBe(
			true,
		);
		expect(await shows(pane, "Not linked yet")).toBe(true);
		expect(await tabs(pane)).toEqual([]);

		// The press returns before the approval: the clock has not moved.
		await pane.press({ key: "link" });
		expect(server.sent("POST", "/v1/device/token")).toEqual([]);
		await server.clock.settle();
		expect(server.sent("POST", "/v1/device/start")[0]?.body).toEqual({
			device_name: "alices-mac",
		});
		expect(
			await shows(
				band,
				new RegExp(`^AgentLane · type the code BCDF-GHJK at ${SERVER}/link$`),
			),
		).toBe(true);
		expect((await band.find({ type: "Link" }))?.props.href).toBe(
			`${SERVER}/link`,
		);
		expect((await texts(pane, "size", "title")).map((t) => t.text)).toEqual([
			"Link this machine",
			"BCDF-GHJK",
		]);
		// The wait stands under the title, then the three steps in order.
		expect((await pane.find({ type: "Progress" }))?.props.label).toBe(
			"Waiting for you to finish on the page",
		);
		expect(
			(await texts(pane, "weight", "semibold"))
				.map((t) => t.text)
				.filter((text) => text !== "Link this machine"),
		).toEqual([
			"Open the link page",
			"Type this code there, with your email address",
			"Type the sign-in code mailed to you",
		]);
		expect((await texts(pane, "weight", "bold")).map((t) => t.text)).toEqual([
			"1. ",
			"2. ",
			"BCDF-GHJK",
			"3. ",
		]);
		expect((await pane.find({ type: "Link" }))?.props.href).toBe(
			`${SERVER}/link`,
		);
		expect(await shows(pane, "The code holds for 10 minutes.")).toBe(true);

		await pane.press({ key: "copy-address" });
		expect(copies).toEqual([{ text: `${SERVER}/link`, surface: "terminal" }]);
		expect(server.toasts.at(-1)).toBe("Address copied");
		await pane.press({ key: "copy-code" });
		expect(copies.at(-1)).toEqual({ text: "BCDF-GHJK", surface: "terminal" });
		expect(server.toasts.at(-1)).toBe("Code copied");
		isCopied = false;
		await pane.press({ key: "copy-code" });
		expect(server.toasts.at(-1)).toBe(
			"Could not copy the code (no-clipboard): type it by hand.",
		);

		await server.clock.advance(5000);
		expect(server.sent("GET", "/v1/directory")).toEqual([]);
		isApproved = true;
		await server.clock.advance(5000);
		await server.clock.settle();
		expect(server.sent("GET", "/v1/directory")[0]?.token).toBe("agl_new");
		expect(await shows(pane, "Nothing waits on you.")).toBe(true);
		expect(server.toasts.at(-1)).toBe("This machine is linked.");

		await pane.press({ key: "tab-account" });
		await pane.press({ key: "unlink" });
		expect(
			server.sent("DELETE", "/v1/devices/").map((call) => call.path),
		).toEqual([`/v1/devices/${DEVICE.id}`]);
		expect(await pane.find({ key: "link" })).toBeDefined();
	},
);

test(
	"a second Link press while a flow runs starts none, and a failure of the flow reaches the pane",
	OPTIONS,
	async ($, on) => {
		const server = world(on, {});
		session(on);
		// The machine's name is read before the server is asked: held, it keeps the code from showing.
		let named = () => {};
		const naming = new Promise<void>((resolve) => {
			named = resolve;
		});
		on("process.run", async () => {
			await naming;
			return {
				value: {
					exitCode: 0,
					stdout: "alices-mac\n",
					stderr: "",
					isStdoutTruncated: false,
					isStderrTruncated: false,
				},
			};
		});
		let poll: "pending" | "down" | "denied" = "pending";
		server.answer = ({ path }) => {
			if (path === "/v1/device/start")
				return {
					status: 200,
					body: {
						device_code: "dc",
						user_code: "BCDF-GHJK",
						verification_uri: `${SERVER}/link`,
						expires_in: 600,
						interval: 5,
					},
				};
			if (path === "/v1/device/token")
				return poll === "down"
					? DOWN
					: {
							status: 400,
							body:
								poll === "denied"
									? { error: "access_denied", message: "The code was refused." }
									: {
											error: "authorization_pending",
											message: "Not approved yet.",
										},
						};
			return undefined;
		};
		await $.session.start(START);
		await server.clock.settle();
		const band = await $.ui.mount(BAND);
		const pane = await $.ui.mount(PANE);

		// Pressed twice before the code shows, from the band then the pane.
		await band.press({ key: "open" });
		await pane.press({ key: "link" });
		named();
		await server.clock.settle();
		expect(server.sent("POST", "/v1/device/start")).toHaveLength(1);
		expect((await pane.find({ type: "Progress" }))?.props.label).toBe(
			"Waiting for you to finish on the page",
		);

		// The server stops mid-flow: its sentence replaces the code, in the pane and the band, with a retry.
		poll = "down";
		await server.clock.advance(5000);
		await server.clock.settle();
		expect(await shows(pane, "Linking stopped")).toBe(true);
		expect((await said(pane, DOWN.body.message))?.props.color).toBe("error");
		expect((await pane.find({ key: "link" }))?.props.label).toBe("Try again");
		expect(
			await shows(
				band,
				/^AgentLane · linking stopped: The server is restarting\.$/,
			),
		).toBe(true);
		expect((await band.find({ key: "open" }))?.props.label).toBe("Try again");

		// A new press takes the old sentence away and starts a new flow.
		poll = "pending";
		await pane.press({ key: "link" });
		await server.clock.settle();
		expect(server.sent("POST", "/v1/device/start")).toHaveLength(2);
		expect(await shows(pane, DOWN.body.message)).toBe(false);

		// A refused code ends that one with the server's sentence.
		poll = "denied";
		await server.clock.advance(5000);
		await server.clock.settle();
		expect((await said(pane, "The code was refused."))?.props.color).toBe(
			"error",
		);
		expect(await pane.find({ key: "link" })).toBeDefined();
		expect(server.sent("GET", "/v1/directory")).toEqual([]);
	},
);

test(
	"a code that runs out says so with Start again, whether the server or the mod saw it; a lost server stops the flow; the desktop waits on a line of text",
	OPTIONS,
	async ($, on) => {
		const server = world(on, {});
		session(on);
		on("process.run", () => ({
			value: {
				exitCode: 0,
				stdout: "alices-mac\n",
				stderr: "",
				isStdoutTruncated: false,
				isStderrTruncated: false,
			},
		}));
		let poll: "pending" | "expired" | "lost" = "pending";
		server.answer = ({ path }) => {
			if (path === "/v1/device/start")
				return {
					status: 200,
					body: {
						device_code: "dc",
						user_code: "BCDF-GHJK",
						verification_uri: `${SERVER}/link`,
						expires_in: 600,
						interval: 5,
					},
				};
			if (path === "/v1/device/token") {
				if (poll === "lost") return { deny: "ECONNREFUSED" };
				return {
					status: 400,
					body:
						poll === "expired"
							? {
									error: "expired_token",
									message: "This linking request has expired. Start again.",
								}
							: {
									error: "authorization_pending",
									message: "Not approved yet.",
								},
				};
			}
			return undefined;
		};
		await $.session.start(START);
		await server.clock.settle();
		const band = await $.ui.mount(BAND);
		const pane = await $.ui.mount(PANE);
		const expired = async () => {
			expect(await shows(pane, "The code expired")).toBe(true);
			expect((await pane.find({ key: "link" }))?.props.label).toBe(
				"Start again",
			);
			expect(await shows(band, /^AgentLane · the code expired$/)).toBe(true);
			expect((await band.find({ key: "open" }))?.props.label).toBe(
				"Start again",
			);
		};

		// The server says the request expired.
		await pane.press({ key: "link" });
		await server.clock.settle();
		poll = "expired";
		await server.clock.advance(5000);
		await server.clock.settle();
		await expired();

		// Start again from the band: a new code; left to run out, the mod ends it the same way.
		poll = "pending";
		await band.press({ key: "open" });
		await server.clock.settle();
		expect(server.sent("POST", "/v1/device/start")).toHaveLength(2);
		expect(await shows(pane, "BCDF-GHJK")).toBe(true);
		for (let waited = 0; waited < 600; waited += 5) {
			await server.clock.advance(5000);
			await server.clock.settle();
		}
		await expired();

		// On the desktop the wait is a line of text: no Progress, whose "running" words would stand beside it.
		await pane.press({ key: "link" });
		await server.clock.settle();
		const desktop = await $.ui.mount({ ...PANE, surface: "desktop" });
		expect(await desktop.find({ type: "Progress" })).toBeUndefined();
		expect(await shows(desktop, "Waiting for you to finish on the page…")).toBe(
			true,
		);
		await desktop.unmount();

		// The server cannot be reached: the pane says why, the band stays short.
		poll = "lost";
		await server.clock.advance(5000);
		await server.clock.settle();
		expect(await shows(pane, "Linking stopped")).toBe(true);
		expect(await shows(pane, /ECONNREFUSED/)).toBe(true);
		expect(await shows(band, /^AgentLane · linking stopped$/)).toBe(true);
		expect((await band.find({ key: "open" }))?.props.label).toBe("Try again");
	},
);

test(
	"the list of machines opens and closes from the same button, and each opening reads it again",
	OPTIONS,
	async ($, on) => {
		const server = world(on);
		session(on);
		const machine = (n: number, name: string) => ({
			...DEVICE,
			id: id(100 + n),
			name,
			is_current: false,
		});
		const [PHONE, TABLET] = [machine(1, "phone"), machine(2, "tablet")];
		let devices = [DEVICE, PHONE];
		server.answer = ({ method, path }) =>
			method === "GET" && path === "/v1/me"
				? { status: 200, body: { person: ALICE, devices } }
				: undefined;
		const reads = () =>
			server.calls.filter(
				(call) => call.method === "GET" && call.path === "/v1/me",
			).length;
		await $.session.start(START);
		await server.clock.settle();

		const pane = await $.ui.mount(PANE);
		await pane.press({ key: "tab-account" });
		const button = async () => (await pane.find({ key: "machines" }))?.text;
		expect(await button()).toBe("My machines");
		expect(await pane.find({ key: `revoke-${PHONE.id}` })).toBeUndefined();

		const before = reads();
		await pane.press({ key: "machines" });
		expect(reads()).toBe(before + 1);
		expect(await pane.find({ key: `revoke-${PHONE.id}` })).toBeDefined();
		expect(await button()).toBe("Hide machines");

		// Closing asks the server nothing.
		const sent = server.calls.length;
		await pane.press({ key: "machines" });
		expect(server.calls.length).toBe(sent);
		expect(await pane.find({ key: `revoke-${PHONE.id}` })).toBeUndefined();
		expect(await button()).toBe("My machines");

		// Opening again shows what holds now, not the list read the first time.
		devices = [DEVICE, PHONE, TABLET];
		await pane.press({ key: "machines" });
		expect(reads()).toBe(before + 2);
		expect(await pane.find({ key: `revoke-${TABLET.id}` })).toBeDefined();
		expect(await button()).toBe("Hide machines");
	},
);

test(
	"a server that does not answer is said so, and the panel fills when it answers again",
	OPTIONS,
	async ($, on) => {
		const server = world(on);
		session(on);
		let isDown = true;
		server.answer = () => (isDown ? DOWN : undefined);
		await $.session.start(START);
		await server.clock.settle();

		const band = await $.ui.mount(BAND);
		const pane = await $.ui.mount(PANE);
		expect(await shows(pane, "Cannot reach the server")).toBe(true);
		expect((await said(pane, DOWN.body.message))?.props.color).toBe("error");
		expect(await shows(band, /^AgentLane · The server is restarting\.$/)).toBe(
			true,
		);

		// The person tries again while it is still down, then when it is back.
		await pane.press({ key: "retry" });
		expect(await pane.find({ key: "retry" })).toBeDefined();
		isDown = false;
		await pane.press({ key: "retry" });
		expect(await shows(pane, "Nothing waits on you.")).toBe(true);
		expect(await shows(pane, DOWN.body.message)).toBe(false);

		// A sync call that fails says so over the tabs; the next that works takes it away.
		isDown = true;
		await server.clock.advance(120_000);
		expect(await shows(pane, DOWN.body.message)).toBe(true);
		expect(await shows(pane, "Nothing waits on you.")).toBe(true);
		isDown = false;
		server.syncs.push({ cursor: 0, turn: [], context: [], refresh: false });
		await server.clock.advance(120_000);
		expect(await shows(pane, DOWN.body.message)).toBe(false);
		expect(await band.findAll({ type: "Text" })).toEqual([]);
	},
);

test(
	"the Topics tab is a section a space: the person's role, its owners and members, its topics, or that it has none",
	OPTIONS,
	async ($, on) => {
		const server = world(on);
		server.directory = directory({ spaces: [DESIGN] });
		session(on);
		await $.session.start(START);
		await server.clock.settle();
		const pane = await $.ui.mount(PANE);
		await pane.press({ key: "tab-topics" });

		// Each space as it is drawn: its name, the person's role, who is in it, then its topics.
		const drawn = (await pane.findAll({ type: "Text" })).map(
			(text) => text.text,
		);
		const order = [
			"Team",
			"Your role: owner",
			"Owners: Alice (you). Members: Bob.",
			" Team/general ",
			"Members: Alice (you) and Bob.",
			"Design",
			"Your role: member",
			"Owners: Carla. Members: Alice (you).",
			"No topic in this space yet.",
		];
		const at = order.map((text) => drawn.indexOf(text));
		expect(at.every((index) => index >= 0)).toBe(true);
		expect([...at].sort((a, b) => a - b)).toEqual(at);
		expect(
			(await texts(pane, "weight", "bold")).map((text) => text.text),
		).toEqual(["Team", "Design"]);
		// The topic keeps its card and its presses inside its space.
		expect(await pane.find({ key: `unbind-${TOPIC.id}` })).toBeDefined();
	},
);
