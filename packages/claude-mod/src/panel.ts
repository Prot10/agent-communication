// What the person sees and presses: a row in the band above the prompt and
// a pane of tabs: what waits on them, what they wait on, the topics, the
// work their agent holds and, last, the account. Each thing is a card under
// its topic's colour. Sending a drafted reply, accepting work, binding a chat
// and switching a topic to automatic are presses here, never calls of the
// agent.
import { workFrame } from "@agentcomm/client-core";
import type {
	Device,
	DirectoryResponse,
	Message,
	Mode,
} from "@agentcomm/protocol";
import type {
	Color,
	PluginState,
	RenderChildren,
	RenderInput,
	Space,
} from "claude-code";
import {
	type $,
	type Chat,
	type Draft,
	draftKey,
	failed,
	PANE,
	redraw,
	refresh,
	TOOLS,
} from "./chat.ts";
import {
	clientFor,
	connect,
	disconnect,
	forgetToken,
	storeToken,
} from "./sync.ts";
import { bindChat, exposure, listed, sendable } from "./tools.ts";

const TITLE = "Agent Communication";

type Tab = PluginState["agent-communication"]["tab"];
/** Where the host keeps the tab the pane shows: a press writes it, and the pane that read it is drawn again. */
const TAB = { plugin: "agent-communication", key: "tab" } as const;

/** Opens the pane, on a tab when one is named, and reads the server again: it shows what holds now, not what the last sync left. */
export async function openPane($: $, chat: Chat, tab?: Tab): Promise<void> {
	if (tab) await $.state.set(TAB, tab);
	await $.ui.open({ id: PANE, title: TITLE, focus: true, closeOnEscape: true });
	void refresh($, chat).catch((error) => failed($, chat, error));
}

/** Runs what a press asked for and reads the server again; a failure becomes the panel's notice. */
const press =
	($: $, chat: Chat, act: () => Promise<unknown> = async () => undefined) =>
	() =>
		act()
			.then(() => refresh($, chat))
			.catch((error) => failed($, chat, error));

const isWaitingWork = (message: Message) =>
	message.kind === "work_request" && message.work_state === "submitted";
const isWork = (message: Message) => message.kind === "work_request";

/** The machines of this person, read when the pane asks for them. */
const machines = new Map<Chat, Device[]>();

/** The drafts being edited, each with what its field holds: Save has no other way to read it. */
const typed = new Map<number, string>();

/** Links this machine: shows the code to type on the server's page, then waits for the approval. */
async function link($: $, chat: Chat, serverUrl: string): Promise<void> {
	const client = clientFor($, serverUrl);
	const host = await $.process.run(["hostname"]).catch(() => undefined);
	const grant = await client.startLink(host?.stdout.trim() || "Claude Code");
	chat.link = { userCode: grant.user_code, url: grant.verification_uri };
	redraw($);
	try {
		for (let waited = 0; waited < grant.expires_in; waited += grant.interval) {
			await $.clock.sleep(grant.interval * 1000);
			const token = await client.pollLink(grant.device_code);
			if (token === undefined) continue;
			await storeToken($, token);
			await connect($, chat, serverUrl);
			return;
		}
	} finally {
		chat.link = undefined;
		redraw($);
	}
}

/** Revokes this machine's token on the server and forgets it here. */
async function unlink($: $, chat: Chat): Promise<void> {
	const current = (await chat.client?.me())?.devices.find(
		(device) => device.is_current,
	);
	if (current) await chat.client?.revoke(current.id);
	await forgetToken($);
	disconnect(chat);
	machines.delete(chat);
}

async function sendDraft($: $, chat: Chat, draft: Draft): Promise<void> {
	await chat.client?.send(draft.topicId, sendable(draft));
	await discardDraft($, draft);
}

async function discardDraft($: $, draft: Draft): Promise<void> {
	await $.store.delete(draftKey(draft.seq));
	typed.delete(draft.seq);
}

/** Keeps the person's edit of a draft and closes its field. */
async function saveDraft($: $, draft: Draft, text: string): Promise<void> {
	if (text !== draft.text)
		await $.store.set(draftKey(draft.seq), {
			...draft,
			text,
			by: "person",
		} satisfies Draft);
	typed.delete(draft.seq);
}

/** Starts the work the person accepted, in a turn that counts as theirs. */
async function acceptWork($: $, chat: Chat, request: Message): Promise<void> {
	await chat.client?.work(request.seq, "accept");
	const entered = await $.prompt.submit({
		text: workFrame(request, TOOLS),
		consent: `Accepted work request #${request.seq} from ${request.sender.name} in the Agent Communication panel`,
	});
	if (entered.drop !== undefined) {
		throw new Error(
			`Work request #${request.seq} is accepted, but Claude Code did not start it (${entered.drop}). Ask your agent to do it.`,
		);
	}
}

