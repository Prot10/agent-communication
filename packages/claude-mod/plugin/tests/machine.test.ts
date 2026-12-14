// The name a machine is linked under: its hostname and the system the engine
// reports, so that Windows and WSL on one computer read apart (issue 29).
import type { On, SessionInfo } from "claude-code";
import { type Engine, expect, test } from "claude-code/testing";
import { OPTIONS, SERVER, START, world } from "./fixtures/world.ts";

const PANE = {
	plugin: "agent-communication",
	surface: "terminal",
	component: "Pane",
	requestId: "agent-communication",
	props: {
		title: "",
		isFocused: true,
		placement: "dock",
		bodyColumns: 80,
		scroll: { offset: 0, bodyRows: 24 },
		view: {},
	},
} as const;

/** Links a machine whose `hostname` prints `host` (fails when undefined) on `platform`; returns the name sent. */
async function linkedName(
	$: Engine,
	on: On,
	host: string | undefined,
	platform: SessionInfo["platform"],
): Promise<unknown> {
	const server = world(on, {});
	on("session.start", (_$, e) => ({ cwd: e.cwd }));
	on("tool.register", (_$, e) => ({ value: { tool: e.name } }));
	on("command.register", (_$, e) => ({ value: { command: e.name } }));
	on("process.run", () => ({
		value:
			host === undefined
				? {
						exitCode: 1,
						stdout: "",
						stderr: "hostname: not found",
						isStdoutTruncated: false,
						isStderrTruncated: false,
					}
				: {
						exitCode: 0,
						stdout: `${host}\n`,
						stderr: "",
						isStdoutTruncated: false,
						isStderrTruncated: false,
					},
	}));
	on("session.info", () => ({
		value: { transcriptPath: "", ...(platform && { platform }) },
	}));
	server.answer = ({ path }) => {
		if (path === "/v1/device/start")
			return {
				status: 200,
				body: {
					device_code: "dc",
					user_code: "BCDF-GHJK",
					verification_uri: `${SERVER}/link`,
					expires_in: 600,
					interval: 5,
				},
			};
		if (path === "/v1/device/token")
			return { status: 200, body: { token: "agc_new" } };
		return undefined;
	};
	await $.session.start(START);
	await server.clock.settle();
	const pane = await $.ui.mount(PANE);
	const linking = pane.press({ key: "link" });
	await server.clock.settle();
	const name = server.sent("POST", "/v1/device/start")[0]?.body;
	await server.clock.advance(5000);
	await linking;
	return name;
}

const CASES = [
	["on Windows", "laptop", "windows", "laptop (Windows)"],
	["on WSL", "laptop", "wsl", "laptop (WSL)"],
	["on macOS", "laptop", "macos", "laptop (macOS)"],
	["on Linux", "laptop", "linux", "laptop (Linux)"],
	["on a system the engine does not know", "laptop", "unknown", "laptop"],
	["when the engine names no system", "laptop", undefined, "laptop"],
	["when hostname fails", undefined, "wsl", "Claude Code (WSL)"],
	[
		"with a hostname of 80 characters, cut to fit",
		"h".repeat(80),
		"windows",
		`${"h".repeat(70)} (Windows)`,
	],
] as const;

for (const [what, host, platform, name] of CASES)
	test(
		`a machine ${what} is linked as "${name.length > 30 ? `${name.slice(0, 4)}… (Windows)` : name}"`,
		OPTIONS,
		async ($, on) => {
			expect(await linkedName($, on, host, platform)).toEqual({
				device_name: name,
			});
		},
	);
