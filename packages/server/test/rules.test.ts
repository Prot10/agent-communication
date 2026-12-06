import assert from "node:assert/strict";
import { test } from "node:test";
import type { MessageKind } from "@agentcomm/protocol";
import { type Parent, type ReplyKind, refuseReply } from "../src/rules.ts";

const ME = "me";
const parent = (kind: MessageKind, more: Partial<Parent> = {}): Parent => ({
	kind,
	addressee_id: ME,
	work_state: kind === "work_request" ? "working" : null,
	has_reply: false,
	counter_questions: 0,
	...more,
});
const code = (kind: ReplyKind, to: Parent) =>
	refuseReply(kind, to, ME, 3)?.code;

test("which reply each kind of message accepts", () => {
	const kinds: MessageKind[] = [
		"question",
		"answer_question",
		"final_answer",
		"note",
		"work_request",
		"work_result",
	];
	const replies: ReplyKind[] = [
		"final_answer",
		"answer_question",
		"work_result",
	];
	const accepted = kinds.flatMap((kind) =>
		replies
			.filter((reply) => code(reply, parent(kind)) === undefined)
			.map((reply) => `${kind} <- ${reply}`),
	);
	assert.deepEqual(accepted, [
		"question <- final_answer",
		"question <- answer_question",
		"answer_question <- final_answer",
		"answer_question <- answer_question",
		"work_request <- work_result",
	]);
	assert.equal(
		code("final_answer", parent("final_answer")),
		"wrong_reply_kind",
	);
});

test("only the addressee replies, and once", () => {
	assert.equal(
		code("final_answer", parent("question", { addressee_id: "someone else" })),
		"not_addressee",
	);
	assert.equal(
		code("final_answer", parent("question", { has_reply: true })),
		"already_replied",
	);
});

test("the cap on answers with a question leaves the final answer open", () => {
	const full = parent("answer_question", { counter_questions: 3 });
	assert.equal(
		code(
			"answer_question",
			parent("answer_question", { counter_questions: 2 }),
		),
		undefined,
	);
	assert.equal(code("answer_question", full), "question_cap");
	assert.equal(code("final_answer", full), undefined);
});

test("a work result needs a request that was accepted and is running", () => {
	for (const state of [
		"submitted",
		"completed",
		"failed",
		"canceled",
		"rejected",
	]) {
		assert.equal(
			code("work_result", parent("work_request", { work_state: state })),
			"work_not_accepted",
		);
	}
});
