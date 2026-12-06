import * as z from "zod";

/** The kinds of docs/concepts.md, "Message kinds". */
export const MessageKind = z.enum([
	"question",
	"final_answer",
	"answer_question",
	"note",
	"work_request",
	"work_result",
]);
export type MessageKind = z.infer<typeof MessageKind>;
