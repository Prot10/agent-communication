// The agent's calls in the transcript, drawn as the cards of the pane: its
// question in place of the `ask` call, with what came back in its exchange,
// and a drafted reply, with its presses, where `reply` wrote it, under the
// question it answers. The full view (ctrl+o) keeps the engine's rows, and so
// does a call that failed.
import {
	closesExchange,
	findMember,
	findTopic,
	whoSent,
} from "@agentlane/client-core";
import type { DirectoryResponse, Message } from "@agentlane/protocol";
import type { RenderChildren, RenderInput } from "claude-code";
import { type $, type Chat, TOOLS } from "./chat.ts";
import { cards } from "./panel.ts";
import { askedSeq, text } from "./tools.ts";

/** The card kit of one surface, as `cards` in `panel.ts` gives it. */
export type Kit = ReturnType<typeof cards>;

/** What opens an exchange's card: the fields of a card of something said; its `more` follows the replies. */
export type Opening = Parameters<Kit["said"]>[0];

/** What a message is, as the line above its words names it. */
const KIND: Record<Message["kind"], string> = {
	question: "Question",
	answer_question: "Question back",
	final_answer: "Answer",
	note: "Note",
	work_request: "Work request",
	work_result: "Result",
};

/** Who sent a message, from the side of the person `me`: their own agent, or the colleague as a frame names them. */
const sentBy = (message: Message, me?: string): string =>
	message.sender.id === me
		? message.by === "agent"
			? "your agent"
			: "you"
		: whoSent(message);

/**
 * One exchange as a card: what opened it, then every reply in it, oldest
 * first, each with what it is, who sent it, its number, and its words whole,
 * as they were sent. `me` is the person's id, so their own replies say so.
 * The `ask` card of the transcript; the panel's history of a topic can draw
 * an exchange with it too. `stamp`, when given, follows each reply's number
 * (the history says when each was sent; the transcript has its own times).
 */
export function exchangeCard(
	kit: Kit,
	opening: Opening,
	replies: readonly Message[],
	me?: string,
	stamp?: (message: Message) => string,
) {
	return kit.said({
		...opening,
		more: [
			...replies.map((one) =>
				kit.Box({
					flexDirection: "column",
					marginTop: 1,
					children: [
						kit.dim(
							`${closesExchange(one) || one.kind !== "final_answer" ? KIND[one.kind] : `Answer to #${one.reply_to}`} from ${sentBy(one, me)} (#${one.seq})${stamp ? ` · ${stamp(one)}` : ""}`,
						),
						kit.Text({ children: [one.text] }),
					],
				}),
			),
			...(opening.more ?? []),
		],
	});
}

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
	const kit = cards($, e, chat);
	const { Box, review, pill, dim, tagOf } = kit;
	const me = directory.me.id;
	// What reached this person: the store holds what reached others too, on other servers.
	const arrived = chat.arrived.filter((one) => one.addressee?.id === me);
	// On the terminal a row stands as the engine's do: a blank line above it, its text two columns in.
	const row = (...children: RenderChildren[]) => {
		const column = Box({ flexDirection: "column", gap: "md", children });
		return e.surface === "terminal"
			? Box({ marginTop: 1, paddingLeft: 2, children: [column] })
			: column;
	};

	if (e.props.tool === TOOLS.reply) {
		const seq = input.to_message;
		const draft = chat.drafts.find((one) => one.seq === seq);
		const status = draft
			? undefined
			: e.props.isRunning
				? dim(`Writing the reply to message #${seq}`)
				: dim(
						directory.owed.some((one) => one.seq === seq)
							? `The reply drafted to message #${seq} was discarded.`
							: `Reply to message #${seq} sent.`,
					);
		// The colleague's message this reply answers, whole, as it arrived.
		const asked =
			arrived.find((one) => one.seq === seq) ??
			directory.owed.find((one) => one.seq === seq);
		const card =
			asked &&
			exchangeCard(
				kit,
				{
					tag: tagOf(asked.topic),
					kind: KIND[asked.kind],
					byline: `From ${sentBy(asked, me)} (#${asked.seq})`,
					text: asked.text,
					isWhole: true,
				},
				[],
				me,
			);
		return row(card, draft ? review(draft) : status);
	}

	const asked = named(directory, input);
	const seq = askedSeq(e.props.output);
	const waits = directory.awaited.find(
		(one) => one.seq === seq || one.exchange === seq,
	);
	const asksBack = directory.owed.some(
		(one) => one.exchange === seq && one.kind === "answer_question",
	);
	const isWork = input.work === true;
	return row(
		exchangeCard(
			kit,
			{
				tag: tagOf(asked?.topic ?? { name: text(input.topic) }),
				kind: isWork ? "Work you asked for" : "Your question",
				states: [
					seq === undefined
						? dim("Sending")
						: waits?.work_state
							? pill(waits.work_state, "inactive")
							: waits
								? pill("Waiting", "warning")
								: asksBack
									? pill("Asked back", "warning")
									: pill(isWork ? "Closed" : "Answered", "success"),
				],
				byline: `To ${asked?.to.name ?? text(input.to)}${seq === undefined ? "" : ` (#${seq})`}`,
				text: text(input.text),
			},
			seq === undefined
				? []
				: arrived.filter((one) => one.exchange === seq && one.seq !== seq),
			me,
		),
	);
}

/** Nothing under a call drawn as a card, which says what its result does; undefined for any other result. */
export function resultRow($: $, e: RenderInput<"ToolResult">, chat: Chat) {
	return isCard(chat, e.props) ? $.ui.resolve(e).Box({}) : undefined;
}