const count = (n: number, one: string, many: string): string =>
	`${n} ${n === 1 ? one : many}`;

/** What the person owes and no draft answers yet. */
const undrafted = (chat: Chat): Message[] =>
	(chat.directory?.owed ?? []).filter(
		(message) => !chat.drafts.some((draft) => draft.seq === message.seq),
	);

/** What waits on the person, in words: the band's row and the minimised pane. */
function waiting(chat: Chat): string[] {
	const owed = undrafted(chat);
	const counts = [
		[chat.drafts.length, "reply to review", "replies to review"],
		[owed.filter(isWaitingWork).length, "work request", "work requests"],
		[
			owed.filter((message) => !isWork(message)).length,
			"question owed",
			"questions owed",
		],
	] as const;
	return counts
		.filter(([n]) => n > 0)
		.map(([n, one, many]) => count(n, one, many));
}

/**
 * The fills of the topics' pills, with the ink that reads on each of them on
 * a light and on a dark theme alike (4.7:1 at least): the eight categorical
 * hues of the data-viz palette, in its dark steps.
 */
const FILLS = [
	"#338ced",
	"#e76624",
	"#00a888",
	"#d28e05",
	"#e24d8b",
	"#0aac23",
	"#9887ef",
	"#eb6263",
];
const INK = "#191919";
/** How much of a topic's fill tints its card: the alpha of an eight-digit hex colour, 8%. */
const WASH = "14";

/** A topic as a card names it: `Space/topic`, in a colour of its own. */
type Tag = { label: string; color: string };

/**
 * Names the tag of a topic. A topic takes the fill its id picks, or the next
 * one free when an older topic has it: up to eight topics get eight colours,
 * the same on every machine of the person. A topic the directory does not
 * list keeps the fill its id picks.
 */
function tagger(directory: DirectoryResponse) {
	const pick = (id: string): number =>
		[...id].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) >>> 0, 0) %
		FILLS.length;
	const tag = (label: string, fill: number): Tag => ({
		label,
		color: FILLS[fill] ?? INK,
	});
	const topics = directory.spaces
		.flatMap((space) =>
			space.topics.map((topic) => ({
				id: topic.id,
				label: `${space.name}/${topic.name}`,
			})),
		)
		.sort((a, b) => (a.id < b.id ? -1 : 1));
	const taken = new Set<number>();
	const tags = new Map<string, Tag>();
	for (const { id, label } of topics) {
		let fill = pick(id);
		while (taken.has(fill) && taken.size < FILLS.length)
			fill = (fill + 1) % FILLS.length;
		taken.add(fill);
		tags.set(id, tag(label, fill));
	}
	return (topic: { id: string; name: string }): Tag =>
		tags.get(topic.id) ?? tag(topic.name, pick(topic.id));
}

