// What every route shares: the refusal that becomes a JSON error, body
// parsing, and the context of a signed-in call.
import type { Person } from "@agentcomm/protocol";
import type { Context } from "hono";
import * as z from "zod";
import type { Config } from "./config.ts";
import type { Pool } from "./db.ts";
import type { Hub } from "./hub.ts";
import type { Mailer } from "./mail.ts";

export type Server = { sql: Pool; config: Config; mailer: Mailer; hub: Hub };

export type Env = { Variables: { me: Person; deviceId: string } };

/** A call the server refuses: the status, a stable code, a sentence for the agent. */
export class Refusal extends Error {
	readonly status: 400 | 401 | 403 | 404 | 409 | 429;
	readonly code: string;

	constructor(status: Refusal["status"], code: string, message: string) {
		super(message);
		this.status = status;
		this.code = code;
	}
}

export function parse<S extends z.ZodType>(
	schema: S,
	value: unknown,
): z.output<S> {
	const parsed = schema.safeParse(value);
	if (!parsed.success) {
		throw new Refusal(400, "invalid_request", z.prettifyError(parsed.error));
	}
	return parsed.data;
}

export async function body<S extends z.ZodType>(
	c: Context,
	schema: S,
): Promise<z.output<S>> {
	return parse(schema, await c.req.json().catch(() => undefined));
}

const Uuid = z.uuid();
const Seq = z.coerce.number().int().positive();

/** A path parameter that must be an id: anything else is simply not found. */
export function idParam(c: Context, name: string): string {
	const parsed = Uuid.safeParse(c.req.param(name));
	if (!parsed.success) throw new Refusal(404, "not_found", "No such resource.");
	return parsed.data;
}

export function seqParam(c: Context, name: string): number {
	const parsed = Seq.safeParse(c.req.param(name));
	if (!parsed.success) throw new Refusal(404, "not_found", "No such message.");
	return parsed.data;
}
