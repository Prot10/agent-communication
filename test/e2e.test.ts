// Two people's Claude Code sessions exchange a question and its answer
// through the server in its container. Each session is a headless `claude -p`
// kept open on stdin, with the mod loaded from this checkout.
//   npm run test:e2e
// It spends model turns (eleven here) on the account of whoever runs it.
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createWriteStream, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { Message } from "@agentlane/protocol";
import { ADMIN, call, down, link, SERVER_URL, up } from "./stack.ts";

const ROOT = join(import.meta.dirname, "..");
const TOOL = "mcp__agentlane__";
const TURN_MS = 240_000;

// biome-ignore lint/suspicious/noExplicitAny: a line of Claude Code's stream-json output.
type Event = any;

/** A headless session of one person, in a project folder of its own. */
class Session {
	readonly id = randomUUID();
	readonly events: Event[] = [];
	readonly errors: string[] = [];
	#process: ChildProcess;

	constructor(
		name: string,
		token: string,
		files: Record<string, string>,
		allowed: string[],
	) {
		const folder = mkdtempSync(join(tmpdir(), `agentlane-e2e-${name}-`));
		// The session's whole output, to read when a run fails.
		const log = createWriteStream(`${folder}.jsonl`);
		console.log(`${name}: ${folder}.jsonl`);
		for (const [name, text] of Object.entries(files))
			writeFileSync(join(folder, name), text);
		const settings = {
			pluginConfigs: {
				agentlane: { options: { server_url: SERVER_URL } },
			},
		};
		this.#process = spawn(
			join(ROOT, "node_modules/.bin/claude"),
			[
				"-p",
				"--plugin-dir",
				join(ROOT, "packages/claude-mod/plugin"),
				"--session-id",
				this.id,
				"--settings",
				JSON.stringify(settings),
				"--input-format",
				"stream-json",
				"--output-format",
				"stream-json",
				"--verbose",
				...(allowed.length > 0 ? ["--allowedTools", ...allowed] : []),
			],
			{ cwd: folder, env: { ...process.env, AGENTLANE_TOKEN: token } },
		);
		let rest = "";
		this.#process.stdout?.on("data", (chunk) => {
			log.write(chunk);
			const lines = (rest + chunk).split("\n");
			rest = lines.pop() ?? "";
			for (const line of lines) if (line) this.events.push(JSON.parse(line));
		});
		this.#process.stderr?.on("data", (chunk) =>
			this.errors.push(String(chunk)),
		);
	}

	/** The person types a prompt. */
	say(text: string): void {
		this.#process.stdin?.write(
			`${JSON.stringify({ type: "user", message: { role: "user", content: text } })}\n`,
		);
	}

	/** The answers of the turns completed so far. */
	results(): string[] {
		return this.events
			.filter((event) => event.type === "result")
			.map((event) => String(event.result ?? ""));
	}

	/** Waits until `count` turns have completed; answers the last one's text. */
	async turn(count: number): Promise<string> {
		const deadline = Date.now() + TURN_MS;
		while (this.results().length < count) {
			if (Date.now() > deadline) {
				throw new Error(
					`turn ${count} did not complete: ${this.errors.join("").slice(-2000)}`,
				);
			}
			await new Promise((resolve) => setTimeout(resolve, 500));
		}
		return this.results()[count - 1] ?? "";
	}

	/** Every tool the model called, by name; with `turn`, in that turn only (1 is the first). */
	tools(turn?: number): string[] {
		let done = 0;
		return this.events
			.filter((event) => {
				if (event.type === "result") done += 1;
				return turn === undefined || done === turn - 1;
			})
			.filter((event) => event.type === "assistant")
			.flatMap((event) => event.message.content)
			.filter((block) => block.type === "tool_use")
			.map((block) => block.name);
	}

	cost(): number {
		return this.events
			.filter((event) => event.type === "result")
			.reduce((sum, event) => sum + (event.total_cost_usd ?? 0), 0);
	}

	close(): void {
		this.#process.stdin?.end();
		this.#process.kill();
	}
}

const sessions: Session[] = [];
before(up, { timeout: 600_000 });
after(() => {
	for (const session of sessions) session.close();
	down();
});

