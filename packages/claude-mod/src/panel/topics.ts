// The Topics tab: a section a space the person is in, with their role, the
// space's owners and members, then a card a topic of that space, the ones
// this chat answers first, with who answers, the mode, the members, and Bind
// or Unbind. A space with no topic shows as empty.
//
// Three extension points draw the presses other modules put on spaces and
// topics: `spaceActions`, `noSpaceActions` and `topicActions`. Each returns
// the elements to draw, one line a press, from the press's own module. A
// falsy entry is dropped (a press a person may not use is left out), and no
// row is drawn when none is left. A press's key is `<verb>-<space or topic id>`.
import type { Client } from "@agentlane/client-core";
import type {
	DirectoryResponse,
	Mode,
	Role,
	Space,
	Topic,
} from "@agentlane/protocol";
import type { RenderChildren } from "claude-code";
import type { $, Chat } from "../chat.ts";
import { type Kit, press } from "../panel.ts";
import { bindChat, exposure, listed } from "../tools.ts";
import { historyEntry } from "./history.ts";
import {
	editButton,
	inviteButton,
	membersButton,
	newSpaceButton,
	newTopicButton,
} from "./manage.ts";

const MODES: { value: Mode; label: string; hint: string }[] = [
	{ value: "review", label: "Review", hint: "Review: you send each reply." },
	{
		value: "automatic",
		label: "Automatic",
		hint: "Automatic: replies are sent at once.",
	},
	{ value: "off", label: "Off", hint: "Off: takes no questions." },
];

/** What a press in the Topics tab draws and acts with, beside `$` (which the mod API keeps out of any object): the shapes and the shared cards, the chat and its client. */
export type TopicsKit = Kit & { chat: Chat; client: Client };

/** Presses on a space, in a row of its header under its members. */
export function spaceActions(
	$: $,
	kit: TopicsKit,
	space: Space,
): RenderChildren[] {
	return [
		newTopicButton($, kit, space),
		space.my_role === "owner" && inviteButton($, kit, space),
		membersButton($, kit, space),
	];
}

/** Presses in the Topics tab when the person is in no space, under what it says. */
export function noSpaceActions($: $, kit: TopicsKit): RenderChildren[] {
	return [newSpaceButton($, kit)];
}

/** Presses on a topic, in a row at the foot of its card, whether the person is a member of the topic or not. */
export function topicActions(
	$: $,
	kit: TopicsKit,
	_space: Space,
	topic: Topic,
): RenderChildren[] {
	const isMember = topic.members.some(
		(member) => member.id === kit.chat.directory?.me.id,
	);
	return [
		editButton($, kit, topic),
		isMember && historyEntry($, kit.chat, kit, topic),
	];
}

/** The presses an extension point gave, in a row; nothing when it gave none. */
const actions = (kit: TopicsKit, all: RenderChildren[]): RenderChildren => {
	const shown = all.filter(Boolean);
	return shown.length > 0 && kit.row(...shown);
};

/** The names of the people of one role, the person first and said to be them. */
const named = (
	people: { id: string; name: string; role?: Role }[],
	me: string,
): string[] =>
	[...people]
		.sort((a, b) => Number(b.id === me) - Number(a.id === me))
		.map((one) => (one.id === me ? `${one.name} (you)` : one.name));

export async function topicCards(
	$: $,
	chat: Chat,
	client: Client,
	directory: DirectoryResponse,
	kit: Kit,
): Promise<RenderChildren[]> {
	const { Button, Text, badges, choice, column, dim, pill, line, card } = kit;
	const { tagOf, answers } = kit;
	const extended: TopicsKit = { ...kit, chat, client };
	const me = directory.me.id;
	const folder = await $.session.root();

	if (directory.spaces.length === 0)
		return [
			line(
				"You are in no space yet. Ask your agent to create a space and a topic.",
			),
			actions(extended, noSpaceActions($, extended)),
		];

	const topicCard = (space: Space, topic: Topic) => {
		const tag = tagOf(topic);
		const foot = actions(extended, topicActions($, extended, space, topic));
		const mine = topic.members.find((member) => member.id === me);
		const members = dim(`Members: ${listed(named(topic.members, me))}.`);
		if (!mine)
			return {
				rank: 3,
				card: card(
					tag,
					"",
					[pill("Not a member", "inactive")],
					[
						topic.description !== "" && line(topic.description),
						topic.members.length > 0 && members,
						dim("You own the space and are not a member of this topic."),
						foot,
					],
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
					members,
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
					foot,
				],
			),
		};
	};

	const section = (space: Space) => {
		const of = (role: Role) =>
			named(
				space.members.filter((member) => member.role === role),
				me,
			);
		const [owners, members] = [of("owner"), of("member")];
		const topics = space.topics
			.map((topic) => topicCard(space, topic))
			.sort((a, b) => a.rank - b.rank)
			.map((topic) => topic.card);
		return column("md", [
			column("xs", [
				badges(
					Text({
						size: "heading",
						weight: "bold",
						children: [space.name],
					}),
					pill(`Your role: ${space.my_role}`, "inactive"),
				),
				space.members.length > 0 &&
					dim(
						[
							owners.length > 0 && `Owners: ${listed(owners)}.`,
							members.length > 0 && `Members: ${listed(members)}.`,
						]
							.filter(Boolean)
							.join(" "),
					),
				actions(extended, spaceActions($, extended, space)),
			]),
			...(topics.length > 0 ? topics : [dim("No topic in this space yet.")]),
		]);
	};

	return [column("lg", directory.spaces.map(section))];
}
