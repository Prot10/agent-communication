// The mod's entry: every hook is registered here, directly, as
// `claude plugin validate` asks.
import { answeringSeq, framedSeq } from "@agentlane/client-core";
import type { On, PluginOptions } from "claude-code";
import { type $, type Chat, chatOf, PANE } from "./chat.ts";
import { closeGate, gateOf, openGate, READ_ONLY, refusal } from "./gate.ts";
import { forgetForm, hasForm, managePane } from "./panel/manage.ts";
import { band, hint, openPane, pane } from "./panel.ts";
import { resultRow, toolRow } from "./rows.ts";
import { connect, keep } from "./sync.ts";
import {
	ANSWERING,
	fullName,
	PERMITTED,
	serve,
	UNKNOWN_QUESTION,
} from "./tools.ts";

let serverUrl = "";

/** The chat, with its loop running if the machine is linked: any event starts it again after a reload. */
async function awake($: $, ended?: string): Promise<Chat> {
	const chat = await chatOf($);
	await connect($, chat, serverUrl, ended);
	return chat;
}

export function register(on: On, options: PluginOptions) {
	serverUrl = String(options.server_url ?? "");

	on("session.start", async ($, e, next) => {
		const started = await next(e);
		for (const spec of [...ANSWERING, ...PERMITTED])
			await $.tool.register(spec);
		await $.command.register({
			name: "agentlane",
			description: "Open the AgentLane panel",
			immediate: true,
		});
		void awake($);
		return started;
	});

	// A clear starts a new chat: the old one's pending replies go to the bound
	// chat. A resume or a branch leaves the chat it came from as it was.
	on("session.load", async ($, e, next) => {
		const before = await $.session.id();
		const loaded = await next(e);
		if (loaded.id !== undefined && loaded.id !== before) {
			void awake(
				$,
				e.id === undefined && !e.messages?.length ? before : undefined,
			);
		}
		return loaded;
	});

	// The gate closes before anything else in a turn that answers a colleague,
	// and a hook that fails here closes it too.
	on("turn.start", async ($, e, next) => {
		if (e.agentId !== undefined) return next(e);
		const seq = answeringSeq(e.text);
		if (seq !== undefined) await closeGate($, e.turnId, seq);
		else if ((await gateOf($)) !== null) await openGate($);
		// Past this point nothing may close the gate on the person's own turn.
		const chat = await awake($).catch(() => undefined);
		// Only the message this chat was handed counts as delivered here.
		if (chat?.answering && chat.answering.message.seq === seq) {
			chat.answering.turnId = e.turnId;
			chat.loop?.delivered(chat.answering.framed);
		}
		// A work request the person accepted reaches the chat here, not through
		// the sync loop: kept, so the card of its result still shows it.
		const framed = framedSeq(e.text);
		const owed = chat?.directory?.owed.find((one) => one.seq === framed);
		if (chat && owed) await keep($, chat, owed).catch(() => {});
		return next(e);
	}).catch(async ($, e, next) => {
		if (e.agentId === undefined) await closeGate($, e.turnId, 0);
		return next(e);
	});

	on("turn.complete", async ($, e, next) => {
		const done = await next(e);
		if (e.agentId !== undefined) return done;
		const wasAnswering = (await gateOf($))?.turnId === e.turnId;
		if (wasAnswering) await openGate($);
		const chat = await chatOf($);
		if (chat.answering?.turnId === e.turnId) chat.answering.end();
		// A chat that works keeps the tasks it holds; one that only polls, or
		// only answers colleagues, lets them go.
		if (!wasAnswering) chat.loop?.active();
		return done;
	});

	on("tool.check", async ($, e, next) => {
		const gate = await gateOf($);
		if (gate === null) return next(e);
		const reason = await refusal($, gate, e);
		return reason === undefined ? next(e) : { decision: "deny", reason };
	}).catch((_$, e, next) =>
		next.called ? next(e) : { decision: "deny", reason: READ_ONLY },
	);

	// The same gate ahead of the permission check, where a mod's tools are
	// served: another mod's tool would otherwise run in an answering turn.
	on("tool.call", async ($, e, next) => {
		const gate = await gateOf($);
		if (gate === null) return next(e);
		const reason = await refusal($, gate, {
			tool: e.tool,
			input: e,
			agentId: e.agentId,
		});
		return reason === undefined ? next(e) : { deny: reason };
	}).catch((_$, e, next) => (next.called ? next(e) : { deny: READ_ONLY }));

	// In an answering turn the three tools serve the question it answers only.
	for (const spec of ANSWERING) {
		on("tool.call", { tool: fullName(spec) }, async ($, e) => {
			const chat = await awake($);
			const gate = await gateOf($);
			const question =
				chat.answering?.message.seq === gate?.seq
					? chat.answering?.message
					: undefined;
			return gate !== null && question === undefined
				? { deny: UNKNOWN_QUESTION }
				: serve($, chat, spec.name, e, question);
		});
	}
	for (const spec of PERMITTED) {
		on("tool.run", { tool: fullName(spec) }, async ($, e) =>
			serve($, await awake($), spec.name, e),
		);
	}

	on("command.run", { command: "agentlane" }, async ($) => {
		await openPane($, await awake($));
		return {};
	});

	on(
		"ui.render",
		{ component: "AbovePrompt" },
		async ($, e, next) =>
			(await band($, e, await chatOf($), serverUrl)) ?? next(e),
	);

	on("ui.render", { component: "PromptHint" }, async ($, e, next) => {
		const tail = [e.props.tail, hint(await chatOf($))].filter(Boolean);
		return next(
			tail.length > 0
				? { ...e, props: { ...e.props, tail: tail.join(" · ") } }
				: e,
		);
	});

	// A form of the Topics tab, while one is open, takes the panel's place.
	on("ui.render", { component: "Pane" }, async ($, e, next) => {
		if (e.requestId !== PANE) return next(e);
		const chat = await chatOf($);
		return hasForm(chat)
			? managePane($, e, chat, serverUrl)
			: pane($, e, chat, serverUrl);
	});

	on("ui.close", async ($, e, next) => {
		if (e.id === PANE) forgetForm(await chatOf($));
		return next(e);
	});

	on(
		"ui.render",
		{ component: "ToolUse" },
		async ($, e, next) => toolRow($, e, await chatOf($)) ?? next(e),
	);

	on(
		"ui.render",
		{ component: "ToolResult" },
		async ($, e, next) => resultRow($, e, await chatOf($)) ?? next(e),
	);
}
