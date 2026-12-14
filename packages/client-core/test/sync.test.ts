import assert from "node:assert/strict";
import { test } from "node:test";
import type { SyncRequest, SyncResponse } from "@agentlane/protocol";
import {
	HOLD_SECONDS,
	Refused,
	retryDelay,
	type SyncDeps,
	startSync,
} from "../src/index.ts";

const answer = (cursor: number): SyncResponse => ({
	cursor,
	turn: [],
	context: [],
	refresh: false,
});
const fail = (): never => {
	throw new Error("network");
};

/**
 * A loop on a scripted server: each step answers one call, `heldMs` after it
 * was made (the whole hold unless said); after the last, the token is refused.
 */
function scripted(
	steps: ((request: SyncRequest) => SyncResponse)[],
	more: Partial<SyncDeps> = {},
	heldMs = HOLD_SECONDS * 1000,
) {
	const requests: SyncRequest[] = [];
	const received: number[] = [];
	const slept: number[] = [];
	const errors: unknown[] = [];
	let stored: number | undefined;
	let clock = 0;
	const loop = startSync({
		session: "chat",
		client: {
			sync: async (request) => {
				requests.push(structuredClone(request));
				const step = steps.shift();
				clock += heldMs;
				if (!step)
					throw new Refused(401, "unauthenticated", "Link the machine again.");
				return step(request);
			},
		},
		cursor: {
			read: async () => stored,
			write: async (cursor) => {
				stored = cursor;
			},
		},
		receive: async (response) => void received.push(response.cursor),
		isCurrent: async () => true,
		sleep: async (ms) => {
			slept.push(ms);
			clock += ms;
		},
		now: async () => clock,
		report: (error) => void errors.push(error),
		...more,
	});
	return { loop, requests, received, slept, errors, cursor: () => stored };
}

test("each call starts from the cursor of the last answer, which is stored", async () => {
	const run = scripted([() => answer(4), () => answer(9)], {
		ended: "old-chat",
	});
	assert.equal(await run.loop.done, "unlinked");
	assert.deepEqual(run.requests, [
		{ session: "chat", since: undefined, delivered: [], ended: "old-chat" },
		{ session: "chat", since: 4, delivered: [], ended: undefined },
		{ session: "chat", since: 9, delivered: [], ended: undefined },
	]);
	assert.deepEqual([run.received, run.cursor()], [[4, 9], 9]);

	const resumed = scripted([() => answer(4)], {
		cursor: { read: async () => 2, write: async () => {} },
	});
	await resumed.loop.done;
	assert.equal(resumed.requests[0]?.since, 2);
});

test("a completed turn is said with the next call, once, and again if that call fails", async () => {
	const run = scripted([fail, () => answer(1), () => answer(1)]);
	run.loop.active();
	await run.loop.done;
	assert.deepEqual(
		run.requests.map((request) => request.is_active),
		[true, true, undefined, undefined],
	);
});

test("a started turn is reported with the next call, and again if that call fails", async () => {
	const run = scripted([() => answer(1), fail, () => answer(1)]);
	run.loop.delivered(7);
	await run.loop.done;
	assert.deepEqual(
		run.requests.map((request) => request.delivered),
		[[7], [], [], []],
	);

	const failing = scripted([fail, () => answer(1)]);
	failing.loop.delivered(7);
	await failing.loop.done;
	assert.deepEqual(
		failing.requests.map((request) => request.delivered),
		[[7], [7], []],
	);
	// The failure and the refused token were reported; only the failure is waited on.
	assert.deepEqual([failing.errors.length, failing.slept.length], [2, 1]);
});

test("the loop ends when the token is refused, and when the chat is no longer the same", async () => {
	const unlinked = scripted([]);
	assert.equal(await unlinked.loop.done, "unlinked");
	assert.equal(unlinked.requests.length, 1);

	// The chat was replaced while the call was held: its answer is not delivered.
	let isCurrent = true;
	const replaced = scripted(
		[
			() => {
				isCurrent = false;
				return answer(5);
			},
		],
		{ isCurrent: async () => isCurrent },
	);
	assert.equal(await replaced.loop.done, "replaced");
	assert.deepEqual([replaced.received, replaced.cursor()], [[], undefined]);
});

test("an empty answer that came before the hold ended waits as a failure does", async () => {
	// A stopping server answers at once with nothing (issue 47).
	const stopping = scripted(
		[() => answer(1), () => answer(1), () => answer(1), () => answer(1)],
		{},
		5,
	);
	stopping.loop.delivered(7);
	assert.equal(await stopping.loop.done, "unlinked");
	// The first call has no cursor and answers at once by design: no wait.
	// Each early empty answer after it waits longer; nothing is reported.
	assert.equal(stopping.slept.length, 3);
	assert.ok(
		stopping.slept.every((ms, i) => ms <= retryDelay(i + 1, 1)),
		`waits ${stopping.slept}`,
	);
	assert.deepEqual(
		[
			stopping.errors.length,
			stopping.received,
			stopping.requests[1]?.delivered,
		],
		[1, [1, 1, 1, 1], []],
	);

	// An answer with something in it, or a hold that ran out, is not waited on.
	const told = scripted(
		[() => answer(1), () => ({ ...answer(1), refresh: true })],
		{},
		5,
	);
	const ranOut = scripted([() => answer(1), () => answer(1)]);
	await Promise.all([told.loop.done, ranOut.loop.done]);
	assert.deepEqual([told.slept, ranOut.slept], [[], []]);
});

test("the wait after a failure doubles up to a minute, with jitter", () => {
	assert.deepEqual(
		[1, 2, 3, 6, 7, 20].map((failures) => retryDelay(failures, 1)),
		[2000, 4000, 8000, 60_000, 60_000, 60_000],
	);
	assert.equal(retryDelay(3, 0.5), 4000);
});
