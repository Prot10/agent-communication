import type { On } from "claude-code";
import { expect, test } from "claude-code/testing";
import {
	ALICE,
	CHAT,
	DEVICE,
	directory,
	message,
	OPTIONS,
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

/** Beneath the mod: a session that starts, and the prompts the mod submits. */
function session(on: On) {
	const submitted: string[] = [];
	on("session.start", (_$, e) => ({ cwd: e.cwd }));
	on("tool.register", (_$, e) => ({ value: { tool: e.name } }));
	on("command.register", (_$, e) => ({ value: { command: e.name } }));
	on("prompt.submit", (_$, e) => {
		submitted.push(e.text);
		return { text: e.text };
	});
	return submitted;
}

test(
	"a drafted reply leaves only when the person sends it, with their edit, or is discarded",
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
		expect((await band.find({ type: "Text" }))?.text).toBe(
			"Agent Communication · 2 replies to review",
		);
		const pane = await $.ui.mount(PANE);
		expect((await pane.find({ key: "draft-12" }))?.props.value).toBe(
			"By card.",
		);

		await pane.input({ key: "draft-12", text: "By card only." });
		expect(
			await pane.find({ text: /replying to #12 \(edited by you\)/ }),
		).toBeDefined();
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
		expect(await pane.find({ key: "draft-13" })).toBeUndefined();
		expect(
			await pane.find({ text: /^#13 \[general\] from Bob/ }),
		).toBeDefined();
		expect((await band.find({ type: "Text" }))?.text).toBe(
			"Agent Communication · 1 question owed",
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
		expect(
			await pane.find({ text: '#20 from Bob in "general": Rotate the key.' }),
		).toBeDefined();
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

		// Bound to another chat of this person: the request is shown, not started from here.
		server.directory = directory({ owed: [request], binding: "another-chat" });
		await pane.press({ key: "machines" });
		expect(await pane.find({ key: "accept-20" })).toBeUndefined();
		expect(
			await pane.find({
				text: "Accept it in the chat you bound to this topic.",
			}),
		).toBeDefined();
	},
);

test(
	"the mode of a topic and its binding are the person's presses",
	OPTIONS,
	async ($, on) => {
		const server = world(on);
		session(on);
		await $.session.start(START);
		await server.clock.settle();
		const pane = await $.ui.mount(PANE);
		expect(
			await pane.find({ text: "Team/general · answered by this chat" }),
		).toBeDefined();

		await pane.select({ key: `mode-${TOPIC.id}`, value: "automatic" });
		expect(server.sent("PUT", `/v1/topics/${TOPIC.id}/me`)[0]?.body).toEqual({
			mode: "automatic",
		});
		await pane.press({ key: `unbind-${TOPIC.id}` });
		expect(server.sent("DELETE", `/v1/topics/${TOPIC.id}/binding`).length).toBe(
			1,
		);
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
		expect((await band.find({ type: "Text" }))?.text).toBe(
			"Agent Communication · this machine is not linked",
		);
		const linking = band.press({ key: "open" });
		await server.clock.settle();
		expect(server.sent("POST", "/v1/device/start")[0]?.body).toEqual({
			device_name: "alices-mac",
		});
		expect((await band.find({ type: "Text" }))?.text).toBe(
			`Agent Communication · type the code BCDF-GHJK at ${SERVER}/link`,
		);

		await server.clock.advance(5000);
		expect(server.sent("GET", "/v1/directory")).toEqual([]);
		isApproved = true;
		await server.clock.advance(5000);
		await linking;
		expect(server.sent("GET", "/v1/directory")[0]?.token).toBe("agc_new");

		const pane = await $.ui.mount(PANE);
		await pane.press({ key: "unlink" });
		expect(
			server.sent("DELETE", "/v1/devices/").map((call) => call.path),
		).toEqual([`/v1/devices/${DEVICE.id}`]);
		expect(await pane.find({ key: "link" })).toBeDefined();
	},
);
