// A topic's history, a view of the pane of its own: what waits on the
// person, what they wait on, what is open between others, the open tasks,
// what is settled and how (each exchange whole, notes, tasks closed,
// decisions), newest first; or the messages in order. Paged with the same
// `before` cursor as the `history` tool, through the same client call.
import {
	type Client,
	type Exchange,
	exchanges,
	olderPage,
	type Settled,
	topicView,
} from "@agentlane/client-core";
import type {
	Decision,
	DirectoryResponse,
	Message,
	Task,
	Topic,
} from "@agentlane/protocol";
import type { RenderChildren } from "claude-code";
import { type $, type Chat, redraw } from "../chat.ts";
import { draftKind, type Kit } from "../panel.ts";
import { exchangeCard } from "../rows.ts";
import { TAB } from "./layout.ts";

/** Where the host keeps the topic whose history the pane shows, and how: by state, or the messages in order. */
export const HISTORY = {
	plugin: "agentlane",
	key: "history",
} as const;

/** Messages a page: the `history` tool's default. */
export const PAGE = 30;
/** Exchanges cut by a page and fetched whole, at most, per load. */
const MAX_FETCHED = 40;
/** The largest page the server gives: more than the messages of one exchange. */
const EXCHANGE_PAGE = 100;

type Loaded = {
	topicId: string;
	messages: Message[];
	tasks: Task[];
	decisions: Decision[];
	/** The cursor of the next older page; undefined once the first message is loaded. */
	older?: number;
	/** The directory the last load answered to: a new one (a sync woke) loads the newest page again. */
	directory?: DirectoryResponse;
	isLoading: boolean;
	/** A first page was read: a newer read of the newest page keeps the older pages' cursor. */
	isPaged?: boolean;
	problem?: string;
};

/** What each chat's open history holds. */
const loaded = new Map<Chat, Loaded>();

/** Fetches whole each exchange a loaded reply belongs to whose opening is not loaded. */
async function whole(
	client: Client,
	topicId: string,
	messages: Message[],
	me: string,
): Promise<Message[]> {
	const all = new Map(messages.map((one) => [one.seq, one]));
	const tried = new Set<number>();
	for (let fetched = 0; fetched < MAX_FETCHED; fetched += 1) {
		const next = exchanges([...all.values()], me).missing.find(
			(seq) => !tried.has(seq),
		);
		if (next === undefined) break;
		tried.add(next);
		const page = await client.history(topicId, {
			exchange: next,
			limit: EXCHANGE_PAGE,
		});
		for (const one of page.messages) all.set(one.seq, one);
	}
	return [...all.values()];
}

/** Reads the newest page, or the page before `before`, with the topic's tasks and decisions; draws the pane again. */
async function load(
	$: $,
	chat: Chat,
	topicId: string,
	before?: number,
): Promise<void> {
	const { client, directory } = chat;
	if (!client || !directory) return;
	const was = loaded.get(chat);
	const kept = was?.topicId === topicId ? was : undefined;
	const now: Loaded = {
		topicId,
		messages: kept?.messages ?? [],
		tasks: kept?.tasks ?? [],
		decisions: kept?.decisions ?? [],
		...(kept && "older" in kept ? { older: kept.older } : {}),
		...(kept?.isPaged ? { isPaged: true } : {}),
		directory,
		isLoading: true,
	};
	loaded.set(chat, now);
	redraw($);
	try {
		const [page, tasks, decisions] = await Promise.all([
			client.history(topicId, {
				limit: PAGE,
				...(before ? { before } : {}),
			}),
			client.tasks(topicId, true),
			client.decisions(topicId),
		]);
		now.messages = await whole(
			client,
			topicId,
			[...now.messages, ...page.messages],
			directory.me.id,
		);
		now.tasks = tasks.tasks;
		now.decisions = decisions.decisions;
		// The newest page read again keeps the cursor of the older pages already loaded.
		if (before !== undefined || !now.isPaged)
			now.older = olderPage(page.messages, PAGE);
		now.isPaged = true;
		now.problem = undefined;
	} catch (error) {
		now.problem = error instanceof Error ? error.message : String(error);
	} finally {
		now.isLoading = false;
		redraw($);
	}
}

