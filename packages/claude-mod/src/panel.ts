// What the person sees and presses: a row in the band above the prompt and
// a pane that puts first what waits on them, then what they wait on, this
// chat's topics, the other topics and, last, the account. Sending a drafted
// reply, accepting work, binding a chat and switching a topic to automatic
// are presses here, never calls of the agent.
import { workFrame } from "@agentcomm/client-core";
import type { Device, Message, Mode, Task } from "@agentcomm/protocol";
import type { Color, RenderChildren, RenderInput, Space } from "claude-code";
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

/** Opens the pane and reads the server again: it shows what holds now, not what the last sync left. */
export async function openPane($: $, chat: Chat): Promise<void> {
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

/**
 * What the person typed in a draft's field and did not save, with the text it
 * was typed over: Send sends what the field shows.
 */
const typed = new Map<number, { over: string; text: string }>();

/** The draft as its field shows it. */
function shown(draft: Draft): Draft {
	const field = typed.get(draft.seq);
	return field && field.over === draft.text && field.text !== draft.text
		? { ...draft, text: field.text, by: "person" }
		: draft;
}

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

/** What waits on the person, in words: the band's row and the pane's first line. */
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

/** The shapes the band and the pane are drawn with, on the surface that asks. */
function shapes($: $, e: RenderInput<"Pane" | "AbovePrompt">) {
	const { Box, Text, Button, Input, Select, Link, Progress } = $.ui.resolve(e);
	const column = (gap: Space, children: RenderChildren[]) =>
		Box({ flexDirection: "column", gap, children });
	const title = (text: string, isQuiet = false) =>
		Text({
			size: "heading",
			weight: "semibold",
			dimColor: isQuiet,
			children: [text],
		});
	const dim = (text: string, maxLines?: number) =>
		Text({
			dimColor: true,
			size: "footnote",
			...(maxLines ? { maxLines } : {}),
			children: [text],
		});
	return {
		Text,
		Button,
		Input,
		Select,
		Link,
		Progress,
		column,
		title,
		dim,
		/** The pane's first line: its state, not its name. */
		headline: (text: string) =>
			Text({ size: "title", weight: "semibold", children: [text] }),
		line: (text: string, color?: Color) =>
			Text({ ...(color ? { color } : {}), children: [text] }),
		/** Controls side by side, wrapping where the pane is narrow. */
		row: (...children: RenderChildren[]) =>
			Box({
				flexDirection: "row",
				flexWrap: "wrap",
				alignItems: "center",
				columnGap: 2,
				children,
			}),
		/**
		 * What waits for a press, or a failure, set apart: by a frame, and on the
		 * terminal by a rule above and below, since a field in a frame or in a
		 * padding cuts there what is typed into it.
		 */
		card: (color: Color, children: RenderChildren[]) => {
			if (e.surface !== "terminal")
				return Box({
					flexDirection: "column",
					gap: "sm",
					borderStyle: "round",
					borderColor: color,
					children,
				});
			const rule = Text({
				color,
				children: ["─".repeat(e.props.bodyColumns)],
			});
			return column("sm", [rule, ...children, rule]);
		},
		/** One entry of a list: who and where in dim, then what. */
		item: (byline: string, text: string) =>
			Box({
				flexDirection: "column",
				children: [dim(byline), Text({ maxLines: 3, children: [text] })],
			}),
		/** A titled group, absent when it holds nothing. */
		section: (name: string, rows: RenderChildren[], isQuiet = false) =>
			rows.length > 0
				? [column("sm", [title(name, isQuiet), column("md", rows)])]
				: [],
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
	const open = () => openPane($, chat);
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

const where = (message: Message): string =>
	`in ${message.topic.name} (#${message.seq})`;

/** Who asked the person what, in a few words. */
const asked = (message: Message): string =>
	isWork(message)
		? `${message.sender.name} requested ${where(message)}`
		: `${message.sender.name} asked ${message.kind === "answer_question" ? "back " : ""}${where(message)}`;

/** What the person asked of whom. */
function awaited(message: Message): string {
	const what = isWork(message)
		? " for work"
		: message.kind === "answer_question"
			? " back"
			: "";
	return `You asked ${message.addressee?.name ?? "?"}${what} ${where(message)}${message.work_state ? `, ${message.work_state}` : ""}`;
}

/** What Enter does in a draft's field. */
const SAVE = "save";

const draftTitle = (draft: Draft): string =>
	draft.kind === "work_result"
		? `Result for ${draft.to}: ${draft.outcome ?? "completed"}`
		: `Reply to ${draft.to}${draft.kind === "answer_question" ? ", with a question back" : ""}`;

/** The columns the terminal keeps beside a field in focus for what Enter does. */
const hintColumns = (submitLabel: string): number => submitLabel.length + 4;

/** Rows that show a draft whole where they can, wrapped by words: a reply is read before it leaves. */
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
	return Math.min(12, Math.max(3, rows));
}

const held = (task: Task): string =>
	`Task #${task.id} in ${task.topic.name}, yours until ${task.lease_until?.slice(11, 16) ?? "?"} UTC`;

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
		title,
		dim,
		headline,
		line,
		row,
		card,
		item,
		section,
	} = shapes($, e);
	const page = (...children: RenderChildren[]) => column("lg", children);
	const notice = chat.problem
		? [card("error", [line(chat.problem, "error")])]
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
	const needs = waiting(chat);
	const glance = column("sm", [
		headline(needs.length > 0 ? needs.join(", ") : "Nothing waits on you"),
		directory.awaited.length > 0 &&
			dim(
				`You wait on ${count(directory.awaited.length, "reply", "replies")}.`,
			),
	]);
	// The small seat of the desktop app shows the state and takes no press.
	if (e.props.placement === "widget") return glance;

	const reviews = chat.drafts.map((draft) => {
		const question = directory.owed.find(
			(message) => message.seq === draft.seq,
		);
		return card("permission", [
			title(draftTitle(draft)),
			dim(
				question
					? `${asked(question)}: ${question.text}`
					: `To message #${draft.seq} in ${draft.topicName}`,
				4,
			),
			dim(
				draft.by === "person"
					? "The draft, edited by you:"
					: "Your agent's draft, yours to edit:",
			),
			Input({
				key: `draft-${draft.seq}`,
				placeholder: "Write the reply",
				rows: rowsFor(draft.text, e.props.bodyColumns - hintColumns(SAVE)),
				value: draft.text,
				submitLabel: SAVE,
				onInput: (text) =>
					void typed.set(draft.seq, { over: draft.text, text }),
				onSubmit: (text) =>
					void press($, chat, async () => {
						if (text === draft.text) return;
						await $.store.set(draftKey(draft.seq), {
							...draft,
							text,
							by: "person",
						} satisfies Draft);
					})(),
			}),
			row(
				Button({
					key: `send-${draft.seq}`,
					label: "Send",
					variant: "primary",
					onPress: press($, chat, () => sendDraft($, chat, shown(draft))),
				}),
				Button({
					key: `discard-${draft.seq}`,
					label: "Discard",
					onPress: press($, chat, () => discardDraft($, draft)),
				}),
			),
		]);
	});

	const bindings = new Map(
		directory.spaces.flatMap((space) =>
			space.topics.map((topic) => [topic.id, topic.my_binding] as const),
		),
	);
	const requests = owed.filter(isWaitingWork).map((request) => {
		const binding = bindings.get(request.topic.id);
		return card("permission", [
			title(`Work request from ${request.sender.name}`),
			dim(`In ${request.topic.name} (#${request.seq})`),
			line(request.text),
			...(binding === chat.session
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
							binding
								? "Accept it in the chat you bound to this topic."
								: "Bind a chat to this topic to accept it.",
						),
					]),
		]);
	});

	const folder = await $.session.root();
	const topics = directory.spaces.flatMap((space) =>
		space.topics.map((topic) => {
			const name = `${space.name}/${topic.name}`;
			const mine = topic.members.find(
				(member) => member.id === directory.me.id,
			);
			if (!mine)
				return {
					isHere: false,
					row: dim(`${name}: you own the space and are not a member.`),
				};
			const others = topic.members
				.filter((member) => member !== mine)
				.map((member) => member.name);
			const isHere = topic.my_binding === chat.session;
			const mode = Select({
				key: `mode-${topic.id}`,
				value: mine.mode,
				options: MODES,
				onSelect: (picked) =>
					void press($, chat, () =>
						client.setMine(topic.id, { mode: picked as Mode }),
					)(),
			});
			const about = topic.description !== "" && dim(topic.description, 2);
			return {
				isHere,
				row: isHere
					? column("sm", [
							Text({ weight: "medium", children: [`Answers in ${name}`] }),
							about,
							mine.mode === "off"
								? dim(
										"Switched off: questions to you in this topic are refused.",
									)
								: dim(exposure(others, folder)),
							mine.mode === "automatic" &&
								line("Replies are sent without your review.", "warning"),
							row(
								mode,
								Button({
									key: `unbind-${topic.id}`,
									label: "Unbind",
									onPress: press($, chat, () => client.unbind(topic.id)),
								}),
							),
						])
					: column("sm", [
							Text({ weight: "medium", children: [name] }),
							about,
							dim(
								`${topic.my_binding ? "Another chat of yours answers." : "No chat of yours answers."}${others.length > 0 ? ` With ${listed(others)}.` : ""}`,
							),
							row(
								Button({
									key: `bind-${topic.id}`,
									label: "Bind this chat",
									onPress: press($, chat, () => bindChat($, chat, topic.id)),
								}),
								mode,
							),
						]),
			};
		}),
	);
	const here = topics.filter((topic) => topic.isHere).map((topic) => topic.row);
	const elsewhere = topics
		.filter((topic) => !topic.isHere)
		.map((topic) => topic.row);

	const devices = machines.get(chat);
	const account = [
		dim(`${directory.me.name} <${directory.me.email}> on ${serverUrl}`),
		row(
			Button({
				key: "machines",
				label: "My machines",
				dimColor: true,
				onPress: press(
					$,
					chat,
					async () => void machines.set(chat, (await client.me()).devices),
				),
			}),
			Button({
				key: "unlink",
				label: "Unlink this machine",
				dimColor: true,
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
						dimColor: true,
						onPress: press($, chat, async () => {
							await client.revoke(device.id);
							machines.set(chat, (await client.me()).devices);
						}),
					}),
			),
		),
	];

	const items = (messages: Message[], byline: (message: Message) => string) =>
		messages.map((message) => item(byline(message), message.text));
	const questions = items(
		owed.filter((message) => !isWork(message)),
		asked,
	);
	return page(
		...notice,
		glance,
		...reviews,
		...requests,
		...section(
			"Questions you owe",
			questions.length > 0
				? [
						...questions,
						dim("No reply is drafted yet. Ask your agent to answer."),
					]
				: [],
		),
		...section(
			"Work you accepted",
			items(
				owed.filter((message) => isWork(message) && !isWaitingWork(message)),
				(message) => `${asked(message)}, ${message.work_state}`,
			),
		),
		...section("Waiting for replies", items(directory.awaited, awaited)),
		...section(
			"This chat",
			here.length > 0
				? here
				: [
						dim(
							elsewhere.length > 0
								? "Answers in no topic. Bind it to one below and your colleagues' agents can ask it."
								: "Answers in no topic yet.",
						),
					],
		),
		...section(
			here.length > 0 ? "Other topics" : "Topics",
			topics.length > 0
				? elsewhere
				: [dim("None yet. Ask your agent to create a space and a topic.")],
		),
		...section(
			"Tasks you hold",
			directory.tasks.map((task) => item(held(task), task.title)),
		),
		...section("Account", [column("sm", account)], true),
	);
}
