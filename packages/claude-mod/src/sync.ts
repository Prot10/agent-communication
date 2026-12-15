// The chat's connection: the token, the sync loop, and what arrives through
// it. A question starts a turn of its own, and so does the answer to a
// question back this chat asked (the turn answers the message it was asked
// on); a reply that closes an exchange enters the turn that runs; the rest is
// a row of context that starts nothing.
import {
	answeredBackFrame,
	closesExchange,
	contextFrame,
	createClient,
	questionFrame,
	replyFrame,
	startSync,
	type Transport,
} from "@agentlane/client-core";
import type { Message, SyncResponse } from "@agentlane/protocol";
import {
	type $,
	announce,
	type Chat,
	failed,
	modeIn,
	redraw,
	refresh,
	TOOLS,
} from "./chat.ts";

const TOKEN_KEY = "token";

const transport =
	($: $): Transport =>
	async (url, init) => {
		const { status, text } = await $.http.fetch(url, init);
		return { status, text };
	};

export const clientFor = ($: $, serverUrl: string, token?: string) =>
	createClient(transport($), serverUrl, token);

export const storeToken = ($: $, token: string) =>
	$.store.set(TOKEN_KEY, token);
export const forgetToken = ($: $) => $.store.delete(TOKEN_KEY);

/**
 * Where a message that reached the chat as a turn is kept, so its card still
 * shows it after a restart: under the person it reached, since numbers are
 * a server's and chats of other servers share the store.
 */
const ARRIVED = "message:";
const arrivedKey = (message: Message): string =>
	`${ARRIVED}${message.addressee?.id ?? "none"}:${message.seq}`;

/** Adds messages to what the chat holds, each once, in the order of their numbers. */
const adding = (chat: Chat, messages: Message[]): void => {
	const known = new Set(chat.arrived.map(arrivedKey));
	chat.arrived = [
		...chat.arrived,
		...messages.filter((one) => !known.has(arrivedKey(one))),
	].sort((a, b) => a.seq - b.seq);
};

/** Reads back the messages kept by any chat of this person. */
async function recall($: $, chat: Chat): Promise<void> {
	const kept: Message[] = [];
	for (const key of await $.store.keys()) {
		if (!key.startsWith(ARRIVED)) continue;
		const one = (await $.store.get(key)) as Message | undefined;
		if (one) kept.push(one);
	}
	adding(chat, kept);
}

/** Keeps a message that reached the chat, and draws its card again. */
export async function keep($: $, chat: Chat, message: Message): Promise<void> {
	adding(chat, [message]);
	redraw($);
	await $.store.set(arrivedKey(message), message);
}

/**
 * Starts the chat's loop if the machine is linked and none runs. `ended` is
 * the chat this one replaced, whose pending replies the server then sends to
 * the bound chat.
 */
export async function connect(
	$: $,
	chat: Chat,
	serverUrl: string,
	ended?: string,
): Promise<void> {
	if (chat.loop || chat.isConnecting) return;
	chat.isConnecting = true;
	try {
		await start($, chat, serverUrl, ended);
	} finally {
		chat.isConnecting = false;
	}
}

async function start(
	$: $,
	chat: Chat,
	serverUrl: string,
	ended?: string,
): Promise<void> {
	// AGENTLANE_TOKEN replaces the stored token, as GH_TOKEN does for gh: a
	// headless run cannot link in a browser. AGENTCOMM_TOKEN, its name before
	// the project was renamed, is read when it is unset. The names are
	// literals for the validator.
	const token =
		(await $.env.get("AGENTLANE_TOKEN").catch(() => undefined)) ||
		(await $.env.get("AGENTCOMM_TOKEN").catch(() => undefined)) ||
		(await $.store.get(TOKEN_KEY));
	if (typeof token !== "string" || token === "") return;
	const client = clientFor($, serverUrl, token);
	const cursorKey = `cursor:${chat.session}`;
	// A call that failed left its sentence in the panel, or the directory
	// unread: the first sync that works reads the directory again, which takes
	// the sentence away.
	let hasFailed = false;
	const loop = startSync({
		client,
		session: chat.session,
		ended,
		cursor: {
			read: async () => (await $.store.get(cursorKey)) as number | undefined,
			write: async (cursor) => void (await $.store.set(cursorKey, cursor)),
		},
		receive: async (response) => {
			const isStale = hasFailed || !chat.directory;
			await receive($, chat, {
				...response,
				refresh: response.refresh || isStale,
			});
			hasFailed &&= chat.problem !== undefined;
		},
		isCurrent: async () =>
			chat.loop === loop && (await $.session.id()) === chat.session,
		sleep: (ms) => $.clock.sleep(ms),
		now: () => $.clock.now(),
		report: (error) => {
			hasFailed = true;
			failed($, chat, error);
		},
	});
	chat.client = client;
	chat.loop = loop;
	await recall($, chat).catch((error) => failed($, chat, error));
	void loop.done.then(
		(why) => {
			if (chat.loop !== loop) return;
			chat.loop = undefined;
			if (why === "unlinked") {
				chat.client = undefined;
				chat.directory = undefined;
				redraw($);
			}
		},
		// The loop failed outside a call: the next event starts another.
		(error) => {
			if (chat.loop === loop) chat.loop = undefined;
			failed($, chat, error);
		},
	);
	await refresh($, chat).catch((error) => failed($, chat, error));
}

