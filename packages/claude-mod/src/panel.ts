// What the person sees and presses: the band above the prompt, with the
// first thing they can settle in a press, and a pane of tabs: what waits on
// them, what they wait on, the topics, the work their agent holds and, last,
// the account. Each thing is a card under its topic's colour. Sending a
// drafted reply, accepting work, binding a chat and switching a topic to
// automatic are presses here, never calls of the agent.
import { Refused, workFrame } from "@agentlane/client-core";
import type { Device, Message } from "@agentlane/protocol";
import type { RenderChildren, RenderInput, RenderSurface } from "claude-code";
import {
	type $,
	bindingOf,
	type Chat,
	type Draft,
	draftKey,
	failed,
	PANE,
	redraw,
	refresh,
	TITLE,
	TOOLS,
} from "./chat.ts";
import { machineName } from "./machine.ts";
import { accountCards } from "./panel/account.ts";
import { FOLD_ROWS, unfolded, wrappedRows } from "./panel/fold.ts";
import { historyView } from "./panel/history.ts";
import { inboxCards, inboxSummary } from "./panel/inbox.ts";
import { strip, TAB, type Tab } from "./panel/layout.ts";
import { taskCards } from "./panel/tasks.ts";
import { topicCards } from "./panel/topics.ts";
import { waitingCards } from "./panel/waiting.ts";
import { shapes, type Tag, tagger } from "./shapes.ts";
import {
	clientFor,
	connect,
	disconnect,
	forgetToken,
	storeToken,
} from "./sync.ts";
import { listed, sendable } from "./tools.ts";

/** Opens the pane, on a tab when one is named, and reads the server again: it shows what holds now, not what the last sync left. */
export async function openPane($: $, chat: Chat, tab?: Tab): Promise<void> {
	if (tab) await $.state.set(TAB, tab);
	await $.ui.open({ id: PANE, title: TITLE, focus: true, closeOnEscape: true });
	void refresh($, chat).catch((error) => failed($, chat, error));
}

/** Runs what a press asked for and reads the server again; a failure becomes the panel's notice. */
export const press =
	($: $, chat: Chat, act: () => Promise<unknown> = async () => undefined) =>
	() =>
		act()
			.then(() => refresh($, chat))
			.catch((error) => failed($, chat, error));

export const isWaitingWork = (message: Message) =>
	message.kind === "work_request" && message.work_state === "submitted";
export const isWork = (message: Message) => message.kind === "work_request";

/** The machines of this person, read when the pane asks for them. */
export const machines = new Map<Chat, Device[]>();

/** The drafts being edited, each with what its field holds: Save has no other way to read it. */
export const typed = new Map<number, string>();

/** The server's code for a linking request past its time (RFC 8628, 3.5), which the mod also gives one it stopped waiting for. */
const EXPIRED = "expired_token";

/** Puts text on the clipboard of the surface that pressed; says so, or says to type it when it did not reach one. */
async function copyText(
	$: $,
	what: string,
	text: string,
	surface: RenderSurface,
): Promise<void> {
	const copied = await $.ui.copy({ text, surface });
	$.ui.toast(
		copied.isCopied
			? `${what} copied`
			: `Could not copy the ${what.toLowerCase()} (${copied.reason}): type it by hand.`,
	);
}

/**
 * Links this machine: shows the code to type on the server's page, then waits
 * for the approval. A code that runs out of time ends the flow as the server's
 * `expired_token` does, so the person is told either way.
 */
async function link($: $, chat: Chat, serverUrl: string): Promise<void> {
	const client = clientFor($, serverUrl);
	const grant = await client.startLink(await machineName($));
	chat.link = {
		userCode: grant.user_code,
		url: grant.verification_uri,
		minutes: Math.round(grant.expires_in / 60),
	};
	redraw($);
	try {
		for (let waited = 0; waited < grant.expires_in; waited += grant.interval) {
			await $.clock.sleep(grant.interval * 1000);
			const token = await client.pollLink(grant.device_code);
			if (token === undefined) continue;
			await storeToken($, token);
			await connect($, chat, serverUrl);
			$.ui.toast("This machine is linked.");
			return;
		}
		throw new Refused(400, EXPIRED, "The code expired.");
	} finally {
		chat.link = undefined;
		redraw($);
	}
}

