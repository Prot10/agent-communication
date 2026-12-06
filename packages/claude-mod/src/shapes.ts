// What every surface of the mod is drawn with: the topics' colours and the
// shapes of a card, on the surface that asks. The pane, the band and the
// rows in the transcript share them, so a topic looks the same everywhere.
import type { DirectoryResponse } from "@agentcomm/protocol";
import type { Color, RenderChildren, RenderInput, Space } from "claude-code";
import type { $ } from "./chat.ts";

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
export type Tag = { label: string; color: string };

/**
 * Names the tag of a topic. A topic takes the fill its id picks, or the next
 * one free when an older topic has it: up to eight topics get eight colours,
 * the same on every machine of the person. A topic the directory does not
 * list keeps the fill its id, or else its name, picks.
 */
export function tagger(directory?: DirectoryResponse) {
	const pick = (id: string): number =>
		[...id].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) >>> 0, 0) %
		FILLS.length;
	const tag = (label: string, fill: number): Tag => ({
		label,
		color: FILLS[fill] ?? INK,
	});
	const topics = (directory?.spaces ?? [])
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
	return (topic: { id?: string; name: string }): Tag =>
		(topic.id === undefined ? undefined : tags.get(topic.id)) ??
		tag(topic.name, pick(topic.id ?? topic.name));
}

/** The shapes the pane, the band and a call's row in the transcript are drawn with, on the surface that asks. */
export function shapes(
	$: $,
	e: RenderInput<"Pane" | "AbovePrompt" | "ToolUse">,
) {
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
		Box,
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
