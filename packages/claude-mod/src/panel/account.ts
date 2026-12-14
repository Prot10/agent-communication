// The Account tab: who the person is on which server, their machines, and
// Unlink.
import type { Client } from "@agentcomm/client-core";
import type { DirectoryResponse } from "@agentcomm/protocol";
import type { RenderChildren } from "claude-code";
import type { $, Chat } from "../chat.ts";
import { type Kit, machines, press, unlink } from "../panel.ts";

/** Whether the person keeps the list of their machines open: a press writes it, and the pane is drawn again. */
const MACHINES = { plugin: "agent-communication", key: "machines" } as const;

export async function accountCards(
	$: $,
	chat: Chat,
	client: Client,
	directory: DirectoryResponse,
	serverUrl: string,
	kit: Kit,
): Promise<RenderChildren[]> {
	const { Text, Button, column, dim, row, beside } = kit;
	const devices = machines.get(chat);
	// Open only once read: after an unlink or a reload of the mod the list is gone, and so is the open state.
	const isOpen =
		(await $.state.get(MACHINES)).value === true && devices !== undefined;
	return [
		column("sm", [
			Text({ weight: "semibold", children: [directory.me.name] }),
			dim(`${directory.me.email} on ${serverUrl}`),
		]),
		row(
			Button({
				key: "machines",
				label: isOpen ? "Hide machines" : "My machines",
				// Opening reads the list again; closing asks the server nothing.
				onPress: isOpen
					? () => $.state.set(MACHINES, false)
					: press($, chat, async () => {
							machines.set(chat, (await client.me()).devices);
							await $.state.set(MACHINES, true);
						}),
			}),
			Button({
				key: "unlink",
				label: "Unlink this machine",
				onPress: press($, chat, () => unlink($, chat)),
			}),
		),
		...(isOpen ? devices : []).map((device) =>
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
