import assert from "node:assert/strict";
import { test } from "node:test";
import { MessageKind } from "@agentcomm/protocol";

// Node refuses to strip types under node_modules; a workspace package is
// reached through a link there and must still load.
test("a workspace package's .ts source loads through its node_modules link", () => {
	assert.equal(MessageKind.parse("question"), "question");
});
