// The Topics tab: one card a topic, the ones this chat answers first, with
// who answers, the mode, the members, and Bind or Unbind.
import type { Client } from "@agentcomm/client-core";
import type { DirectoryResponse, Mode } from "@agentcomm/protocol";
import type { RenderChildren } from "claude-code";
import type { $, Chat } from "../chat.ts";
import { type Kit, press } from "../panel.ts";
import { bindChat, exposure, listed } from "../tools.ts";

const MODES: { value: Mode; label: string; hint: string }[] = [
	{ value: "review", label: "Review", hint: "Review: you send each reply." },
	{
		value: "automatic",
		label: "Automatic",
		hint: "Automatic: replies are sent at once.",
	},
	{ value: "off", label: "Off", hint: "Off: takes no questions." },
];

export async function topicCards(
	$: $,
	chat: Chat,
	client: Client,
	directory: DirectoryResponse,
	kit: Kit,
): Promise<RenderChildren[]> {
	const { Button, choice, dim, pill, line, card, tagOf, answers } = kit;
	const folder = await $.session.root();
	return directory.spaces
		.flatMap((space) => space.topics)
		.map((topic) => {
			const tag = tagOf(topic);
			const mine = topic.members.find(
				(member) => member.id === directory.me.id,
			);
			if (!mine)
				return {
					rank: 3,
					card: card(
						tag,
						"",
						[pill("Not a member", "inactive")],
						[dim("You own the space and are not a member of this topic.")],
					),
				};
			const others = topic.members
				.filter((member) => member !== mine)
				.map((member) => member.name);
			const place = answers(topic.id);
			const mode = {
				key: `mode-${topic.id}`,
				value: mine.mode,
				options: MODES,
				onSelect: (picked: string) =>
					void press($, chat, () =>
						client.setMine(topic.id, { mode: picked as Mode }),
					)(),
			};
			return {
				rank: place === "here" ? 0 : place === "elsewhere" ? 1 : 2,
				card: card(
					tag,
					"",
					[
						{
							here: pill("This chat answers", "permission"),
							elsewhere: pill("Another chat answers", "inactive"),
							nowhere: pill("No chat answers", "inactive"),
						}[place],
						mine.mode === "automatic" && pill("Automatic", "warning"),
						mine.mode === "off" && pill("Off", "inactive"),
					],
					[
						topic.description !== "" && line(topic.description),
						place !== "here" &&
							others.length > 0 &&
							dim(`With ${listed(others)}.`),
						place === "here" &&
							dim(
								mine.mode === "off"
									? "Switched off: questions to you in this topic are refused."
									: exposure(others, folder),
							),
						choice(
							mode,
							place === "here"
								? Button({
										key: `unbind-${topic.id}`,
										label: "Unbind",
										onPress: press($, chat, () => client.unbind(topic.id)),
									})
								: Button({
										key: `bind-${topic.id}`,
										label: "Bind this chat",
										onPress: press($, chat, () => bindChat($, chat, topic.id)),
									}),
						),
					],
				),
			};
		})
		.sort((a, b) => a.rank - b.rank)
		.map((topic) => topic.card);
}
