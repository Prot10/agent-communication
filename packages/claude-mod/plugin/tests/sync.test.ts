// The chat's sync loop against a server that stops: it answers each call at
// once with nothing (issue 47), then refuses with 503.
import type { On } from "claude-code";
import { expect, test } from "claude-code/testing";
import { OPTIONS, START, world } from "./fixtures/world.ts";

function session(on: On) {
	on("session.start", (_$, e) => ({ cwd: e.cwd }));
	on("tool.register", (_$, e) => ({ value: { tool: e.name } }));
	on("command.register", (_$, e) => ({ value: { command: e.name } }));
}

const EMPTY = { cursor: 5, refresh: false, context: [], turn: [] };

test(
	"a chat waits after empty answers that come at once, longer each time, and after a refusal",
	OPTIONS,
	async ($, on) => {
		const server = world(on);
		session(on);
		let stopped = false;
		server.answer = (call) =>
			call.path !== "/v1/sync"
				? undefined
				: stopped
					? { status: 503, body: { error: "stopping", message: "Stopping." } }
					: { status: 200, body: EMPTY };
		const syncs = () => server.sent("POST", "/v1/sync").length;

		await $.session.start(START);
		await server.clock.settle();
		// The first call has no cursor and may answer at once; the second waits.
		// A wait of 0 ms comes once in 4000 draws, hence 3 at most.
		expect(syncs() >= 2 && syncs() <= 3).toBe(true);

		// Waits of 2, 4, 8, 16 and 32 s at most: a minute holds a few calls, not thousands.
		await server.clock.advance(60_000);
		const inAMinute = syncs();
		expect(inAMinute >= 4 && inAMinute <= 14).toBe(true);

		// A refused call waits as well.
		stopped = true;
		await server.clock.advance(120_000);
		expect(syncs() - inAMinute <= 12).toBe(true);
	},
);
