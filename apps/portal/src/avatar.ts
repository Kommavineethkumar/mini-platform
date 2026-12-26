// Avatar colours for the portal: the kit's own palette, so a person is the same colour in the People list, a workspace,
// their sheet and the rest of Mini. Every fill clears 4.5:1 with white initials (unit-tested).
import { AVATAR_COLORS } from "@mini/kit";

export interface AvatarLook { bg: string; fg: string }

const LIGHT_INK = "#ffffff";

export const AVATAR_LOOKS: readonly AvatarLook[] = AVATAR_COLORS.map((bg) => ({ bg, fg: LIGHT_INK }));

/** WCAG relative luminance of a #rrggbb colour. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two #rrggbb colours. */
export function contrastRatio(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** The colours for a name. The same sum of character codes the kit uses, so a person keeps their hue. */
export function avatarLook(name: string): AvatarLook {
  const sum = [...name].reduce((a, ch) => a + ch.charCodeAt(0), 0);
  return AVATAR_LOOKS[sum % AVATAR_LOOKS.length] as AvatarLook;
}

/** One or two capital letters from a name or an address. */
export function initialsOf(name: string): string {
  return name.split(/\s+|@/).filter(Boolean).slice(0, 2).map((p) => (p[0] as string).toUpperCase()).join("") || "?";
}
