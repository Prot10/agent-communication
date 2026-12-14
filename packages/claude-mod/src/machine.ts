// The name a machine is linked under: its hostname and its system, so that
// two systems on one computer (Windows and WSL report the same hostname) read
// apart under My machines, on the approval page and in the sign-in email.
import type { $ } from "./chat.ts";

/** What `$.session.info()` calls the system, in the words a person reads. */
const SYSTEMS = {
	macos: "macOS",
	windows: "Windows",
	wsl: "WSL",
	linux: "Linux",
} as const;

/** The server takes a machine's name up to 80 characters (`Name` in the protocol). */
const MAX_NAME = 80;

/** `laptop (WSL)`: the hostname, else "Claude Code", and the system when the engine knows it. */
export async function machineName($: $): Promise<string> {
	const [ran, info] = await Promise.all([
		$.process.run(["hostname"]).catch(() => undefined),
		$.session.info().catch(() => undefined),
	]);
	const host = ran?.stdout.trim() || "Claude Code";
	const platform = info?.platform;
	const system =
		platform !== undefined && platform in SYSTEMS
			? SYSTEMS[platform as keyof typeof SYSTEMS]
			: undefined;
	if (system === undefined) return host.slice(0, MAX_NAME);
	const suffix = ` (${system})`;
	return `${host.slice(0, MAX_NAME - suffix.length).trimEnd()}${suffix}`;
}
