// TEMP until the shared one is on main.
import type { Sheet } from "@mini/tables";
import { codeOf } from "@mini/tables/ask";
export const huesOf = (sheet: Sheet, col: number): ((value: string) => number | null) => (value) => { const c = value.trim() ? codeOf(sheet, col, value) : -1; return c < 1 ? null : (c - 1) % 8; };