/** The shapes the band and the pane are drawn with, on the surface that asks. */
function shapes($: $, e: RenderInput<"Pane" | "AbovePrompt">) {
	const { Box, Text, Button, Input, Select, Link, Progress } = $.ui.resolve(e);
	const isTerminal = e.surface === "terminal";
	const column = (gap: Space, children: RenderChildren[]) =>
		Box({ flexDirection: "column", gap, children });
	const dim = (text: string, maxLines?: number) =>
		Text({
			dimColor: true,
			size: "footnote",
			...(maxLines ? { maxLines } : {}),
			children: [text],
		});
	/** Controls and labels side by side, wrapping where the pane is narrow. */
	const row = (...children: RenderChildren[]) =>
		Box({
			flexDirection: "row",
			flexWrap: "wrap",
			alignItems: "center",
			columnGap: 2,
			children,
		});
	/**
	 * A short label in a colour: a state in an outline, or, filled, a topic. A
	 * terminal has no small frame: it colours the words or the cells under them.
	 */
	const pill = (text: string, color: Color, isFilled = false) => {
		const paint = isFilled ? { color: INK, backgroundColor: color } : { color };
		if (isTerminal)
			return Text({ ...paint, children: [isFilled ? ` ${text} ` : text] });
		return Box({
			borderStyle: "round",
			borderColor: color,
			...(isFilled ? { backgroundColor: color } : {}),
			paddingX: 1,
			paddingY: 0,
			children: [
				Text({
					size: "caption",
					weight: "medium",
					color: paint.color,
					children: [text],
				}),
			],
		});
	};
	/**
	 * What belongs together, in a frame of one colour, over a wash when one is
	 * given. The terminal draws no frame: a field inside one, or inside a
	 * padding, cuts there what is typed.
	 */
	const frame = (color: Color, children: RenderChildren[], wash?: Color) =>
		isTerminal
			? column("sm", children)
			: Box({
					flexDirection: "column",
					gap: "sm",
					borderStyle: "round",
					borderColor: color,
					...(wash ? { backgroundColor: wash } : {}),
					children,
				});
	return {
		Text,
		Button,
		Input,
		Select,
		Link,
		Progress,
		column,
		dim,
		row,
		pill,
		frame,
		/**
		 * The pane's tabs in a bar. The others are bare, dim names; the open one
		 * is the surface's filled button, and on the terminal, which fills none,
		 * its name inverted.
		 */
		tabs: (
			all: {
				key: string;
				label: string;
				isOpen: boolean;
				onPress: () => unknown;
			}[],
		) =>
			Box({
				flexDirection: "row",
				flexWrap: "wrap",
				alignItems: "center",
				columnGap: "sm",
				children: all.map(({ key, label, isOpen, onPress }) =>
					!isOpen
						? Button({ key, label, plain: true, dimColor: true, onPress })
						: isTerminal
							? Button({
									key,
									plain: true,
									onPress,
									children: [Text({ inverse: true, children: [label] })],
								})
							: Button({ key, label, onPress }),
				),
			}),
		/** The first line of a pane with no tabs: its state. */
		headline: (text: string) =>
			Text({ size: "title", weight: "semibold", children: [text] }),
		line: (text: string, color?: Color) =>
			Text({ ...(color ? { color } : {}), children: [text] }),
		/** One thing of a tab: its topic's pill, what it is, its states, then what belongs to it. */
		card: (
			tag: Tag,
			kind: string,
			states: RenderChildren[],
			children: RenderChildren[],
		) =>
			frame(
				tag.color,
				[
					row(
						pill(tag.label, tag.color, true),
						kind !== "" && Text({ weight: "semibold", children: [kind] }),
						...states,
					),
					...children,
				],
				`${tag.color}${WASH}`,
			),
	};
}

/** The band's row, or undefined when nothing needs the person. */
export function band(
	$: $,
	e: RenderInput<"AbovePrompt">,
	chat: Chat,
	serverUrl: string,
) {
	const { Text, Button, row } = shapes($, e);
	const say = (text: string, label: string, onPress: () => unknown) =>
		row(
			Text({
				children: [
					Text({ weight: "semibold", children: [TITLE] }),
					` · ${text}`,
				],
			}),
			Button({ key: "open", label, onPress }),
		);
	const open = () => openPane($, chat, "inbox");
	if (chat.link)
		return say(
			`type the code ${chat.link.userCode} at ${chat.link.url}`,
			"Open",
			open,
		);
	if (!chat.client)
		return say(
			"this machine is not linked",
			"Link",
			press($, chat, () => link($, chat, serverUrl)),
		);
	const parts = waiting(chat);
	if (chat.problem) parts.push(chat.problem);
	return parts.length > 0 ? say(parts.join(" · "), "Open", open) : undefined;
}

const MODES: { value: Mode; label: string }[] = [
	{ value: "review", label: "Review: you send each reply" },
	{ value: "automatic", label: "Automatic: replies are sent at once" },
	{ value: "off", label: "Off: takes no questions" },
];

/** Who sent a message, and the number the agent knows it by. */
const from = (message: Message): string =>
	`From ${message.sender.name} (#${message.seq})`;

/** What a draft is, as its card names it. */
const draftKind = (draft: Draft): string =>
	draft.kind === "work_result"
		? `Work result to review: ${draft.outcome ?? "completed"}`
		: draft.kind === "answer_question"
			? "Question back to review"
			: "Reply to review";

/** What Enter does in a draft's field. */
const SAVE = "save";

/** The columns the terminal keeps beside a field in focus for what Enter does. */
const hintColumns = (submitLabel: string): number => submitLabel.length + 4;

/** Rows that show a draft whole where they can, wrapped by words, and one more to write on. */
function rowsFor(text: string, columns: number): number {
	let rows = 0;
	for (const line of text.split("\n")) {
		let used = 0;
		rows += 1;
		for (const word of line.split(" ")) {
			if (used > 0 && used + 1 + word.length > columns) {
				rows += 1;
				used = 0;
			}
			used += (used > 0 ? 1 : 0) + word.length;
		}
	}
	return Math.min(12, Math.max(3, rows + 1));
}

