// The six colours a tab group can have, by the plain names a person (or Chat) uses. The hex values are `GROUP_COLORS`: the
// colours the Browser already gives new groups, in the same order. Pure.
import { GROUP_COLORS } from "./types";

/** `GROUP_COLORS[i]` is called `GROUP_COLOR_NAMES[i]`. */
export const GROUP_COLOR_NAMES = ["blue", "green", "pink", "purple", "orange", "sky"] as const;

/**
 * A group colour from what was typed or sent: one of the six names in any letter case, or `#rrggbb`. Anything else is null,
 * so a caller can say the colour was not understood instead of guessing.
 */
export function colorFromInput(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim();
  if (/^#[0-9a-f]{6}$/i.test(v)) return v;
  const i = GROUP_COLOR_NAMES.indexOf(v.toLowerCase() as (typeof GROUP_COLOR_NAMES)[number]);
  return i >= 0 ? GROUP_COLORS[i] ?? null : null;
}

/** The name of a stored colour when it is one of the six (any letter case), else null. */
export function colorName(hex: string): string | null {
  const i = GROUP_COLORS.findIndex((c) => c.toLowerCase() === hex.toLowerCase());
  return i >= 0 ? GROUP_COLOR_NAMES[i] ?? null : null;
}
