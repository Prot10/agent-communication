// The deployment of compose.yaml, on the image `npm run build:image` makes
// from this checkout, beside a mail catcher: for the container test and the
// end-to-end test.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DeviceStartResponse } from "@agentlane/protocol";

export const SERVER_URL = "http://127.0.0.1:18080";
export const MAILPIT_URL = "http://127.0.0.1:18025";
export const ADMIN = "alice@example.test";

const ROOT = join(import.meta.dirname, "..");

function compose(...args: string[]): void {
	execFileSync(
		"docker",
		[
			"compose",
			"-p",
			"agentlane-test",
			"-f",
			"compose.yaml",
			"-f",
			"test/compose.test.yaml",
			...args,
		],
		{ cwd: ROOT, stdio: "inherit", env: { ...process.env, ...settings() } },
	);
}

let secrets: string | undefined;
function settings(): Record<string, string> {
	if (!secrets) {
		secrets = mkdtempSync(join(tmpdir(), "agentlane-secrets-"));
		// The image's user (uid 65532) must be able to read them.
		chmodSync(secrets, 0o755);
		writeFileSync(
			join(secrets, "postgres_password"),
			randomBytes(18).toString("base64url"),
		);
		writeFileSync(join(secrets, "smtp_password"), "");
	}
	return {
		AGENTLANE_TEST_SECRETS: secrets,
		PUBLIC_URL: SERVER_URL,
		BIND: "127.0.0.1:18080",
		SMTP_URL: "smtp://mailpit:1025",
		MAIL_FROM: "agentlane@example.test",
		ADMIN_EMAILS: ADMIN,
	};
}

/** Starts the stack on the image `agentlane-server:test`; returns when every health check passes. */
export const up = () => compose("up", "--detach", "--wait");
/** Stops the stack and deletes its database. */
export const down = () => compose("down", "--volumes");

async function post(path: string, body: unknown): Promise<Response> {
	return fetch(SERVER_URL + path, {
		method: "POST",
		...(body instanceof URLSearchParams
			? { body }
			: {
					body: JSON.stringify(body),
					headers: { "content-type": "application/json" },
				}),
	});
}

/** Links a machine as a person does: the code typed on the page, the mailed code read from the catcher. */
export async function link(email: string, name: string): Promise<string> {
	const grant = (await (
		await post("/v1/device/start", { device_name: `${name}'s machine` })
	).json()) as DeviceStartResponse;
	await post(
		"/link/email",
		new URLSearchParams({ user_code: grant.user_code, email }),
	);
	let code = "";
	for (let i = 0; i < 50 && !code; i++) {
		const found = await (
			await fetch(
				`${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`,
			)
		).json();
		// The newest code mail: an invitation's email reaches the same address.
		code =
			(found.messages as { Subject: string }[])
				.find((message) => /^\d{6} /.test(message.Subject))
				?.Subject.slice(0, 6) ?? "";
		if (!code) await new Promise((resolve) => setTimeout(resolve, 100));
	}
	await post(
		"/link/approve",
		new URLSearchParams({ user_code: grant.user_code, email, code, name }),
	);
	const answer = await (
		await post("/v1/device/token", { device_code: grant.device_code })
	).json();
	if (!answer.token) throw new Error(`not linked: ${JSON.stringify(answer)}`);
	return answer.token;
}

// biome-ignore lint/suspicious/noExplicitAny: the tests read whatever a route answers.
type Answer = { status: number; body: any };

/** A call of the API with a person's token. */
export async function call(
	token: string,
	method: string,
	path: string,
	body?: unknown,
): Promise<Answer> {
	const response = await fetch(SERVER_URL + path, {
		method,
		headers: {
			authorization: `Bearer ${token}`,
			...(body === undefined ? {} : { "content-type": "application/json" }),
		},
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : null };
}
