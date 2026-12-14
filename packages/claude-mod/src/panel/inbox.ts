// The Inbox tab: what waits on the person. Drafts to review first (a draft
// being edited shows its field), then work requests, then questions with no
// draft.
import type { RenderChildren, RenderInput } from "claude-code";
import { type $, type Chat, redraw } from "../chat.ts";
import {
	draftKind,
	from,
	isWaitingWork,
	isWork,
	type Kit,
	press,
	saveDraft,
	typed,
	undrafted,
	waiting,
} from "../panel.ts";
import { hintColumns, rowsFor, SAVE } from "./layout.ts";

export function inboxCards(
	$: $,
	e: RenderInput<"Pane">,
	chat: Chat,
	kit: Kit,
): RenderChildren[] {
	const {
		Button,
		Input,
		dim,
		row,
		card,
		answers,
		message,
		draftTag,
		addressed,
		review,
		request,
	} = kit;
	const owed = undrafted(chat);
	const reviews = chat.drafts.map((draft) => {
		const text = typed.get(draft.seq);
		if (text === undefined) return review(draft);
		return card(
			draftTag(draft),
			draftKind(draft),
			[],
			[
				dim(addressed(draft), 4),
				Input({
					key: `draft-${draft.seq}`,
					placeholder: "Write the reply",
					rows: rowsFor(text, e.props.bodyColumns - hintColumns(SAVE)),
					value: draft.text,
					submitLabel: SAVE,
					onInput: (now) => void typed.set(draft.seq, now),
					onSubmit: (now) =>
						void press($, chat, () => saveDraft($, draft, now))(),
				}),
				row(
					Button({
						key: `save-${draft.seq}`,
						label: "Save",
						variant: "primary",
						onPress: press($, chat, () =>
							saveDraft($, draft, typed.get(draft.seq) ?? draft.text),
						),
					}),
					Button({
						key: `cancel-${draft.seq}`,
						label: "Cancel",
						onPress: () => {
							typed.delete(draft.seq);
							redraw($);
						},
					}),
				),
			],
		);
	});
	const requests = owed.filter(isWaitingWork).map(request);
	const questions = owed
		.filter((one) => !isWork(one))
		.map((question) =>
			message(
				question,
				question.kind === "answer_question" ? "Question back" : "Question",
				from(question),
				[
					dim(
						{
							here: "No reply is drafted yet. Ask your agent to answer.",
							elsewhere: "The chat you bound to this topic answers it.",
							nowhere:
								"No chat of yours answers in this topic. Bind one in Topics.",
						}[answers(question.topic.id)],
					),
				],
			),
		);
	return [...reviews, ...requests, ...questions];
}

/**
 * The Inbox's first line when it holds more than one thing: what kinds wait,
 * so a pane that shows one card says what is below it.
 */
export function inboxSummary(chat: Chat, kit: Kit): RenderChildren {
	return kit.dim(waiting(chat).words.join(" · "));
}
