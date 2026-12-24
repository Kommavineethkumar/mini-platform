// A figure that a workbook keeps as text reads the same as one that it can add up, so typing it again would change nothing. A text
// marked here says that the cell is to become a number. Only for cells that `FileSheet.asWords` names; the mark is never written
// to a file and never shown. A character no keyboard types and no workbook may hold, so it cannot be a part of someone's words.
import { readNumber } from "./values";

const MARK = "\u0001";
export const asNumber = (figure: string): string => MARK + figure;
/** The number a marked text asks for, or null for a text without the mark or without a number. */
export const askedNumber = (typed: string): number | null => (typed.startsWith(MARK) ? readNumber(typed.slice(1))?.n ?? null : null);
