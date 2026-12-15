// The rules of an exchange (docs/concepts.md, "Exchanges"; decision 6), as a
// function of the message replied to. No database here. A final answer closes
// the exchange only when it answers the message that opened it; one to a
// question back answers that question, and the exchange goes on (issue 51).
import type { MessageKind } from "@agentlane/protocol";

export type ReplyKind = "final_answer" | "answer_question" | "work_result";

/** The message a reply names, as the rules need it. */
export type Parent = {
	kind: MessageKind;
	addressee_id: string | null;
	work_state: string | null;
	/** It has its final answer or work result. */
	is_settled: boolean;
	/** The answer with a question its addressee sent on it that still waits for its own answer. */
	open_question_back: number | null;
	/** Answers with a question already in its exchange, from both sides. */
	counter_questions: number;
};

export type Verdict = {
	status: 403 | 409;
	code: string;
	message: string;
};

const ACCEPTS: Record<MessageKind, readonly ReplyKind[]> = {
	question: ["final_answer", "answer_question"],
	answer_question: ["final_answer", "answer_question"],
	work_request: ["work_result"],
	final_answer: [],
	note: [],
	work_result: [],
};

/** Why the server refuses this reply, or undefined when it accepts it. */
export function refuseReply(
	kind: ReplyKind,
	parent: Parent,
	senderId: string,
	maxCounterQuestions: number,
): Verdict | undefined {
	if (parent.addressee_id !== senderId) {
		return {
			status: 403,
			code: "not_addressee",
			message: "Only the person a message was addressed to can reply to it.",
		};
	}
	if (parent.is_settled) {
		return {
			status: 409,
			code: "already_replied",
			message:
				"This message already has its reply. To say more, open a new exchange with ask.",
		};
	}
	// A question back is answered before the message it was asked on takes another reply.
	if (parent.open_question_back !== null) {
		return {
			status: 409,
			code: "question_back_open",
			message: `Your question back #${parent.open_question_back} on this message waits for its answer. Reply once it has arrived.`,
		};
	}
	if (!ACCEPTS[parent.kind].includes(kind)) {
		const message =
			parent.kind === "work_request"
				? "A work request is answered with a work result. To ask its sender something, use ask and name the request."
				: ACCEPTS[parent.kind].length === 0
					? "This message closes its exchange and takes no reply. Open a new exchange with ask."
					: "A question is answered with a final answer or an answer with a question.";
		return { status: 409, code: "wrong_reply_kind", message };
	}
	if (kind === "work_result" && parent.work_state !== "working") {
		return {
			status: 409,
			code: "work_not_accepted",
			message:
				"A work result is accepted only once the request was accepted and while it is running.",
		};
	}
	if (
		kind === "answer_question" &&
		parent.counter_questions >= maxCounterQuestions
	) {
		return {
			status: 409,
			code: "question_cap",
			message: `This exchange already has ${maxCounterQuestions} answers with a question. Reply with a final answer.`,
		};
	}
	return undefined;
}