/**
 * The Link press: starts the link flow and returns at once. The flow waits
 * for the approval for minutes, and a press that awaits it runs past the 10 s
 * the engine gives a hook (HookBudget), whose `$.clock.sleep` counts against
 * it; work left running after a hook returns goes on, as the sync loop does.
 * The code, the end and a failure reach the band and the pane through
 * `chat.link`, the read after it and `chat.problem`, each with a redraw. A
 * press while a flow runs starts no second one.
 */
const linkPress = ($: $, chat: Chat, serverUrl: string) => () => {
	if (chat.isLinking) return;
	chat.isLinking = true;
	chat.problem = undefined;
	chat.linkEnd = undefined;
	void link($, chat, serverUrl)
		.then(() => refresh($, chat))
		.catch((error) => {
			chat.linkEnd = !(error instanceof Refused)
				? "failed"
				: error.code === EXPIRED
					? "expired"
					: "refused";
			failed($, chat, error);
		})
		.finally(() => {
			chat.isLinking = false;
		});
};

/** Revokes this machine's token on the server and forgets it here. */
export async function unlink($: $, chat: Chat): Promise<void> {
	const current = (await chat.client?.me())?.devices.find(
		(device) => device.is_current,
	);
	if (current) await chat.client?.revoke(current.id);
	await forgetToken($);
	disconnect(chat);
	machines.delete(chat);
}

async function sendDraft($: $, chat: Chat, draft: Draft): Promise<void> {
	await chat.client?.send(draft.topicId, sendable(draft));
	await discardDraft($, draft);
}

async function discardDraft($: $, draft: Draft): Promise<void> {
	await $.store.delete(draftKey(draft.seq));
	typed.delete(draft.seq);
}

/** Keeps the person's edit of a draft and closes its field. */
export async function saveDraft(
	$: $,
	draft: Draft,
	text: string,
): Promise<void> {
	if (text !== draft.text)
		await $.store.set(draftKey(draft.seq), {
			...draft,
			text,
			by: "person",
		} satisfies Draft);
	typed.delete(draft.seq);
}

/** Starts the work the person accepted, in a turn that counts as theirs. */
async function acceptWork($: $, chat: Chat, request: Message): Promise<void> {
	await chat.client?.work(request.seq, "accept");
	const entered = await $.prompt.submit({
		text: workFrame(request, TOOLS),
		consent: `Accepted work request #${request.seq} from ${request.sender.name} in the AgentLane panel`,
	});
	if (entered.drop !== undefined) {
		throw new Error(
			`Work request #${request.seq} is accepted, but Claude Code did not start it (${entered.drop}). Ask your agent to do it.`,
		);
	}
}

const count = (n: number, one: string, many: string): string =>
	`${n} ${n === 1 ? one : many}`;

/** What the person owes and no draft answers yet. */
export const undrafted = (chat: Chat): Message[] =>
	(chat.directory?.owed ?? []).filter(
		(message) => !chat.drafts.some((draft) => draft.seq === message.seq),
	);

/** What waits on the person, counted and in words: the band's row and the minimised pane. */
export function waiting(chat: Chat): { total: number; words: string[] } {
	const owed = undrafted(chat);
	const counts = [
		[chat.drafts.length, "reply to review", "replies to review"],
		[owed.filter(isWaitingWork).length, "work request", "work requests"],
		[
			owed.filter((message) => !isWork(message)).length,
			"question owed",
			"questions owed",
		],
	] as const;
	return {
		total: counts.reduce((sum, [n]) => sum + n, 0),
		words: counts
			.filter(([n]) => n > 0)
			.map(([n, one, many]) => count(n, one, many)),
	};
}

/** Who sent a message, and the number the agent knows it by. */
export const from = (message: Message): string =>
	`From ${message.sender.name} (#${message.seq})`;

/** What a draft is, as its card names it. */
export const draftKind = (draft: Draft): string =>
	draft.kind === "work_result"
		? `Work result to review: ${draft.outcome ?? "completed"}`
		: draft.kind === "answer_question"
			? "Question back to review"
			: "Reply to review";

/**
 * The cards of what is said between the person and their colleagues, with
 * their presses: the same in the pane, in the band and in the transcript.
 * The band's are compact: whom a card is for stands beside its name, and its
 * words are cut to three lines.
 */
