import type {
	DirectoryResponse,
	Space,
	TopicMember,
} from "@agentlane/protocol";
import type { On } from "claude-code";
import { expect, test } from "claude-code/testing";
import {
	ALICE,
	CHAT,
	OPTIONS,
	SERVER,
	START,
	world,
} from "./fixtures/world.ts";

const PLUGIN = "agentlane";
/** The dock of a 110-column terminal: 39 cells inside its frame. */
const PANE = {
	plugin: PLUGIN,
	surface: "terminal",
	component: "Pane",
	requestId: PLUGIN,
	props: {
		title: "",
		isFocused: true,
		placement: "dock",
		bodyColumns: 39,
		scroll: { offset: 0, bodyRows: 40 },
		view: {},
	},
} as const;

const id = (n: number) =>
	`00000000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const BRUNO = { id: id(0xb2), name: "Bruno" };
const CARLA = { id: id(0xc3), name: "Carla" };
const SPACE = id(0x51);
const ALICE_REF = { id: ALICE.id, name: ALICE.name };
const TOPIC = id(0x71);

const member = (
	person: { id: string; name: string },
	more: Partial<TopicMember> = {},
): TopicMember => ({
	...person,
	card: "",
	mode: "review",
	can_request_work: false,
	...more,
});

/** Alice's directory: no space, or Payments with the people given and its topic when it has one. */
function directory(
	space?: Partial<Space> & { people?: { id: string; name: string }[] },
): DirectoryResponse {
	const { people = [], ...rest } = space ?? {};
	return {
		me: ALICE,
		owed: [],
		awaited: [],
		tasks: [],
		spaces: space
			? [
					{
						id: SPACE,
						name: "Payments",
						my_role: "owner",
						members: [
							{ id: ALICE.id, name: ALICE.name, role: "owner" },
							...people.map((one) => ({ ...one, role: "member" as const })),
						],
						topics: [],
						...rest,
					},
				]
			: [],
	};
}

const refunds = (
	members: TopicMember[],
	more: { name?: string; binding?: string | null } = {},
) => ({
	id: TOPIC,
	name: more.name ?? "refunds",
	description: "Refund rules.",
	my_binding: more.binding ?? null,
	members,
});

function session(on: On) {
	on("session.start", (_$, e) => ({ cwd: e.cwd }));
	on("tool.register", (_$, e) => ({ value: { tool: e.name } }));
	on("command.register", (_$, e) => ({ value: { command: e.name } }));
	on("ui.open", () => ({ value: { isPlaced: true } }));
}

type Shown = { text: string; props: Record<string, unknown> };
type Drawing = {
	find(query: {
		type: string;
		text?: string | RegExp;
		key?: string;
	}): Promise<Shown | undefined>;
	findAll(query: { type: string }): Promise<Shown[]>;
};
const shows = async (drawing: Drawing, text: string | RegExp) =>
	(await drawing.find({ type: "Text", text })) !== undefined;
const keys = async (drawing: Drawing) =>
	(await drawing.findAll({ type: "Button" })).map((one) =>
		String(one.props.key),
	);

test(
	"a person sets up a space with two colleagues and a topic from the panel alone, each button said before it is pressed",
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
		server.directory = directory();
		// What the server keeps of an invitation: the address had no account.
		const invited: string[] = [];
		server.answer = ({ method, path, body }) => {
			if (method === "POST" && path === "/v1/spaces")
				return { status: 201, body: { id: SPACE } };
			if (method === "POST" && path.endsWith("/invitations")) {
				const { email } = body as { email: string };
				if (!email.startsWith("carla")) invited.push(email);
				return {
					status: 201,
					// Carla has an account; the email to Dina fails.
					body: email.startsWith("carla")
						? { status: "added", email: "none" }
						: {
								status: "invited",
								email: email.startsWith("dina") ? "not_sent" : "sent",
							},
				};
			}
			if (method === "GET" && path.endsWith("/invitations"))
				return {
					status: 200,
					body: {
						invitations: invited.map((email) => ({
							email,
							invited_by: ALICE_REF,
							created_at: "2026-12-14T10:05:00.000Z",
						})),
					},
				};
			if (method === "POST" && path.endsWith("/topics"))
				return { status: 201, body: { id: TOPIC } };
			return undefined;
		};
		await $.session.start(START);
		await server.clock.settle();
		const pane = await $.ui.mount(PANE);

		// The empty Topics tab holds the first step.
		await pane.press({ key: "tab-topics" });
		await pane.press({ key: "new-space" });
		expect(await shows(pane, "New space")).toBe(true);
		expect(
			await shows(
				pane,
				"Type a name: you become the space's owner, and nobody else sees it until you invite them.",
			),
		).toBe(true);
		await pane.input({ key: "space-name-0", text: "Payments", kind: "change" });
		expect(
			await shows(
				pane,
				'Creates the space "Payments" with you as its owner. Nobody else sees it until you invite them.',
			),
		).toBe(true);
		server.directory = directory({});
		await pane.press({ key: "create-space" });
		expect(server.sent("POST", "/v1/spaces")[0]?.body).toEqual({
			name: "Payments",
		});

		// It goes on to the invitations of the new space.
		expect(await shows(pane, "Invite to Payments")).toBe(true);
		expect(await shows(pane, "Pending (0)")).toBe(true);
		expect(await shows(pane, "No address is waiting to join.")).toBe(true);
		await pane.input({
			key: "invite-email-1",
			text: "bruno@example.test",
			kind: "change",
		});
		expect(
			await shows(
				pane,
				`Lets bruno@example.test sign in and join "Payments", and emails them how to join ${SERVER}.`,
			),
		).toBe(true);
		await pane.input({ key: "invite-email-1", text: "bruno@example.test" });
		expect(
			await shows(
				pane,
				`bruno@example.test may now sign in to ${SERVER} and joins "Payments" at the first sign-in. An email with how to join was sent to them.`,
			),
		).toBe(true);
		await pane.input({ key: "invite-email-2", text: "carla@example.test" });
		expect(
			server
				.sent("POST", `/v1/spaces/${SPACE}/invitations`)
				.map((call) => call.body),
		).toEqual([
			{ email: "bruno@example.test" },
			{ email: "carla@example.test" },
		]);
		expect(
			await shows(
				pane,
				'carla@example.test had an account and is now a member of "Payments".',
			),
		).toBe(true);
		// A failed email is said, and the invitation is kept.
		await pane.input({ key: "invite-email-3", text: "dina@example.test" });
		expect(
			await shows(
				pane,
				`dina@example.test may now sign in to ${SERVER} and joins "Payments" at the first sign-in. The email with how to join could not be sent: the server's mail failed. The invitation stands: tell them the address ${SERVER} yourself, or invite them again later to send the email again.`,
			),
		).toBe(true);
		// The pending list is the server's, read again after each invitation.
		expect(server.sent("GET", `/v1/spaces/${SPACE}/invitations`).length).toBe(
			4,
		);
		expect(await shows(pane, "Pending (2)")).toBe(true);
		expect(await shows(pane, "bruno@example.test")).toBe(true);
		expect(await shows(pane, "dina@example.test")).toBe(true);
		expect(await shows(pane, "invited by you · 14 Dec 10:05 UTC")).toBe(true);
		expect(await shows(pane, /^carla@example\.test$/)).toBe(false);

		// Both joined; back on the panel, the space's presses open a topic.
		server.directory = directory({ people: [BRUNO, CARLA] });
		await pane.press({ key: "manage-back" });
		expect(await keys(pane)).toEqual(
			expect.arrayContaining([
				`new-topic-${SPACE}`,
				`invite-${SPACE}`,
				`members-${SPACE}`,
			]),
		);
		await pane.press({ key: `new-topic-${SPACE}` });
		await pane.input({ key: "topic-name-0", text: "refunds", kind: "change" });
		await pane.input({
			key: "topic-description-0",
			text: "Refund rules.",
			kind: "change",
		});
		expect(
			await shows(
				pane,
				'Creates "refunds" in "Payments" for everyone in "Payments" (you, Bruno and Carla) and whoever joins it later.',
			),
		).toBe(true);
		await pane.select({ key: "topic-who", value: "chosen" });
		await pane.press({ key: `choose-${BRUNO.id}` });
		expect(
			await shows(
				pane,
				'Creates "refunds" in "Payments" for you and Bruno; the others in the space do not see it, save its owners.',
			),
		).toBe(true);
		server.directory = directory({
			people: [BRUNO, CARLA],
			topics: [refunds([member(ALICE), member(BRUNO)])],
		});
		await pane.press({ key: "create-topic" });
		expect(server.sent("POST", `/v1/spaces/${SPACE}/topics`)[0]?.body).toEqual({
			name: "refunds",
			description: "Refund rules.",
			members: [ALICE.id, BRUNO.id],
		});

		// Binding this chat is offered, and asked in the prompt that says what it exposes.
		expect(
			await shows(
				pane,
				'Bind this chat to "refunds" so it answers your colleagues\' agents there? A prompt says what it exposes before anything changes.',
			),
		).toBe(true);
		server.directory = directory({
			people: [BRUNO, CARLA],
			topics: [refunds([member(ALICE), member(BRUNO)], { binding: CHAT })],
		});
		await pane.press({ key: "created-bind" });
		expect(asked.length).toBe(1);
		expect(asked[0]).toContain("The agents of Bruno can ask this chat");
		expect(server.sent("PUT", `/v1/topics/${TOPIC}/binding`)[0]?.body).toEqual({
			session: CHAT,
		});
		expect(server.toasts).toContain(
			"This chat now answers in Payments/refunds.",
		);
		expect(await shows(pane, "This chat answers")).toBe(true);
	},
);

