// One topic as a person reads it: what waits on them, what they wait on, what
// is settled and how, and the messages in order. Pure: the client reads the
// directory, pages of the history (newest first, with `before`), the topic's
// tasks and its decisions, and this puts them together.
import type {
	Decision,
	DirectoryResponse,
	Message,
	Task,
	WorkState,
} from "@agentlane/protocol";
import { closesExchange } from "./frames.ts";

/** Where an exchange stands for the person reading. */
export type ExchangeState = "waits_on_me" | "i_wait" | "open" | "settled";

/** A question or a work request and the replies that followed it, oldest first. */
export type Exchange = {
	/** The question or work request it started with. */
	seq: number;
	messages: Message[];
	/** The final answer or the work result; absent while open, and on a request declined or cancelled. */
	closing?: Message;
	state: ExchangeState;
	/** The time of its last message, or of its work request's latest state (accepted, declined, cancelled), whichever is later. */
	at: string;
};

/** Something settled in the topic, with the time it is sorted by. */
export type Settled =
	| { kind: "exchange"; at: string; exchange: Exchange }
	| { kind: "note"; at: string; message: Message }
	| { kind: "task"; at: string; task: Task }
	| { kind: "decision"; at: string; decision: Decision };

export type TopicView = {
	/** Questions, questions back and work requests addressed to the person with no reply yet. */
	waitsOnMe: Message[];
	/** The person's own with no reply yet. */
	iWaitOn: Message[];
	/** Every exchange whose start is loaded, newest activity first. */
	exchanges: Exchange[];
	/** Exchanges closed, notes, tasks done or cancelled and decisions, newest first. */
	settled: Settled[];
	/** Tasks still open or held. */
	openTasks: Task[];
	/** The loaded messages, oldest first. */
	timeline: Message[];
	/** Exchanges a loaded reply belongs to whose opening is not loaded: fetch each whole (`history` with `exchange`). */
	missing: number[];
};

/** A work request in one of these states is over. */
const ENDED: readonly WorkState[] = [
	"completed",
	"failed",
	"canceled",
	"rejected",
];

const newestFirst = <T extends { at: string }>(items: T[]) =>
	items.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));

/**
 * Every exchange in `messages` whose opening is loaded. An exchange with
 * replies loaded and no opening goes to `missing`, to be fetched whole: a
 * reply names the message it answers, not always the one before it (a final
 * answer names the question, past the questions back; issue 51), so the
 * chain of replies cannot be followed back. Pages are read newest first and
 * in a row, so an exchange whose opening is loaded is whole.
 */
export function exchanges(
	messages: Message[],
	me: string,
): { exchanges: Exchange[]; missing: number[] } {
	const bySeq = new Map(messages.map((message) => [message.seq, message]));
	const groups = new Map<number, Message[]>();
	for (const message of [...bySeq.values()].sort((a, b) => a.seq - b.seq)) {
		if (message.exchange === null) continue;
		const group = groups.get(message.exchange) ?? [];
		group.push(message);
		groups.set(message.exchange, group);
	}
	const missing = new Set<number>();
	const found: Exchange[] = [];
	for (const [seq, group] of groups) {
		const opening = bySeq.get(seq);
		if (!opening) {
			missing.add(seq);
			continue;
		}
		const closing = group.find(closesExchange);
		const last = group[group.length - 1] as Message;
		const isOver =
			closing !== undefined ||
			(opening.work_state !== null && ENDED.includes(opening.work_state));
		found.push({
			seq,
			messages: group,
			...(closing ? { closing } : {}),
			state: isOver
				? "settled"
				: last.addressee?.id === me
					? "waits_on_me"
					: last.sender.id === me
						? "i_wait"
						: "open",
			at:
				opening.work_state_at && opening.work_state_at > last.created_at
					? opening.work_state_at
					: last.created_at,
		});
	}
	return {
		exchanges: newestFirst(found),
		missing: [...missing].sort((a, b) => b - a),
	};
}

/** One topic for the person of `directory`, from what the client loaded. */
export function topicView(input: {
	directory: DirectoryResponse;
	topicId: string;
	/** The pages of the history loaded so far, in any order. */
	messages: Message[];
	/** The topic's tasks, done and cancelled ones included (`tasks(topic, true)`). */
	tasks: Task[];
	decisions: Decision[];
}): TopicView {
	const { directory, topicId } = input;
	const me = directory.me.id;
	const here = (message: Message) => message.topic.id === topicId;
	const loaded = [
		...new Map(
			input.messages.filter(here).map((message) => [message.seq, message]),
		).values(),
	].sort((a, b) => a.seq - b.seq);
	const found = exchanges(loaded, me);

	const settled: Settled[] = [
		...found.exchanges
			.filter((exchange) => exchange.state === "settled")
			.map((exchange) => ({
				kind: "exchange" as const,
				at: exchange.at,
				exchange,
			})),
		...loaded
			.filter((message) => message.kind === "note")
			.map((message) => ({
				kind: "note" as const,
				at: message.created_at,
				message,
			})),
		// Placed when it was closed; by its creation from a server older than issue 40.
		...input.tasks
			.filter((task) => task.status === "done" || task.status === "cancelled")
			.map((task) => ({
				kind: "task" as const,
				at: task.closed_at ?? task.created_at,
				task,
			})),
		...input.decisions.map((decision) => ({
			kind: "decision" as const,
			at: decision.decided_at,
			decision,
		})),
	];
	return {
		waitsOnMe: directory.owed.filter(here),
		iWaitOn: directory.awaited.filter(here),
		exchanges: found.exchanges,
		settled: newestFirst(settled),
		openTasks: input.tasks.filter(
			(task) => task.status === "open" || task.status === "claimed",
		),
		timeline: loaded,
		missing: found.missing,
	};
}

/**
 * The `before` cursor of the page older than `page`, or undefined when
 * `page` reached the topic's first message: a page shorter than its limit.
 * Sequence numbers run across all topics, so a number says nothing of that.
 */
export function olderPage(page: Message[], limit: number): number | undefined {
	if (page.length < limit) return undefined;
	return Math.min(...page.map((message) => message.seq));
}
