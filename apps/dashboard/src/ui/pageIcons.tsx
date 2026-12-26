// The pictures a dashboard can have. The names are what is stored; one that is not here (a newer Mini's) is drawn as the usual one.
import { KindTile } from "@mini/kit";
import { bookOpenGlyph, coffeeGlyph, dumbbellGlyph, filmGlyph, gamepadGlyph, giftGlyph, graduationGlyph, heartGlyph, houseGlyph, laptopOutlineGlyph, leafGlyph, musicNoteGlyph, pawGlyph, planeGlyph, utensilsGlyph, walletGlyph } from "@mini/kit/src/parts/homeGlyphs";
import type { Page } from "../core/pages";

export interface PageIcon { id: string; label: string; icon?: string; glyph?: string }
export const PAGE_ICONS: PageIcon[] = [
  { id: "grid", label: "Tiles", icon: "grid" }, { id: "laptop", label: "Work", glyph: laptopOutlineGlyph }, { id: "house", label: "Home", glyph: houseGlyph }, { id: "wallet", label: "Money", glyph: walletGlyph },
  { id: "graduation", label: "Study", glyph: graduationGlyph }, { id: "book", label: "Reading", glyph: bookOpenGlyph }, { id: "heart", label: "Health", glyph: heartGlyph }, { id: "dumbbell", label: "Sport", glyph: dumbbellGlyph },
  { id: "users", label: "People", icon: "users" }, { id: "cal", label: "Calendar", icon: "cal" }, { id: "chart", label: "Numbers", icon: "chart" }, { id: "star", label: "Star", icon: "star" },
  { id: "utensils", label: "Food", glyph: utensilsGlyph }, { id: "coffee", label: "Break", glyph: coffeeGlyph }, { id: "plane", label: "Travel", glyph: planeGlyph }, { id: "leaf", label: "Garden", glyph: leafGlyph },
  { id: "paw", label: "Pets", glyph: pawGlyph }, { id: "music", label: "Music", glyph: musicNoteGlyph }, { id: "film", label: "Films", glyph: filmGlyph }, { id: "gamepad", label: "Games", glyph: gamepadGlyph },
  { id: "gift", label: "Gifts", glyph: giftGlyph }, { id: "flag", label: "Goal", icon: "flag" }, { id: "agent", label: "Agent", icon: "agent" }, { id: "sun", label: "Day", icon: "sun" },
];

/** The small coloured picture of a dashboard. What it says stands beside it in words. */
export function PageTile({ page, size }: { page: Pick<Page, "icon" | "tone">; size?: "lg" }) {
  const known = PAGE_ICONS.find((i) => i.id === page.icon) ?? PAGE_ICONS[0];
  return <KindTile icon={known.icon as never} glyph={known.glyph} tone={page.tone} size={size} />;
}
