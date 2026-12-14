// Sign-in by a code sent by email, and the linking of a machine after
// RFC 8628: the mod shows a user code, the person types it on /link, proves
// the address with the mailed code, and the mod's poll receives the token.
import {
	createHash,
	randomBytes,
	randomInt,
	timingSafeEqual,
} from "node:crypto";
import {
	DeviceStartRequest,
	type DeviceStartResponse,
	type DeviceTokenError,
	DeviceTokenRequest,
	type DeviceTokenResponse,
	type MeResponse,
} from "@agentlane/protocol";
import { getConnInfo } from "@hono/node-server/conninfo";
import type { Context, Hono, MiddlewareHandler } from "hono";
import { html } from "hono/html";
import type { HtmlEscapedString } from "hono/utils/html";
import { LIMITS } from "./config.ts";
import type { Sql } from "./db.ts";
import { body, type Env, idParam, Refusal, type Server } from "./http.ts";
import { joinSpace } from "./spaces.ts";

/** RFC 8628, section 6.1: 20 consonants, no vowels, so no words. */
const USER_CODE_ALPHABET = "BCDFGHJKLMNPQRSTVWXZ";
const USER_CODE_LENGTH = 8;
/** New tokens; those issued as `agc_` before the rename still work: a token is found by its hash. */
const TOKEN_PREFIX = "agl_";

export const hash = (secret: string): Buffer =>
	createHash("sha256").update(secret).digest();

function newUserCode(): string {
	let code = "";
	for (let i = 0; i < USER_CODE_LENGTH; i++) {
		code += USER_CODE_ALPHABET[randomInt(USER_CODE_ALPHABET.length)];
	}
	return code;
}

/** What the person types, with or without the dash, in any case. */
const normalizeUserCode = (typed: string): string =>
	typed.toUpperCase().replace(/[^A-Z]/g, "");
const showUserCode = (code: string): string =>
	`${code.slice(0, 4)}-${code.slice(4)}`;

const newLoginCode = (): string =>
	String(randomInt(10 ** LIMITS.codeDigits)).padStart(LIMITS.codeDigits, "0");

/** The address a request comes from, for the limits on calls that need no token. */
function clientAddress(c: Context, trustProxy: boolean): string {
	if (trustProxy) {
		const forwarded = c.req
			.header("x-forwarded-for")
			?.split(",")
			.at(-1)
			?.trim();
		if (forwarded) return forwarded;
	}
	try {
		return getConnInfo(c).remote.address ?? "unknown";
	} catch {
		// No socket: a request made in a test without a network.
		return "unknown";
	}
}

/** Counts calls per address in a window of one hour, in this process. */
function hourlyLimit(max: number) {
	const windows = new Map<string, { count: number; resetAt: number }>();
	return (address: string): void => {
		const now = Date.now();
		const window = windows.get(address);
		if (!window || window.resetAt <= now) {
			windows.set(address, { count: 1, resetAt: now + 3_600_000 });
			return;
		}
		window.count += 1;
		if (window.count > max) {
			throw new Refusal(
				429,
				"too_many_requests",
				"Too many requests. Try again later.",
			);
		}
	};
}

/** May this address sign in? It has an account, an invitation, or is an admin. */
async function mayRegister(
	sql: Sql,
	admins: string[],
	email: string,
): Promise<boolean> {
	if (admins.includes(email)) return true;
	const [row] = await sql`
		select 1 from users where email = ${email}
		union all select 1 from invitations where email = ${email} limit 1`;
	return row !== undefined;
}

