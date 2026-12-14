// The Account tab: who the person is on which server, their machines, and
// Unlink.
import type { Client } from "@agentcomm/client-core";
import type { DirectoryResponse } from "@agentcomm/protocol";
import type { RenderChildren } from "claude-code";
import type { $, Chat } from "../chat.ts";
import { type Kit, machines, press, unlink } from "../panel.ts";

export function accountCards(
	$: $,
	chat: Chat,
	client: Client,
	directory: DirectoryResponse,
	serverUrl: string,
	kit: Kit,
): RenderChildren[] {
	const { Text, Button, column, dim, row, beside } = kit;
	const devices = machines.get(chat);
	return [
		column("sm", [
			Text({ weight: "semibold", children: [directory.me.name] }),
			dim(`${directory.me.email} on ${serverUrl}`),
		]),
		row(
			Button({
				key: "machines",
				label: "My machines",
				onPress: press(
					$,
					chat,
					async () => void machines.set(chat, (await client.me()).devices),
				),
			}),
			Button({
				key: "unlink",
				label: "Unlink this machine",
				onPress: press($, chat, () => unlink($, chat)),
			}),
		),
		...(devices ?? []).map((device) =>
			beside(
				dim(
					`${device.name}${device.is_current ? " (this machine)" : ""}, last seen ${device.last_seen_at?.slice(0, 10) ?? "never"}`,
				),
				!device.is_current &&
					Button({
						key: `revoke-${device.id}`,
						label: "Revoke",
						onPress: press($, chat, async () => {
							await client.revoke(device.id);
							machines.set(chat, (await client.me()).devices);
						}),
					}),
			),
		),
	];
}
