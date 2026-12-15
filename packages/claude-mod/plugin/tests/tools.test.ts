import type { On } from "claude-code";
import { expect, mock, test } from "claude-code/testing";
import {
	AGENT,
	ALICE,
	CHAT,
	call,
	directory,
	message,
	OPTIONS,
	START,
	TOPIC,
	turnEnd,
	world,
} from "./fixtures/world.ts";

/** Beneath the mod: what Claude Code answers when a session starts and a prompt is submitted. */
function session(on: On, dropped = 0) {
	const submitted: string[] = [];
	let drops = dropped;
	on("session.start", (_$, e) => ({ cwd: e.cwd }));
	on("tool.register", (_$, e) => ({ value: { tool: `${AGENT}${e.name}` } }));
	on("command.register", (_$, e) => ({ value: { command: e.name } }));
	on("turn.start", (_$, e) => ({ turnId: e.turnId }));
	on("turn.complete", () => ({ text: "" }));
	on("agent.list", () => ({ value: [] }));
	on("prompt.submit", (_$, e) => {
		// Claude Code refuses the first `dropped` prompts, as after a Stop.
		if (drops-- > 0) return { drop: "stopped" };
		submitted.push(e.text);
		return { text: e.text };
	});
	return submitted;
}

test(
	"what the server sends reaches the chat: context as a row, a question as a turn, a reply once the answering turn has ended",
	OPTIONS,
	async ($, on) => {
		const server = world(on);
		const appended = mock.session(on).appended;
		const submitted = session(on);
		server.syncs.push({
			cursor: 13,
			refresh: false,
			context: [
				message({
					seq: 11,
					kind: "note",
					addressee: null,
					text: "Deploy at five.",
				}),
			],
			turn: [message({ seq: 12 })],
		});
		await $.session.start(START);
		await server.clock.settle();

		expect(server.calls[0]).toEqual({
			method: "GET",
			path: "/v1/directory",
			body: undefined,
			token: "agl_test",
		});
		expect(server.sent("POST", "/v1/sync")[0]?.body).toEqual({
			session: CHAT,
			delivered: [],
		});
		expect(JSON.stringify(appended())).toMatch(
			/Context only[^"]*#11 note from Bob's agent: Deploy at five\./,
		);
		expect(submitted.length).toBe(1);
		expect(submitted[0]).toMatch(
			/^AgentLane message #12 · question from Bob's agent/,
		);
		expect(submitted[0]).toMatch(
			/Your user reads the reply before it is sent\.$/,
		);

		// The server repeats the question until its turn is reported; it is submitted once.
		server.sync({
			cursor: 13,
			refresh: false,
			context: [],
			turn: [message({ seq: 12 })],
		});
		await server.clock.settle();
		expect(submitted.length).toBe(1);

		// The turn starts: the delivery is reported with the next call.
		await $.turn.start({ text: submitted[0] ?? "", turnId: "t1" });
		server.sync({ cursor: 13, refresh: false, context: [], turn: [] });
		await server.clock.settle();
		expect(server.sent("POST", "/v1/sync").at(-1)?.body).toEqual({
			session: CHAT,
			since: 13,
			delivered: [12],
		});

		// A final answer waits for the answering turn to end.
		server.sync({
			cursor: 14,
			refresh: false,
			context: [],
			turn: [
				message({ seq: 14, kind: "final_answer", reply_to: 9, exchange: 9 }),
			],
		});
		await server.clock.settle();
		expect(submitted.length).toBe(1);
		await $.turn.complete(turnEnd("t1"));
		await server.clock.settle();
		expect(submitted[1]).toMatch(
			/^AgentLane message #14 · final answer from Bob's agent to your question #9/,
		);
	},
);

test(
	"the answer to a question back this chat asked starts a read-only turn that answers the question it was asked on",
	OPTIONS,
	async ($, on) => {
		// Bob asked Alice #12; her agent asked back (#13); Bob's agent answers it (#14).
		const question = message({ seq: 12, text: "Which port?" });
		const answer = message({
			seq: 14,
			kind: "final_answer",
			reply_to: 13,
			exchange: 12,
			text: "Staging.",
		});
		const server = world(on);
		const submitted = session(on);
		on("tool.check", () => ({ decision: "allow" }));
		server.directory = directory({ mode: "automatic", owed: [question] });
		server.syncs.push({
			cursor: 14,
			refresh: false,
			context: [],
			turn: [answer],
		});
		await $.session.start(START);
		await server.clock.settle();
		expect(submitted.length).toBe(1);
		expect(submitted[0]).toMatch(
			/^AgentLane message #14 · answer to your question back #13 on question #12, from Bob's agent/,
		);
		expect(submitted[0]).toMatch(/The exchange is still open/);
		expect(submitted[0]).toMatch(/with to_message 12: kind "final"/);
		expect(server.toasts).toEqual(["Bob answered your question back #13"]);

		// The turn answers #12, read-only; the answer that started it is reported delivered.
		await $.turn.start({ text: submitted[0] ?? "", turnId: "t1" });
		server.sync({ cursor: 14, refresh: false, context: [], turn: [] });
		await server.clock.settle();
		expect(server.sent("POST", "/v1/sync").at(-1)?.body).toEqual({
			session: CHAT,
			since: 14,
			delivered: [14],
		});
		expect(
			(await $.tool.check({ tool: "Bash", input: { command: "ls" } })).decision,
		).toBe("deny");
		const wrong = await $.tool.call(
			call("reply", { to_message: 14, kind: "final", text: "Thanks." }),
		);
		expect(wrong.deny).toMatch(/answers message #12 only/);
		const sent = await $.tool.call(
			call("reply", { to_message: 12, kind: "final", text: "8443." }),
		);
		expect(sent.result).toBe("Sent to Bob.");
		expect(server.sent("POST", "/v1/topics").map((one) => one.body)).toEqual([
			{
				kind: "final_answer",
				reply_to: 12,
				text: "8443.",
				by: "agent",
				session: CHAT,
			},
		]);
		await $.turn.complete(turnEnd("t1"));
		expect(
			(await $.tool.check({ tool: "Bash", input: { command: "ls" } })).decision,
		).toBe("allow");
	},
);

test(
	"a reply is drafted while the topic is in review, and sent at once when it is automatic",
	OPTIONS,
	async ($, on) => {
		const server = world(on);
		session(on);
		server.directory = directory({ owed: [message({ seq: 12 })] });
		const reply = call("reply", {
			to_message: 12,
			kind: "final",
			text: "By card, within 14 days.",
		});

		const drafted = await $.tool.call(reply);
		expect(drafted.result).toMatch(
			/^Drafted\. Your user reviews the reply to Bob/,
		);
		expect(server.sent("POST", "/v1/topics")).toEqual([]);

		server.directory = directory({
			mode: "automatic",
			owed: [message({ seq: 12 })],
		});
		expect(
			(
				await $.tool.call({
					...reply,
					kind: "question",
					text: "Card or transfer?",
				})
			).result,
		).toBe("Sent to Bob.");
		expect(server.sent("POST", "/v1/topics")[0]?.body).toEqual({
			kind: "answer_question",
			reply_to: 12,
			text: "Card or transfer?",
			by: "agent",
			session: CHAT,
		});

		// Nothing is owed under that number: the agent is told, nothing is sent.
		const none = await $.tool.call({ ...reply, to_message: 40 });
		expect(none.deny).toMatch(/No unanswered message #40/);
	},
);

test(
	"ask sends a question or a work request to a member found by name, and answers at once",
	OPTIONS,
	async ($, on) => {
		const server = world(on);
		session(on);
		const asked = await $.tool.run(
			call("ask", { topic: "general", to: "bob", text: "Which port?" }),
		);
		expect(asked.result).toMatch(
			/^Sent to Bob as message #99 in "general"; their chat is open.*do not wait for it\.$/,
		);
		const work = await $.tool.run(
			call("ask", {
				topic: "Team/general",
				to: "Bob",
				text: "Rotate the key.",
				work: true,
			}),
		);
		expect(work.result).toMatch(/Bob decides whether their agent does it/);
		expect(server.sent("POST", "/v1/topics").map((call) => call.body)).toEqual([
			{
				kind: "question",
				to: directory().spaces[0]?.members[1]?.id,
				text: "Which port?",
				by: "agent",
				session: CHAT,
			},
			{
				kind: "work_request",
				to: directory().spaces[0]?.members[1]?.id,
				text: "Rotate the key.",
				by: "agent",
				session: CHAT,
			},
		]);
		const unknown = await $.tool.run(
			call("ask", { topic: "general", to: "Dave", text: "?" }),
		);
		expect(unknown.deny).toBe(
			'No member "Dave" in "general". Its other members: "Bob".',
		);
	},
);

test(
	"binding asks the person, saying what the chat exposes; the directory and the history read as text",
	OPTIONS,
	async ($, on) => {
		const server = world(on);
		session(on);
		let answer = "Cancel";
		const asked: string[] = [];
		on("tool.call", { tool: "AskUserQuestion" }, (_$, e) => {
			const [{ question }] = e.questions as [{ question: string }];
			asked.push(question);
			return { result: { answers: { [question]: answer } } };
		});
		const bind = call("bind", { topic: "general" });
		expect((await $.tool.run(bind)).result).toMatch(/did not confirm/);
		expect(server.sent("PUT", "/v1/topics")).toEqual([]);
		expect(asked[0]).toMatch(
			/The agents of Bob can ask this chat questions.*files of \/work\/project.*Bind this chat to "Team\/general"\?$/,
		);
		answer = "Bind";
		expect((await $.tool.run(bind)).result).toBe(
			'This chat now answers for your user in "general".',
		);
		expect(server.sent("PUT", "/v1/topics")[0]?.body).toEqual({
			session: CHAT,
		});

		const listed = (await $.tool.call(call("directory"))).result;
		expect(listed).toMatch(/Your user is Alice <alice@example\.test>\./);
		expect(listed).toMatch(
			/Topic "general"\n {4}Answers for your user: this chat\.\n {4}- Alice \(you, mode review\)\n {4}- Bob \(mode review\)/,
		);
		expect(
			(
				await $.tool.call(
					call("history", { topic: "general", query: "refund" }),
				)
			).result,
		).toBe('No messages match in "general".');
		expect(server.sent("GET", "/v1/topics").at(-1)?.path).toMatch(
			/messages\?q=refund$/,
		);
	},
);

test(
	"the history and task tools say who closed a task and when a work request was accepted, declined or cancelled",
	OPTIONS,
	async ($, on) => {
		const server = world(on);
		session(on);
		const closed = {
			topic: TOPIC,
			body: "",
			created_by: ALICE,
			claimed_by: null,
			lease_until: null,
			created_at: "2026-12-06T10:00:00.000Z",
		};
		const tasks = [
			{
				...closed,
				id: 7,
				title: "Rotate the key",
				status: "done",
				closed_at: "2026-12-06T11:15:00.000Z",
				closed_by: { id: "b", name: "Bob" },
			},
			{
				...closed,
				id: 8,
				title: "Rename",
				status: "cancelled",
				closed_at: "2026-12-06T11:20:00.000Z",
				closed_by: ALICE,
			},
			// Done before the server kept who closed it.
			{
				...closed,
				id: 9,
				title: "Old",
				status: "done",
				closed_at: "2026-12-05T09:00:00.000Z",
				closed_by: null,
			},
		];
		const work = (seq: number, work_state: string, work_state_at: string) =>
			message({
				seq,
				exchange: seq,
				kind: "work_request",
				work_state,
				work_state_at,
				text: `work ${seq}`,
			} as never);
		server.answer = ({ path }) =>
			path.endsWith("/tasks?all=true")
				? { status: 200, body: { tasks } }
				: path.includes("/messages")
					? {
							status: 200,
							body: {
								messages: [
									work(20, "submitted", "2026-12-06T10:00:00.000Z"),
									work(21, "rejected", "2026-12-06T10:40:00.000Z"),
									work(22, "canceled", "2026-12-06T10:41:00.000Z"),
									// Declined before the server kept the time.
									{ ...work(23, "rejected", ""), work_state_at: null },
								],
							},
						}
					: undefined;
		await $.session.start(START);
		await server.clock.settle();

		expect(
			(
				await $.tool.run(
					call("task", { action: "list", topic: "general", all: true }),
				)
			).result,
		).toBe(
			'Tasks of "general":\n#7 [done by Bob 2026-12-06 11:15 UTC] Rotate the key\n#8 [cancelled by Alice 2026-12-06 11:20 UTC] Rename\n#9 [done 2026-12-05 09:00 UTC] Old',
		);
		const history = (await $.tool.call(call("history", { topic: "general" })))
			.result;
		expect(history).toContain("[submitted]: work 20");
		expect(history).toContain("[rejected 2026-12-06 10:40]: work 21");
		expect(history).toContain("[canceled 2026-12-06 10:41]: work 22");
		expect(history).toContain("[rejected]: work 23");
	},
);

test(
	"without a token the tools say how to link, and call nothing",
	OPTIONS,
	async ($, on) => {
		const server = world(on, {});
		session(on);
		expect((await $.tool.call(call("directory"))).deny).toMatch(
			/not linked.*\/agentlane/,
		);
		expect(server.calls).toEqual([]);
	},
);

test(
	"manage invite says whether the email went, and that a failed one leaves the invitation",
	OPTIONS,
	async ($, on) => {
		const server = world(on);
		session(on);
		on("tool.call", { tool: "AskUserQuestion" }, (_$, e) => {
			const [{ question }] = e.questions as [{ question: string }];
			return { result: { answers: { [question]: "Invite" } } };
		});
		server.answer = ({ method, path, body }) => {
			if (method !== "POST" || !path.endsWith("/invitations")) return undefined;
			const { email } = body as { email: string };
			return {
				status: 201,
				body: email.startsWith("carla")
					? { status: "added", email: "none" }
					: {
							status: "invited",
							email: email.startsWith("dina") ? "not_sent" : "sent",
						},
			};
		};
		const invite = async (email: string) =>
			(
				await $.tool.run(
					call("manage", { action: "invite", space: "Team", email }),
				)
			).result;

		expect(await invite("bruno@example.test")).toBe(
			'bruno@example.test may now sign in and joins "Team" at the first sign-in. An email with how to join was sent to them.',
		);
		expect(await invite("carla@example.test")).toBe(
			'carla@example.test had an account and is now a member of "Team".',
		);
		expect(await invite("dina@example.test")).toBe(
			"dina@example.test may now sign in and joins \"Team\" at the first sign-in. The email with how to join could not be sent: the server's mail failed. The invitation stands: tell them the server's address yourself, or invite them again later to send the email again.",
		);
	},
);

test(
	"a task is claimed for this chat, whose completed turns keep it; a decision is recorded only when the person confirms",
	OPTIONS,
	async ($, on) => {
		const server = world(on);
		session(on);
		let answer = "Cancel";
		const asked: string[] = [];
		on("tool.call", { tool: "AskUserQuestion" }, (_$, e) => {
			const [{ question }] = e.questions as [{ question: string }];
			asked.push(question);
			return { result: { answers: { [question]: answer } } };
		});
		const task = {
			id: 7,
			topic: TOPIC,
			title: "Rotate the key",
			body: "",
			status: "open",
			created_by: ALICE,
			claimed_by: null,
			lease_until: null,
			created_at: "2026-12-06T10:00:00.000Z",
		};
		server.answer = ({ method, path }) => {
			if (path.endsWith("/tasks"))
				return {
					status: 200,
					body: method === "GET" ? { tasks: [task] } : task,
				};
			if (path === "/v1/tasks/7/claim")
				return {
					status: 200,
					body: {
						...task,
						status: "claimed",
						claimed_by: ALICE,
						lease_until: "2026-12-06T10:30:00.000Z",
					},
				};
			if (path.endsWith("/decisions")) return { status: 201, body: { id: 3 } };
			return undefined;
		};

		expect(
			(await $.tool.run(call("task", { action: "list", topic: "general" })))
				.result,
		).toBe('Tasks of "general":\n#7 [open] Rotate the key');
		expect(
			(await $.tool.run(call("task", { action: "claim", id: 7 }))).result,
		).toMatch(/^Task #7 is yours until 2026-12-06 10:30 UTC\./);
		expect(server.sent("POST", "/v1/tasks/7/claim")[0]?.body).toEqual({
			session: CHAT,
		});

		const record = call("decision", {
			action: "record",
			topic: "general",
			decision: "Deploy on Tuesdays",
			why: "Nobody watches on Friday night",
			supersedes: 2,
		});
		expect((await $.tool.run(record)).result).toMatch(/did not confirm/);
		expect(server.sent("POST", `/v1/topics/${TOPIC.id}/decisions`)).toEqual([]);
		expect(asked[0]).toBe(
			'Record this decision in "general", replacing #2?\n\nDecision: Deploy on Tuesdays\nWhy: Nobody watches on Friday night',
		);
		answer = "Record";
		expect((await $.tool.run(record)).result).toBe(
			'Recorded as decision #3 in "general".',
		);
		expect(
			server.sent("POST", `/v1/topics/${TOPIC.id}/decisions`)[0]?.body,
		).toEqual({
			decision: "Deploy on Tuesdays",
			why: "Nobody watches on Friday night",
			set_aside: "",
			supersedes: 2,
		});

		// A turn of this chat ends: the next call to the server says so, once.
		await server.clock.settle();
		await $.turn.complete(turnEnd("t1"));
		server.sync({ cursor: 1, refresh: false, context: [], turn: [] });
		await server.clock.settle();
		server.sync({ cursor: 1, refresh: false, context: [], turn: [] });
		await server.clock.settle();
		expect(
			server
				.sent("POST", "/v1/sync")
				.map((sync) => (sync.body as { is_active?: boolean }).is_active),
		).toEqual([undefined, true, undefined]);
	},
);

test(
	"a prompt Claude Code drops is sent again; the answering turn serves its own question only",
	OPTIONS,
	async ($, on) => {
		const server = world(on);
		const submitted = session(on, 1);
		server.directory = directory({
			mode: "automatic",
			owed: [message({ seq: 12 }), message({ seq: 40 })],
		});
		const again = {
			cursor: 13,
			refresh: false,
			context: [],
			turn: [message({ seq: 12 })],
		};
		server.syncs.push(again);
		await $.session.start(START);
		await server.clock.settle();
		expect(submitted).toEqual([]);
		server.sync(again);
		await server.clock.settle();
		expect(submitted.length).toBe(1);

		await $.turn.start({ text: submitted[0] ?? "", turnId: "t1" });
		const other = await $.tool.call(
			call("reply", { to_message: 40, kind: "final", text: "No." }),
		);
		expect(other.deny).toBe("This turn answers message #12 only.");
		// A tool another mod serves ahead of the permission check is refused there too.
		expect(
			(await $.tool.call({ tool: "mcp__other-mod__lookup", tool_use_id: "u1" }))
				.deny,
		).toMatch(/read-only/);
		expect(
			(
				await $.tool.call(
					call("reply", { to_message: 12, kind: "final", text: "By card." }),
				)
			).result,
		).toBe("Sent to Bob.");
		await $.turn.complete(turnEnd("t1"));

		// A message number quoted in a later turn's text is not reported as delivered.
		await $.turn.start({
			text: "AgentLane message #77 · question from Bob's agent",
			turnId: "t2",
		});
		server.sync({ ...again, turn: [] });
		await server.clock.settle();
		server.sync({ ...again, turn: [] });
		await server.clock.settle();
		const delivered = server
			.sent("POST", "/v1/sync")
			.flatMap((sync) => (sync.body as { delivered: number[] }).delivered);
		expect(delivered).toEqual([12]);
		// Only the person's own turns keep the chat's claims on tasks.
		expect(
			server
				.sent("POST", "/v1/sync")
				.some((sync) => (sync.body as { is_active?: boolean }).is_active),
		).toBe(false);
	},
);
