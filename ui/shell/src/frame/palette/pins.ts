// "The bar knows the pane" (Labs: labs.bar), flow SRC-15: a command the person pins leads the bar. Pins are kept on this
// device only (`mini.palette.pins`, palette item ids in the order they were pinned), like the usage counts they sit beside.
// Nothing here carries a title or any content.
import { signal } from "@preact/signals";
import { tokenScore, type PaletteItem } from "../../state/rank";

export const PINS_KEY = "mini.palette.pins";
/** The most pins kept; pinning one more drops the oldest. */
export const PIN_CAP = 9;
/** The section the pinned rows lead under. */
export const PINNED_GROUP_KEY = "bar:pinned";
/** A pinned row leads a typed query only when every word matches at least this well (inside a word, the "includes" tier),
 *  so a loose subsequence match never takes Return away from what the person typed. */
export const PIN_MATCH_MIN = 45;

/** Rows that are the same thing every time they are listed: commands, pages, apps, views and actions. */
const PINNABLE = ["action:", "app:", "view:", "command:", "page:"];
export const isPinnable = (item: PaletteItem | undefined): boolean => !!item && PINNABLE.some((p) => item.id.startsWith(p));

function read(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(PINS_KEY) ?? "[]") as unknown;
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string" && PINNABLE.some((p) => x.startsWith(p))).slice(0, PIN_CAP) : [];
  } catch { return []; }
}

/** The pinned palette item ids, oldest pin first. */
export const palettePins = signal<string[]>(typeof localStorage === "undefined" ? [] : read());

/** Read the pins again from the device (another window may have changed them). */
export function reloadPalettePins(): void { palettePins.value = read(); }

/** Pin or unpin `id`. Returns whether it is pinned now. */
export function togglePalettePin(id: string): boolean {
  const cur = palettePins.peek();
  const on = !cur.includes(id);
  const next = on ? [...cur, id].slice(-PIN_CAP) : cur.filter((x) => x !== id);
  palettePins.value = next;
  try { localStorage.setItem(PINS_KEY, JSON.stringify(next)); } catch { /* private mode: kept for this session */ }
  return on;
}

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");

/** Does every word of `query` match the row's title or keywords at least at `PIN_MATCH_MIN`. */
export function strongMatch(item: PaletteItem, query: string): boolean {
  const tokens = norm(query).split(/\s+/).filter(Boolean);
  if (!tokens.length) return true;
  return tokens.every((tk) => Math.max(tokenScore(tk, item.title), ...(item.keywords ?? []).map((k) => tokenScore(tk, k))) >= PIN_MATCH_MIN);
}

/**
 * The pinned rows that lead the bar, in pin order: every pinned row that is listed with nothing typed, and while typing only
 * those that match every word well (`strongMatch`). Rows that are not in `pool` (an app that has gone, a command that is not
 * available now) are skipped, and their pin is kept for when they come back.
 */
export function pinnedLead(pool: readonly PaletteItem[], pins: readonly string[], query: string): PaletteItem[] {
  if (!pins.length) return [];
  const byId = new Map(pool.map((i) => [i.id, i]));
  const out: PaletteItem[] = [];
  for (const id of pins) {
    const it = byId.get(id);
    if (it && strongMatch(it, query)) out.push(it);
  }
  return out;
}

/** "Used 3 times on this device", from the host's counters; nothing when it was never counted. */
export function usedLine(count: number | undefined): string | null {
  if (!count || count < 1) return null;
  return count === 1 ? "Used once on this device" : `Used ${count} times on this device`;
}
