// The chat's connection: the token, the sync loop, and what arrives through
// it. A question starts a turn of its own; a reply enters the turn that
// runs; the rest is a row of context that starts nothing.
import {
	contextFrame,
	createClient,
	questionFrame,
	replyFrame,
	startSync,
	type Transport,
} from "@agentcomm/client-core";
import type { Message, SyncResponse } from "@agentcomm/protocol";
import {
	type $,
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
	if (chat.loop) return;
	// AGENTCOMM_TOKEN replaces the stored token, as GH_TOKEN does for gh: a
	// headless run cannot link in a browser. The name is a literal for the validator.
	const token =
		(await $.env.get("AGENTCOMM_TOKEN").catch(() => undefined)) ||
		(await $.store.get(TOKEN_KEY));
	if (typeof token !== "string" || token === "") return;
	const client = clientFor($, serverUrl, token);
	const cursorKey = `cursor:${chat.session}`;
	const loop = startSync({
		client,
		session: chat.session,
		ended,
		cursor: {
			read: async () => (await $.store.get(cursorKey)) as number | undefined,
			write: async (cursor) => void (await $.store.set(cursorKey, cursor)),
		},
		receive: (response) => receive($, chat, response),
		isCurrent: async () =>
			chat.loop === loop && (await $.session.id()) === chat.session,
		sleep: (ms) => $.clock.sleep(ms),
		report: (error) => failed($, chat, error),
	});
	chat.client = client;
	chat.loop = loop;
	void loop.done.then((why) => {
		if (chat.loop !== loop) return;
		chat.loop = undefined;
		if (why === "unlinked") {
			chat.client = undefined;
			chat.directory = undefined;
			redraw($);
		}
	});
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
	if (fresh.length > 0 || response.refresh) await refresh($, chat);
	for (const message of fresh) {
		chat.handled.add(message.seq);
		chat.queue = chat.queue
			.then(() => deliver($, chat, message))
			.catch((error) => failed($, chat, error));
	}
}

/**
 * One at a time, so that a colleague's reply never enters the turn that
 * answers another colleague: a question's turn must end before the next
 * delivery is submitted.
 */
async function deliver($: $, chat: Chat, message: Message): Promise<void> {
	if (message.kind === "final_answer" || message.kind === "work_result") {
		await $.prompt.submit({ text: replyFrame(message, TOOLS), wait: false });
		chat.loop?.delivered(message.seq);
		return;
	}
	const ended = new Promise<void>((resolve) => {
		chat.answering = { hasStarted: false, end: resolve };
	});
	// Resolves when the turn starts; `turn.start` closes the gate on it and reports the delivery.
	await $.prompt.submit({
		text: questionFrame(message, modeIn(chat, message.topic.id), TOOLS),
	});
	if (chat.answering) chat.answering.hasStarted = true;
	await ended;
	chat.answering = undefined;
}
