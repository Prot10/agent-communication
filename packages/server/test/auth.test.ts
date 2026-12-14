import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { hash } from "../src/auth.ts";
import { createMailer } from "../src/mail.ts";
import { ADMIN, type Fixture, MAILPIT_URL, start } from "./helpers.ts";

let server: Fixture;
before(async () => {
	server = await start({ LOGIN_CODES_PER_HOUR: "3" });
});
after(() => server.stop());

const anyone = () => server.as();
const grant = async () =>
	(await anyone()("POST", "/v1/device/start", { device_name: "laptop" })).body;
const lastCode = (email: string) =>
	server.mail
		.findLast((message) => message.to === email)
		?.subject.slice(0, 6) ?? "";

test("a machine is linked by typing its code and the mailed one", async () => {
	const { device_code, user_code, verification_uri, interval, expires_in } =
		await grant();
	assert.match(
		user_code,
		/^[BCDFGHJKLMNPQRSTVWXZ]{4}-[BCDFGHJKLMNPQRSTVWXZ]{4}$/,
	);
	assert.deepEqual(
		[verification_uri, interval, expires_in],
		["http://agentlane.test/link", 5, 1800],
	);

	const pending = await anyone()("POST", "/v1/device/token", { device_code });
	assert.deepEqual(
		[pending.status, pending.body.error],
		[400, "authorization_pending"],
	);

	// The page never takes the code from its address: the person types it.
	const page = await server.app.request(`/link?code=${user_code}`);
	assert.ok(!(await page.text()).includes(user_code));

	// Typed in lower case and without the dash.
	const sent = await server.form("/link/email", {
		user_code: user_code.replace("-", "").toLowerCase(),
		email: ADMIN,
	});
	assert.equal(sent.status, 200);
	assert.match(sent.text, /laptop/);
	const mail = server.mail.at(-1);
	assert.equal(mail?.to, ADMIN);
	assert.match(mail?.subject ?? "", /^\d{6} is your/);

	const approved = await server.form("/link/approve", {
		user_code,
		email: ADMIN,
		code: lastCode(ADMIN),
		name: "Alice",
	});
	assert.equal(approved.status, 200);
	const { status, body } = await anyone()("POST", "/v1/device/token", {
		device_code,
	});
	assert.equal(status, 200);
	assert.match(body.token, /^agl_[\w-]{43}$/);

	// The token is given once, and the database holds only its hash.
	assert.equal(
		(await anyone()("POST", "/v1/device/token", { device_code })).body.error,
		"expired_token",
	);
	const [device] = await server.sql`select token_hash from devices`;
	assert.equal(device?.token_hash.length, 32);

	const me = await server.as(body.token)("GET", "/v1/me");
	assert.deepEqual(me.body.person.name, "Alice");
	assert.deepEqual(
		me.body.devices.map((d: { name: string; is_current: boolean }) => [
			d.name,
			d.is_current,
		]),
		[["laptop", true]],
	);
});

test("an address that was not invited gets the same page and no mail", async () => {
	const { user_code, device_code } = await grant();
	const before = server.mail.length;
	const invited = await server.form("/link/email", { user_code, email: ADMIN });
	const stranger = await server.form("/link/email", {
		user_code: (await grant()).user_code,
		email: "mallory@example.test",
	});
	assert.equal(stranger.status, invited.status);
	assert.equal(server.mail.length, before + 1);
	const tried = await server.form("/link/approve", {
		user_code,
		email: "mallory@example.test",
		code: "000000",
	});
	assert.equal(tried.status, 400);
	assert.equal(
		(await anyone()("POST", "/v1/device/token", { device_code })).body.error,
		"authorization_pending",
	);
});

