// The turn that answers a colleague is read-only (decision 11): Read, Grep
// and Glob inside the chat's project folder, and the three tools an answer
// needs. `isReadOnly` on a call is the tool's own word, so the list is ours.
import type { PluginState } from "claude-code";
import { type $, tool } from "./chat.ts";

export type Gate = NonNullable<PluginState["agent-communication"]["gate"]>;

/** Where the host keeps the gate, so a reload of this module does not open it. */
const GATE = { plugin: "agent-communication", key: "gate" } as const;

const ANSWERING_TOOLS = new Set([
	tool("reply"),
	tool("history"),
	tool("directory"),
]);
export const READ_ONLY =
	"This turn answers a colleague's question and is read-only. Only Read inside the project folder (Grep and Glob too, where this session has them) and this plugin's reply, history and directory tools run in it. Answer from what you can read, or say what you cannot find out.";

export const gateOf = async ($: $): Promise<Gate | null> =>
	(await $.state.get(GATE)).value ?? null;

/** Closes the gate for a turn that answers message `seq`: at once, then with the subagents that may go on. */
export async function closeGate(
	$: $,
	turnId: string,
	seq: number,
): Promise<void> {
	await $.state.set(GATE, { turnId, seq, agents: [] });
	const agents = (await $.agent.list()).map((agent) => agent.id);
	if (agents.length > 0) await $.state.set(GATE, { turnId, seq, agents });
}

export const openGate = ($: $) => $.state.set(GATE, null);

/** The real path of something that exists, links followed; undefined when it cannot be placed. */
const realPath = async ($: $, path: string): Promise<string | undefined> =>
	(await $.fs.stat(path, { resolve: true }).catch(() => undefined))?.realPath;

/** Does a glob pattern stay under the folder it is run in? */
const staysInside = (pattern: string): boolean =>
	!/^([\\/~]|[A-Za-z]:)/.test(pattern) &&
	!/(^|[\\/])\.\.([\\/]|$)/.test(pattern);

/**
 * Why a call is refused while the gate is closed, or undefined when it goes on
 * to the usual permission check. A subagent's call passes only if the agent
 * already ran when the turn began: `tool.check` carries no turn.
 */
export async function refusal(
	$: $,
	gate: Gate,
	call: { tool: string; input?: unknown; agentId?: string },
): Promise<string | undefined> {
	if (call.agentId !== undefined)
		return gate.agents.includes(call.agentId) ? undefined : READ_ONLY;
	if (ANSWERING_TOOLS.has(call.tool)) return undefined;
	const input = (call.input ?? {}) as Record<string, unknown>;
	let path: unknown;
	if (call.tool === "Read") path = input.file_path;
	else if (call.tool === "Grep") path = input.path ?? ".";
	else if (call.tool === "Glob" && staysInside(String(input.pattern ?? "")))
		path = input.path ?? ".";
	if (typeof path !== "string") return READ_ONLY;

	const [root, real] = await Promise.all([
		realPath($, await $.session.root()),
		realPath($, path),
	]);
	const separator = root?.includes("\\") ? "\\" : "/";
	const isInside =
		root !== undefined &&
		real !== undefined &&
		(real === root || real.startsWith(root + separator));
	return isInside
		? undefined
		: `${READ_ONLY} "${path}" is not inside the project folder.`;
}
