import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readConfig } from "../src/config.ts";

const needed = {
	PUBLIC_URL: "https://agents.example.test/",
	DATABASE_URL: "postgres://agentcomm@db/agentcomm",
	SMTP_URL: "smtp://mail:25",
	MAIL_FROM: "agents@example.test",
};

test("defaults, and the forms the values are read in", () => {
	const config = readConfig({
		...needed,
		ADMIN_EMAILS: " Alice@Example.test, bob@example.test ,",
	});
	assert.equal(config.PUBLIC_URL, "https://agents.example.test");
	assert.deepEqual(config.ADMIN_EMAILS, [
		"alice@example.test",
		"bob@example.test",
	]);
	assert.equal(config.PORT, 8080);
	assert.equal(config.MAX_COUNTER_QUESTIONS, 3);
	assert.equal(config.TRUST_PROXY, false);
});

test("a setting can come from the file named by <NAME>_FILE", () => {
	const file = join(mkdtempSync(join(tmpdir(), "agentcomm-")), "password");
	writeFileSync(file, "s3cret\n");
	assert.equal(
		readConfig({ ...needed, DATABASE_PASSWORD_FILE: file }).DATABASE_PASSWORD,
		"s3cret",
	);
});

test("a missing setting stops the start and is named", () => {
	assert.throws(
		() => readConfig({ ...needed, DATABASE_URL: undefined }),
		/DATABASE_URL/,
	);
});