export async function pane(
	$: $,
	e: RenderInput<"Pane">,
	chat: Chat,
	serverUrl: string,
) {
	const {
		Text,
		Button,
		Input,
		Select,
		Link,
		Progress,
		column,
		dim,
		row,
		pill,
		frame,
		tabs,
		headline,
		line,
		card,
	} = shapes($, e);
	const page = (...children: RenderChildren[]) => column("md", children);
	const notice = chat.problem
		? [frame("error", [line(chat.problem, "error")])]
		: [];

	if (chat.link) {
		return page(
			headline("Link this machine"),
			column("sm", [
				row(line("1. Open"), Link({ href: chat.link.url })),
				line("2. Type this code:"),
				Text({
					size: "title",
					weight: "bold",
					mono: true,
					children: [chat.link.userCode],
				}),
				line("3. Type your email address, then the code mailed to it."),
			]),
			Progress({ label: "Waiting for your approval" }),
		);
	}
	if (!chat.client) {
		return page(
			...notice,
			headline("Not linked yet"),
			line(
				`Link this machine to ${serverUrl} to ask your colleagues' agents and to let yours answer theirs. You sign in with a code sent to your email address.`,
			),
			row(
				Button({
					key: "link",
					label: "Link this machine",
					variant: "primary",
					onPress: press($, chat, () => link($, chat, serverUrl)),
				}),
			),
		);
	}
	if (!chat.directory) {
		return chat.problem
			? page(
					headline("Cannot reach the server"),
					...notice,
					line(
						`This machine stays linked. The panel fills when ${serverUrl} answers again.`,
					),
					row(
						Button({
							key: "retry",
							label: "Try again",
							variant: "primary",
							onPress: press($, chat),
						}),
					),
				)
			: page(Progress({ label: `Connecting to ${serverUrl}` }));
	}
	const { client, directory } = chat;
	const owed = undrafted(chat);
	// The small seat of the desktop app shows the state and takes no press.
	if (e.props.placement === "widget") {
		const needs = waiting(chat);
		return column("sm", [
			headline(needs.length > 0 ? needs.join(", ") : "Nothing waits on you"),
			directory.awaited.length > 0 &&
				dim(
					`You wait on ${count(directory.awaited.length, "reply", "replies")}.`,
				),
		]);
	}

	const tagOf = tagger(directory);
	const bindings = new Map(
		directory.spaces.flatMap((space) =>
			space.topics.map((topic) => [topic.id, topic.my_binding] as const),
		),
	);
	/** Where the person's answer in a topic comes from: this chat, another of theirs, or none. */
	const answers = (topicId: string): "here" | "elsewhere" | "nowhere" => {
		const binding = bindings.get(topicId);
		return binding === chat.session
			? "here"
			: binding
				? "elsewhere"
				: "nowhere";
	};
	const messageCard = (
		one: Message,
		kind: string,
		byline: string,
		more: RenderChildren[] = [],
		states: RenderChildren[] = [
			one.work_state && pill(one.work_state, "inactive"),
		],
	) =>
		card(tagOf(one.topic), kind, states, [
			dim(byline),
			Text({ maxLines: 8, children: [one.text] }),
			...more,
		]);

	const reviews = chat.drafts.map((draft) => {
		const question = directory.owed.find((one) => one.seq === draft.seq);
		const head = [
			dim(
				question
					? `To ${draft.to}, who asked (#${draft.seq}): ${question.text}`
					: `To ${draft.to}, for message #${draft.seq}`,
				4,
			),
		];
		const tag = tagOf({ id: draft.topicId, name: draft.topicName });
		const text = typed.get(draft.seq);
		if (text !== undefined)
			return card(
				tag,
				draftKind(draft),
				[],
				[
					...head,
					Input({
						key: `draft-${draft.seq}`,
						placeholder: "Write the reply",
						rows: rowsFor(text, e.props.bodyColumns - hintColumns(SAVE)),
						value: draft.text,
						submitLabel: SAVE,
						onInput: (now) => void typed.set(draft.seq, now),
						onSubmit: (now) =>
							void press($, chat, () => saveDraft($, draft, now))(),
					}),
					row(
						Button({
							key: `save-${draft.seq}`,
							label: "Save",
							variant: "primary",
							onPress: press($, chat, () =>
								saveDraft($, draft, typed.get(draft.seq) ?? draft.text),
							),
						}),
						Button({
							key: `cancel-${draft.seq}`,
							label: "Cancel",
							onPress: () => {
								typed.delete(draft.seq);
								redraw($);
							},
						}),
					),
				],
			);
		return card(
			tag,
			draftKind(draft),
			[draft.by === "person" && pill("Edited by you", "inactive")],
			[
				...head,
				line(draft.text),
				row(
					Button({
						key: `send-${draft.seq}`,
						label: "Send",
						variant: "primary",
						onPress: press($, chat, () => sendDraft($, chat, draft)),
					}),
					Button({
						key: `edit-${draft.seq}`,
						label: "Edit",
						onPress: () => {
							typed.set(draft.seq, draft.text);
							redraw($);
						},
					}),
					Button({
						key: `discard-${draft.seq}`,
						label: "Discard",
						onPress: press($, chat, () => discardDraft($, draft)),
					}),
				),
			],
		);
	});
	const requests = owed.filter(isWaitingWork).map((request) =>
		messageCard(
			request,
			"Work request",
			from(request),
			answers(request.topic.id) === "here"
				? [
						row(
							Button({
								key: `accept-${request.seq}`,
								label: "Accept",
								variant: "primary",
								onPress: press($, chat, () => acceptWork($, chat, request)),
							}),
							Button({
								key: `decline-${request.seq}`,
								label: "Decline",
								onPress: press($, chat, () =>
									client.work(request.seq, "decline"),
								),
							}),
						),
						dim(
							"If you accept, your agent does it in this chat, under this chat's permissions.",
						),
					]
				: [
						dim(
							answers(request.topic.id) === "elsewhere"
								? "Accept it in the chat you bound to this topic."
								: "No chat of yours answers in this topic. Bind one in Topics to accept it.",
						),
					],
			[],
		),
	);
	const questions = owed
		.filter((one) => !isWork(one))
		.map((question) =>
			messageCard(
				question,
				question.kind === "answer_question" ? "Question back" : "Question",
				from(question),
				[
					dim(
						{
							here: "No reply is drafted yet. Ask your agent to answer.",
							elsewhere: "The chat you bound to this topic answers it.",
							nowhere:
								"No chat of yours answers in this topic. Bind one in Topics.",
						}[answers(question.topic.id)],
					),
				],
			),
		);
	const inbox = [...reviews, ...requests, ...questions];

	const awaited = directory.awaited.map((one) =>
		messageCard(
			one,
			isWork(one) ? "Work you asked for" : "Your question",
			`To ${one.addressee?.name ?? "?"} (#${one.seq})`,
		),
	);

	const tasks = [
		...owed
			.filter((one) => isWork(one) && !isWaitingWork(one))
			.map((work) => messageCard(work, "Work you accepted", from(work))),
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

	const folder = await $.session.root();
	const topics = directory.spaces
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
			const mode = Select({
				key: `mode-${topic.id}`,
				value: mine.mode,
				options: MODES,
				onSelect: (picked) =>
					void press($, chat, () =>
						client.setMine(topic.id, { mode: picked as Mode }),
					)(),
			});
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
						row(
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
							mode,
						),
					],
				),
			};
		})
		.sort((a, b) => a.rank - b.rank)
		.map((topic) => topic.card);

	const devices = machines.get(chat);
	const account = [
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
			row(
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

	/** A tab's cards, or what it says when it holds none. */
	const orSay = (cards: RenderChildren[], empty: string) =>
		cards.length > 0 ? cards : [line(empty)];
	// A count beside a name is of what is pending, not of what merely exists.
	const all: {
		id: Tab;
		name: string;
		count?: number;
		cards: RenderChildren[];
	}[] = [
		{
			id: "inbox",
			name: "Inbox",
			count: inbox.length,
			cards: orSay(inbox, "Nothing waits on you."),
		},
		{
			id: "waiting",
			name: "Waiting",
			count: awaited.length,
			cards: orSay(awaited, "You wait on no one."),
		},
		{
			id: "topics",
			name: "Topics",
			cards: orSay(
				topics,
				"No topic yet. Ask your agent to create a space and a topic.",
			),
		},
		{
			id: "tasks",
			name: "Tasks",
			count: tasks.length,
			cards: orSay(tasks, "Your agent holds no task and no accepted work."),
		},
		{ id: "account", name: "Account", cards: account },
	];
	const open = (await $.state.get(TAB)).value ?? "inbox";
	return page(
		...notice,
		tabs(
			all.map(({ id, name, count: n }) => ({
				key: `tab-${id}`,
				label: n ? `${name} ${n}` : name,
				isOpen: id === open,
				onPress: () => $.state.set(TAB, id),
			})),
		),
		...(all.find((one) => one.id === open)?.cards ?? []),
	);
}
