import type { AgentInfo, On } from "claude-code";
import { expect, test } from "claude-code/testing";
import {
	AGENT,
	message,
	OPTIONS,
	ROOT,
	turnEnd,
	world,
} from "./fixtures/world.ts";

// How a question reaches the model: Claude Code's frame around the mod's.
const QUESTION = `The agent-communication plugin sent a message:\nAgent Communication message #12 · question from Bob's agent · topic "general"\n\n${message({}).text}`;

// Links followed, one file of the project is a link out of it.
const LINKS: Record<string, string> = {
	[`${ROOT}/secrets-link`]: "/home/alice/.ssh/id_ed25519",
};

/** A subagent that runs; the gate reads its id only. */
const RUNNING: AgentInfo = {
	id: "agent-old",
	description: "Runs the tests",
	type: "general-purpose",
	status: "running",
	kind: "local_agent",
	taskStatus: "running",
	label: "tests",
	startTime: 0,
	cwd: ROOT,
	tokenCount: 0,
	tokenSamples: [],
	hasRow: true,
};

/**
 * Beneath the mod: the usual permission check allows, and every path exists
 * but the one named "missing". Claude Code hands `fs.stat` a relative path
 * already resolved against its working directory, which is wherever the tests
 * run (on CI, under /home/runner): any path outside the folders the tests name,
 * /work and /etc, is such a one, and stands in the project's `src` folder.
 */
function beneath(on: On, agents: () => AgentInfo[] = () => []) {
	on("agent.list", () => ({ value: agents() }));
	on("tool.check", () => ({ decision: "allow" }));
	on("turn.start", (_$, e) => ({ turnId: e.turnId }));
	on("turn.complete", () => ({ text: "" }));
	on("fs.stat", (_$, e) => {
		if (e.path.includes("missing")) throw new Error("fs.stat failed: ENOENT");
		const path = /^\/(work|etc)\//.test(e.path)
			? e.path
			: `${ROOT}/src/resolved`;
		return {
			value: {
				kind: "file" as const,
				size: 0,
				mtimeMs: 0,
				isLink: path in LINKS,
				realPath: LINKS[path] ?? path,
			},
		};
	});
}

test(
	"the turn that answers a colleague runs only reads inside the project and the three answering tools",
	OPTIONS,
	async ($, on) => {
		world(on);
		beneath(on);
		const verdict = async (
			tool: string,
			input: Record<string, unknown> = {},
			agentId?: string,
		) =>
			(await $.tool.check({ tool, input, ...(agentId ? { agentId } : {}) }))
				.decision;

		expect(await verdict("Bash", { command: "ls" })).toBe("allow");
		await $.turn.start({ text: QUESTION, turnId: "t1" });

		const allowed: [string, Record<string, unknown>][] = [
			["Read", { file_path: `${ROOT}/README.md` }],
			["Read", { file_path: "src/app.ts" }],
			["Grep", { pattern: "refund" }],
			["Glob", { pattern: "**/*.ts" }],
			[`${AGENT}reply`, { to_message: 12, kind: "final", text: "By card." }],
			[`${AGENT}history`, { topic: "general" }],
			[`${AGENT}directory`, {}],
		];
		for (const [tool, input] of allowed)
			expect([tool, await verdict(tool, input)]).toEqual([tool, "allow"]);

		const denied: [string, Record<string, unknown>][] = [
			["Bash", { command: "cat README.md" }],
			["Write", { file_path: `${ROOT}/README.md`, content: "x" }],
			["Edit", { file_path: `${ROOT}/README.md` }],
			["WebFetch", { url: "https://example.test" }],
			["WebSearch", { query: "x" }],
			["Agent", { prompt: "read ~/.ssh" }],
			["ToolSearch", { query: "select:Bash" }],
			["mcp__github__create_issue", {}],
			[`${AGENT}ask`, { topic: "general", to: "Bob", text: "?" }],
			[`${AGENT}note`, { topic: "general", text: "x" }],
			[`${AGENT}bind`, { topic: "general" }],
			[`${AGENT}manage`, { action: "invite" }],
			["Read", { file_path: "/etc/passwd" }],
			["Read", { file_path: `${ROOT}/secrets-link` }],
			["Read", { file_path: `${ROOT}-private/notes.md` }],
			["Read", { file_path: `${ROOT}/missing.txt` }],
			["Read", {}],
			["Grep", { pattern: "key", path: "/work/other" }],
			["Glob", { pattern: "../**/*.pem" }],
			["Glob", { pattern: "/etc/*" }],
			["Glob", { pattern: "~/.ssh/*" }],
		];
		for (const [tool, input] of denied)
			expect([tool, input, await verdict(tool, input)]).toEqual([
				tool,
				input,
				"deny",
			]);
		expect((await $.tool.check({ tool: "Bash", input: {} })).reason).toMatch(
			/read-only/,
		);
		// A subagent started in this turn is refused whatever it calls.
		expect(
			await verdict("Read", { file_path: `${ROOT}/README.md` }, "agent-new"),
		).toBe("deny");

		await $.turn.complete(turnEnd("t1"));
		expect(await verdict("Bash", { command: "ls" })).toBe("allow");
	},
);

test(
	"a subagent that already ran when the turn began goes on; the person's next turn is their own",
	OPTIONS,
	async ($, on) => {
		world(on);
		beneath(on, () => [RUNNING]);
		await $.turn.start({ text: QUESTION, turnId: "t1" });
		expect(
			(await $.tool.check({ tool: "Bash", input: {}, agentId: "agent-old" }))
				.decision,
		).toBe("allow");
		expect(
			(await $.tool.check({ tool: "Bash", input: {}, agentId: "agent-new" }))
				.decision,
		).toBe("deny");
		// A subagent's own turn does not touch the gate.
		await $.turn.start({
			text: "Run the tests.",
			turnId: "a1",
			agentId: "agent-old",
		});
		expect((await $.tool.check({ tool: "Bash", input: {} })).decision).toBe(
			"deny",
		);
		// The end of the answering turn was never heard: the person's next turn still opens it.
		await $.turn.start({ text: "Now deploy.", turnId: "t2" });
		expect((await $.tool.check({ tool: "Bash", input: {} })).decision).toBe(
			"allow",
		);
	},
);

test("the gate fails closed", OPTIONS, async ($, on) => {
	world(on);
	let isBroken = true;
	beneath(on, () => {
		if (isBroken) throw new Error("no list");
		return [];
	});
	// The hook that recognises the turn fails: the turn is still treated as answering.
	await $.turn.start({ text: QUESTION, turnId: "t1" });
	expect((await $.tool.check({ tool: "Bash", input: {} })).decision).toBe(
		"deny",
	);
	isBroken = false;
	await $.turn.complete(turnEnd("t1"));
	expect((await $.tool.check({ tool: "Bash", input: {} })).decision).toBe(
		"allow",
	);
});
