// The Waiting tab: what the person asked and has no reply yet.
import type { DirectoryResponse } from "@agentlane/protocol";
import type { RenderChildren } from "claude-code";
import { isWork, type Kit } from "../panel.ts";

export function waitingCards(
	directory: DirectoryResponse,
	kit: Kit,
): RenderChildren[] {
	const { message } = kit;
	return directory.awaited.map((one) =>
		message(
			one,
			isWork(one) ? "Work you asked for" : "Your question",
			`To ${one.addressee?.name ?? "?"} (#${one.seq})`,
		),
	);
}
