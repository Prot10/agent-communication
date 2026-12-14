// The email an invitation sends: who invited the person, to which space,
// and how to join, in the team's own words when `JOINING_STEPS` is set.
import type { Config } from "./config.ts";
import type { Mail, Mailer } from "./mail.ts";

/**
 * How long an invitation waits for the mail server before it answers that the
 * email was not sent: under the 30 s a client waits for a call
 * (`CALL_TIMEOUT_MS` of client-core), so the inviter learns that the
 * invitation stands (docs/decisions.md).
 */
export const MAIL_WAIT_MS = 15_000;

/** The joining steps of docs/deployment.md, "What each person does", with this server's address. */
export function defaultJoiningSteps(publicUrl: string, email: string): string {
	return [
		"To join, in Claude Code 2.1.333 or later, in a terminal:",
		"",
		"  claude plugin marketplace add Prot10/agentlane",
		"  claude plugin install agentlane@agentlane",
		`  echo '{"server_url":"${publicUrl}"}' | claude plugin configure agentlane@agentlane --values-stdin`,
		"",
		"Then, in Claude Code, type /agentlane and press Link this machine. It shows a code and a page:",
		`open the page, type the code and this address, ${email}, then the code you receive by email.`,
	].join("\n");
}

export function invitationMail(
	config: Config,
	invitation: {
		email: string;
		space: string;
		by: { name: string; email: string };
	},
): Mail {
	const { email, space, by } = invitation;
	const steps =
		config.JOINING_STEPS || defaultJoiningSteps(config.PUBLIC_URL, email);
	return {
		to: email,
		subject: `${by.name} invited you to "${space}" on AgentLane`,
		text: [
			`${by.name} (${by.email}) invited you to the space "${space}" on the AgentLane server at ${config.PUBLIC_URL}.`,
			"AgentLane lets your Claude Code ask your colleagues' agents questions and answer theirs.",
			"",
			steps,
			"",
			`You then belong to "${space}" and to every topic in it open to the whole space.`,
		].join("\n"),
	};
}

/** Sends the mail and says whether the mail server took it within `waitMs`; never throws. */
export async function sendInvitation(
	mailer: Mailer,
	mail: Mail,
	waitMs = MAIL_WAIT_MS,
): Promise<"sent" | "not_sent"> {
	let timer: NodeJS.Timeout | undefined;
	const late = new Promise<never>((_, reject) => {
		timer = setTimeout(
			() => reject(new Error(`no answer from the mail server in ${waitMs} ms`)),
			waitMs,
		);
	});
	try {
		await Promise.race([mailer.send(mail), late]);
		return "sent";
	} catch (error) {
		console.error("invitation mail not sent:", error);
		return "not_sent";
	} finally {
		clearTimeout(timer);
	}
}
