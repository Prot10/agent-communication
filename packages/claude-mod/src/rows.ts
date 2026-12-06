// The agent's calls in the transcript, drawn as the cards of the pane: its
// question in place of the `ask` call, and a drafted reply, with its presses,
// where `reply` wrote it. The full view (ctrl+o) keeps the engine's rows, and
// so does a call that failed.
import { findMember, findTopic } from "@agentcomm/client-core";
import type { DirectoryResponse } from "@agentcomm/protocol";
import type { RenderInput } from "claude-code";
import { type $, type Chat, TOOLS } from "./chat.ts";
import { cards } from "./panel.ts";
import { askedSeq, text } from "./tools.ts";

/** Whether a call's row and its result's are the mod's to draw. */
const isCard = (
	chat: Chat,
	row: { tool: string; isErrored: boolean; isExpanded?: boolean },
): boolean =>
	(row.tool === TOOLS.ask || row.tool === TOOLS.reply) &&
	!row.isErrored &&
	!row.isExpanded &&
	chat.directory !== undefined;

/** The topic and the colleague an `ask` names, read as the tool reads them; undefined where it no longer finds them. */
function named(directory: DirectoryResponse, input: Record<string, unknown>) {
	try {
		const { topic } = findTopic(directory, text(input.topic));
		return { topic, to: findMember(directory, topic, text(input.to)) };
	} catch {
		return undefined;
	}
}

/** The agent's `ask` or `reply` as a card; undefined for a row that is not the mod's to draw. */
export function toolRow($: $, e: RenderInput<"ToolUse">, chat: Chat) {
	const { directory } = chat;
	if (!directory || !isCard(chat, e.props) || e.props.isInterrupted)
		return undefined;
	const input = e.props.input as Record<string, unknown>;
	const { Box, said, tagOf, review, pill, dim } = cards($, e, chat);
	// On the terminal a row stands as the engine's do: a blank line above it, its text two columns in.
	const row = (card: ReturnType<typeof dim>) =>
		e.surface === "terminal"
			? Box({ marginTop: 1, paddingLeft: 2, children: [card] })
			: card;

	if (e.props.tool === TOOLS.reply) {
		const seq = input.to_message;
		const draft = chat.drafts.find((one) => one.seq === seq);
		if (draft) return row(review(draft));
		if (e.props.isRunning)
			return row(dim(`Writing the reply to message #${seq}`));
		return row(
			dim(
				directory.owed.some((one) => one.seq === seq)
					? `The reply drafted to message #${seq} was discarded.`
					: `Reply to message #${seq} sent.`,
			),
		);
	}

	const asked = named(directory, input);
	const seq = askedSeq(e.props.output);
	const waits = directory.awaited.find((one) => one.seq === seq);
	const isWork = input.work === true;
	return row(
		said({
			tag: tagOf(asked?.topic ?? { name: text(input.topic) }),
			kind: isWork ? "Work you asked for" : "Your question",
			states: [
				seq === undefined
					? dim("Sending")
					: waits?.work_state
						? pill(waits.work_state, "inactive")
						: waits
							? pill("Waiting", "warning")
							: pill(isWork ? "Closed" : "Answered", "success"),
			],
			byline: `To ${asked?.to.name ?? text(input.to)}${seq === undefined ? "" : ` (#${seq})`}`,
			text: text(input.text),
		}),
	);
}

/** Nothing under a call drawn as a card, which says what its result does; undefined for any other result. */
export function resultRow($: $, e: RenderInput<"ToolResult">, chat: Chat) {
	return isCard(chat, e.props) ? $.ui.resolve(e).Box({}) : undefined;
}
