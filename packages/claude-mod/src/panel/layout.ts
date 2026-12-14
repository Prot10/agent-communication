// How the pane is laid out, whatever its tabs hold: the strip of tabs over
// the open one, and the sizes a field takes in the room the pane has.
import type { PluginState, RenderChildren } from "claude-code";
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
 * what is pending, not of what merely exists.
 */
export async function strip(
	$: $,
	kit: Pick<ReturnType<typeof shapes>, "tabs" | "line">,
	all: TabBody[],
): Promise<RenderChildren[]> {
	const { tabs, line } = kit;
	/** A tab's cards, or what it says when it holds none. */
	const orSay = (one: TabBody) =>
		one.cards.length > 0 || one.empty === undefined
			? one.cards
			: [line(one.empty)];
	const open = (await $.state.get(TAB)).value ?? "inbox";
	const shown = all.find((one) => one.id === open);
	return [
		tabs(
			all.map(({ id, name, count: n }) => ({
				key: `tab-${id}`,
				label: n ? `${name} ${n}` : name,
				isOpen: id === open,
				onPress: () => $.state.set(TAB, id),
			})),
		),
		...(shown ? orSay(shown) : []),
	];
}