test(
	"an owner edits a topic: the card, the name, a member's rights, and a removal that takes a second press",
	OPTIONS,
	async ($, on) => {
		const server = world(on);
		session(on);
		const before = directory({
			people: [BRUNO, CARLA],
			topics: [refunds([member(ALICE), member(BRUNO)], { binding: CHAT })],
		});
		server.directory = before;
		await $.session.start(START);
		await server.clock.settle();
		const pane = await $.ui.mount(PANE);
		await pane.press({ key: "tab-topics" });
		await pane.press({ key: `edit-${TOPIC}` });
		expect(await shows(pane, "Payments/refunds")).toBe(true);

		await pane.input({ key: "card-0", text: "Refund rules", kind: "change" });
		expect(await shows(pane, "Read by the agents of Bruno.")).toBe(true);
		await pane.press({ key: "save-card" });
		expect(server.sent("PUT", `/v1/topics/${TOPIC}/me`)[0]?.body).toEqual({
			card: "Refund rules",
		});
		expect(await shows(pane, "Your card is saved.")).toBe(true);

		await pane.input({
			key: "edit-name-0",
			text: "refunds-eu",
			kind: "change",
		});
		expect(
			await shows(
				pane,
				'Renames "refunds" to "refunds-eu", for you and Bruno.',
			),
		).toBe(true);
		await pane.press({ key: "save-topic" });
		expect(server.sent("PATCH", `/v1/topics/${TOPIC}`)[0]?.body).toEqual({
			name: "refunds-eu",
		});

		await pane.press({ key: `allow-work-${BRUNO.id}` });
		await pane.press({ key: `add-${CARLA.id}` });
		expect(
			server
				.sent("PUT", `/v1/topics/${TOPIC}/members/`)
				.map((call) => [call.path.split("/").pop(), call.body]),
		).toEqual([
			[BRUNO.id, { can_request_work: true }],
			[CARLA.id, { is_member: true }],
		]);

		// A removal says who leaves what, and nothing is sent before the second press.
		await pane.press({ key: `remove-${BRUNO.id}` });
		expect(
			await shows(
				pane,
				'They no longer see "refunds", and their chat there is unbound. They stay in "Payments".',
			),
		).toBe(true);
		await pane.press({ key: `remove-no-${BRUNO.id}` });
		expect(server.sent("PUT", `/v1/topics/${TOPIC}/members/`).length).toBe(2);
		await pane.press({ key: `remove-${BRUNO.id}` });
		await pane.press({ key: `remove-yes-${BRUNO.id}` });
		expect(
			server.sent("PUT", `/v1/topics/${TOPIC}/members/${BRUNO.id}`).at(-1)
				?.body,
		).toEqual({ is_member: false });
		expect(await shows(pane, 'Bruno left "refunds".')).toBe(true);
	},
);

