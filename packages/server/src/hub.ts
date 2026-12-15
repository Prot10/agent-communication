// Wakes the long polls. PostgreSQL's NOTIFY carries only "look again": the
// rows are always read from the tables, so a lost notification delays a
// delivery by one hold and loses nothing.
import type { Pool, Sql } from "./db.ts";

const CHANNEL = "agentlane";

/**
 * Tells every copy of the server that a topic has something new and, when
 * `userId` is given, that this person's directory changed. In a transaction
 * it is sent at commit.
 */
export const wake = (sql: Sql, topicId: string, userId: string | null) =>
	sql`select pg_notify(${CHANNEL}, ${`${topicId}:${userId ?? ""}`})`;

/** One held sync call: who waits, and for which topics. */
export type Watch = {
	topics: ReadonlySet<string>;
	/** A notification named this person since the watch began. */
	readonly mine: boolean;
	/** Waits for the next notification, `ms` at most; returns at once if one came since the last call. */
	next(ms: number, signal: AbortSignal): Promise<void>;
	close(): void;
};

type Waiter = {
	userId: string;
	watch: Watch;
	/** In `next()`: the last read found nothing new. */
	idle: boolean;
	wake(mine: boolean): void;
};

export class Hub {
	readonly #waiters = new Set<Waiter>();
	/** The server is stopping: held calls answer now. */
	closed = false;

	/** Calls being held. */
	get waiting(): number {
		return this.#waiters.size;
	}

	/** Of the calls held, those waiting for a notification. */
	get idle(): number {
		let idle = 0;
		for (const waiter of this.#waiters) if (waiter.idle) idle += 1;
		return idle;
	}

	/** Listens on a connection of its own, which the client library reopens when it drops. */
	async listen(sql: Pool): Promise<void> {
		await sql.listen(
			CHANNEL,
			(payload) => {
				const [topicId = "", userId] = payload.split(":");
				for (const waiter of this.#waiters) {
					if (waiter.userId === userId) waiter.wake(true);
					else if (waiter.watch.topics.has(topicId)) waiter.wake(false);
				}
			},
			// Also called after a reconnection: what was notified meanwhile is lost, so everyone looks again.
			() => this.#wakeAll(),
		);
	}

	watch(userId: string): Watch {
		let mine = false;
		let pending = false;
		let resolve: (() => void) | undefined;
		const waiter: Waiter = {
			userId,
			idle: false,
			wake: (forMe) => {
				mine ||= forMe;
				pending = true;
				resolve?.();
			},
			watch: {
				topics: new Set(),
				get mine() {
					return mine;
				},
				next: (ms, signal) =>
					new Promise((done) => {
						const finish = () => {
							clearTimeout(timer);
							signal.removeEventListener("abort", finish);
							resolve = undefined;
							pending = false;
							waiter.idle = false;
							done();
						};
						const timer = setTimeout(finish, ms);
						signal.addEventListener("abort", finish);
						resolve = finish;
						waiter.idle = true;
						if (pending || signal.aborted) finish();
					}),
				close: () => this.#waiters.delete(waiter),
			},
		};
		this.#waiters.add(waiter);
		return waiter.watch;
	}

	close(): void {
		this.closed = true;
		this.#wakeAll();
	}

	#wakeAll(): void {
		for (const waiter of this.#waiters) waiter.wake(false);
	}
}
