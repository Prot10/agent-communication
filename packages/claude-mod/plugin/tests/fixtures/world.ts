// The world beneath the mod in a test: a store, a clock, one chat in a
// project folder, and a server that answers from what the test gives it.
import type {
	DirectoryResponse,
	Message,
	SyncResponse,
} from "@agentlane/protocol";
import type { On, SessionStartInput, TurnCompleteInput } from "claude-code";
import { mock } from "claude-code/testing";

export const SERVER = "https://agents.example.test";
export const OPTIONS = { options: { server_url: SERVER } };
export const CHAT = "chat-1";
export const ROOT = "/work/project";
/** A session opening in the project folder. */
export const START: SessionStartInput = {
	cwd: ROOT,
	surface: "terminal",
	isInteractive: true,
};
/** The full name of one of the mod's tools. */
export const AGENT = "mcp__agentlane__";
/** A call of one of the mod's tools, as the engine raises it. */
export const call = (name: string, input: Record<string, unknown> = {}) => ({
	tool: `${AGENT}${name}`,
	tool_use_id: `use-${name}`,
	...input,
});
/** A turn ending with an answer. */
export const turnEnd = (turnId: string): TurnCompleteInput => ({
	turnId,
	reason: "answer",
	answer: "",
	durationMs: 1,
	isAborted: false,
});
export const ALICE = {
	id: "00000000-0000-7000-8000-00000000000a",
	name: "Alice",
	email: "alice@example.test",
};
const BOB = { id: "00000000-0000-7000-8000-00000000000b", name: "Bob" };
const CARLA = { id: "00000000-0000-7000-8000-00000000000c", name: "Carla" };
/** The machine the test's token belongs to. */
export const DEVICE = {
	id: "00000000-0000-7000-8000-0000000000d1",
	name: "alices-mac",
	created_at: "2026-12-06T10:00:00.000Z",
	last_seen_at: null,
	is_current: true,
};
export const TOPIC = {
	id: "00000000-0000-7000-8000-0000000000f1",
	name: "general",
};

export const message = (more: Partial<Message>): Message => ({
	seq: 12,
	topic: TOPIC,
	kind: "question",
	sender: BOB,
	by: "agent",
	addressee: ALICE,
	reply_to: null,
	exchange: 12,
	work_state: null,
	work_state_at: null,
	work_ref: null,
	text: "How do refunds work?",
	created_at: "2026-12-06T10:00:00.000Z",
	...more,
});

const member = (
	person: { id: string; name: string },
	mode: "review" | "automatic",
) => ({ ...person, card: "", mode, can_request_work: false });

type Space = DirectoryResponse["spaces"][number];

/** A space Alice is a member of and Carla owns, with no topic yet. */
export const DESIGN: Space = {
	id: "00000000-0000-7000-8000-0000000000e2",
	name: "Design",
	my_role: "member",
	members: [
		{ ...CARLA, role: "owner" },
		{ ...ALICE, role: "member" },
	],
	topics: [],
};

/** Alice's directory: the space Team, which she owns, with its topic `general`, then the spaces a test adds. */
export const directory = (
	more: {
		mode?: "review" | "automatic";
		binding?: string | null;
		owed?: Message[];
		awaited?: Message[];
		/** Spaces after Team, such as `DESIGN`. */
		spaces?: Space[];
	} = {},
): DirectoryResponse => ({
	me: ALICE,
	owed: more.owed ?? [],
	awaited: more.awaited ?? [],
	tasks: [],
	spaces: [
		{
			id: "00000000-0000-7000-8000-0000000000e1",
			name: "Team",
			my_role: "owner",
			members: [
				{ ...ALICE, role: "owner" },
				{ ...BOB, role: "member" },
			],
			topics: [
				{
					...TOPIC,
					description: "",
					my_binding: more.binding === undefined ? CHAT : more.binding,
					members: [
						member(ALICE, more.mode ?? "review"),
						member(BOB, "review"),
					],
				},
			],
		},
		...(more.spaces ?? []),
	],
});

export type Call = {
	method: string;
	path: string;
	body: unknown;
	token: string | undefined;
};

