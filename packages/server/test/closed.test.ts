// Who closed a task and when; when a work request reached its state (issue 40).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Message, Task } from "@agentlane/protocol";
import {
	type Fixture,
	type Signed,
	send,
	start,
	type Team,
	team,
} from "./helpers.ts";

let server: Fixture;
let t: Team;
before(async () => {
	server = await start();
	t = await team(server);
	await t.alice.call("PUT", `/v1/topics/${t.topic}/members/${t.alice.id}`, {
		can_request_work: true,
	});
});
after(() => server.stop());

const at = (time: string | null | undefined) => Date.parse(time ?? "");
/** A time this test just caused: after `since`, and not in the future. */
const fresh = (time: string | null, since: string) => {
	assert.ok(at(time) > at(since), `${time} after ${since}`);
	assert.ok(at(time) <= Date.now() + 1000, `${time} is now`);
};

const task = async (who: Signed, path: string, body?: unknown) => {
	const answer = await who.call("POST", path, body);
	assert.ok(answer.status < 300, JSON.stringify(answer.body));
	return answer.body as Task;
};

test("done and cancel say who closed the task and when; an open task says nobody", async () => {
	const created = await task(t.alice, `/v1/topics/${t.topic}/tasks`, {
		title: "Rotate the signing key",
	});
	assert.deepEqual([created.closed_at, created.closed_by], [null, null]);
	const held = await task(t.bob, `/v1/tasks/${created.id}/claim`, {
		session: "chat",
	});
	assert.deepEqual([held.closed_at, held.closed_by], [null, null]);
	const released = await task(t.bob, `/v1/tasks/${created.id}/release`);
	assert.deepEqual([released.closed_at, released.closed_by], [null, null]);
	await task(t.bob, `/v1/tasks/${created.id}/claim`, { session: "chat" });
	const done = await task(t.bob, `/v1/tasks/${created.id}/done`);
	assert.deepEqual([done.status, done.closed_by?.name], ["done", "Bob"]);
	fresh(done.closed_at, created.created_at);

	const other = await task(t.alice, `/v1/topics/${t.topic}/tasks`, {
		title: "Try the new proxy",
	});
	const cancelled = await task(t.alice, `/v1/tasks/${other.id}/cancel`);
	assert.deepEqual(
		[cancelled.status, cancelled.closed_by?.id],
		["cancelled", t.alice.id],
	);
	fresh(cancelled.closed_at, other.created_at);

	// A refused act changes neither.
	const again = await t.carol.call("POST", `/v1/tasks/${created.id}/claim`, {
		session: "chat",
	});
	assert.equal(again.status, 409);
	const listed: Task[] = (
		await t.carol.call("GET", `/v1/topics/${t.topic}/tasks?all=true`)
	).body.tasks;
	assert.deepEqual(
		listed.map((one) => [one.id, one.closed_by?.name ?? null, one.closed_at]),
		[
			[created.id, "Bob", done.closed_at],
			[other.id, "Alice", cancelled.closed_at],
		],
	);
});

const sent = async (from: Signed, message: Record<string, unknown>) => {
	const { status, body } = await send(from, t.topic, message);
	assert.equal(status, 201, JSON.stringify(body));
	return body.message as Message;
};
const work = async (who: Signed, seq: number, action: string) => {
	const answer = await who.call("POST", `/v1/work-requests/${seq}/${action}`);
	assert.equal(answer.status, 200, JSON.stringify(answer.body));
	return answer.body as Message;
};
const read = async (seq: number): Promise<Message> => {
	const { messages } = (
		await t.alice.call(
			"GET",
			`/v1/topics/${t.topic}/messages?before=${seq + 1}&limit=1`,
		)
	).body;
	return messages[0];
};

test("a work request carries when it was sent, accepted, asked about, and completed", async () => {
	const request = await sent(t.alice, {
		kind: "work_request",
		to: t.bob.id,
		text: "Rotate the staging certificate.",
	});
	assert.equal(request.work_state_at, request.created_at);
	const accepted = await work(t.bob, request.seq, "accept");
	assert.equal(accepted.work_state, "working");
	fresh(accepted.work_state_at, request.created_at);

	// Input-required since the question that made it so; working again once answered.
	const question = await sent(t.bob, {
		kind: "question",
		to: t.alice.id,
		work_ref: request.seq,
		text: "Which certificate?",
	});
	assert.equal(question.work_state_at, null);
	const asked = await read(request.seq);
	assert.deepEqual(
		[asked.work_state, asked.work_state_at],
		["input-required", question.created_at],
	);
	await sent(t.alice, {
		kind: "final_answer",
		reply_to: question.seq,
		text: "The wildcard one.",
	});
	const resumed = await read(request.seq);
	assert.deepEqual(
		[resumed.work_state, resumed.work_state_at],
		["working", accepted.work_state_at],
	);

	const result = await sent(t.bob, {
		kind: "work_result",
		reply_to: request.seq,
		outcome: "completed",
		text: "Rotated.",
	});
	assert.equal(result.work_state_at, null);
	const completed = await read(request.seq);
	assert.deepEqual(
		[completed.work_state, completed.work_state_at],
		["completed", result.created_at],
	);
});

test("a work request carries when it was declined, or cancelled", async () => {
	const request = {
		kind: "work_request",
		to: t.bob.id,
		text: "Rename the service.",
	};
	const first = await sent(t.alice, request);
	const declined = await work(t.bob, first.seq, "decline");
	assert.equal(declined.work_state, "rejected");
	fresh(declined.work_state_at, first.created_at);
	// A refused act keeps the time.
	assert.equal(
		(await t.bob.call("POST", `/v1/work-requests/${first.seq}/accept`)).status,
		409,
	);
	assert.equal((await read(first.seq)).work_state_at, declined.work_state_at);

	const second = await sent(t.alice, request);
	const cancelled = await work(t.alice, second.seq, "cancel");
	assert.equal(cancelled.work_state, "canceled");
	fresh(cancelled.work_state_at, second.created_at);

	const third = await sent(t.alice, request);
	const accepted = await work(t.bob, third.seq, "accept");
	const stopped = await work(t.alice, third.seq, "cancel");
	assert.equal(stopped.work_state, "canceled");
	fresh(stopped.work_state_at, accepted.work_state_at ?? "");

	const note = await sent(t.alice, { kind: "note", text: "Renamed by hand." });
	assert.equal(note.work_state_at, null);
});