export function cards($: $, e: Parameters<typeof shapes>[1], chat: Chat) {
	const all = shapes($, e);
	const { Text, Button, dim, row, pill, card } = all;
	const isCompact = e.component === "AbovePrompt";
	const tagOf = tagger(chat.directory);
	/** Where the person's answer in a topic comes from: this chat, another of theirs, or none. */
	const answers = (topicId: string): "here" | "elsewhere" | "nowhere" => {
		const binding = bindingOf(chat, topicId);
		return binding === chat.session
			? "here"
			: binding
				? "elsewhere"
				: "nowhere";
	};
	/** A card of something said: whom it is from or for, its words, then what belongs to it. Outside the band a draft shows whole: Edit opens the rest of one the band cut. */
	const said = (one: {
		tag: Tag;
		kind: string;
		states?: RenderChildren[];
		byline: string;
		text: string;
		isWhole?: boolean;
		/** The message's number: in the pane, long words of a message fold under More. */
		seq?: number;
		more?: RenderChildren[];
	}) => {
		const { seq, states = [] } = one;
		const isFoldable =
			e.component === "Pane" &&
			!one.isWhole &&
			seq !== undefined &&
			wrappedRows(one.text, e.props.bodyColumns) > FOLD_ROWS;
		const isOpen = isFoldable && unfolded.has(seq);
		const maxLines = isCompact
			? 3
			: one.isWhole || isOpen
				? undefined
				: isFoldable
					? FOLD_ROWS
					: 8;
		const words = Text({
			...(maxLines ? { maxLines } : {}),
			children: [one.text],
		});
		const more = [
			isFoldable &&
				Button({
					key: `fold-${seq}`,
					label: isOpen ? "Less" : "More",
					plain: true,
					dimColor: true,
					onPress: () => {
						if (isOpen) unfolded.delete(seq);
						else unfolded.add(seq);
						redraw($);
					},
				}),
			...(one.more ?? []),
		];
		return isCompact
			? card(
					one.tag,
					one.kind,
					[...states, dim(one.byline, 1)],
					[words, ...more],
				)
			: card(one.tag, one.kind, states, [dim(one.byline, 4), words, ...more]);
	};
	const message = (
		one: Message,
		kind: string,
		byline: string,
		more: RenderChildren[] = [],
		states: RenderChildren[] = [
			one.work_state && pill(one.work_state, "inactive"),
		],
	) =>
		said({
			tag: tagOf(one.topic),
			kind,
			states,
			byline,
			text: one.text,
			seq: one.seq,
			more,
		});
	const draftTag = (draft: Draft): Tag =>
		tagOf({ id: draft.topicId, name: draft.topicName });
	/** Whom a draft is for, with the question it answers while the directory holds it. */
	const addressed = (draft: Draft): string => {
		const question = chat.directory?.owed.find((one) => one.seq === draft.seq);
		return question
			? `To ${draft.to}, who asked (#${draft.seq}): ${question.text}`
			: `To ${draft.to}, for message #${draft.seq}`;
	};
	return {
		...all,
		tagOf,
		answers,
		said,
		message,
		draftTag,
		addressed,
		/** A drafted reply as the person reads it, with what they may do with it. Its field opens in the pane. */
		review: (draft: Draft) =>
			said({
				tag: draftTag(draft),
				kind: draftKind(draft),
				states: [draft.by === "person" && pill("Edited by you", "inactive")],
				byline: addressed(draft),
				text: draft.text,
				isWhole: true,
				more: [
					row(
						Button({
							key: `send-${draft.seq}`,
							label: "Send",
							variant: "primary",
							onPress: press($, chat, () => sendDraft($, chat, draft)),
						}),
						Button({
							key: `edit-${draft.seq}`,
							label: "Edit",
							onPress: () => {
								typed.set(draft.seq, draft.text);
								return e.component === "Pane"
									? redraw($)
									: openPane($, chat, "inbox");
							},
						}),
						Button({
							key: `discard-${draft.seq}`,
							label: "Discard",
							onPress: press($, chat, () => discardDraft($, draft)),
						}),
					),
				],
			}),
		/** A work request that waits for the person, who accepts it in the chat bound to its topic. */
		request: (one: Message) =>
			message(
				one,
				"Work request",
				from(one),
				answers(one.topic.id) === "here"
					? [
							row(
								Button({
									key: `accept-${one.seq}`,
									label: "Accept",
									variant: "primary",
									onPress: press($, chat, () => acceptWork($, chat, one)),
								}),
								Button({
									key: `decline-${one.seq}`,
									label: "Decline",
									onPress: press($, chat, async () =>
										chat.client?.work(one.seq, "decline"),
									),
								}),
							),
							dim(
								"If you accept, your agent does it in this chat, under this chat's permissions.",
							),
						]
					: [
							dim(
								answers(one.topic.id) === "elsewhere"
									? "Accept it in the chat you bound to this topic."
									: "No chat of yours answers in this topic. Bind one in Topics to accept it.",
							),
						],
				[],
			),
	};
}

