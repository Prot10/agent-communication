import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { DirectoryResponse } from "@agentlane/protocol";
import { type Fixture, start, type Team, team } from "./helpers.ts";

let server: Fixture;
let t: Team;
before(async () => {
	server = await start();
	t = await team(server);
});
after(() => server.stop());

const directory = async (who: Team["alice"]): Promise<DirectoryResponse> =>
	(await who.call("GET", "/v1/directory")).body;

test("an invited address joins the space, and its open topics, at its first sign-in", async () => {
	const { spaces } = await directory(t.bob);
	assert.deepEqual(
		spaces.map((space) => [space.name, space.my_role]),
		[["Team", "member"]],
	);
	assert.deepEqual(
		spaces[0]?.members.map((member) => [member.name, member.role]),
		[
			["Alice", "owner"],
			["Bob", "member"],
			["Carol", "member"],
		],
	);
	const [general] = spaces[0]?.topics ?? [];
	assert.deepEqual(
		general?.members.map((member) => [
			member.name,
			member.mode,
			member.can_request_work,
		]),
		[
			["Alice", "review", false],
			["Bob", "review", false],
			["Carol", "review", false],
		],
	);
	const [{ invitations }] = await server.sql<
		[{ invitations: number }]
	>`select count(*)::int as invitations from invitations`;
	assert.equal(invitations, 0);
});

test("only an owner invites, and an address that has an account is added at once", async () => {
	const refused = await t.bob.call(
		"POST",
		`/v1/spaces/${t.space}/invitations`,
		{ email: "dave@example.test" },
	);
	assert.deepEqual([refused.status, refused.body.error], [403, "owners_only"]);
	const other: string = (
		await t.bob.call("POST", "/v1/spaces", { name: "Bob's" })
	).body.id;
	const added = await t.bob.call("POST", `/v1/spaces/${other}/invitations`, {
		email: "Carol@Example.test",
	});
	assert.deepEqual([added.status, added.body.status], [201, "added"]);
	assert.equal((await directory(t.carol)).spaces.length, 2);
	// A space someone is not in does not exist for them.
	assert.equal(
		(await t.alice.call("POST", `/v1/spaces/${other}/topics`, { name: "x" }))
			.status,
		404,
	);
});

test("an owner lists the addresses invited that have not signed in yet; nobody else does", async () => {
	const space: string = (
		await t.alice.call("POST", "/v1/spaces", { name: "Invites" })
	).body.id;
	const path = `/v1/spaces/${space}/invitations`;
	const empty = await t.alice.call("GET", path);
	assert.deepEqual([empty.status, empty.body], [200, { invitations: [] }]);
	for (const email of ["Gina@Example.test", "hal@example.test"])
		await t.alice.call("POST", path, { email });
	// Bob had an account: he is a member at once, not an invitation.
	await t.alice.call("POST", path, { email: "bob@example.test" });
	const listed = await t.alice.call("GET", path);
	assert.equal(listed.status, 200);
	assert.deepEqual(
		listed.body.invitations.map(
			(one: { email: string; invited_by: { id: string; name: string } }) => [
				one.email,
				one.invited_by,
			],
		),
		[
			["gina@example.test", { id: t.alice.id, name: "Alice" }],
			["hal@example.test", { id: t.alice.id, name: "Alice" }],
		],
	);
	for (const one of listed.body.invitations)
		assert.ok(Date.now() - Date.parse(one.created_at) < 60_000);

	const member = await t.bob.call("GET", path);
	assert.deepEqual([member.status, member.body.error], [403, "owners_only"]);
	// A space someone is not in does not exist for them.
	const outside = await t.carol.call("GET", path);
	assert.deepEqual([outside.status, outside.body.error], [404, "not_found"]);
	assert.equal((await server.as()("GET", path)).status, 401);

	await server.signIn("gina@example.test", "Gina");
	assert.deepEqual(
		(await t.alice.call("GET", path)).body.invitations.map(
			(one: { email: string }) => one.email,
		),
		["hal@example.test"],
	);
	assert.deepEqual(
		(await directory(t.alice)).spaces
			.find((one) => one.id === space)
			?.members.map((one) => one.name),
		["Alice", "Bob", "Gina"],
	);
});

test("a topic of named members is hidden from the others, except the space's owners", async () => {
	const created = await t.bob.call("POST", `/v1/spaces/${t.space}/topics`, {
		name: "pairing",
		members: [t.carol.id],
	});
	assert.equal(created.status, 201);
	const topic: string = created.body.id;
	const names = async (who: Team["alice"]) =>
		(await directory(who)).spaces
			.find((space) => space.id === t.space)
			?.topics.map((topic) => topic.name);
	assert.deepEqual(await names(t.carol), ["general", "pairing"]);
	assert.deepEqual(await names(t.alice), ["general", "pairing"]);
	assert.equal(
		(await t.alice.call("GET", `/v1/topics/${topic}/messages`)).status,
		404,
	);

	const dave = await addDave();
	assert.deepEqual(await names(dave), ["general"]);
	assert.equal(
		(await dave.call("GET", `/v1/topics/${topic}/messages`)).status,
		404,
	);
	assert.equal(
		(await dave.call("PUT", `/v1/topics/${topic}/binding`, { session: "chat" }))
			.status,
		404,
	);

	const same = await t.bob.call("POST", `/v1/spaces/${t.space}/topics`, {
		name: "pairing",
	});
	assert.deepEqual([same.status, same.body.error], [409, "name_taken"]);
	const outsider = await t.bob.call("POST", `/v1/spaces/${t.space}/topics`, {
		name: "x",
		members: [crypto.randomUUID()],
	});
	assert.deepEqual(
		[outsider.status, outsider.body.error],
		[400, "not_in_space"],
	);
});