test("a code is void after five wrong tries, and belongs to one machine", async () => {
	const first = await grant();
	const second = await grant();
	await server.form("/link/email", {
		user_code: first.user_code,
		email: ADMIN,
	});
	const code = lastCode(ADMIN);
	// The right code, on another machine's request.
	assert.equal(
		(
			await server.form("/link/approve", {
				user_code: second.user_code,
				email: ADMIN,
				code,
			})
		).status,
		400,
	);
	for (let i = 0; i < 5; i++) {
		const wrong = code === "000000" ? "111111" : "000000";
		assert.equal(
			(
				await server.form("/link/approve", {
					user_code: first.user_code,
					email: ADMIN,
					code: wrong,
				})
			).status,
			400,
		);
	}
	assert.equal(
		(
			await server.form("/link/approve", {
				user_code: first.user_code,
				email: ADMIN,
				code,
			})
		).status,
		400,
	);
});

test("a code and a linking request expire", async () => {
	const { user_code, device_code } = await grant();
	await server.form("/link/email", { user_code, email: ADMIN });
	await server.sql`update device_grants set code_expires_at = now() - interval '1 second' where email = ${ADMIN}`;
	assert.equal(
		(
			await server.form("/link/approve", {
				user_code,
				email: ADMIN,
				code: lastCode(ADMIN),
			})
		).status,
		400,
	);
	await server.sql`update device_grants set expires_at = now() - interval '1 second'`;
	assert.equal(
		(await server.form("/link/email", { user_code, email: ADMIN })).status,
		404,
	);
	assert.equal(
		(await anyone()("POST", "/v1/device/token", { device_code })).body.error,
		"expired_token",
	);
});

test("codes mailed to one address are limited per hour", async () => {
	await server.sql`delete from device_grants`;
	const before = server.mail.length;
	for (let i = 0; i < 5; i++) {
		const page = await server.form("/link/email", {
			user_code: (await grant()).user_code,
			email: ADMIN,
		});
		assert.equal(page.status, 200);
	}
	assert.equal(server.mail.length, before + 3);
});

test("calls without a token are limited per address", async () => {
	const strict = await start(
		{ LINK_REQUESTS_PER_HOUR: "2" },
		server.databaseUrl,
	);
	try {
		const statuses = [];
		for (let i = 0; i < 3; i++) {
			statuses.push(
				(
					await strict.as()("POST", "/v1/device/start", {
						device_name: "laptop",
					})
				).status,
			);
		}
		assert.deepEqual(statuses, [200, 200, 429]);
	} finally {
		await strict.stop();
	}
});

test("a call needs a valid token; revoking a machine ends its token", async () => {
	assert.equal((await anyone()("GET", "/v1/me")).status, 401);
	assert.equal((await server.as("agl_nothing")("GET", "/v1/me")).status, 401);
	await server.sql`delete from device_grants`;
	const alice = await server.signIn(ADMIN);
	const other = await server.signIn(ADMIN);
	const devices = (await alice.call("GET", "/v1/me")).body.devices;
	const mine = devices.find(
		(device: { is_current: boolean }) => device.is_current,
	);
	assert.equal(
		(await other.call("DELETE", `/v1/devices/${mine.id}`)).status,
		204,
	);
	assert.equal((await alice.call("GET", "/v1/me")).status, 401);
	assert.equal((await other.call("GET", "/v1/me")).status, 200);
});

test("the sign-in code reaches a real SMTP server", async () => {
	const to = `smtp-${Date.now()}@example.test`;
	await createMailer(server.config).send({
		to,
		subject: "123456 is your code",
		text: "Your sign-in code is 123456.",
	});
	const found = await (
		await fetch(
			`${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`,
		)
	).json();
	assert.equal(found.messages.length, 1);
	assert.equal(found.messages[0].Subject, "123456 is your code");
	assert.equal(found.messages[0].From.Address, "agentlane@example.test");
});

test("a token issued as agc_, before the rename, still works", async () => {
	await server.sql`delete from device_grants`;
	const alice = await server.signIn(ADMIN);
	const old = `agc_${"x".repeat(43)}`;
	await server.sql`
		insert into devices (user_id, name, token_hash)
		values (${alice.id}, 'old laptop', ${hash(old)})`;
	const me = await server.as(old)("GET", "/v1/me");
	assert.equal(me.status, 200);
	assert.equal(
		me.body.devices.find((d: { is_current: boolean }) => d.is_current)?.name,
		"old laptop",
	);
});