/** What the tabs of the pane draw with: the shapes and the shared cards. */
export type Kit = ReturnType<typeof cards>;

/**
 * The band: the first thing the person can settle in a press, as its card,
 * then how much waits when that is more. Undefined when nothing needs them,
 * and while the pane shows it all.
 */
export async function band(
	$: $,
	e: RenderInput<"AbovePrompt">,
	chat: Chat,
	serverUrl: string,
) {
	const { Text, Button, Link, column, row, answers, review, request } = cards(
		$,
		e,
		chat,
	);
	const say = (text: RenderChildren, label: string, onPress: () => unknown) =>
		row(
			Text({
				children: [
					Text({ weight: "semibold", children: [TITLE] }),
					" · ",
					text,
				],
			}),
			Button({ key: "open", label, onPress }),
		);
	const open = () => openPane($, chat, "inbox");
	if ((await $.ui.panes()).some((one) => one.id === PANE && one.isShown))
		return undefined;
	if (chat.link)
		return say(
			Text({
				children: [
					`type the code ${chat.link.userCode} at `,
					Link({ href: chat.link.url }),
				],
			}),
			"Open panel",
			open,
		);
	if (!chat.client) {
		const startOver = linkPress($, chat, serverUrl);
		if (chat.linkEnd === "expired")
			return say("the code expired", "Start again", startOver);
		// The server's sentence is short; another failure's is long, and the pane says it.
		if (chat.linkEnd === "refused")
			return say(`linking stopped: ${chat.problem}`, "Try again", startOver);
		if (chat.linkEnd === "failed")
			return say("linking stopped", "Try again", startOver);
		return say("this machine is not linked", "Link", startOver);
	}
	const draft = chat.drafts[0];
	const work = undrafted(chat).find(
		(one) => isWaitingWork(one) && answers(one.topic.id) === "here",
	);
	const first = draft ? review(draft) : work && request(work);
	const { total, words } = waiting(chat);
	const rest = [
		...(first && total === 1 ? [] : words),
		...(chat.problem ? [chat.problem] : []),
	];
	const more = rest.length > 0 && say(rest.join(" · "), "Open panel", open);
	return first ? column("sm", [first, more]) : more || undefined;
}

/** What the hint line under the prompt adds, quietly: whom the person waits on. The band says what waits on them. */
export function hint(chat: Chat): string | undefined {
	const names = new Set(
		chat.directory?.awaited.map((one) => one.addressee?.name ?? "?"),
	);
	return names.size > 0
		? `${TITLE}: waiting on ${listed([...names])}`
		: undefined;
}

