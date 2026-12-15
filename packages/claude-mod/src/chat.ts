// What the mod holds for one chat: its connection to the server and what it
// last read there. Kept by session id, since the app may run several chats
// on one copy of this module.
import type { Client, SyncLoop } from "@agentlane/client-core";
import type {
	DirectoryResponse,
	Message,
	Mode,
	Topic,
} from "@agentlane/protocol";
import type { EngineInterface } from "claude-code";

export type $ = EngineInterface;

export const PLUGIN = "agentlane";
export const tool = (name: string): string => `mcp__${PLUGIN}__${name}`;
/** The tools a frame tells the agent to call. */
export const TOOLS = { ask: tool("ask"), reply: tool("reply") };
export const PANE = PLUGIN;
export const TITLE = "AgentLane";

/** A reply written while its topic is in review mode, kept in `$.store` until the person sends or discards it. */
export type Draft = {
	seq: number;
	userId: string;
	topicId: string;
	topicName: string;
	to: string;
	kind: "final_answer" | "answer_question" | "work_result";
	outcome?: "completed" | "failed";
	text: string;
	/** Who wrote the text as it stands: the person, once they edited it. */
	by: "agent" | "person";
	session: string;
};
export const draftKey = (seq: number): string => `draft:${seq}`;

export type Chat = {
	session: string;
	client?: Client;
	directory?: DirectoryResponse;
	drafts: Draft[];
	/** The colleagues' messages that reached a chat of this store as a turn, by number: the transcript's cards show those that reached this person whole. */
	arrived: Message[];
	loop?: SyncLoop;
	/** Turn items handed to the queue, so one the server repeats is not delivered twice. */
	handled: Set<number>;
	/** Deliveries, one at a time. */
	queue: Promise<void>;
	/**
	 * The question submitted to this chat, the message whose frame was
	 * submitted (the question, or the answer to a question back asked on it),
	 * the turn that answers it once it has started, and what ends the wait for
	 * that turn.
	 */
	answering?: {
		message: Message;
		framed: number;
		turnId?: string;
		end: () => void;
	};
	/** A loop is being started. */
	isConnecting?: boolean;
	/** A linking under way: what the person types, where, and for how many minutes the code holds. */
	link?: { userCode: string; url: string; minutes: number };
	/** A link flow is running, from the press to its end, the code not yet shown included. */
	isLinking?: boolean;
	/** How the last link flow ended without a link: its code expired, the server refused it, or it failed otherwise (the sentence is `problem`). Cleared by the next press. */
	linkEnd?: "expired" | "refused" | "failed";
	/** The last failure, shown in the panel until something works again. */
	problem?: string;
};

const chats = new Map<string, Chat>();

export async function chatOf($: $): Promise<Chat> {
	const session = await $.session.id();
	let chat = chats.get(session);
	if (!chat) {
		chat = {
			session,
			drafts: [],
			arrived: [],
			handled: new Set(),
			queue: Promise.resolve(),
		};
		chats.set(session, chat);
	}
	return chat;
}

export const redraw = ($: $): void => void $.ui.invalidate("ui.render");

/**
 * Tells the person that something arrived: a toast in the chat, and a
 * notification of the system unless the terminal says its window is in front.
 */
export async function announce($: $, text: string): Promise<void> {
	$.ui.toast(text);
	const focus = await $.state.get({ plugin: "engine", key: "focus" });
	if (focus.value !== "focused")
		await $.ui.notify(text, { title: TITLE }).catch(() => {});
}

/**
 * Reads the directory and this person's drafts again, and draws every
 * surface. A work request starts no turn, so one that was not there at the
 * last read, in a topic this chat answers, is told to the person: the band
 * holds its presses.
 */
export async function refresh($: $, chat: Chat): Promise<void> {
	if (!chat.client) return redraw($);
	const known = chat.directory?.owed.map((one) => one.seq);
	const directory = await chat.client.directory();
	const drafts: Draft[] = [];
	for (const key of await $.store.keys()) {
		if (!key.startsWith("draft:")) continue;
		const draft = (await $.store.get(key)) as Draft | undefined;
		if (draft?.userId === directory.me.id) drafts.push(draft);
	}
	chat.directory = directory;
	chat.drafts = drafts;
	chat.problem = undefined;
	redraw($);
	for (const one of known ? directory.owed : []) {
		if (
			one.kind === "work_request" &&
			!known?.includes(one.seq) &&
			bindingOf(chat, one.topic.id) === chat.session
		)
			void announce(
				$,
				`${one.sender.name} asks you to work in ${one.topic.name}`,
			);
	}
}

/** Notes a failure for the panel; the sentence is the server's when it refused. */
export function failed($: $, chat: Chat, error: unknown): void {
	chat.problem = error instanceof Error ? error.message : String(error);
	redraw($);
}

export const allTopics = (directory: DirectoryResponse): Topic[] =>
	directory.spaces.flatMap((space) => space.topics);

/** The chat this person bound to a topic, as the directory last said. */
export const bindingOf = (chat: Chat, topicId: string) =>
	chat.directory &&
	allTopics(chat.directory).find((one) => one.id === topicId)?.my_binding;

/** How this person's chat answers in a topic; review when the directory does not say. */
export function modeIn(chat: Chat, topicId: string): Mode {
	const me = chat.directory?.me.id;
	const topic =
		chat.directory &&
		allTopics(chat.directory).find((one) => one.id === topicId);
	return topic?.members.find((member) => member.id === me)?.mode ?? "review";
}
