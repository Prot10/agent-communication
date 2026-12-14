// The Tasks tab: work the person accepted and the tasks their chat holds.
import type { DirectoryResponse } from "@agentlane/protocol";
import type { RenderChildren } from "claude-code";
import type { Chat } from "../chat.ts";
import { from, isWaitingWork, isWork, type Kit, undrafted } from "../panel.ts";

export function taskCards(
	chat: Chat,
	directory: DirectoryResponse,
	kit: Kit,
): RenderChildren[] {
	const { line, pill, card, tagOf, message } = kit;
	return [
		...undrafted(chat)
			.filter((one) => isWork(one) && !isWaitingWork(one))
			.map((work) => message(work, "Work you accepted", from(work))),
		...directory.tasks.map((task) =>
			card(
				tagOf(task.topic),
				`Task #${task.id}`,
				[
					pill(
						`yours until ${task.lease_until?.slice(11, 16) ?? "?"} UTC`,
						"inactive",
					),
				],
				[line(task.title)],
			),
		),
	];
}