test("Alice's agent asks Bob's; Bob's bound chat answers from its project, read-only; the answer reaches Alice's chat; after a question back, Bob's final answer reaches her in the same exchange", {
	timeout: 900_000,
}, async () => {
	const aliceToken = await link(ADMIN, "Alice");
	const space = (await call(aliceToken, "POST", "/v1/spaces", { name: "Team" }))
		.body.id;
	await call(aliceToken, "POST", `/v1/spaces/${space}/invitations`, {
		email: "bob@example.test",
	});
	const bobToken = await link("bob@example.test", "Bob");
	const topic = (
		await call(aliceToken, "POST", `/v1/spaces/${space}/topics`, {
			name: "general",
		})
	).body.id;

	// Bob's chat: bound through the API and switched to automatic, since the
	// consent prompt and the review of a draft need a person at the app.
	const bob = new Session(
		"bob",
		bobToken,
		{
			"README.md":
				"# Payments service\n\nThe payments service listens on port 8443 behind the gateway.\n",
		},
		[],
	);
	sessions.push(bob);
	await call(bobToken, "PUT", `/v1/topics/${topic}/binding`, {
		session: bob.id,
	});
	await call(bobToken, "PUT", `/v1/topics/${topic}/me`, { mode: "automatic" });
	// Bob's chat learns the fact in a turn of his own. On macOS and Linux a
	// session has no Grep or Glob tool, so the read-only turn can open a file
	// it knows of but cannot search the folder (docs/testing.md).
	bob.say("Read README.md, then reply with the single word ready.");
	await bob.turn(1);

	const alice = new Session("alice", aliceToken, {}, [`${TOOL}ask`]);
	sessions.push(alice);
	alice.say(
		'Use the ask tool of the agentlane plugin once: in the topic "general", ask Bob which port the payments service listens on. When the tool has answered, reply with the single word asked.',
	);
	await alice.turn(1);
	assert.deepEqual(
		alice.tools().filter((name) => name.startsWith(TOOL)),
		[`${TOOL}ask`],
	);

	// Bob's chat receives the question as a turn of its own and replies.
	await bob.turn(2);
	const { messages } = (
		await call(aliceToken, "GET", `/v1/topics/${topic}/messages`)
	).body as { messages: Message[] };
	assert.deepEqual(
		messages.map((message) => [message.kind, message.sender.name, message.by]),
		[
			["question", "Alice", "agent"],
			["final_answer", "Bob", "agent"],
		],
	);
	assert.equal(messages[1]?.reply_to, messages[0]?.seq);
	assert.match(messages[1]?.text ?? "", /8443/);
	// The answering turn ran reads and the reply tool, nothing else.
	const answering = bob.tools();
	assert.ok(answering.includes(`${TOOL}reply`));
	for (const name of answering)
		assert.match(
			name,
			/^(Read|Grep|Glob|mcp__agentlane__(reply|history|directory))$/,
		);

	// The answer starts a turn in Alice's idle chat; then she asks her agent about it.
	await alice.turn(2);
	alice.say("Which port did Bob's agent report? Reply with the number only.");
	assert.match(await alice.turn(3), /8443/);
	const { awaited } = (await call(aliceToken, "GET", "/v1/directory")).body;
	assert.deepEqual(awaited, []);

	// Issue 51: Bob's agent asks back, Alice's answers it, and Bob's then
	// answers her question in the same exchange. Bob tells his chat when to
	// ask back; Alice's topic is automatic, so her answer leaves unreviewed.
	bob.say(
		'From now on, when a colleague asks for the port of the payments service without naming the environment, reply with kind "question" asking which environment they mean, and give the port only once they have answered. Reply with the single word ok.',
	);
	await bob.turn(3);
	await call(aliceToken, "PUT", `/v1/topics/${topic}/me`, {
		mode: "automatic",
	});
	alice.say(
		'Use the ask tool of the agentlane plugin once: in the topic "general", ask Bob which port the payments service listens on, without naming an environment. If you are asked, our environment is staging. When the tool has answered, reply with the single word asked.',
	);
	await alice.turn(4);
	// Bob's chat asks back; Alice's chat answers that in its read-only turn.
	await bob.turn(4);
	await alice.turn(5);
	// The answer starts a turn in Bob's chat, which answers the question; the
	// final answer reaches Alice's chat.
	await bob.turn(5);
	await alice.turn(6);
	const asked = messages.length;
	const round = (
		(await call(aliceToken, "GET", `/v1/topics/${topic}/messages`)).body as {
			messages: Message[];
		}
	).messages.slice(asked);
	const opening = round[0]?.seq;
	assert.deepEqual(
		round.map((message) => [
			message.kind,
			message.sender.name,
			message.reply_to === opening ? "question" : message.reply_to,
			message.exchange,
		]),
		[
			["question", "Alice", null, opening],
			["answer_question", "Bob", "question", opening],
			["final_answer", "Alice", round[1]?.seq, opening],
			["final_answer", "Bob", "question", opening],
		],
	);
	assert.match(round[3]?.text ?? "", /8443/);
	for (const token of [aliceToken, bobToken]) {
		const { owed, awaited } = (await call(token, "GET", "/v1/directory")).body;
		assert.deepEqual([owed, awaited], [[], []]);
	}
	// The answering turns ran reads and the plugin's answering tools only.
	for (const name of [...bob.tools(4), ...alice.tools(5), ...bob.tools(5)])
		assert.match(
			name,
			/^(Read|Grep|Glob|mcp__agentlane__(reply|history|directory))$/,
		);
	assert.ok(alice.tools(5).includes(`${TOOL}reply`));
	assert.ok(bob.tools(5).includes(`${TOOL}reply`));

	console.log(
		`model cost of this run: ${(alice.cost() + bob.cost()).toFixed(2)} USD`,
	);
});
