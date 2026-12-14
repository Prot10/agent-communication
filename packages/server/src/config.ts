// Every setting of the server, read once at start. A value may also come
// from a file named by `<NAME>_FILE`, which is how compose passes secrets.
import { readFileSync } from "node:fs";
import * as z from "zod";

const Settings = z.object({
	PORT: z.coerce.number().int().default(8080),
	/** The address people and mods reach the server at, as in the sign-in link. */
	PUBLIC_URL: z.url().transform((url) => url.replace(/\/+$/, "")),
	DATABASE_URL: z.string().min(1),
	DATABASE_PASSWORD: z.string().optional(),
	/** `smtp://user:password@host:port`, or `smtps://`. */
	SMTP_URL: z.string().min(1),
	SMTP_PASSWORD: z.string().optional(),
	MAIL_FROM: z.string().min(1),
	/** How to join, in the invitation email in place of the default steps; usually `JOINING_STEPS_FILE`. */
	JOINING_STEPS: z.string().optional(),
	/** Addresses that sign in without an invitation (decision 15). */
	ADMIN_EMAILS: z
		.string()
		.default("")
		.transform((list) =>
			list
				.split(",")
				.map((email) => email.trim().toLowerCase())
				.filter(Boolean),
		),
	/** Answers with a question accepted in one exchange (decision 6). */
	MAX_COUNTER_QUESTIONS: z.coerce.number().int().min(0).default(3),
	/** Sign-in codes mailed to one address in an hour. Our value: OWASP asks for a limit and names no figure. */
	LOGIN_CODES_PER_HOUR: z.coerce.number().int().min(1).default(5),
	/** Unauthenticated linking requests from one address in an hour. Our value, as above. */
	LINK_REQUESTS_PER_HOUR: z.coerce.number().int().min(1).default(60),
	/** Read the client address from X-Forwarded-For: only behind your own proxy. */
	TRUST_PROXY: z.stringbool().default(false),
});

export type Config = z.infer<typeof Settings>;

/** Fixed by their sources, not settings (docs/decisions.md, "Settings and their sources"). */
export const LIMITS = {
	/** OWASP MFA cheat sheet: at least 6 digits. */
	codeDigits: 6,
	/** NIST SP 800-63B: at most 10 minutes. */
	codeMinutes: 10,
	codeAttempts: 5,
	/** RFC 8628, section 3.2: the example lifetime and the default interval. */
	grantSeconds: 1800,
	pollSeconds: 5,
	/** A chat counts as online for one long-poll hold (25 s) plus this margin. */
	onlineSeconds: 40,
	/** A claim on a task holds this long unless renewed: `TASK_CLAIM_LEASE_MS` of Commonly. */
	leaseMinutes: 30,
} as const;

export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
	const values: Record<string, string | undefined> = {};
	for (const name of Object.keys(Settings.shape)) {
		const file = env[`${name}_FILE`];
		values[name] = file ? readFileSync(file, "utf8").trim() : env[name];
	}
	const parsed = Settings.safeParse(values);
	if (!parsed.success) {
		throw new Error(`Settings: ${z.prettifyError(parsed.error)}`);
	}
	return parsed.data;
}