function page(
	title: string,
	content: HtmlEscapedString | Promise<HtmlEscapedString>,
) {
	return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · AgentLane</title>
<style>
body { font: 16px/1.5 system-ui, sans-serif; max-width: 26rem; margin: 4rem auto; padding: 0 1rem; }
label { display: block; margin-top: 1rem; }
input { font: inherit; width: 100%; box-sizing: border-box; padding: 0.5rem; margin-top: 0.25rem; }
button { font: inherit; margin-top: 1.5rem; padding: 0.5rem 1.25rem; }
.error { color: #b00020; }
</style>
</head>
<body>
<h1>${title}</h1>
${content}
</body>
</html>`;
}

const codeForm = (
	userCode: string,
	email: string,
	deviceName: string,
	error = "",
) => html`
<p>If <strong>${email}</strong> may sign in here, a code was sent to it. It is valid for ${LIMITS.codeMinutes} minutes.</p>
<p>You are linking the machine <strong>${deviceName}</strong>. Approve it only if the code <strong>${showUserCode(userCode)}</strong> is the one Claude Code shows you.</p>
${error && html`<p class="error">${error}</p>`}
<form method="post" action="/link/approve">
<input type="hidden" name="user_code" value="${userCode}">
<input type="hidden" name="email" value="${email}">
<label>Code from the email <input name="code" inputmode="numeric" autocomplete="one-time-code" required autofocus></label>
<label>Your name, at your first sign-in <input name="name" autocomplete="name" maxlength="80"></label>
<button>Link this machine</button>
</form>`;

export function authenticate({ sql }: Server): MiddlewareHandler<Env> {
	return async (c, next) => {
		const token = c.req.header("authorization")?.match(/^Bearer (.+)$/)?.[1];
		if (!token)
			throw new Refusal(
				401,
				"unauthenticated",
				"Send the device token as a Bearer token.",
			);
		// last_seen_at moves at most once a minute, not on every long poll.
		const [row] = await sql`
			with seen as (
				update devices set last_seen_at = now()
				where token_hash = ${hash(token)}
					and (last_seen_at is null or last_seen_at < now() - interval '1 minute')
			)
			select d.id as device_id, u.id, u.name, u.email
			from devices d join users u on u.id = d.user_id
			where d.token_hash = ${hash(token)}`;
		if (!row)
			throw new Refusal(
				401,
				"unauthenticated",
				"This device token is not valid. Link the machine again.",
			);
		c.set("me", { id: row.id, name: row.name, email: row.email });
		c.set("deviceId", row.device_id);
		await next();
	};
}

/** Routes that need no token: linking a machine and the two browser pages. */
export function linkRoutes(app: Hono<Env>, server: Server): void {
	const { sql, config, mailer } = server;
	const limit = hourlyLimit(config.LINK_REQUESTS_PER_HOUR);
	const limited = (c: Context) => limit(clientAddress(c, config.TRUST_PROXY));

	app.post("/v1/device/start", async (c) => {
		limited(c);
		const { device_name } = await body(c, DeviceStartRequest);
		const deviceCode = randomBytes(32).toString("base64url");
		const userCode = newUserCode();
		await sql`delete from device_grants where expires_at < now()`;
		await sql`
			insert into device_grants (device_code_hash, user_code, device_name, expires_at)
			values (${hash(deviceCode)}, ${userCode}, ${device_name},
				now() + make_interval(secs => ${LIMITS.grantSeconds}))`;
		return c.json({
			device_code: deviceCode,
			user_code: showUserCode(userCode),
			verification_uri: `${config.PUBLIC_URL}/link`,
			expires_in: LIMITS.grantSeconds,
			interval: LIMITS.pollSeconds,
		} satisfies DeviceStartResponse);
	});

	app.post("/v1/device/token", async (c) => {
		const { device_code } = await body(c, DeviceTokenRequest);
		const refuse = (error: DeviceTokenError, message: string) =>
			new Refusal(400, error, message);
		return c.json(
			await sql.begin(async (tx) => {
				const [grant] = await tx`
					select id, user_id, device_name from device_grants
					where device_code_hash = ${hash(device_code)} and expires_at > now()
					for update`;
				if (!grant)
					throw refuse(
						"expired_token",
						"This linking request has expired. Start again.",
					);
				if (!grant.user_id)
					throw refuse(
						"authorization_pending",
						"The person has not approved this machine yet.",
					);
				const token = TOKEN_PREFIX + randomBytes(32).toString("base64url");
				await tx`
					insert into devices (user_id, name, token_hash)
					values (${grant.user_id}, ${grant.device_name}, ${hash(token)})`;
				await tx`delete from device_grants where id = ${grant.id}`;
				return { token } satisfies DeviceTokenResponse;
			}),
		);
	});

	app.get("/link", (c) =>
		c.html(
			page(
				"Link a machine",
				html`
<p>Type the code Claude Code shows you, and the email address you were invited with.</p>
<form method="post" action="/link/email">
<label>Code shown in Claude Code <input name="user_code" autocapitalize="characters" autocomplete="off" required autofocus></label>
<label>Email <input name="email" type="email" autocomplete="email" required></label>
<button>Send me a sign-in code</button>
</form>`,
			),
		),
	);

	app.post("/link/email", async (c) => {
		limited(c);
		const form = await c.req.parseBody();
		const userCode = normalizeUserCode(String(form.user_code ?? ""));
		const email = String(form.email ?? "")
			.trim()
			.toLowerCase();
		const [grant] = await sql`
			select id, device_name from device_grants
			where user_code = ${userCode} and expires_at > now() and user_id is null`;
		if (!grant) {
			return c.html(
				page(
					"Link a machine",
					html`<p class="error">No machine is waiting with that code. Check it in Claude Code, or start again there.</p><p><a href="/link">Back</a></p>`,
				),
				404,
			);
		}
		// The answer is the same whoever the address belongs to, and the mail
		// leaves after it, so neither the page nor its timing tells who is invited.
		if (await mayRegister(sql, config.ADMIN_EMAILS, email)) {
			const [{ recent }] = await sql<[{ recent: number }]>`
				select count(*)::int as recent from device_grants
				where email = ${email} and code_sent_at > now() - interval '1 hour'`;
			if (recent < config.LOGIN_CODES_PER_HOUR) {
				const code = newLoginCode();
				await sql`
					update device_grants set email = ${email}, code_hash = ${hash(code)}, code_sent_at = now(),
						code_expires_at = now() + make_interval(mins => ${LIMITS.codeMinutes})
					where id = ${grant.id}`;
				void mailer
					.send({
						to: email,
						subject: `${code} is your AgentLane sign-in code`,
						text: `Your sign-in code is ${code}. It is valid for ${LIMITS.codeMinutes} minutes.\n\nIt links the machine "${grant.device_name}" to your account on ${config.PUBLIC_URL}. If you did not ask for it, ignore this message.\n`,
					})
					.catch((error) => console.error("mail not sent:", error));
			}
		}
		return c.html(
			page("Check your email", codeForm(userCode, email, grant.device_name)),
		);
	});

	app.post("/link/approve", async (c) => {
		limited(c);
		const form = await c.req.parseBody();
		const userCode = normalizeUserCode(String(form.user_code ?? ""));
		const email = String(form.email ?? "")
			.trim()
			.toLowerCase();
		const code = String(form.code ?? "").replace(/\D/g, "");
		const typedName = String(form.name ?? "")
			.trim()
			.slice(0, 80);

		const outcome = await sql.begin(async (tx) => {
			const [grant] = await tx`
				select id, device_name, email, code_hash, code_attempts,
					code_expires_at > now() as is_code_valid
				from device_grants
				where user_code = ${userCode} and expires_at > now() and user_id is null
				for update`;
			if (!grant) return undefined;
			const isRight =
				grant.email === email &&
				grant.is_code_valid === true &&
				grant.code_attempts < LIMITS.codeAttempts &&
				timingSafeEqual(grant.code_hash, hash(code));
			if (!isRight) {
				await tx`update device_grants set code_attempts = code_attempts + 1 where id = ${grant.id}`;
				return { deviceName: grant.device_name as string, isLinked: false };
			}
			const [user] = await tx<[{ id: string }]>`
				insert into users (email, name) values (${email}, ${typedName || email.split("@")[0] || email})
				on conflict (email) do update set email = excluded.email
				returning id`;
			// The first sign-in of an invited address makes it a member.
			const invited =
				await tx`delete from invitations where email = ${email} returning space_id`;
			for (const { space_id } of invited)
				await joinSpace(tx, space_id, user.id, "member");
			await tx`update device_grants set user_id = ${user.id}, code_hash = null where id = ${grant.id}`;
			return { deviceName: grant.device_name as string, isLinked: true };
		});

		if (outcome === undefined) {
			return c.html(
				page(
					"Link a machine",
					html`<p class="error">This linking request has expired. Start again in Claude Code.</p>`,
				),
				404,
			);
		}
		if (!outcome.isLinked) {
			return c.html(
				page(
					"Check your email",
					codeForm(
						userCode,
						email,
						outcome.deviceName,
						"That code is wrong or has expired.",
					),
				),
				400,
			);
		}
		return c.html(
			page(
				"Machine linked",
				html`<p><strong>${outcome.deviceName}</strong> is linked to ${email}. Go back to Claude Code.</p>`,
			),
		);
	});
}

export function accountRoutes(app: Hono<Env>, { sql }: Server): void {
	app.get("/v1/me", async (c) => {
		const devices = await sql`
			select id, name, created_at, last_seen_at, id = ${c.var.deviceId} as is_current
			from devices where user_id = ${c.var.me.id} order by created_at`;
		return c.json({
			person: c.var.me,
			devices: devices.map((device) => ({
				id: device.id,
				name: device.name,
				created_at: device.created_at.toISOString(),
				last_seen_at: device.last_seen_at?.toISOString() ?? null,
				is_current: device.is_current,
			})),
		} satisfies MeResponse);
	});

	// Revoking a machine: its token stops working and its bindings go with it.
	app.delete("/v1/devices/:id", async (c) => {
		const removed = await sql`
			delete from devices where id = ${idParam(c, "id")} and user_id = ${c.var.me.id} returning id`;
		if (removed.length === 0)
			throw new Refusal(404, "not_found", "No such machine of yours.");
		return c.body(null, 204);
	});
}
