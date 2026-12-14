// Which token a chat sends: AGENTLANE_TOKEN, else AGENTCOMM_TOKEN (its name
// before the project was renamed), else the one the machine was linked with.
import type { On } from "claude-code";
import { expect, test } from "claude-code/testing";
import { OPTIONS, START, world } from "./fixtures/world.ts";

function session(on: On) {
	on("session.start", (_$, e) => ({ cwd: e.cwd }));
	on("tool.register", (_$, e) => ({ value: { tool: e.name } }));
	on("command.register", (_$, e) => ({ value: { command: e.name } }));
}

const CASES: [string, Record<string, string>, string][] = [
	["the stored token when no variable is set", {}, "agl_stored"],
	[
		"AGENTLANE_TOKEN over the stored token and AGENTCOMM_TOKEN",
		{ AGENTLANE_TOKEN: "agl_new", AGENTCOMM_TOKEN: "agc_old" },
		"agl_new",
	],
	[
		"AGENTCOMM_TOKEN when AGENTLANE_TOKEN is unset",
		{ AGENTCOMM_TOKEN: "agc_old" },
		"agc_old",
	],
];

for (const [name, env, token] of CASES) {
	test(`a chat sends ${name}`, OPTIONS, async ($, on) => {
		const server = world(on, { token: "agl_stored" }, env);
		session(on);
		await $.session.start(START);
		await server.clock.settle();
		expect(server.calls.length > 0).toBe(true);
		expect(server.calls.map((call) => call.token)).toEqual(
			server.calls.map(() => token),
		);
	});
}
