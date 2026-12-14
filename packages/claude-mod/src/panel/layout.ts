// How the pane is laid out, whatever its tabs hold: the strip of tabs over
// the open one, and the sizes a field takes in the room the pane has.
import type {
	BoxProps,
	ButtonProps,
	ElementConstructor,
	PluginState,
	RenderChildren,
	SelectProps,
	TextProps,
} from "claude-code";
import type { $ } from "../chat.ts";
import type { shapes } from "../shapes.ts";

export type Tab = PluginState["agent-communication"]["tab"];
/** Where the host keeps the tab the pane shows: a press writes it, and the pane that read it is drawn again. */
export const TAB = { plugin: "agent-communication", key: "tab" } as const;

/** What Enter does in a draft's field. */
export const SAVE = "save";

/** The columns the terminal keeps beside a field in focus for what Enter does. */
export const hintColumns = (submitLabel: string): number =>
	submitLabel.length + 4;

/** Rows that show a draft whole where they can, wrapped by words, and one more to write on. */
export function rowsFor(text: string, columns: number): number {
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

/** The elements the layout is built from, as `$.ui.resolve` hands them out on every surface. */
type Elements = {
	Box: ElementConstructor<BoxProps>;
	Text: ElementConstructor<TextProps>;
	Button: ElementConstructor<ButtonProps>;
	Select: ElementConstructor<SelectProps>;
};

/** A tab of the strip: its address, the words on it, whether it is the one shown. */
export type StripTab = {
	key: string;
	label: string;
	isOpen: boolean;
	onPress: () => unknown;
};

/** An option of a `choice`: a short name in the select, and what it means said under it. */
export type ChoiceOption = { value: string; label: string; hint: string };

/** Cells between two tabs of the strip. */
const TAB_GAP = 1;

/**
 * The tabs cut into rows that fit `columns`, in order and by their words
 * alone: which one is open never moves a break. One row when the width is
 * not known.
 */
export function tabRows<T extends { label: string }>(
	all: readonly T[],
	columns: number | undefined,
): T[][] {
	const rows: T[][] = [];
	let used = 0;
	for (const tab of all) {
		const width = [...tab.label].length;
		const last = rows.at(-1);
		if (last && (columns === undefined || used + TAB_GAP + width <= columns)) {
			last.push(tab);
			used += TAB_GAP + width;
		} else {
			rows.push([tab]);
			used = width;
		}
	}
	return rows;
}

/**
 * The shapes that keep a narrow pane in order (about 370 px on the desktop,
 * 39 cells docked on the terminal): a strip of tabs that does not move with
 * the selection, a control that stays beside what it acts on, badges that
 * wrap whole, and a select whose words are never cut.
 */
export function layout(
	{ Box, Text, Button, Select }: Elements,
	isTerminal: boolean,
	columns: number | undefined,
) {
	const dim = (text: string) =>
		Text({ dimColor: true, size: "footnote", children: [text] });
	return {
		/**
		 * The pane's tabs. Every one is a bare label of the same chrome, so the
		 * open one is no wider than the others: it is underlined, and bold on the
		 * terminal, whose focus is an inverted name; the others are dim. Rows are cut by the
		 * labels' widths in `columns`, then each may still wrap where a surface
		 * draws wider than its cells.
		 */
		tabStrip: (all: StripTab[]) =>
			Box({
				flexDirection: "column",
				children: tabRows(all, columns).map((row) =>
					Box({
						flexDirection: "row",
						flexWrap: "wrap",
						columnGap: TAB_GAP,
						children: row.map(({ key, label, isOpen, onPress }) =>
							isOpen
								? Button({
										key,
										label,
										plain: true,
										onPress,
										children: [
											Text({
												underline: true,
												...(isTerminal ? { bold: true } : {}),
												children: [label],
											}),
										],
									})
								: Button({ key, label, plain: true, dimColor: true, onPress }),
						),
					}),
				),
			}),
		/**
		 * What a control acts on, then the control, on one row: the words take
		 * what is left and wrap there, the controls keep their width.
		 */
		beside: (subject: RenderChildren, ...controls: RenderChildren[]) =>
			Box({
				flexDirection: "row",
				flexWrap: "nowrap",
				alignItems: "flex-start",
				columnGap: 2,
				children: [
					Box({ flexGrow: 1, flexShrink: 1, minWidth: 0, children: [subject] }),
					// None to show: the words keep the whole row.
					controls.some(Boolean) &&
						Box({
							flexDirection: "row",
							flexShrink: 0,
							alignItems: "center",
							columnGap: 2,
							children: controls,
						}),
				],
			}),
		/** Pills on a row; one that does not fit goes whole to the next. */
		badges: (...pills: RenderChildren[]) =>
			Box({
				flexDirection: "row",
				flexWrap: "wrap",
				alignItems: "center",
				columnGap: 1,
				rowGap: "xs",
				children: pills,
			}),
		/**
		 * A select of short names after the controls that go with it, and the
		 * chosen option said in full under them, where it can wrap: a select's
		 * option is one line, cut where the pane ends.
		 */
		choice: (
			one: {
				key: string;
				value: string;
				options: readonly ChoiceOption[];
				onSelect: (value: string) => unknown;
			},
			...before: RenderChildren[]
		) => {
			const chosen = one.options.find((option) => option.value === one.value);
			return Box({
				flexDirection: "column",
				gap: "xs",
				children: [
					Box({
						flexDirection: "row",
						flexWrap: "wrap",
						alignItems: "center",
						columnGap: 2,
						children: [
							...before,
							Select({
								key: one.key,
								value: one.value,
								options: one.options.map(({ value, label }) => ({
									value,
									label,
								})),
								onSelect: (value) => void one.onSelect(value),
							}),
						],
					}),
					chosen && dim(chosen.hint),
				],
			});
		},
	};
}

/** One tab: its name, the count beside it, its cards and what it says when it holds none. */
export type TabBody = {
	id: Tab;
	name: string;
	count?: number;
	cards: RenderChildren[];
	empty?: string;
};

/**
 * The strip of tabs, then the open tab's cards. A count beside a name is of
 * what is pending, not of what merely exists. The cards are the part that
 * scrolls: on the terminal the strip stays on top and the engine counts the
 * rows cut above and below (`overflowY`); other surfaces scroll it all.
 */
export async function strip(
	$: $,
	kit: Pick<ReturnType<typeof shapes>, "Box" | "tabStrip" | "line">,
	all: TabBody[],
): Promise<RenderChildren[]> {
	const { Box, tabStrip, line } = kit;
	/** A tab's cards, or what it says when it holds none. */
	const orSay = (one: TabBody) =>
		one.cards.length > 0 || one.empty === undefined
			? one.cards
			: [line(one.empty)];
	const open = (await $.state.get(TAB)).value ?? "inbox";
	const shown = all.find((one) => one.id === open);
	return [
		tabStrip(
			all.map(({ id, name, count: n }) => ({
				key: `tab-${id}`,
				label: n ? `${name} ${n}` : name,
				isOpen: id === open,
				onPress: () => $.state.set(TAB, id),
			})),
		),
		Box({
			flexDirection: "column",
			gap: "md",
			overflowY: "scroll",
			children: shown ? orSay(shown) : [],
		}),
	];
}