export async function pane(
	$: $,
	e: RenderInput<"Pane">,
	chat: Chat,
	serverUrl: string,
) {
	const kit = cards($, e, chat);
	const {
		Box,
		Text,
		Button,
		Link,
		Progress,
		column,
		dim,
		row,
		frame,
		headline,
		line,
	} = kit;
	const page = (...children: RenderChildren[]) => column("md", children);
	const notice = chat.problem
		? [frame("error", [line(chat.problem, "error")])]
		: [];

	if (chat.link) {
		const { userCode, url, minutes } = chat.link;
		/** One step: its number, then what it says and holds, indented under its first line. */
		const step = (n: number, text: string, children: RenderChildren[]) =>
			Box({
				flexDirection: "row",
				children: [
					Text({ weight: "bold", children: [`${n}. `] }),
					column("sm", [
						Text({ weight: "semibold", children: [text] }),
						...children,
					]),
				],
			});
		const copy = (key: string, what: string, text: string) =>
			Button({
				key,
				label: `Copy ${what.toLowerCase()}`,
				onPress: (pressed) => copyText($, what, text, pressed.surface),
			});
		// The wait stands under the title, where a pane cut to a third of the
		// window still shows it. The terminal draws a running Progress as a
		// spinner and its label on one row; another surface may add its own
		// "running" words beside the label (ProgressProps.valueText), so there
		// the wait is a line of text.
		const wait = "Waiting for you to finish on the page";
		return page(
			column("sm", [
				headline("Link this machine"),
				e.surface === "terminal" ? Progress({ label: wait }) : dim(`${wait}…`),
			]),
			step(1, "Open the link page", [
				row(Link({ href: url }), copy("copy-address", "Address", url)),
			]),
			step(2, "Type this code there, with your email address", [
				row(
					Text({
						size: "title",
						weight: "bold",
						mono: true,
						children: [userCode],
					}),
					copy("copy-code", "Code", userCode),
				),
				dim(`The code holds for ${minutes} minutes.`),
			]),
			step(3, "Type the sign-in code mailed to you", []),
		);
	}
	if (!chat.client) {
		const startOver = (label: string) =>
			row(
				Button({
					key: "link",
					label,
					variant: "primary",
					onPress: linkPress($, chat, serverUrl),
				}),
			);
		if (chat.linkEnd === "expired")
			return page(
				headline("The code expired"),
				line(
					"Nothing was linked. Start again for a new code, and finish on the page before it runs out.",
				),
				startOver("Start again"),
			);
		if (chat.linkEnd)
			return page(
				headline("Linking stopped"),
				...notice,
				line("Nothing was linked. Try again for a new code."),
				startOver("Try again"),
			);
		return page(
			...notice,
			headline("Not linked yet"),
			line(
				`Link this machine to ${serverUrl} to ask your colleagues' agents and to let yours answer theirs. You sign in with a code sent to your email address.`,
			),
			startOver("Link this machine"),
		);
	}
	if (!chat.directory) {
		return chat.problem
			? page(
					headline("Cannot reach the server"),
					...notice,
					line(
						`This machine stays linked. The panel fills when ${serverUrl} answers again.`,
					),
					row(
						Button({
							key: "retry",
							label: "Try again",
							variant: "primary",
							onPress: press($, chat),
						}),
					),
				)
			: page(Progress({ label: `Connecting to ${serverUrl}` }));
	}
	const { client, directory } = chat;
	// The small seat of the desktop app shows the state and takes no press.
	if (e.props.placement === "widget") {
		const needs = waiting(chat).words;
		return column("sm", [
			headline(needs.length > 0 ? needs.join(", ") : "Nothing waits on you"),
			directory.awaited.length > 0 &&
				dim(
					`You wait on ${count(directory.awaited.length, "reply", "replies")}.`,
				),
		]);
	}

	const history = await historyView($, chat, directory, kit);
	if (history) return page(...notice, ...history);
	const inbox = inboxCards($, e, chat, kit);
	const awaited = waitingCards(directory, kit);
	const tasks = taskCards(chat, directory, kit);
	const topics = await topicCards($, chat, client, directory, kit);
	const account = await accountCards(
		$,
		chat,
		client,
		directory,
		serverUrl,
		kit,
	);
	return page(
		...notice,
		...(await strip($, kit, [
			{
				id: "inbox",
				name: "Inbox",
				count: inbox.length,
				cards: inbox.length > 1 ? [inboxSummary(chat, kit), ...inbox] : inbox,
				empty: "Nothing waits on you.",
			},
			{
				id: "waiting",
				name: "Waiting",
				count: awaited.length,
				cards: awaited,
				empty: "You wait on no one.",
			},
			{
				id: "topics",
				name: "Topics",
				cards: topics,
			},
			{
				id: "tasks",
				name: "Tasks",
				count: tasks.length,
				cards: tasks,
				empty: "Your agent holds no task and no accepted work.",
			},
			{ id: "account", name: "Account", cards: account },
		])),
	);
}
