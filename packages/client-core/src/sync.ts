// The loop every client runs for one chat: a held call after another, the
// cursor kept between them, a wait that grows while the server is away.
import type { SyncResponse } from "@agentlane/protocol";
import { type Client, HOLD_SECONDS, Refused } from "./api.ts";

export type SyncDeps = {
	client: Pick<Client, "sync">;
	session: string;
	/** The chat this one replaced, reported with the first call. */
	ended?: string;
	/** Where the cursor outlives the process, so a resumed chat reads nothing twice. */
	cursor: {
		read(): Promise<number | undefined>;
		write(cursor: number): Promise<void>;
	};
	/** What the server answered; the cursor moves once this returns. */
	receive(response: SyncResponse): Promise<void>;
	/** False once the chat is no longer the one this loop was started for. */
	isCurrent(): Promise<boolean>;
	sleep(ms: number): Promise<void>;
	/** Milliseconds on a clock that moves on, to tell a hold that ended early. */
	now(): Promise<number>;
	/** A failed call; the loop goes on. */
	report(error: unknown): void;
};

export type SyncLoop = {
	/** A turn item whose turn has started: reported with the next call, never served again. */
	delivered(seq: number): void;
	/** A turn of the chat completed: the next call says so, which keeps the tasks the chat holds. */
	active(): void;
	/** Resolves when the loop ends: the chat changed, or the token is no longer valid. */
	done: Promise<"replaced" | "unlinked">;
};

// Exponential backoff with full jitter ("Exponential Backoff And Jitter",
// AWS Architecture Blog). The base and the cap are ours.
const RETRY_BASE_MS = 1000;
const RETRY_CAP_MS = 60_000;
export const retryDelay = (failures: number, random = Math.random()): number =>
	Math.round(random * Math.min(RETRY_CAP_MS, RETRY_BASE_MS * 2 ** failures));

/**
 * Nothing in the answer, and it came before the hold ended: no event ended
 * the hold, so the server is stopping or something between cut it short.
 * Calling again at once would spin (issue 47).
 */
const isCutShort = (response: SyncResponse, heldMs: number): boolean =>
	response.turn.length === 0 &&
	response.context.length === 0 &&
	!response.refresh &&
	heldMs < HOLD_SECONDS * 1000;

export function startSync(deps: SyncDeps): SyncLoop {
	const started = new Set<number>();
	let isActive = false;

	async function run(): Promise<"replaced" | "unlinked"> {
		let since = await deps.cursor.read();
		let ended = deps.ended;
		let failures = 0;
		while (await deps.isCurrent()) {
			const delivered = [...started];
			const wasActive = isActive;
			isActive = false;
			try {
				const asked = await deps.now();
				const response = await deps.client.sync({
					session: deps.session,
					since,
					delivered,
					ended,
					...(wasActive ? { is_active: true } : {}),
				});
				for (const seq of delivered) started.delete(seq);
				ended = undefined;
				// The first call answers at once by design: it has no cursor.
				const early =
					since !== undefined &&
					isCutShort(response, (await deps.now()) - asked);
				if (!(await deps.isCurrent())) break;
				await deps.receive(response);
				since = response.cursor;
				await deps.cursor.write(since);
				// An early empty answer waits as a failure does, and grows the wait.
				failures = early ? failures + 1 : 0;
				if (early) await deps.sleep(retryDelay(failures));
			} catch (error) {
				isActive ||= wasActive;
				deps.report(error);
				if (error instanceof Refused && error.status === 401) return "unlinked";
				failures += 1;
				await deps.sleep(retryDelay(failures));
			}
		}
		return "replaced";
	}

	return {
		delivered: (seq) => void started.add(seq),
		active() {
			isActive = true;
		},
		done: run(),
	};
}
