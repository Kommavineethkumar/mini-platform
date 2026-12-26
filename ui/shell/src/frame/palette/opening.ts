// The command bar with nothing typed, laid out as the person has it (state/openingView.ts): "Pick up again" with the last things
// and apps that were open, what is still to come today, and what is usually run now. Pure.
import type { Thing } from "../../state/dayGlance";
import type { Opened } from "../../state/openedLately";
import { sectionsShown, type OpeningLayout, type SectionId } from "../../state/openingView";
import type { PaletteItem } from "../../state/rank";
import { OWN_GROUP_KEY, type PaletteGroup } from "./bar";
import { ANSWERS_GROUP_KEY } from "./barAnswers";
import { UNDO_GROUP_KEY } from "./barUndo";
import { thingRow } from "./glance";
import { KEPT_GROUP_KEY } from "./keptRows";
import { PICK_UP_GROUP_KEY } from "./pickUp";
import { NEXT_GROUP_KEY } from "./reminders";

export const LATER_GROUP_KEY = "launcher:later", USUAL_GROUP_KEY = "launcher:usual";
const KEY: Record<SectionId, string> = { next: NEXT_GROUP_KEY, own: OWN_GROUP_KEY, again: PICK_UP_GROUP_KEY, later: LATER_GROUP_KEY, kept: KEPT_GROUP_KEY, usual: USUAL_GROUP_KEY };
/** Which part a group is, or null for one that is not arranged. */
export const sectionOf = (g: Pick<PaletteGroup, "key"> | undefined): SectionId | null => (Object.keys(KEY) as SectionId[]).find((s) => KEY[s] === g?.key) ?? null;

export const LATER_MAX = 3, USUAL_MAX = 4, AGAIN_MAX = 5;
/** What is still to come today, without the one that "Next" already says. An event that takes the whole day begins at no time. */
export const laterRows = (things: readonly Thing[], shown: string | undefined, now: number): PaletteItem[] =>
  things.filter((t) => t.kind === "event" && !t.over && t.at !== null && t.at > now && t.hit?.id !== shown && new Date(t.at).toDateString() === new Date(now).toDateString()).slice(0, LATER_MAX).map((t) => ({ ...thingRow(t, now, false), id: `later:${t.appId}:${t.ref}:${t.at}` }));

interface Row { appId: string; id: string; kind: string; title: string; subtitle?: string; url?: string; private?: boolean; openedAt?: number; lastActiveAt?: number; state?: { active?: boolean; agent?: boolean } }
/** Rows of the sidebar that are a thing the command bar can open by its id: notes, tabs and chats. Not the one that is in front, and none that is private. */
export function lastOpen(rows: readonly Row[], kinds: Readonly<Record<string, "note" | "tab" | "chat">>, ws: string): Opened[] {
  return rows.flatMap((r) => {
    const kind = kinds[r.appId], at = r.lastActiveAt ?? r.openedAt;
    if (!kind || !at || !r.title || r.private || r.state?.active || r.state?.agent || (kind === "tab" && (r.kind !== "tab" || !r.url)) || (kind === "chat" && r.kind !== "chat")) return [];
    return [{ ws, id: `${kind}:${r.appId}:${r.id}`, kind, title: r.title, appId: r.appId, ref: r.id, ...(r.url ? { url: r.url } : {}), at, n: 1 }];
  }).sort((a, b) => b.at - a.at);
}

/** For each part that can come late, the row that was selected as it came. */
export interface Late { again: string | null; next: string | null; later: string | null }
const group = (id: SectionId, title: string, items: PaletteItem[]): PaletteGroup => ({ kind: items[0].kind, key: KEY[id], title, items });
/**
 * The groups with the person's parts in their order. What the bar was opened for (an undo, a selection, "Suggested") stays before
 * them and the long lists after them. `late`: the row that was selected when a part's answer came after the bar was drawn. That part stands under it when its own place
 * would be above, so the row that is selected never moves from under Return.
 */
export function arrange(groups: readonly PaletteGroup[], layout: OpeningLayout, { later, usual, late }: { later: PaletteItem[]; usual: PaletteItem[]; late: Late }): PaletteGroup[] {
  const parts = new Map<SectionId, PaletteGroup>(), order = layout.on ? sectionsShown(layout) : (["next", "own"] as SectionId[]);
  // What the app in front answered lately, and its undo, stay under its commands.
  const own = groups.findIndex((g) => g.key === OWN_GROUP_KEY), under: PaletteGroup[] = [];
  if (own >= 0 && order.includes("own")) for (let i = own + 1; groups[i]?.key === ANSWERS_GROUP_KEY || groups[i]?.key === UNDO_GROUP_KEY; i++) under.push(groups[i]);
  for (const g of groups) { const s = sectionOf(g); if (s) parts.set(s, g); }
  if (later.length) parts.set("later", group("later", "Later today", later));
  if (usual.length) parts.set("usual", group("usual", "Usual around now", usual));
  const mine = order.flatMap((s) => { const g = parts.get(s); return g ? (s === "own" ? [g, ...under] : [g]) : []; });
  const others = groups.filter((g) => !sectionOf(g) && !under.includes(g)), first = others.findIndex((g) => !g.key || g.key === `${OWN_GROUP_KEY}:more`), at = first < 0 ? others.length : first;
  const out = [...others.slice(0, at), ...mine, ...others.slice(at)];
  for (const s of ["again", "later", "next"] as const) {
    const after = late[s], from = out.findIndex((g) => g.key === KEY[s]), to = after === null ? -1 : out.findIndex((g) => g.items.some((i) => i.id === after));
    if (from >= 0 && from < to) { const [g] = out.splice(from, 1); out.splice(to, 0, g); }
  }
  // One thing stands once, in the first place that has it.
  const seen = new Set<string>();
  return out.map((g) => ({ ...g, items: g.items.filter((i) => !seen.has(i.id) && seen.add(i.id)) })).filter((g) => g.items.length);
}
