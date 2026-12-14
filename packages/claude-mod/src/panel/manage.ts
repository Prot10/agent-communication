// The forms a person sets a team up with by hand, with no agent: a space, who
// is in it, a topic, and a topic's name, members, rights and the person's own
// card. A press in the Topics tab opens one in the panel's place, with a way
// back: the tab's presses sit in a row, where no field fits, and a second
// pane opened from a press stays behind the panel as a tab of the dock
// (Claude Code 2.1.337 raises a pane only over an empty prompt). Each form says
// what its button does and whom it touches above that button, and a removal
// takes a second press that names who leaves what.
import type {
	DirectoryResponse,
	Invitation,
	Space,
	Topic,
	TopicMember,
} from "@agentlane/protocol";
import type { RenderChildren, RenderElement, RenderInput } from "claude-code";
import {
	type $,
	bindingOf,
	type Chat,
	failed,
	redraw,
	refresh,
} from "../chat.ts";
import { cards } from "../panel.ts";
import { bindChat, listed } from "../tools.ts";
import { when } from "./history.ts";
import { hintColumns, rowsFor } from "./layout.ts";
import type { TopicsKit } from "./topics.ts";

type Form =
	| { kind: "space" }
	| { kind: "invite"; spaceId: string }
	| { kind: "members"; spaceId: string }
	| { kind: "topic"; spaceId: string }
	| { kind: "edit"; topicId: string };

type Person = { id: string; name: string };

/** A space's invitations as last read from the server: an owner's only. */
type Pending = {
	spaceId: string;
	/**
	 * The space's member count when read. A sign-in that ends an invitation
	 * adds a member, so when the directory has another count the list is read again.
	 */
	members: number;
	list?: Invitation[];
	problem?: string;
};

/** The form a chat has open, with what its fields hold: a press does not carry a field, so it reads them here. */
type Open = {
	form: Form;
	typed: Map<string, string>;
	/** Bumped to empty the fields: a field keeps what was typed while its key and value stay. */
	round: number;
	/** New topic: everyone in the space, now and later, or the people chosen. */
	everyone: boolean;
	chosen: Set<string>;
	/** A removal that waits for its second press. */
	removing?: Person;
	/** What the last press did, or why it failed. */
	said?: { text: string; isError: boolean };
	/** The topic the last press created: binding this chat to it is offered. */
	created?: { id: string; name: string };
	pending?: Pending;
};

const forms = new Map<Chat, Open>();

const SAVE_FIELD = "keep";

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const spaceOf = (directory: DirectoryResponse | undefined, id: string) =>
	directory?.spaces.find((space) => space.id === id);

function topicOf(
	directory: DirectoryResponse | undefined,
	id: string,
): { space: Space; topic: Topic } | undefined {
	for (const space of directory?.spaces ?? []) {
		const topic = space.topics.find((one) => one.id === id);
		if (topic) return { space, topic };
	}
	return undefined;
}

function titleOf(form: Form, directory?: DirectoryResponse): string {
	switch (form.kind) {
		case "space":
			return "New space";
		case "invite":
			return `Invite to ${spaceOf(directory, form.spaceId)?.name ?? "the space"}`;
		case "members":
			return `Members of ${spaceOf(directory, form.spaceId)?.name ?? "the space"}`;
		case "topic":
			return `New topic in ${spaceOf(directory, form.spaceId)?.name ?? "the space"}`;
		case "edit": {
			const found = topicOf(directory, form.topicId);
			return found ? `${found.space.name}/${found.topic.name}` : "Topic";
		}
	}
}

/**
 * Opens a form in the panel's place, in place of the one open before, and
 * reads the server again: who joined a space reaches no sync.
 */
export function openForm($: $, chat: Chat, form: Form): void {
	forms.set(chat, {
		form,
		typed: new Map(),
		round: 0,
		everyone: true,
		chosen: new Set(),
	});
	redraw($);
	void refresh($, chat).catch((error) => failed($, chat, error));
}

/** Whether the panel shows a form of this chat's in its place. */
export const hasForm = (chat: Chat): boolean => forms.has(chat);

/** Drops a chat's form when the panel closes: it opens again on its tabs. */
export const forgetForm = (chat: Chat): void => void forms.delete(chat);

