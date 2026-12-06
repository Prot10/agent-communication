// What the person sees and presses: a row in the band above the prompt and
// a pane. Sending a drafted reply, accepting work, binding a chat and
// switching a topic to automatic are presses here, never calls of the agent.
import { workFrame } from "@agentcomm/client-core";
import type { Device, Message, Mode, Topic } from "@agentcomm/protocol";
import type { RenderInput } from "claude-code";
import {
	type $,
	allTopics,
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
import { bindChat, sendable, taskLine } from "./tools.ts";

const TITLE = "Agent Communication";
export const openPane = ($: $) =>
	$.ui.open({ id: PANE, title: TITLE, focus: true, closeOnEscape: true });

/** Runs what a press asked for; a failure becomes the panel's notice. */
const press = ($: $, chat: Chat, act: () => Promise<unknown>) => () =>
	act()
		.then(() => refresh($, chat))
		.catch((error) => failed($, chat, error));

const isWaitingWork = (message: Message) =>
	message.kind === "work_request" && message.work_state === "submitted";

/** The machines of this person, read when the pane asks for them. */
const machines = new Map<Chat, Device[]>();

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
	await $.store.delete(draftKey(draft.seq));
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

/** The band's row, or undefined when nothing needs the person. */
export function band($: $, e: RenderInput, chat: Chat, serverUrl: string) {
	const { Box, Text, Button } = $.ui.resolve(e);
	const row = (text: string, label: string, onPress: () => unknown) =>
		Box({
			flexDirection: "row",
			columnGap: 2,
			children: [
				Text({ children: [`${TITLE} · ${text}`] }),
				Button({ key: "open", label, onPress }),
			],
		});
	if (chat.link)
		return row(
			`type the code ${chat.link.userCode} at ${chat.link.url}`,
			"Open",
			() => openPane($),
		);
	if (!chat.client)
		return row(
			"this machine is not linked",
			"Link",
			press($, chat, () => link($, chat, serverUrl)),
		);
	const owed = chat.directory?.owed ?? [];
	const counts = [
		[chat.drafts.length, "reply to review", "replies to review"],
		[owed.filter(isWaitingWork).length, "work request", "work requests"],
		[
			owed.filter((message) => message.kind !== "work_request").length -
				chat.drafts.length,
			"question owed",
			"questions owed",
		],
	] as const;
	const parts = counts
		.filter(([count]) => count > 0)
		.map(([count, one, many]) => `${count} ${count === 1 ? one : many}`);
	if (chat.problem) parts.push(chat.problem);
	return parts.length > 0
		? row(parts.join(" · "), "Open", () => openPane($))
		: undefined;
}

const MODES: { value: Mode; label: string }[] = [
	{ value: "review", label: "review: you send each reply" },
	{ value: "automatic", label: "automatic: replies are sent at once" },
	{ value: "off", label: "off: takes no questions" },
];

export function pane($: $, e: RenderInput, chat: Chat, serverUrl: string) {
	const { Box, Text, Button, Input, Select } = $.ui.resolve(e);
	const line = (text: string) => Text({ children: [text] });
	const title = (text: string) => Text({ bold: true, children: [text] });
	const dim = (text: string) => Text({ dimColor: true, children: [text] });
	const buttons = (...children: ReturnType<typeof Button>[]) =>
		Box({ flexDirection: "row", columnGap: 2, children });
	const section = (name: string, rows: unknown[]) =>
		rows.length > 0 ? [line(" "), title(name), ...rows] : [];
	const column = (children: unknown[]) =>
		Box({ flexDirection: "column", children: children as never });

	if (chat.link) {
		return column([
			title("Link this machine"),
			line(
				`Open ${chat.link.url} in your browser, type the code ${chat.link.userCode} and your email address, then the code you receive by email.`,
			),
			dim("Waiting for your approval…"),
		]);
	}
	if (!chat.client || !chat.directory) {
		return column([
			line(chat.problem ?? `This machine is not linked to ${serverUrl}.`),
			buttons(
				Button({
					key: "link",
					label: "Link this machine",
					variant: "primary",
					onPress: press($, chat, () => link($, chat, serverUrl)),
				}),
			),
		]);
	}
	const { client, directory } = chat;
	const owed = directory.owed.filter(
		(message) => !chat.drafts.some((draft) => draft.seq === message.seq),
	);
	const topics = new Map(
		allTopics(directory).map((topic) => [topic.id, topic]),
	);
	const isBoundHere = (topicId: string) =>
		topics.get(topicId)?.my_binding === chat.session;

	const drafts = chat.drafts.flatMap((draft) => [
		line(
			`To ${draft.to} in "${draft.topicName}", replying to #${draft.seq}${draft.kind === "answer_question" ? " with a question" : ""}${draft.by === "person" ? " (edited by you)" : ""}:`,
		),
		Input({
			key: `draft-${draft.seq}`,
			label: "Reply",
			rows: 4,
			value: draft.text,
			submitLabel: "save",
			onSubmit: (text) =>
				void press($, chat, () =>
					$.store.set(draftKey(draft.seq), {
						...draft,
						text,
						by: "person",
					} satisfies Draft),
				)(),
		}),
		buttons(
			Button({
				key: `send-${draft.seq}`,
				label: "Send",
				variant: "primary",
				onPress: press($, chat, () => sendDraft($, chat, draft)),
			}),
			Button({
				key: `discard-${draft.seq}`,
				label: "Discard",
				onPress: press($, chat, () => $.store.delete(draftKey(draft.seq))),
			}),
		),
	]);

	const work = owed.filter(isWaitingWork).flatMap((request) => [
		line(
			`#${request.seq} from ${request.sender.name} in "${request.topic.name}": ${request.text}`,
		),
		isBoundHere(request.topic.id)
			? buttons(
					Button({
						key: `accept-${request.seq}`,
						label: "Accept: my agent does it here",
						variant: "primary",
						onPress: press($, chat, () => acceptWork($, chat, request)),
					}),
					Button({
						key: `decline-${request.seq}`,
						label: "Decline",
						onPress: press($, chat, () => client.work(request.seq, "decline")),
					}),
				)
			: dim("Accept it in the chat you bound to this topic."),
	]);

	const waiting = (messages: Message[], other: (message: Message) => string) =>
		messages.map((message) =>
			line(
				`#${message.seq} [${message.topic.name}] ${other(message)}${message.work_state ? ` (${message.work_state})` : ""}: ${message.text}`,
			),
		);

	const topicRows = directory.spaces.flatMap((space) =>
		space.topics.flatMap((topic: Topic) => {
			const mine = topic.members.find(
				(member) => member.id === directory.me.id,
			);
			if (!mine)
				return [
					dim(
						`${space.name}/${topic.name}: you own the space and are not a member.`,
					),
				];
			const bound =
				topic.my_binding === chat.session
					? "answered by this chat"
					: topic.my_binding
						? "answered by another chat of yours"
						: "no chat answers";
			return [
				line(`${space.name}/${topic.name} · ${bound}`),
				buttons(
					topic.my_binding === chat.session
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
				Select({
					key: `mode-${topic.id}`,
					label: "Mode",
					value: mine.mode,
					options: MODES,
					onSelect: (mode) =>
						void press($, chat, () =>
							client.setMine(topic.id, { mode: mode as Mode }),
						)(),
				}),
			];
		}),
	);

	const listed = machines.get(chat);
	const account = [
		line(`${directory.me.name} <${directory.me.email}> on ${serverUrl}`),
		buttons(
			Button({
				key: "unlink",
				label: "Unlink this machine",
				onPress: press($, chat, () => unlink($, chat)),
			}),
			Button({
				key: "machines",
				label: "Show my machines",
				onPress: press(
					$,
					chat,
					async () => void machines.set(chat, (await client.me()).devices),
				),
			}),
		),
		...(listed ?? []).flatMap((device) => [
			line(
				`${device.name}${device.is_current ? " (this one)" : ""}, last seen ${device.last_seen_at?.slice(0, 10) ?? "never"}`,
			),
			...(device.is_current
				? []
				: [
						buttons(
							Button({
								key: `revoke-${device.id}`,
								label: "Revoke",
								onPress: press($, chat, async () => {
									await client.revoke(device.id);
									machines.set(chat, (await client.me()).devices);
								}),
							}),
						),
					]),
		]),
	];

	return column([
		...(chat.problem ? [line(chat.problem)] : []),
		...section("Replies waiting for you", drafts),
		...section("Work requested from you", work),
		...section(
			"Questions you owe",
			waiting(
				owed.filter((message) => message.kind !== "work_request"),
				(message) => `from ${message.sender.name}`,
			),
		),
		...section(
			"Your work in progress",
			waiting(
				owed.filter(
					(message) =>
						message.kind === "work_request" && !isWaitingWork(message),
				),
				(message) => `for ${message.sender.name}`,
			),
		),
		...section(
			"You are waiting for",
			waiting(
				directory.awaited,
				(message) => `to ${message.addressee?.name ?? "?"}`,
			),
		),
		...section(
			"Tasks you hold",
			directory.tasks.map((task) =>
				line(`[${task.topic.name}] ${taskLine(task)}`),
			),
		),
		...section(
			"Topics",
			topicRows.length > 0
				? topicRows
				: [dim("None yet. Ask your agent to create a space and a topic.")],
		),
		...section("Account", account),
	]);
}