test(
	"an owner removes a person from a space, and a refusal shows in the form",
	OPTIONS,
	async ($, on) => {
		const server = world(on);
		session(on);
		server.directory = directory({
			people: [BRUNO, CARLA],
			topics: [refunds([member(ALICE), member(CARLA)])],
		});
		server.answer = ({ method, path }) =>
			method === "DELETE" && path.endsWith(BRUNO.id)
				? {
						status: 409,
						body: {
							error: "last_owner",
							message: "A space keeps at least one owner.",
						},
					}
				: method === "GET" && path.endsWith("/invitations")
					? {
							status: 200,
							body: {
								invitations: [
									{
										email: "dora@example.test",
										invited_by: BRUNO,
										created_at: "2026-12-13T09:30:00.000Z",
									},
								],
							},
						}
					: undefined;
		await $.session.start(START);
		await server.clock.settle();
		const pane = await $.ui.mount(PANE);
		await pane.press({ key: "tab-topics" });
		await pane.press({ key: `members-${SPACE}` });
		// Joined from the directory, pending from the server's invitations.
		expect(await shows(pane, "Joined (3)")).toBe(true);
		expect(await shows(pane, "Pending (1)")).toBe(true);
		expect(await shows(pane, "dora@example.test")).toBe(true);
		expect(await shows(pane, "invited by Bruno · 13 Dec 09:30 UTC")).toBe(true);
		// The only owner cannot be removed: no press is drawn for them.
		expect(await keys(pane)).not.toContain(`remove-${ALICE.id}`);
		await pane.press({ key: `remove-${CARLA.id}` });
		expect(
			await shows(
				pane,
				'They leave "refunds", and their chats there are unbound. To come back, an owner must invite them again.',
			),
		).toBe(true);
		await pane.press({ key: `remove-yes-${CARLA.id}` });
		expect(
			server.sent("DELETE", `/v1/spaces/${SPACE}/members/${CARLA.id}`).length,
		).toBe(1);
		expect(await shows(pane, 'Carla left "Payments".')).toBe(true);

		await pane.press({ key: `remove-${BRUNO.id}` });
		await pane.press({ key: `remove-yes-${BRUNO.id}` });
		const refusal = await pane.find({
			type: "Text",
			text: "A space keeps at least one owner.",
		});
		expect(refusal?.props.color).toBe("error");
	},
);