/** Back to the panel: the form and what was typed in it are dropped. */
export function closeForm($: $, chat: Chat): void {
	forms.delete(chat);
	redraw($);
}

/** Runs a press of a form: what it did, or why the server refused, shows in the form. */
async function act(
	$: $,
	chat: Chat,
	run: (open: Open) => Promise<string | undefined>,
): Promise<void> {
	const open = forms.get(chat);
	if (!open) return;
	try {
		const done = await run(open);
		open.said = done === undefined ? undefined : { text: done, isError: false };
		await refresh($, chat);
	} catch (error) {
		open.said = {
			text: error instanceof Error ? error.message : String(error),
			isError: true,
		};
		redraw($);
	}
}

/**
 * The invitations of a space the person owns, read once per form and again
 * when the space's members change; a member is not shown them (the server refuses).
 */
function pendingOf(
	$: $,
	chat: Chat,
	open: Open,
	space: Space,
): Pending | undefined {
	const { client } = chat;
	if (space.my_role !== "owner" || !client) return undefined;
	const known = open.pending;
	if (known?.spaceId === space.id && known.members === space.members.length)
		return known;
	const pending: Pending = {
		spaceId: space.id,
		members: space.members.length,
	};
	open.pending = pending;
	client
		.invitations(space.id)
		.then(
			({ invitations }) => {
				pending.list = invitations;
			},
			(error) => {
				pending.problem =
					error instanceof Error ? error.message : String(error);
			},
		)
		.finally(() => redraw($));
	return pending;
}

/** A form's field, as typed so far; the value it was opened with when untouched. */
const value = (open: Open, key: string, initial = ""): string =>
	open.typed.get(key) ?? initial;

/** One way in to a form, for the extension points of the Topics tab. */
const opener =
	($: $, kit: TopicsKit, form: Form) => (key: string, label: string) =>
		kit.Button({ key, label, onPress: () => openForm($, kit.chat, form) });

/** In the Topics tab while the person is in no space: the first step. */
export const newSpaceButton = ($: $, kit: TopicsKit) =>
	opener($, kit, { kind: "space" })("new-space", "New space");

export const newTopicButton = ($: $, kit: TopicsKit, space: Space) =>
	opener($, kit, { kind: "topic", spaceId: space.id })(
		`new-topic-${space.id}`,
		"New topic",
	);

/** An owner's: only an owner of a space may invite to it. */
export const inviteButton = ($: $, kit: TopicsKit, space: Space) =>
	opener($, kit, { kind: "invite", spaceId: space.id })(
		`invite-${space.id}`,
		"Invite",
	);

export const membersButton = ($: $, kit: TopicsKit, space: Space) =>
	opener($, kit, { kind: "members", spaceId: space.id })(
		`members-${space.id}`,
		"Members",
	);

export const editButton = ($: $, kit: TopicsKit, topic: Topic) =>
	opener($, kit, { kind: "edit", topicId: topic.id })(
		`edit-${topic.id}`,
		"Edit",
	);