/** Stops the chat's loop at its next step and forgets what it read. */
export function disconnect(chat: Chat): void {
	chat.loop = undefined;
	chat.client = undefined;
	chat.directory = undefined;
}

async function receive(
	$: $,
	chat: Chat,
	response: SyncResponse,
): Promise<void> {
	if (response.context.length > 0) {
		await $.session.append({
			message: {
				type: "user",
				content: [{ type: "text", text: contextFrame(response.context) }],
			},
		});
	}
	const fresh = response.turn.filter(
		(message) => !chat.handled.has(message.seq),
	);
	// A directory that cannot be read must not fail the answer: its context
	// row is already in the chat, and a retry would append it again.
	if (fresh.length > 0 || response.refresh)
		await refresh($, chat).catch((error) => failed($, chat, error));
	for (const message of fresh) {
		chat.handled.add(message.seq);
		chat.queue = chat.queue
			.then(() => deliver($, chat, message))
			.catch((error) => {
				chat.handled.delete(message.seq);
				failed($, chat, error);
			});
	}
}

/**
 * One at a time, so that a colleague's reply never enters the turn that
 * answers another colleague: the turn of a question must end before the next
 * delivery is submitted. A prompt that did not enter (the chat changed, Claude
 * Code dropped it) is not reported: the server sends the message again.
 */
async function deliver($: $, chat: Chat, message: Message): Promise<void> {
	const retryLater = () => void chat.handled.delete(message.seq);
	if (!chat.loop || (await $.session.id()) !== chat.session)
		return retryLater();
	await keep($, chat, message);
	// The answer to a question back: the message it was asked on is owed again.
	const question = closesExchange(message)
		? undefined
		: message.kind === "final_answer"
			? await owedIn($, chat, message)
			: undefined;
	if (question) return answerTurn($, chat, message, question, retryLater);
	if (message.kind === "final_answer" || message.kind === "work_result") {
		const entered = await $.prompt.submit({
			text: replyFrame(message, TOOLS),
			wait: false,
		});
		if (entered.drop !== undefined) return retryLater();
		chat.loop?.delivered(message.seq);
		void announce(
			$,
			message.kind === "work_result"
				? `${message.sender.name} sent the result of your work request #${message.exchange}`
				: closesExchange(message)
					? `${message.sender.name} answered your question #${message.exchange}`
					: `${message.sender.name} answered your question back #${message.reply_to}`,
		);
		return;
	}
	await answerTurn($, chat, message, message, retryLater);
}

/**
 * A turn that answers `question`, started by `message`: the question itself,
 * or the answer to a question back this chat asked on it. `turn.start`
 * recognises the turn, closes the gate on it and reports `message` delivered;
 * `turn.complete` of that same turn ends the wait.
 */
async function answerTurn(
	$: $,
	chat: Chat,
	message: Message,
	question: Message,
	retryLater: () => void,
): Promise<void> {
	const ended = new Promise<void>((resolve) => {
		chat.answering = { message: question, framed: message.seq, end: resolve };
	});
	const mode = modeIn(chat, message.topic.id);
	const entered = await $.prompt.submit({
		text:
			message === question
				? questionFrame(message, mode, TOOLS)
				: answeredBackFrame(message, question, mode, TOOLS),
	});
	if (entered.drop === undefined) {
		if (message !== question)
			void announce(
				$,
				`${message.sender.name} answered your question back #${message.reply_to}`,
			);
		await ended;
	} else retryLater();
	chat.answering = undefined;
}

/** The message of `message`'s exchange that this person owes now, read again from the server when the directory lacks it. */
async function owedIn(
	$: $,
	chat: Chat,
	message: Message,
): Promise<Message | undefined> {
	const find = () =>
		chat.directory?.owed.find(
			(one) =>
				one.topic.id === message.topic.id &&
				(one.exchange ?? one.seq) === message.exchange,
		);
	if (find()) return find();
	await refresh($, chat).catch(() => {});
	return find();
}