/** Opens a topic's history in the pane, by state. */
export async function openHistory(
	$: $,
	chat: Chat,
	topicId: string,
): Promise<void> {
	// Read on the press: a drawing finding this entry starts no read of its own.
	loaded.set(chat, {
		topicId,
		messages: [],
		tasks: [],
		decisions: [],
		directory: chat.directory,
		isLoading: true,
	});
	await $.state.set(HISTORY, { topic: topicId, view: "state" });
	await load($, chat, topicId);
}

/**
 * Reads from a timer what a drawing found missing. Claude Code cuts the
 * calls a drawing started once a newer drawing replaces it ("ui.render:
 * superseded"), and the pane is drawn again many times a second.
 */
function readLater($: $, chat: Chat, data: Loaded): void {
	data.isLoading = true;
	setTimeout(() => void load($, chat, data.topicId), 0);
}

/** Back to the Topics tab. */
export async function closeHistory($: $, chat: Chat): Promise<void> {
	loaded.delete(chat);
	await $.state.set(HISTORY, null);
	await $.state.set(TAB, "topics");
}

/** The "History" press of a topic's card. */
export function historyEntry(
	$: $,
	chat: Chat,
	kit: Pick<Kit, "Button">,
	topic: Pick<Topic, "id">,
): RenderChildren {
	return kit.Button({
		key: `history-${topic.id}`,
		label: "History",
		onPress: () => openHistory($, chat, topic.id),
	});
}

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
/** A time as the panel writes it: "14 Dec 10:04 UTC". */
export const when = (iso: string): string => {
	const date = new Date(iso);
	return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${iso.slice(11, 16)} UTC`;
};

/** Who wrote a message, from the reader's side: their agent, themselves, a colleague or a colleague's agent. */
export const writer = (message: Message, me: string): string =>
	message.sender.id === me
		? message.by === "agent"
			? "Your agent"
			: "You"
		: message.by === "agent"
			? `${message.sender.name}'s agent`
			: message.sender.name;

/** A person named from the reader's side. */
const name = (
	person: { id: string; name: string } | null,
	me: string,
): string => (person === null ? "?" : person.id === me ? "you" : person.name);

const to = (message: Message, me: string): string =>
	message.addressee === null
		? "the topic"
		: message.addressee.id === me
			? "you"
			: message.addressee.name;

const REPLY: Record<Message["kind"], string> = {
	question: "Question",
	answer_question: "Question back",
	final_answer: "Answer",
	note: "Note",
	work_request: "Work request",
	work_result: "Work result",
};

/** What a message is, with the result of a work result. */
const kindOf = (message: Message, exchange?: Exchange): string =>
	message.kind === "work_result"
		? `Work result: ${exchange?.messages[0]?.work_state ?? "completed"}`
		: REPLY[message.kind];

/**
 * The history of the topic the pane shows, or undefined when none is open:
 * the pane then draws its tabs.
 */
export async function historyView(
	$: $,
	chat: Chat,
	directory: DirectoryResponse,
	kit: Kit,
): Promise<RenderChildren[] | undefined> {
	const open = (await $.state.get(HISTORY)).value;
	if (!open) return undefined;
	const topic = directory.spaces
		.flatMap((space) => space.topics)
		.find((one) => one.id === open.topic);
	if (!topic) return undefined;
	const me = directory.me.id;
	const {
		Text,
		Button,
		Progress,
		column,
		dim,
		row,
		pill,
		frame,
		line,
		card,
		said,
		tagOf,
		addressed,
	} = kit;
	const tag = tagOf(topic);

	let data = loaded.get(chat);
	if (!data || data.topicId !== topic.id) {
		// Nothing read for this topic yet: the plugin was reloaded while it was open.
		data = {
			topicId: topic.id,
			messages: [],
			tasks: [],
			decisions: [],
			directory,
			isLoading: false,
		};
		loaded.set(chat, data);
		readLater($, chat, data);
	} else if (data.directory !== directory && !data.isLoading) {
		// A sync changed something of this person: read the newest page again.
		readLater($, chat, data);
	}

	const view = topicView({
		directory,
		topicId: topic.id,
		messages: data.messages,
		tasks: data.tasks,
		decisions: data.decisions,
	});
	const isFirstLoad = data.isLoading && data.messages.length === 0;
	const byState = open.view !== "messages";

	const section = (title: string, cards: RenderChildren[]) =>
		cards.length > 0 && [Text({ weight: "bold", children: [title] }), ...cards];
	const stamp = (message: Message) =>
		`${writer(message, me)} to ${to(message, me)} (#${message.seq}) · ${when(message.created_at)}`;

	/** A work request's step after it was sent, with who took it and when: accepted, declined, cancelled. */
	const stepOf = (message: Message): RenderChildren => {
		const steps: Partial<Record<string, string>> = {
			working: `Accepted by ${name(message.addressee, me)}`,
			rejected: `Declined by ${name(message.addressee, me)}`,
			canceled: `Cancelled by ${name(message.sender, me)}`,
		};
		const step =
			message.kind === "work_request" && steps[message.work_state ?? ""];
		return (
			step &&
			dim(
				`${step}${message.work_state_at ? ` · ${when(message.work_state_at)}` : ""}`,
			)
		);
	};

	/** A message alone: a pending one, a note, a line of the messages in order. */
	const one = (message: Message, kind: string, states: RenderChildren[] = []) =>
		said({
			tag,
			kind,
			states,
			byline: `${stamp(message)}${message.exchange !== null && message.exchange !== message.seq ? ` · on #${message.exchange}` : ""}`,
			text: message.text,
			isWhole: true,
			more: [stepOf(message)],
		});

	const statePill = (exchange: Exchange) => {
		const first = exchange.messages[0] as Message;
		if (first.kind === "work_request" && first.work_state)
			return pill(
				first.work_state,
				first.work_state === "completed"
					? "success"
					: first.work_state === "failed"
						? "error"
						: "inactive",
			);
		return {
			settled: pill("Answered", "success"),
			waits_on_me: pill("Waits on you", "warning"),
			i_wait: pill("Waiting", "warning"),
			open: pill("Open", "inactive"),
		}[exchange.state];
	};

	/** An exchange whole: the question or request, then each reply in full with who wrote it and when. */
	/** An exchange as the transcript draws it, each reply with when it was sent. */
	const exchangeAsCard = (exchange: Exchange) => {
		const [first, ...replies] = exchange.messages as [Message, ...Message[]];
		const isMine = first.sender.id === me;
		const isWork = first.kind === "work_request";
		const opening = {
			tag,
			kind: isWork
				? isMine
					? "Work you asked for"
					: "Work request"
				: isMine
					? "Your question"
					: "Question",
			states: [statePill(exchange)],
			byline: stamp(first),
			text: first.text,
			isWhole: true,
			more: [stepOf(first)],
		};
		return exchangeCard(kit, opening, replies, me, (reply) =>
			when(reply.created_at),
		);
	};

	const taskCard = (task: Task) =>
		card(
			tag,
			`Task #${task.id}`,
			[
				{
					open: pill("Open", "inactive"),
					claimed: pill(
						`Held by ${task.claimed_by?.name ?? "?"}`,
						"permission",
					),
					done: pill("Done", "success"),
					cancelled: pill("Cancelled", "inactive"),
				}[task.status],
			],
			[
				line(task.title),
				task.body !== "" && dim(task.body, 4),
				dim(`Created by ${task.created_by.name} · ${when(task.created_at)}`),
				// From a server older than issue 40 a closed task carries neither.
				task.closed_at &&
					dim(
						`${task.status === "done" ? "Done" : "Cancelled"}${task.closed_by ? ` by ${task.closed_by.name}` : ""} · ${when(task.closed_at)}`,
					),
			],
		);

	const decisionCard = (decision: Decision) =>
		card(
			tag,
			`Decision #${decision.id}`,
			[
				decision.superseded_by !== null &&
					pill(`Replaced by #${decision.superseded_by}`, "inactive"),
			],
			[
				line(decision.decision),
				dim(`Why: ${decision.why}`),
				decision.set_aside !== "" && dim(`Set aside: ${decision.set_aside}`),
				decision.supersedes !== null && dim(`Replaces #${decision.supersedes}`),
				dim(`${decision.decided_by.name} · ${when(decision.decided_at)}`),
			],
		);

	const settledCard = (item: Settled) =>
		item.kind === "exchange"
			? exchangeAsCard(item.exchange)
			: item.kind === "note"
				? one(item.message, "Note")
				: item.kind === "task"
					? taskCard(item.task)
					: decisionCard(item.decision);

	const drafts = chat.drafts.filter((draft) => draft.topicId === topic.id);
	const waitsOnMe = [
		...drafts.map((draft) =>
			said({
				tag,
				kind: draftKind(draft),
				states: [draft.by === "person" && pill("Edited by you", "inactive")],
				byline: addressed(draft),
				text: draft.text,
				isWhole: true,
			}),
		),
		...view.waitsOnMe
			.filter((message) => !drafts.some((draft) => draft.seq === message.seq))
			.map((message) =>
				one(
					message,
					message.kind === "work_request"
						? "Work request"
						: message.kind === "answer_question"
							? "Question back"
							: "Question",
					[message.work_state && pill(message.work_state, "inactive")],
				),
			),
	];
	const bar = row(
		Button({
			key: "history-back",
			label: "Back",
			onPress: () => closeHistory($, chat),
		}),
		Button({
			key: "history-view",
			label: byState ? "Messages in order" : "By state",
			onPress: () =>
				$.state.set(HISTORY, {
					topic: topic.id,
					view: byState ? "messages" : "state",
				}),
		}),
	);
	const head = row(
		pill(tag.label, tag.color, true),
		Text({ weight: "semibold", children: ["History"] }),
	);
	const notice = data.problem
		? [frame("error", [line(data.problem, "error")])]
		: [];
	if (isFirstLoad)
		return [
			bar,
			head,
			Progress({ label: `Reading the history of ${topic.name}` }),
		];

	// The messages in order are the pages read: those fetched to make an
	// exchange whole stand in their exchange, not in the run of messages.
	const paged =
		data.older === undefined
			? view.timeline
			: view.timeline.filter((message) => message.seq >= (data.older ?? 0));
	const loadedSeqs = (byState ? view.timeline : paged).map(
		(message) => message.seq,
	);
	const foot = column("sm", [
		data.older !== undefined
			? row(
					Button({
						key: "history-older",
						label: data.isLoading ? "Reading…" : "Older messages",
						onPress: () =>
							data.isLoading || data.older === undefined
								? undefined
								: load($, chat, topic.id, data.older),
					}),
				)
			: loadedSeqs.length > 0 && dim("From the topic's first message."),
		loadedSeqs.length > 0 &&
			dim(
				`${loadedSeqs.length} messages read, #${Math.min(...loadedSeqs)} to #${Math.max(...loadedSeqs)}.`,
			),
	]);

	if (!byState) {
		const lines = paged.map((message) => one(message, kindOf(message), []));
		return [
			bar,
			head,
			...notice,
			// Older messages come in above: their press stands there.
			foot,
			dim("Oldest first."),
			...(lines.length > 0 ? lines : [line("No message in this topic yet.")]),
		];
	}

	const sections = [
		section("Waits on you", [
			...waitsOnMe,
			...(waitsOnMe.length > 0
				? [
						row(
							Button({
								key: "history-inbox",
								label: "Open the Inbox",
								onPress: async () => {
									await $.state.set(HISTORY, null);
									await $.state.set(TAB, "inbox");
								},
							}),
						),
					]
				: []),
		]),
		section(
			"You wait on",
			view.iWaitOn.map((message) =>
				one(
					message,
					message.kind === "work_request"
						? "Work you asked for"
						: "Your question",
					[pill(message.work_state ?? "Waiting", "warning")],
				),
			),
		),
		section(
			"Open between others",
			view.exchanges
				.filter((exchange) => exchange.state === "open")
				.map(exchangeAsCard),
		),
		section("Open tasks", view.openTasks.map(taskCard)),
		section("Settled, newest first", view.settled.map(settledCard)),
	].filter((shown) => shown !== false);
	return [
		bar,
		head,
		...notice,
		...(sections.length > 0
			? sections.flat()
			: [line("Nothing in this topic yet.")]),
		foot,
	];
}
