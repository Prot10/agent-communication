// Stopping the server while chats are connected (issue 47).
import assert from "node:assert/strict";
import { Agent, request } from "node:http";
import { connect } from "node:net";
import { after, before, type TestContext, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { serve } from "@hono/node-server";
import { stop } from "../src/stop.ts";
import { type Fixture, start, type Team, team, until } from "./helpers.ts";

let server: Fixture;
let t: Team;
before(async () => {
	server = await start();
	t = await team(server);
	await t.bob.call("PUT", `/v1/topics/${t.topic}/binding`, { session: "bob" });
});
after(() => server.stop());

/**
 * A listener for the app of the fixture on a free port of 127.0.0.1 (on
 * `::`, another program's 127.0.0.1 socket can hold the same port), closed
 * when the test ends, also when it fails.
 */
async function listen(context: TestContext) {
	const listener = serve({
		fetch: server.app.fetch,
		port: 0,
		hostname: "127.0.0.1",
	});
	await new Promise((resolve) => listener.once("listening", resolve));
	context.after(() => {
		if (listener.listening && "closeAllConnections" in listener) {
			listener.closeAllConnections();
			listener.close();
		}
		server.hub.closed = false;
	});
	return { listener, port: (listener.address() as { port: number }).port };
}

type Answer = { status: number; connection?: string; body: string };

/** A sync call of Bob's over `agent`, as a chat makes it. */
const sync = (agent: Agent, port: number, since?: number) =>
	new Promise<Answer>((resolve, reject) => {
		const body = JSON.stringify({ session: "bob", since, hold: 20 });
		const call = request(
			{
				agent,
				port,
				host: "127.0.0.1",
				method: "POST",
				path: "/v1/sync",
				headers: {
					authorization: `Bearer ${t.bob.token}`,
					"content-type": "application/json",
				},
			},
			(response) => {
				let text = "";
				response.on("data", (chunk) => {
					text += chunk;
				});
				response.on("end", () =>
					resolve({
						status: response.statusCode ?? 0,
						connection: response.headers.connection,
						body: text,
					}),
				);
			},
		);
		call.on("error", reject);
		call.end(body);
	});

test("a chat that calls again at once does not hold a stopping server: the held call answers and closes its connection", async (context) => {
	const { listener, port } = await listen(context);
	const head = JSON.parse((await sync(new Agent(), port)).body)
		.cursor as number;
	// One keep-alive connection and no wait between calls: the mod before issue 47.
	const agent = new Agent({ keepAlive: true, maxSockets: 1 });
	const answers: Answer[] = [];
	let stoppedAt = -1;
	const spinning = (async () => {
		for (;;) {
			try {
				answers.push(await sync(agent, port, head));
			} catch (error) {
				return (error as NodeJS.ErrnoException).code;
			}
		}
	})();
	await until(() => server.hub.waiting === 1);

	const started = Date.now();
	stoppedAt = answers.length;
	// A grace of a minute: only the closed connections can end the stop early.
	await stop(listener, server.hub, 60_000);
	const took = Date.now() - started;
	assert.ok(took < 1000, `stopped in ${took} ms`);
	assert.equal(await spinning, "ECONNREFUSED");
	agent.destroy();

	const held = answers[stoppedAt];
	assert.equal(held?.status, 200);
	assert.equal(held?.connection, "close");
	assert.equal(answers.length, stoppedAt + 1, "one answer after the stop");

	// A call that still reaches the stopping server is refused and closes its connection.
	const late = await server.app.request("/v1/sync", {
		method: "POST",
		headers: { authorization: `Bearer ${t.bob.token}` },
		body: JSON.stringify({ session: "bob" }),
	});
	assert.equal(late.status, 503);
	assert.equal(late.headers.get("connection"), "close");
	assert.equal((await late.json()).error, "stopping");
});

test("a call still running after the grace has its connection cut", async (context) => {
	const { listener, port } = await listen(context);
	// The body never comes whole: the call runs until its connection is cut.
	const socket = connect(port, "127.0.0.1");
	await new Promise((resolve) => socket.once("connect", resolve));
	const cut = new Promise((resolve) => socket.once("close", resolve));
	socket.on("error", () => {});
	socket.write(
		[
			"POST /v1/sync HTTP/1.1",
			"Host: 127.0.0.1",
			`Authorization: Bearer ${t.bob.token}`,
			"Content-Type: application/json",
			"Content-Length: 100",
			"",
			'{"session":',
		].join("\r\n"),
	);
	await sleep(200);

	const started = Date.now();
	await stop(listener, server.hub, 300);
	const took = Date.now() - started;
	await cut;
	assert.ok(took >= 250 && took < 2000, `stopped in ${took} ms`);
});
