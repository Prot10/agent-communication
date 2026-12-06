import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Decision, Task } from "@agentcomm/protocol";
import {
	type Fixture,
	type Signed,
	start,
	type Team,
	team,
} from "./helpers.ts";

let server: Fixture;
let t: Team;
before(async () => {
	server = await start();
	t = await team(server);
});
after(() => server.stop());

const add = async (who: Signed, title: string): Promise<Task> =>
	(await who.call("POST", `/v1/topics/${t.topic}/tasks`, { title })).body;
const act = async (
	who: Signed,
	task: Task,
	action: string,
	session = "chat",
) => {
	const { status, body } = await who.call(
		"POST",
		`/v1/tasks/${task.id}/${action}`,
		action === "claim" ? { session } : undefined,
	);
	return status === 200 ? (body as Task).status : [status, body.error];
};
const listed = async (who: Signed, query = ""): Promise<Task[]> =>
	(await who.call("GET", `/v1/topics/${t.topic}/tasks${query}`)).body.tasks;
/** Someone with an account who is in another space only. */
async function outsider(email: string): Promise<Signed> {
	const other = (await t.alice.call("POST", "/v1/spaces", { name: email }))
		.body;
	await t.alice.call("POST", `/v1/spaces/${other.id}/invitations`, { email });
	return server.signIn(email);
}
/** Moves the end of a claim: the database's clock is the only one. */
const leaseEnds = (task: Task, interval: string) =>
	server.sql`update tasks set lease_until = now() + ${interval}::interval where id = ${task.id}`;
const leaseOf = async (task: Task): Promise<number> =>
	Date.parse(
		(await listed(t.alice)).find(({ id }) => id === task.id)?.lease_until ?? "",
	);

test("a task is claimed by one chat at a time, and only its holder releases or closes it", async () => {
	const task = await add(t.alice, "Rotate the signing key");
	assert.deepEqual(
		[task.status, task.created_by.name, task.claimed_by, task.topic.name],
		["open", "Alice", null, "general"],
	);

	// Two claims at once: one wins.
	const both = await Promise.all([
		act(t.bob, task, "claim"),
		act(t.carol, task, "claim"),
	]);
	assert.deepEqual(both.map(String).sort(), ["409,not_yours", "claimed"]);
	const [holder, other] =
		both[0] === "claimed" ? [t.bob, t.carol] : [t.carol, t.bob];
	const [held] = await listed(t.alice);
	assert.equal(held?.claimed_by?.id, holder.id);
	const minutes = (Date.parse(held?.lease_until ?? "") - Date.now()) / 60_000;
	assert.ok(minutes > 29 && minutes <= 30, `lease of ${minutes} minutes`);
	const refusal = await other.call("POST", `/v1/tasks/${task.id}/claim`, {
		session: "chat",
	});
	assert.match(refusal.body.message, /holds this task until 20\d\d-/);

	assert.deepEqual(await act(other, task, "release"), [409, "not_yours"]);
	assert.deepEqual(await act(other, task, "done"), [409, "not_yours"]);
	assert.deepEqual(
		(await holder.call("GET", "/v1/directory")).body.tasks.map(
			(mine: Task) => mine.id,
		),
		[task.id],
	);
	assert.equal(await act(holder, task, "release"), "open");
	assert.deepEqual(await act(holder, task, "done"), [409, "not_yours"]);
	assert.equal(await act(other, task, "claim"), "claimed");
	assert.equal(await act(other, task, "done"), "done");
	assert.deepEqual(await act(holder, task, "claim"), [409, "closed"]);
	assert.deepEqual(await listed(t.alice), []);
	assert.deepEqual(
		(await listed(t.alice, "?all=true")).map(({ status }) => status),
		["done"],
	);
});

