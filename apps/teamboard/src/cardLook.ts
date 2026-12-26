// How the cards of a board look: how much each takes up, which details are on it, and what gives it a colour. The person's own
// for each board, kept with the view and the rows (table.ts), and part of a saved view (savedViews.ts). Pure: DisplayMenu.tsx sets it,
// cardColor.ts has the colours.

export type CardSize = "compact" | "normal" | "detailed";
export const CARD_SIZES: readonly { value: CardSize; label: string }[] = [{ value: "compact", label: "Compact" }, { value: "normal", label: "Normal" }, { value: "detailed", label: "Detailed" }];
export type CardPart = "labels" | "fields" | "notes" | "steps" | "milestone" | "person" | "due" | "counts" | "cover";
/** What can be left off a card. The words of a task's notes only stand on a detailed one, and its milestone not on a compact one. What needs attention always shows: blocked, high risk, a decision. */
export const CARD_PARTS: readonly { id: CardPart; label: string; sizes?: readonly CardSize[] }[] = [
  { id: "person", label: "Person" }, { id: "due", label: "Due date" }, { id: "labels", label: "Labels" }, { id: "fields", label: "Fields" },
  { id: "milestone", label: "Milestone", sizes: ["normal", "detailed"] }, { id: "steps", label: "Steps" }, { id: "notes", label: "Notes", sizes: ["detailed"] }, { id: "counts", label: "Comments and links" }, { id: "cover", label: "Cover" },
];
export const partsFor = (size: CardSize) => CARD_PARTS.filter((p) => !p.sizes || p.sizes.includes(size));

/** `color` is what colours a card, by the same ids the rows go by; "" is nothing. */
export interface CardLook { size: CardSize; hide: readonly CardPart[]; color: string }
export const PLAIN_LOOK: CardLook = { size: "normal", hide: [], color: "" };
export const isPlainLook = (l: CardLook): boolean => l.size === "normal" && !l.hide.length && !l.color;
const COLOR_MAX = 200;
const inOrder = (hide: readonly CardPart[]): CardPart[] => CARD_PARTS.flatMap((p) => (hide.includes(p.id) ? [p.id] : []));
/** The same text for two looks that are the same. */
export const lookKey = (l: CardLook): string => (isPlainLook(l) ? "" : JSON.stringify([l.size, inOrder(l.hide), l.color]));
export const togglePart = (l: CardLook, part: CardPart): CardLook => ({ ...l, hide: inOrder(l.hide.includes(part) ? l.hide.filter((p) => p !== part) : [...l.hide, part]) });

/** Whatever was kept, read forgivingly: what is not understood is as it is without it. Undefined: nothing of it is a look. */
export function parseLook(raw: unknown): CardLook | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const o = raw as { size?: unknown; hide?: unknown; color?: unknown };
  const look: CardLook = {
    size: CARD_SIZES.find((s) => s.value === o.size)?.value ?? "normal",
    hide: Array.isArray(o.hide) ? inOrder(o.hide as CardPart[]) : [],
    color: typeof o.color === "string" && o.color.length <= COLOR_MAX ? o.color : "",
  };
  return isPlainLook(look) ? undefined : look;
}

/** "Compact cards · Coloured by Priority · Without steps", or "" for the usual look. */
export function lookWords(l: CardLook, colorName: string | undefined): string {
  const off = CARD_PARTS.filter((p) => l.hide.includes(p.id)).map((p) => p.label.toLowerCase());
  return [l.size === "normal" ? "" : l.size === "compact" ? "Compact cards" : "Detailed cards", l.color && colorName ? `Coloured by ${colorName}` : "", off.length ? `Without ${off.length > 2 ? `${off.length} details` : off.join(" and ")}` : ""].filter(Boolean).join(" · ");
}

/** The start of a task's notes as plain words, for a detailed card: no steps, no marks, no bare addresses. */
export function notesStart(notes: string, most = 180): string {
  const words = notes.slice(0, 2000).replace(/```[\s\S]*?(```|$)/g, " ").split("\n")
    .filter((l) => !/^\s*(?:[-*+]|\d{1,9}[.)])\s+\[[ xX]\]/.test(l))
    .map((l) => l.replace(/^\s*(?:#{1,6}|>|[-*+]|\d{1,9}[.)])\s+/, "").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/(\*\*|__|`|~~)/g, "").trim())
    .filter(Boolean).join(" ").replace(/\s+/g, " ");
  return words.length > most ? `${words.slice(0, most).replace(/\s+\S*$/, "")}…` : words;
}
