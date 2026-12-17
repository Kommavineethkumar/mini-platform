// "Theme strength: Low / Medium / High" in the palette: the same choice as the Strength group on the Themes page
// (state/packStrength.ts). Spread into frame/commands.ts. Always listed; the one already chosen says so instead of hiding.
import { PACK_STRENGTHS, packStrength, setPackStrength, type PackStrength } from "../state/packStrength";
import { paletteOpen } from "../state/store";

const LABEL: Record<PackStrength, string> = { low: "Low", medium: "Medium", high: "High" };
const SUB: Record<PackStrength, string> = {
  low: "Softer colour in the theme's surfaces; the lettering and accent stay the same",
  medium: "The theme as its maker drew it",
  high: "Bolder colour in the theme's surfaces; the lettering and accent stay the same",
};

export const themeStrengthCommand = (s: PackStrength) => `theme.strength.${s}`;

export const THEME_STRENGTH_COMMANDS: Record<string, () => void> = Object.fromEntries(
  PACK_STRENGTHS.map((s) => [themeStrengthCommand(s), () => { paletteOpen.value = false; setPackStrength(s); }]),
);

export const THEME_STRENGTH_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean }[] = PACK_STRENGTHS.map((s) => ({
  name: themeStrengthCommand(s),
  get title() { return `Theme strength: ${LABEL[s]}`; },
  get sub() { return packStrength.value === s ? `In use now. ${SUB[s]}` : SUB[s]; },
  keywords: ["theme", "strength", "intensity", "tint", "colour", "color", "bold", "soft", "subtle", "low", "medium", "high", "appearance"],
  icon: "wand",
  available: () => true,
}));
