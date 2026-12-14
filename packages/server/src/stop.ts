// Stopping with clients connected (issue 47): a chat keeps one keep-alive
// connection and calls again as soon as it has an answer.
import type { ServerType } from "@hono/node-server";
import type { Hub } from "./hub.ts";

/**
 * What a call may still take once the server is told to stop; then its
 * connection is cut. Below the 10 s after which `docker stop` kills the
 * container, so the database closes cleanly first.
 */
export const STOP_GRACE_MS = 5000;

/**
 * Held calls answer now; every answer closes its connection and new calls
 * are refused (app.ts). `close()` stops accepting connections and closes the
 * idle ones; a call still running after the grace has its connection cut.
 * Resolves once the last connection has closed.
 */
export function stop(
	listener: ServerType,
	hub: Hub,
	graceMs = STOP_GRACE_MS,
): Promise<void> {
	hub.close();
	return new Promise((resolve) => {
		const grace = setTimeout(() => {
			if ("closeAllConnections" in listener) listener.closeAllConnections();
		}, graceMs);
		grace.unref();
		listener.close(() => {
			clearTimeout(grace);
			resolve();
		});
	});
}
