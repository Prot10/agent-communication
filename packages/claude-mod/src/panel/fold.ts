// A card's words in the pane cut to a few rows, with a press that shows them
// whole: a narrow pane (39 cells docked on the terminal, about 370 px on the
// desktop, a third of the window inline) then shows several cards at once.
// A draft is never cut: what is sent is what its card shows.

/** The rows a message's words take in the pane before More. */
export const FOLD_ROWS = 4;

/** The messages the person opened whole, by number. */
export const unfolded = new Set<number>();

/**
 * The rows `text` takes wrapped by words in `columns` cells. An estimate on
 * the desktop, where the body's face is narrower than the cells counted.
 */
export function wrappedRows(text: string, columns: number): number {
	let rows = 0;
	for (const line of text.split("\n")) {
		let used = 0;
		rows += 1;
		for (const word of line.split(" ")) {
			const width = [...word].length;
			if (used > 0 && used + 1 + width > columns) {
				rows += 1;
				used = 0;
			}
			used += (used > 0 ? 1 : 0) + width;
			while (used > columns) {
				rows += 1;
				used -= columns;
			}
		}
	}
	return rows;
}
