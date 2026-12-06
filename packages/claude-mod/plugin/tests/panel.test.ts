import type { On } from "claude-code";
import { expect, test } from "claude-code/testing";
import {
	ALICE,
	CHAT,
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

const PLUGIN = "agent-communication";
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
/** The texts of one size, in the order drawn. */
const sized = async (drawing: Drawing, size: string) =>
	(await drawing.findAll({ type: "Text" }))
		.filter((text) => text.props.size === size)
		.map((text) => text.text);

test(
	"the pane says first what waits on the person, then what they wait on, the account last",
	OPTIONS,
	async ($, on) => {
		const server = world(on, {
			token: "agc_test",
			"draft:13": draft(13, "On Friday."),
		});
		session(on);
		await $.session.start(START);
		await server.clock.settle();

		const pane = await $.ui.mount(PANE);
		expect(await sized(pane, "title")).toEqual(["1 reply to review"]);
		expect(await sized(pane, "heading")).toEqual([
			"Reply to Bob",
			"This chat",
			"Account",
		]);
		expect(await shows(pane, "To message #13 in general")).toBe(true);

		// Opening the panel reads the server again.
		server.directory = {
			...directory({
				owed: [
					message({ seq: 12 }),
					message({ seq: 13, text: "When is the release?" }),
					message({ seq: 20, kind: "work_request", work_state: "submitted" }),
					message({ seq: 21, kind: "work_request", work_state: "working" }),
				],
				awaited: [message({ seq: 31, sender: ALICE, addressee: DEVICE })],
			}),
			tasks: [
				{
					id: 4,
					topic: TOPIC,
					title: "Write the changelog",
					body: "",
					status: "claimed",
					created_by: ALICE,
					claimed_by: ALICE,
					lease_until: "2026-12-06T10:30:00.000Z",
					created_at: "2026-12-06T10:00:00.000Z",
				},
			],
		};
		await $.command.run({
			command: "agentcomm",
			args: "",
			origin: { kind: "composer" },
			presentation: { isFullscreen: false, columns: 80 },
		});
		await server.clock.settle();
		expect(await sized(pane, "title")).toEqual([
			"1 reply to review, 1 work request, 1 question owed",
		]);
		expect(await shows(pane, "You wait on 1 reply.")).toBe(true);
		expect(await sized(pane, "heading")).toEqual([
			"Reply to Bob",
			"Work request from Bob",
			"Questions you owe",
			"Work you accepted",
			"Waiting for replies",
			"This chat",
			"Tasks you hold",
			"Account",
		]);
		expect(await shows(pane, "Bob requested in general (#21), working")).toBe(
			true,
		);
		expect(await shows(pane, "You asked alices-mac in general (#31)")).toBe(
			true,
		);
		expect(await shows(pane, "Task #4 in general, yours until 10:30 UTC")).toBe(
			true,
		);

		// The small seat of the desktop app: the state, and nothing to press.
		const widget = await $.ui.mount({
			...PANE,
			surface: "desktop",
			props: { ...PANE.props, placement: "widget" },
		});
		expect(await sized(widget, "title")).toEqual([
			"1 reply to review, 1 work request, 1 question owed",
		]);
		expect(await widget.findAll({ type: "Button" })).toEqual([]);
		await widget.unmount();

		// The desktop app draws the same pane from its own table of elements, and
		// frames what waits for a press; the terminal rules it off, since a field
		// in a frame cuts there what is typed into it.
		const desktop = await $.ui.mount({ ...PANE, surface: "desktop" });
		expect(await sized(desktop, "heading")).toEqual(
			await sized(pane, "heading"),
		);
		const frames = async (drawing: typeof pane | typeof desktop) =>
			(await drawing.findAll({ type: "Box" })).filter(
				(box) => box.props.borderStyle,
			).length;
		expect(await frames(desktop)).toBe(2);
		expect(await frames(pane)).toBe(0);
	},
);

test(
	"a drafted reply leaves only when the person sends it, as its field shows it, or is discarded",
	OPTIONS,
	async ($, on) => {
		const server = world(on, {
			token: "agc_test",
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
		expect(
			await shows(band, /^Agent Communication · 2 replies to review$/),
		).toBe(true);
		const pane = await $.ui.mount(PANE);
		expect(
			await shows(pane, "Bob asked in general (#12): How do refunds work?"),
		).toBe(true);
		expect((await pane.find({ key: "draft-12" }))?.props.value).toBe(
			"By card.",
		);

		// Enter saves an edit: the draft says whose text it is, and nothing leaves.
		await pane.input({ key: "draft-13", text: "On Friday, at noon." });
		expect((await pane.find({ key: "draft-13" }))?.props.value).toBe(
			"On Friday, at noon.",
		);
		expect(await shows(pane, "Your agent's draft, yours to edit:")).toBe(true);
		expect(await shows(pane, "The draft, edited by you:")).toBe(true);
		expect(server.sent("POST", MESSAGES)).toEqual([]);

		// Send sends what the field shows, saved or not.
		await pane.input({
			key: "draft-12",
			text: "By card only.",
			kind: "change",
		});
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
		expect(await pane.find({ key: "draft-13" })).toBeUndefined();
		expect(await sized(pane, "heading")).toContain("Questions you owe");
		expect(await shows(pane, "Bob asked in general (#13)")).toBe(true);
		expect(
			await shows(pane, "No reply is drafted yet. Ask your agent to answer."),
		).toBe(true);
		expect(await shows(band, /^Agent Communication · 1 question owed$/)).toBe(
			true,
		);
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
		expect(await sized(pane, "title")).toEqual(["1 work request"]);
		expect(await shows(pane, "Work request from Bob")).toBe(true);
		expect(await shows(pane, "In general (#20)")).toBe(true);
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
			/^Agent Communication message #20 · work request from Bob's agent/,
		);

		// Bound to another chat of this person, or to none: shown, not started from here.
		const elsewhere = [
			["another-chat", "Accept it in the chat you bound to this topic."],
			[null, "Bind a chat to this topic to accept it."],
		] as const;
		for (const [binding, hint] of elsewhere) {
			server.directory = directory({ owed: [request], binding });
			await pane.press({ key: "machines" });
			expect(await pane.find({ key: "accept-20" })).toBeUndefined();
			expect(await shows(pane, hint)).toBe(true);
		}
	},
);

test(
	"the pane says what this chat exposes and to whom; its mode and its binding are the person's presses",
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
		const exposed = `The agents of Bob can ask this chat questions. It answers from this conversation and from the files of ${ROOT}, which it reads but does not change.`;
		const unreviewed = "Replies are sent without your review.";
		expect(await shows(pane, "Answers in Team/general")).toBe(true);
		expect(await shows(pane, exposed)).toBe(true);
		expect(await shows(pane, unreviewed)).toBe(false);

		server.directory = directory({ mode: "automatic" });
		await pane.select({ key: `mode-${TOPIC.id}`, value: "automatic" });
		expect(server.sent("PUT", `/v1/topics/${TOPIC.id}/me`)[0]?.body).toEqual({
			mode: "automatic",
		});
		expect((await said(pane, unreviewed))?.props.color).toBe("warning");

		server.directory = directory({ binding: null });
		await pane.press({ key: `unbind-${TOPIC.id}` });
		expect(server.sent("DELETE", `/v1/topics/${TOPIC.id}/binding`).length).toBe(
			1,
		);
		expect(await sized(pane, "heading")).toEqual([
			"This chat",
			"Topics",
			"Account",
		]);
		expect(
			await shows(
				pane,
				"Answers in no topic. Bind it to one below and your colleagues' agents can ask it.",
			),
		).toBe(true);
		expect(await shows(pane, "No chat of yours answers. With Bob.")).toBe(true);

		// Binding from the pane asks with the sentence the pane then shows.
		server.directory = directory();
		await pane.press({ key: `bind-${TOPIC.id}` });
		expect(asked.length).toBe(1);
		expect(asked[0]?.startsWith(exposed)).toBe(true);
		expect(
			server.sent("PUT", `/v1/topics/${TOPIC.id}/binding`)[0]?.body,
		).toEqual({ session: CHAT });
		expect(await shows(pane, exposed)).toBe(true);

		server.directory = { ...directory(), spaces: [] };
		await pane.press({ key: "machines" });
		expect(await shows(pane, "Answers in no topic yet.")).toBe(true);
		expect(
			await shows(
				pane,
				"None yet. Ask your agent to create a space and a topic.",
			),
		).toBe(true);
	},
);

test(
	"a machine is linked by a code the person types in the browser, and unlinked by a press",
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
					? { status: 200, body: { token: "agc_new" } }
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
		expect(
			await shows(band, /^Agent Communication · this machine is not linked$/),
		).toBe(true);
		expect(await sized(pane, "title")).toEqual(["Not linked yet"]);

		const linking = pane.press({ key: "link" });
		await server.clock.settle();
		expect(server.sent("POST", "/v1/device/start")[0]?.body).toEqual({
			device_name: "alices-mac",
		});
		expect(
			await shows(
				band,
				new RegExp(
					`^Agent Communication · type the code BCDF-GHJK at ${SERVER}/link$`,
				),
			),
		).toBe(true);
		expect(await sized(pane, "title")).toEqual([
			"Link this machine",
			"BCDF-GHJK",
		]);
		expect((await pane.find({ type: "Link" }))?.props.href).toBe(
			`${SERVER}/link`,
		);
		expect((await pane.find({ type: "Progress" }))?.props.label).toBe(
			"Waiting for your approval",
		);

		await server.clock.advance(5000);
		expect(server.sent("GET", "/v1/directory")).toEqual([]);
		isApproved = true;
		await server.clock.advance(5000);
		await linking;
		expect(server.sent("GET", "/v1/directory")[0]?.token).toBe("agc_new");
		expect(await sized(pane, "title")).toEqual(["Nothing waits on you"]);

		await pane.press({ key: "machines" });
		expect(
			await shows(pane, "alices-mac (this machine), last seen never"),
		).toBe(true);
		await pane.press({ key: "unlink" });
		expect(
			server.sent("DELETE", "/v1/devices/").map((call) => call.path),
		).toEqual([`/v1/devices/${DEVICE.id}`]);
		expect(await pane.find({ key: "link" })).toBeDefined();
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
		expect(await sized(pane, "title")).toEqual(["Cannot reach the server"]);
		expect((await said(pane, DOWN.body.message))?.props.color).toBe("error");
		expect(
			await shows(band, /^Agent Communication · The server is restarting\.$/),
		).toBe(true);

		// The person tries again while it is still down, then when it is back.
		await pane.press({ key: "retry" });
		expect(await pane.find({ key: "retry" })).toBeDefined();
		isDown = false;
		await pane.press({ key: "retry" });
		expect(await sized(pane, "title")).toEqual(["Nothing waits on you"]);
		expect(await shows(pane, DOWN.body.message)).toBe(false);

		// A sync call that fails says so over what was read; the next that works takes it away.
		isDown = true;
		await server.clock.advance(120_000);
		expect(await shows(pane, DOWN.body.message)).toBe(true);
		expect(await sized(pane, "title")).toEqual(["Nothing waits on you"]);
		isDown = false;
		server.syncs.push({ cursor: 0, turn: [], context: [], refresh: false });
		await server.clock.advance(120_000);
		expect(await shows(pane, DOWN.body.message)).toBe(false);
		expect(await band.findAll({ type: "Text" })).toEqual([]);
	},
);