test("a claim runs out unless its chat completes a turn; a chat that only polls does not keep it", async () => {
	const task = await add(t.alice, "Write the release notes");
	assert.equal(await act(t.bob, task, "claim", "bob-chat"), "claimed");
	const sync = (session: string, is_active: boolean) =>
		t.bob.call("POST", "/v1/sync", { session, hold: 0, is_active });

	await leaseEnds(task, "5 minutes");
	await sync("bob-chat", false);
	await sync("another-chat", true);
	assert.ok((await leaseOf(task)) - Date.now() < 6 * 60_000);
	await sync("bob-chat", true);
	assert.ok((await leaseOf(task)) - Date.now() > 29 * 60_000);

	// Past its end the task reads open, and anyone takes it.
	await leaseEnds(task, "-1 second");
	const [expired] = (await listed(t.alice)).filter(({ id }) => id === task.id);
	assert.deepEqual([expired?.status, expired?.claimed_by], ["open", null]);
	assert.deepEqual((await t.bob.call("GET", "/v1/directory")).body.tasks, []);
	assert.equal(await act(t.carol, task, "claim"), "claimed");
	assert.deepEqual(await act(t.bob, task, "done"), [409, "not_yours"]);
	// A turn of the chat that lost it renews nothing.
	await leaseEnds(task, "5 minutes");
	await sync("bob-chat", true);
	assert.ok((await leaseOf(task)) - Date.now() < 6 * 60_000);
});

test("its creator cancels a task nobody else holds; outsiders see no task", async () => {
	const task = await add(t.alice, "Try the new proxy");
	assert.deepEqual(await act(t.bob, task, "cancel"), [409, "not_yours"]);
	assert.equal(await act(t.bob, task, "claim"), "claimed");
	assert.deepEqual(await act(t.alice, task, "cancel"), [409, "not_yours"]);
	assert.equal(await act(t.bob, task, "release"), "open");
	assert.equal(await act(t.alice, task, "cancel"), "cancelled");

	const dave = await outsider("dave@example.test");
	assert.equal(
		(await dave.call("GET", `/v1/topics/${t.topic}/tasks`)).status,
		404,
	);
	const open = await add(t.alice, "Private to the topic");
	assert.deepEqual(await act(dave, open, "claim"), [404, "not_found"]);
	assert.equal(
		(await dave.call("POST", `/v1/topics/${t.topic}/tasks`, { title: "x" }))
			.status,
		404,
	);
	assert.deepEqual(
		(await t.alice.call("POST", "/v1/tasks/999999/claim", { session: "c" }))
			.status,
		404,
	);
});

test("decisions are only added; one replaces another, and a replaced one has one successor", async () => {
	const record = (who: Signed, more: Record<string, unknown>) =>
		who.call("POST", `/v1/topics/${t.topic}/decisions`, {
			decision: "Deploy on Fridays",
			why: "The week's work is in",
			...more,
		});
	const first: Decision = (await record(t.alice, { set_aside: "Mondays" }))
		.body;
	assert.deepEqual(
		[
			first.decided_by.name,
			first.set_aside,
			first.supersedes,
			first.superseded_by,
		],
		["Alice", "Mondays", null, null],
	);
	const second = await record(t.bob, {
		decision: "Deploy on Tuesdays",
		why: "Nobody watches on Friday night",
		supersedes: first.id,
	});
	assert.deepEqual([second.status, second.body.supersedes], [201, first.id]);
	const again = await record(t.carol, { supersedes: first.id });
	assert.deepEqual([again.status, again.body.error], [409, "superseded"]);
	assert.match(
		again.body.message,
		new RegExp(`replaced by #${second.body.id}`),
	);
	assert.equal((await record(t.carol, { supersedes: 999_999 })).status, 404);
	assert.equal((await record(t.carol, { why: "" })).status, 400);

	const all: Decision[] = (
		await t.carol.call("GET", `/v1/topics/${t.topic}/decisions`)
	).body.decisions;
	assert.deepEqual(
		all.map(({ id, superseded_by }) => [id, superseded_by]),
		[
			[first.id, second.body.id],
			[second.body.id, null],
		],
	);
	const found: Decision[] = (
		await t.carol.call("GET", `/v1/topics/${t.topic}/decisions?q=friday+night`)
	).body.decisions;
	assert.deepEqual(
		found.map(({ id }) => id),
		[second.body.id],
	);
	const dave = await outsider("erin@example.test");
	assert.equal(
		(await dave.call("GET", `/v1/topics/${t.topic}/decisions`)).status,
		404,
	);
});
