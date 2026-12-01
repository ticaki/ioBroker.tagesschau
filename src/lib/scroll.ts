/**
 * Rotate a list so that it begins with the entry at the given position.
 *
 * @param list the complete list
 * @param position wanted first entry, may be negative or beyond the end
 * @param max maximum number of entries
 * @returns the visible entries and the normalized position
 */
export function scrollTo<T>(list: T[], position: number, max: number): { items: T[]; position: number } {
    if (list.length === 0) {
        return { items: [], position: 0 };
    }
    const rounded = Math.round(position) % list.length;
    const first = rounded < 0 ? list.length + rounded : rounded;
    return { items: list.slice(first).concat(list.slice(0, first)).slice(0, max), position: first };
}