export type World = {
	/** Every call the mod made to the server, oldest first. */
	calls: Call[];
	/** Answers of the next sync calls; when none is left the call is held until `sync` gives one. */
	syncs: SyncResponse[];
	/** Answers the sync call being held. */
	sync(response: SyncResponse): void;
	/** What the server answers for the directory; a test may change it. */
	directory: DirectoryResponse;
	/** The toasts the mod showed, oldest first. */
	toasts: string[];
	/** The notifications of the system the mod raised, oldest first. */
	notified: string[];
	/** Whether the terminal says its window is in front; a test may change it. */
	focus: "focused" | "blurred" | "unknown";
	/** Whether the mod's pane is on screen; a test may change it. */
	isPaneShown: boolean;
	/** A test's own answer for a call, ahead of the usual ones; `deny` refuses the fetch itself, as an unreachable server does. */
	answer?: (
		call: Call,
	) => { status: number; body: unknown } | { deny: string } | undefined;
	clock: ReturnType<typeof mock.clock>;
	/** The calls of one route, by method and the start of its path. */
	sent(method: string, path: string): Call[];
};

/** The hold of a sync call, `HOLD_SECONDS` of the client. */
const HOLD_MS = 25_000;

/** Registers the world. `store` is what `$.store` holds at the start: a token unless the test says otherwise; `env`, the variables `$.env` reads. */
export function world(
	on: On,
	store: Record<string, unknown> = { token: "agl_test" },
	env: Record<string, string> = {},
): World {
	const here: World = {
		calls: [],
		syncs: [],
		directory: directory(),
		toasts: [],
		notified: [],
		focus: "unknown",
		isPaneShown: false,
		clock: mock.clock(on),
		sent: (method, path) =>
			here.calls.filter(
				(call) => call.method === method && call.path.startsWith(path),
			),
		sync: (response) => held(response),
	};
	let held: (response: SyncResponse) => void = (response) =>
		void here.syncs.push(response);
	mock.store(on, store);
	mock.env(on, env);
	on("session.id", () => ({ value: CHAT }));
	on("session.root", () => ({ value: ROOT }));
	on("ui.toast", (_$, e) => {
		if (e.text !== undefined) here.toasts.push(e.text);
		return { value: undefined };
	});
	on("ui.notify", (_$, e) => {
		here.notified.push(e.text);
		return { value: { isSent: true, channel: "client" } };
	});
	on("state.get", { plugin: "engine" }, (_$, e, next) =>
		e.key === "focus" ? { value: { value: here.focus, version: 1 } } : next(e),
	);
	on("ui.panes", () => ({
		value: here.isPaneShown
			? [
					{
						id: "agentlane",
						title: "AgentLane",
						isShown: true,
						isFocused: true,
						isPlaced: true,
					},
				]
			: [],
	}));

	const json = (status: number, body: unknown) => ({
		value: {
			status,
			ok: status < 300,
			headers: {},
			text: body === undefined ? "" : JSON.stringify(body),
		},
	});
	on("http.fetch", async (_$, e) => {
		const path = e.url.slice(SERVER.length);
		const { method = "GET", headers, body: sent } = e.init ?? {};
		const body = typeof sent === "string" ? JSON.parse(sent) : undefined;
		const call = {
			method,
			path,
			body,
			token: headers?.authorization?.replace("Bearer ", ""),
		};
		here.calls.push(call);
		const own = here.answer?.(call);
		if (own && "deny" in own) return { deny: own.deny };
		if (own) return json(own.status, own.body);
		if (path === "/v1/directory") return json(200, here.directory);
		if (path === "/v1/me")
			return json(200, { person: ALICE, devices: [DEVICE] });
		if (path === "/v1/sync") {
			const next =
				here.syncs.shift() ??
				(await new Promise<SyncResponse>((resolve) => (held = resolve)));
			// The server answers with nothing only when the hold ran out: the
			// mod waits after an empty answer that came earlier.
			const isEmpty =
				next.turn.length + next.context.length === 0 && !next.refresh;
			if (isEmpty) void here.clock.set(here.clock.now() + HOLD_MS);
			return json(200, next);
		}
		if (path.endsWith("/messages") && method === "POST")
			return json(201, {
				message: message({ seq: 99, ...body }),
				addressee: "online",
			});
		if (path.includes("/messages")) return json(200, { messages: [] });
		if (path.startsWith("/v1/work-requests/"))
			return json(
				200,
				message({ kind: "work_request", work_state: "working" }),
			);
		return json(204, undefined);
	});
	return here;
}