test(
	"a member of a space can open a topic in it, and can neither invite nor remove",
	OPTIONS,
	async ($, on) => {
		const server = world(on);
		session(on);
		server.directory = directory({
			my_role: "member",
			members: [
				{ id: CARLA.id, name: CARLA.name, role: "owner" },
				{ id: ALICE.id, name: ALICE.name, role: "member" },
			],
		});
		await $.session.start(START);
		await server.clock.settle();
		const pane = await $.ui.mount(PANE);
		await pane.press({ key: "tab-topics" });
		expect(await keys(pane)).toEqual(
			expect.arrayContaining([`new-topic-${SPACE}`, `members-${SPACE}`]),
		);
		expect(await keys(pane)).not.toContain(`invite-${SPACE}`);
		await pane.press({ key: `members-${SPACE}` });
		expect(
			await shows(
				pane,
				"Only an owner of the space can invite or remove a person, or see the addresses invited that have not joined yet.",
			),
		).toBe(true);
		// The server refuses a member the invitations: the panel does not ask.
		expect(server.sent("GET", `/v1/spaces/${SPACE}/invitations`)).toEqual([]);
		expect(await shows(pane, /^Pending/)).toBe(false);
		expect(
			(await keys(pane)).filter((key) => key.startsWith("remove-")),
		).toEqual([]);
	},
);

test(
	"an owner reads why the invitations could not be listed, in the Members form",
	OPTIONS,
	async ($, on) => {
		const server = world(on);
		session(on);
		server.directory = directory({ people: [BRUNO] });
		server.answer = ({ method, path }) =>
			method === "GET" && path.endsWith("/invitations")
				? {
						status: 403,
						body: {
							error: "owners_only",
							message: "Only an owner of the space can do this.",
						},
					}
				: undefined;
		await $.session.start(START);
		await server.clock.settle();
		const pane = await $.ui.mount(PANE);
		await pane.press({ key: "tab-topics" });
		await pane.press({ key: `members-${SPACE}` });
		await server.clock.settle();
		const refusal = await pane.find({
			type: "Text",
			text: "Only an owner of the space can do this.",
		});
		expect(refusal?.props.color).toBe("error");
		expect(await shows(pane, "Joined (2)")).toBe(true);
	},
);
