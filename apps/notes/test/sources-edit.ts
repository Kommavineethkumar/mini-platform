import type { Edit } from "../src/insert/rules";
/** A text with an edit made, as a text box would. */
export const applyTo = (text: string, e: Edit | null): string => (e ? text.slice(0, e.from) + e.insert + text.slice(e.to) : text);