/** Draws the open form, in the panel's place. */
export function managePane(
	$: $,
	e: RenderInput<"Pane">,
	chat: Chat,
	serverUrl: string,
): RenderElement {
	const kit = cards($, e, chat);
	const { Text, Button, Input, column, dim, row, frame, line, beside, choice } =
		kit;
	const open = forms.get(chat);
	const { client, directory } = chat;
	const width = e.props.bodyColumns;

	const field = (
		key: string,
		label: string,
		more: {
			initial?: string;
			multiline?: boolean;
			placeholder?: string;
			submitLabel?: string;
			onSubmit?: () => unknown;
		} = {},
	) => {
		if (!open) return false;
		const submitLabel = more.submitLabel ?? SAVE_FIELD;
		const now = value(open, key, more.initial);
		return column("xs", [
			dim(label),
			Input({
				key: `${key}-${open.round}`,
				value: more.initial ?? "",
				...(more.placeholder ? { placeholder: more.placeholder } : {}),
				submitLabel,
				...(more.multiline
					? { rows: rowsFor(now, width - hintColumns(submitLabel)) }
					: {}),
				onInput: (typed) => {
					open.typed.set(key, typed);
					redraw($);
				},
				onSubmit: (typed) => {
					open.typed.set(key, typed);
					return more.onSubmit ? more.onSubmit() : redraw($);
				},
			}),
		]);
	};
	/** What a button does and whom it touches, read before the button. */
	const effect = (text: string) => line(text);
	const buttons = (...children: RenderChildren[]) => row(...children);
	const said =
		open?.said && line(open.said.text, open.said.isError ? "error" : "success");
	const page = (...children: RenderChildren[]) =>
		column("md", [
			Button({
				key: "manage-back",
				label: "‹ Panel",
				plain: true,
				dimColor: true,
				onPress: () => closeForm($, chat),
			}),
			open &&
				Text({ weight: "semibold", children: [titleOf(open.form, directory)] }),
			...children,
		]);
	const done = Button({
		key: "manage-close",
		label: "Back to the panel",
		plain: true,
		onPress: () => closeForm($, chat),
	});

	if (!open || !client || !directory)
		return page(
			line(
				client
					? "No form is open. Open one from the Topics tab of the panel."
					: "This machine is not linked. Link it from the panel first.",
			),
			buttons(done),
		);
	const { form } = open;
	const me = directory.me;

	/** The second press of a removal: who leaves what, and what follows. */
	const removal = (
		question: string,
		consequence: string,
		person: Person,
		place: string,
		run: () => Promise<unknown>,
	) =>
		frame("warning", [
			Text({ weight: "semibold", children: [question] }),
			dim(consequence),
			buttons(
				Button({
					key: `remove-yes-${person.id}`,
					label: `Remove ${person.name}`,
					variant: "primary",
					onPress: () =>
						act($, chat, async (o) => {
							await run();
							o.removing = undefined;
							return `${person.name} left "${place}".`;
						}),
				}),
				Button({
					key: `remove-no-${person.id}`,
					label: "Keep",
					onPress: () => {
						open.removing = undefined;
						redraw($);
					},
				}),
			),
		]);

	/** An owner's: the addresses invited to the space that have not signed in yet. */
	const pendingList = (space: Space) => {
		const pending = pendingOf($, chat, open, space);
		if (!pending) return false;
		const { list, problem } = pending;
		return column("xs", [
			Text({
				weight: "semibold",
				children: [list ? `Pending (${list.length})` : "Pending"],
			}),
			problem
				? line(problem, "error")
				: !list
					? dim("Reading the invitations…")
					: list.length === 0
						? dim("No address is waiting to join.")
						: dim(
								"Invited, not signed in yet: each joins as a member at the first sign-in.",
							),
			...(list ?? []).map((one) =>
				column(0, [
					Text({ children: [one.email] }),
					dim(
						`invited by ${one.invited_by.id === me.id ? "you" : one.invited_by.name} · ${when(one.created_at)}`,
					),
				]),
			),
		]);
	};

	switch (form.kind) {
		case "space": {
			const name = value(open, "space-name").trim();
			const create = () =>
				act($, chat, async (o) => {
					// What the field holds now: Enter can come before any redraw.
					const name = value(o, "space-name").trim();
					if (!name) throw new Error("Type a name for the space first.");
					const { id } = await client.createSpace({ name });
					o.form = { kind: "invite", spaceId: id };
					o.typed.clear();
					o.round += 1;
					return `Created the space "${name}". Now invite the people who work in it.`;
				});
			return page(
				dim(
					"A space is a team or a project: its people, and the topics they talk in.",
				),
				field("space-name", "Name", {
					placeholder: "Payments",
					submitLabel: "create",
					onSubmit: create,
				}),
				effect(
					name
						? `Creates the space "${name}" with you as its owner. Nobody else sees it until you invite them.`
						: "Type a name: you become the space's owner, and nobody else sees it until you invite them.",
				),
				buttons(
					Button({
						key: "create-space",
						label: "Create space",
						variant: "primary",
						onPress: create,
					}),
					done,
				),
				said,
			);
		}

		case "invite": {
			const space = spaceOf(directory, form.spaceId);
			if (!space) return page(line("This space is gone."), buttons(done));
			const email = value(open, "invite-email").trim();
			const invite = () =>
				act($, chat, async (o) => {
					const email = value(o, "invite-email").trim();
					if (!email) throw new Error("Type an email address first.");
					const { status } = await client.invite(space.id, email);
					// Read again: the address is pending now, or a member.
					o.pending = undefined;
					o.typed.delete("invite-email");
					o.round += 1;
					return status === "added"
						? `${email} had an account: they are now a member of "${space.name}".`
						: `${email} may now sign in to ${serverUrl}, and joins "${space.name}" at the first sign-in. No email was sent: tell them the address.`;
				});
			const owners = space.members.filter((one) => one.role === "owner");
			const members = space.members.filter((one) => one.role !== "owner");
			return page(
				said,
				dim(
					`An address you invite may sign in to ${serverUrl} with a code mailed to it, and joins "${space.name}" as a member, in every topic open to the whole space.`,
				),
				field("invite-email", "Email address", {
					placeholder: "name@example.com",
					submitLabel: "invite",
					onSubmit: invite,
				}),
				effect(
					email
						? `Lets ${email} sign in and join "${space.name}". No email is sent: give them the address ${serverUrl}.`
						: `Type the address of a person to invite to "${space.name}".`,
				),
				buttons(
					Button({
						key: "invite-send",
						label: "Invite",
						variant: "primary",
						onPress: invite,
					}),
					done,
				),
				column("xs", [
					Text({
						weight: "semibold",
						children: [`Joined (${space.members.length})`],
					}),
					dim(
						`Owners: ${listed(owners.map((one) => one.name))}.${members.length > 0 ? ` Members: ${listed(members.map((one) => one.name))}.` : ""}`,
					),
				]),
				pendingList(space),
			);
		}

		case "members": {
			const space = spaceOf(directory, form.spaceId);
			if (!space) return page(line("This space is gone."), buttons(done));
			const isOwner = space.my_role === "owner";
			const owners = space.members.filter((one) => one.role === "owner");
			const removing = open.removing;
			const topicsOf = (person: Person) =>
				space.topics
					.filter((topic) =>
						topic.members.some((member) => member.id === person.id),
					)
					.map((topic) => topic.name);
			return page(
				said,
				dim(
					isOwner
						? "Remove takes a person out of the space and of all its topics, and unbinds their chats there. A space keeps at least one owner."
						: "Only an owner of the space can invite or remove a person, or see the addresses invited that have not joined yet.",
				),
				isOwner &&
					Text({
						weight: "semibold",
						children: [`Joined (${space.members.length})`],
					}),
				...space.members.map((person) =>
					removing?.id === person.id
						? removal(
								`Remove ${person.name} from "${space.name}"?`,
								`${(() => {
									const topics = topicsOf(person);
									return topics.length > 0
										? `They leave ${listed(topics.map((name) => `"${name}"`))}, and their chats there are unbound.`
										: "They are in none of its topics.";
								})()} To come back, an owner must invite them again.`,
								person,
								space.name,
								() => client.removeSpaceMember(space.id, person.id),
							)
						: beside(
								Text({
									children: [
										person.id === me.id ? `${person.name} (you)` : person.name,
										` · ${person.role}`,
									],
								}),
								isOwner &&
									person.id !== me.id &&
									!(person.role === "owner" && owners.length === 1) &&
									Button({
										key: `remove-${person.id}`,
										label: "Remove",
										onPress: () => {
											open.removing = person;
											open.said = undefined;
											redraw($);
										},
									}),
							),
				),
				pendingList(space),
				buttons(
					isOwner &&
						Button({
							key: "members-invite",
							label: "Invite",
							onPress: () =>
								openForm($, chat, { kind: "invite", spaceId: space.id }),
						}),
					done,
				),
			);
		}

		case "topic": {
			const space = spaceOf(directory, form.spaceId);
			if (!space) return page(line("This space is gone."), buttons(done));
			if (open.created) {
				const created = open.created;
				return page(
					said,
					effect(
						`Bind this chat to "${created.name}" so it answers your colleagues' agents there? A prompt says what it exposes before anything changes.`,
					),
					buttons(
						Button({
							key: "created-bind",
							label: "Bind this chat",
							variant: "primary",
							onPress: () =>
								act($, chat, async () => {
									await bindChat($, chat, created.id);
									if (bindingOf(chat, created.id) !== chat.session)
										return "Not bound: the prompt was not confirmed, so nothing changed.";
									forms.delete(chat);
									$.ui.toast(
										`This chat now answers in ${space.name}/${created.name}.`,
									);
									return undefined;
								}),
						}),
						Button({
							key: "created-later",
							label: "Not now",
							onPress: () => closeForm($, chat),
						}),
					),
				);
			}
			const name = value(open, "topic-name").trim();
			const others = space.members.filter((one) => one.id !== me.id);
			const chosen = others.filter((one) => open.chosen.has(one.id));
			const create = () =>
				act($, chat, async (o) => {
					const name = value(o, "topic-name").trim();
					if (!name) throw new Error("Type a name for the topic first.");
					const { id } = await client.createTopic(space.id, {
						name,
						description: value(o, "topic-description").trim(),
						...(o.everyone
							? {}
							: { members: [me.id, ...chosen.map((one) => one.id)] }),
					});
					o.created = { id, name };
					return `Created the topic "${name}" in "${space.name}".`;
				});
			const who = open.everyone
				? `everyone in "${space.name}" (${listed(space.members.map((one) => (one.id === me.id ? "you" : one.name)))}) and whoever joins it later`
				: `you${chosen.length > 0 ? ` and ${listed(chosen.map((one) => one.name))}` : " alone"}; the others in the space do not see it, save its owners`;
			return page(
				said,
				dim(
					"A topic is one subject: the agents of the people in it ask and answer each other there.",
				),
				field("topic-name", "Name", { placeholder: "refunds" }),
				field("topic-description", "Description, optional", {
					multiline: true,
				}),
				column("xs", [
					dim("Who is in it"),
					choice({
						key: "topic-who",
						value: open.everyone ? "everyone" : "chosen",
						options: [
							{
								value: "everyone",
								label: "Everyone",
								hint: "Everyone in the space, and whoever joins it later.",
							},
							{
								value: "chosen",
								label: "Chosen people",
								hint: "You and the people you press below.",
							},
						],
						onSelect: (picked) => {
							open.everyone = picked === "everyone";
							redraw($);
						},
					}),
				]),
				!open.everyone &&
					column("xs", [
						dim(
							others.length > 0
								? "Press a name to put it in or take it out. You are always in."
								: "Nobody else is in the space yet: invite people first, or add them later.",
						),
						row(
							...others.map((person) =>
								Button({
									key: `choose-${person.id}`,
									label: `${open.chosen.has(person.id) ? "✓" : "+"} ${person.name}`,
									...(open.chosen.has(person.id)
										? { variant: "primary" as const }
										: {}),
									onPress: () => {
										if (!open.chosen.delete(person.id))
											open.chosen.add(person.id);
										redraw($);
									},
								}),
							),
						),
					]),
				effect(
					name
						? `Creates "${name}" in "${space.name}" for ${who}.`
						: `Type a name: the topic is for ${who}.`,
				),
				buttons(
					Button({
						key: "create-topic",
						label: "Create topic",
						variant: "primary",
						onPress: create,
					}),
					done,
				),
			);
		}

		case "edit": {
			const found = topicOf(directory, form.topicId);
			if (!found) return page(line("This topic is gone."), buttons(done));
			const { space, topic } = found;
			const isOwner = space.my_role === "owner";
			const mine = topic.members.find((one) => one.id === me.id);
			const others = topic.members.filter((one) => one.id !== me.id);
			/** What the fields hold, read again at a press: Enter can come before any redraw. */
			const edited = (o: Open) => {
				const name = value(o, "edit-name", topic.name).trim();
				const description = value(
					o,
					"edit-description",
					topic.description,
				).trim();
				return {
					card: value(o, "card", mine?.card ?? "").trim(),
					name,
					description,
					renamed: name !== topic.name,
					described: description !== topic.description.trim(),
				};
			};
			const {
				name: newName,
				description: newDescription,
				renamed,
				described,
			} = edited(open);
			const changes = [
				renamed && `renames "${topic.name}" to "${newName}"`,
				described &&
					(newDescription
						? "changes the description"
						: "empties the description"),
			].filter((one): one is string => typeof one === "string");
			const everyone = listed(
				topic.members.map((one) => (one.id === me.id ? "you" : one.name)),
			);
			const removing = open.removing;
			const place = (person: Person): TopicMember | undefined =>
				topic.members.find((one) => one.id === person.id);
			return page(
				said,
				mine &&
					column("sm", [
						Text({ weight: "semibold", children: ["Your card"] }),
						dim(
							`One line that tells colleagues' agents what your chat knows in "${topic.name}".`,
						),
						field("card", "Card", {
							initial: mine.card,
							placeholder: "Refund rules, the billing code",
						}),
						effect(
							others.length > 0
								? `Read by the agents of ${listed(others.map((one) => one.name))}.`
								: "Nobody else is in the topic yet.",
						),
						buttons(
							Button({
								key: "save-card",
								label: "Save card",
								onPress: () =>
									act($, chat, async (o) => {
										await client.setMine(topic.id, { card: edited(o).card });
										return "Your card is saved.";
									}),
							}),
						),
					]),
				isOwner &&
					column("sm", [
						Text({ weight: "semibold", children: ["Name and description"] }),
						field("edit-name", "Name", { initial: topic.name }),
						field("edit-description", "Description", {
							initial: topic.description,
							multiline: true,
						}),
						effect(
							changes.length > 0
								? `${capital(changes.join(" and "))}, for ${everyone}.`
								: `Change the name or the description; everyone in the topic sees them (${everyone}).`,
						),
						buttons(
							Button({
								key: "save-topic",
								label: "Save",
								onPress: () =>
									act($, chat, async (o) => {
										const now = edited(o);
										if (!now.renamed && !now.described)
											throw new Error("Nothing was changed.");
										if (!now.name) throw new Error("A topic needs a name.");
										await client.updateTopic(topic.id, {
											...(now.renamed ? { name: now.name } : {}),
											...(now.described
												? { description: now.description }
												: {}),
										});
										return "The topic is saved.";
									}),
							}),
						),
					]),
				isOwner &&
					column("sm", [
						Text({ weight: "semibold", children: ["Members"] }),
						dim(
							"Allow work: their agent may ask the others' chats to do work here. Remove: they no longer see the topic, and their chat there is unbound.",
						),
						...space.members.map((person) => {
							const member = place(person);
							const name =
								person.id === me.id ? `${person.name} (you)` : person.name;
							if (removing?.id === person.id)
								return removal(
									`Remove ${person.name} from "${topic.name}"?`,
									`They no longer see "${topic.name}", and their chat there is unbound. They stay in "${space.name}".`,
									person,
									topic.name,
									() =>
										client.setTopicMember(topic.id, person.id, {
											is_member: false,
										}),
								);
							const set = (
								key: string,
								label: string,
								change: { is_member?: boolean; can_request_work?: boolean },
								done: string,
							) =>
								Button({
									key: `${key}-${person.id}`,
									label,
									onPress: () =>
										act($, chat, async () => {
											await client.setTopicMember(topic.id, person.id, change);
											return done;
										}),
								});
							return column("xs", [
								row(
									Text({ children: [name] }),
									dim(
										!member
											? "not in the topic"
											: member.can_request_work
												? "member, may request work"
												: "member",
									),
								),
								member
									? row(
											member.can_request_work
												? set(
														"no-work",
														"No work requests",
														{ can_request_work: false },
														`${person.name} may no longer request work in "${topic.name}".`,
													)
												: set(
														"allow-work",
														"Allow work",
														{ can_request_work: true },
														`${person.name} may now request work from the others' agents in "${topic.name}".`,
													),
											Button({
												key: `remove-${person.id}`,
												label: "Remove",
												onPress: () => {
													open.removing = person;
													open.said = undefined;
													redraw($);
												},
											}),
										)
									: row(
											set(
												"add",
												"Add",
												{ is_member: true },
												`${person.name} is now in "${topic.name}".`,
											),
										),
							]);
						}),
					]),
				!mine &&
					!isOwner &&
					line("You are not in this topic and do not own its space."),
				buttons(done),
			);
		}
	}
}