async function addDave() {
	await t.alice.call("POST", `/v1/spaces/${t.space}/invitations`, {
		email: "dave@example.test",
	});
	return server.signIn("dave@example.test", "Dave");
}

test("owners set membership and the right to request work; each person sets their own card and mode", async () => {
	const path = `/v1/topics/${t.topic}/members/${t.bob.id}`;
	assert.equal(
		(await t.bob.call("PUT", path, { can_request_work: true })).status,
		403,
	);
	assert.equal(
		(await t.alice.call("PUT", path, { can_request_work: true })).status,
		204,
	);
	assert.equal(
		(await t.bob.call("PATCH", `/v1/topics/${t.topic}`, { name: "renamed" }))
			.status,
		403,
	);
	assert.equal(
		(
			await t.alice.call("PATCH", `/v1/topics/${t.topic}`, {
				description: "Everything",
			})
		).status,
		204,
	);
	assert.equal(
		(
			await t.bob.call("PUT", `/v1/topics/${t.topic}/me`, {
				card: "Billing service",
				mode: "automatic",
			})
		).status,
		204,
	);
	assert.equal(
		(await t.bob.call("PUT", `/v1/topics/${t.topic}/me`, { mode: "always" }))
			.status,
		400,
	);

	const general = (await directory(t.carol)).spaces
		.find((space) => space.id === t.space)
		?.topics.find((topic) => topic.id === t.topic);
	assert.equal(general?.description, "Everything");
	assert.deepEqual(
		general?.members.find((member) => member.id === t.bob.id),
		{
			id: t.bob.id,
			name: "Bob",
			card: "Billing service",
			mode: "automatic",
			can_request_work: true,
		},
	);
});

test("a binding is one chat per person and topic, and goes with the membership or the machine", async () => {
	const bound = async () =>
		(await directory(t.carol)).spaces
			.find((space) => space.id === t.space)
			?.topics.find((topic) => topic.id === t.topic)?.my_binding;
	assert.equal(await bound(), null);
	await t.carol.call("PUT", `/v1/topics/${t.topic}/binding`, {
		session: "first",
	});
	await t.carol.call("PUT", `/v1/topics/${t.topic}/binding`, {
		session: "second",
	});
	assert.equal(await bound(), "second");
	assert.equal(
		(await t.carol.call("DELETE", `/v1/topics/${t.topic}/binding`)).status,
		204,
	);
	assert.equal(await bound(), null);

	await t.carol.call("PUT", `/v1/topics/${t.topic}/binding`, {
		session: "second",
	});
	await t.alice.call("PUT", `/v1/topics/${t.topic}/members/${t.carol.id}`, {
		is_member: false,
	});
	const bindings = () =>
		server.sql`select 1 from bindings where user_id = ${t.carol.id}`;
	assert.equal((await bindings()).length, 0);

	await t.alice.call("PUT", `/v1/topics/${t.topic}/members/${t.carol.id}`, {
		is_member: true,
	});
	await t.carol.call("PUT", `/v1/topics/${t.topic}/binding`, {
		session: "second",
	});
	const [device] = (await t.carol.call("GET", "/v1/me")).body.devices;
	const again = await server.signIn("carol@example.test");
	await again.call("DELETE", `/v1/devices/${device.id}`);
	assert.equal((await bindings()).length, 0);
	t.carol = again;
});

test("removing a person from the space removes them from its topics; the last owner stays", async () => {
	await t.carol.call("PUT", `/v1/topics/${t.topic}/binding`, {
		session: "chat",
	});
	assert.equal(
		(await t.bob.call("DELETE", `/v1/spaces/${t.space}/members/${t.carol.id}`))
			.status,
		403,
	);
	assert.equal(
		(
			await t.alice.call(
				"DELETE",
				`/v1/spaces/${t.space}/members/${t.carol.id}`,
			)
		).status,
		204,
	);
	assert.ok(
		!(await directory(t.carol)).spaces.some((space) => space.id === t.space),
	);
	assert.equal(
		(await t.carol.call("GET", `/v1/topics/${t.topic}/messages`)).status,
		404,
	);
	assert.equal(
		(await server.sql`select 1 from bindings where user_id = ${t.carol.id}`)
			.length,
		0,
	);
	const last = await t.alice.call(
		"DELETE",
		`/v1/spaces/${t.space}/members/${t.alice.id}`,
	);
	assert.deepEqual([last.status, last.body.error], [409, "last_owner"]);
});
