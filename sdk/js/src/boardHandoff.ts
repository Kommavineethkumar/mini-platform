// "Put on a board" from the apps people read and write in (docs/design/cross-app-flow.md, "Put on a board from research apps").
// The Browser, the Reader, Notes and the Agent each say what the groups and notes are; this builds the one hand-off Canvas
// reads (apps/canvas/src/handoff.ts `readBoardArrival`), inside its limits, and says how many notes did not fit:
//
//   const put = boardHandoff({ from: "reader", title, groups: [{ title: chapter, items: [{ text, from }] }] });
//   if (put) { const sent = await putOnBoard(mini, put); if (!sent.ok) say(sent.message); else if (put.left) say(boardLeftOut(put.left)); }
//
// Everything but `putOnBoard` is pure. A private tab is never in `groups`: the app leaves it out before it calls this.
import { parseSource, type SourceRef } from "./source";

/** The most Canvas takes at once: groups, notes in a group, notes in all, and characters. */
export const BOARD_PUT_LIMITS = { title: 120, about: 600, groups: 8, groupTitle: 80, items: 40, item: 600, total: 150 } as const;

export type BoardSender = "browser" | "reader" | "notes" | "agent";
/** One sticky note: its words, and where they came from when that can be opened again. */
export interface BoardNote { text: string; from?: SourceRef | null }
export interface BoardGroup { title: string; items: readonly BoardNote[] }
export interface BoardPutInput { from: BoardSender; title: string; about?: string; groups: readonly BoardGroup[] }

export interface BoardHandoff {
  v: 1; id: string; at: number; from: BoardSender; title: string; about?: string;
  groups: { title: string; items: { text: string; from?: SourceRef }[] }[];
}
export interface BoardPut {
  /** The view params for Canvas. */
  params: { handoff: BoardHandoff };
  /** How many notes go, and how many did not fit. */
  count: number;
  left: number;
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what is being taken out
const oneLine = (s: string): string => s.replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ").trim();
const tidy = (s: string): string => s.replace(/\r\n?/g, "\n").replace(/[^\S\n]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

/** Words cut to `max` characters with "…", at a word when one is near, and never through an emoji. */
export function cutWords(s: string, max: number): string {
  if (s.length <= max) return s;
  let cut = s.slice(0, max - 1);
  const space = Math.max(cut.lastIndexOf(" "), cut.lastIndexOf("\n"));
  if (space > max * 0.7) cut = cut.slice(0, space);
  return `${cut.replace(/[\ud800-\udbff]$/, "").trimEnd()}…`;
}

/** A passage as a sticky says it, in quotation marks, with the person's own words before or after it kept whole. */
export function boardQuote(quote: string, own: { before?: string; after?: string } = {}): string {
  const max = BOARD_PUT_LIMITS.item, before = tidy(own.before ?? ""), after = tidy(own.after ?? "");
  const words = tidy(quote), said = before.length + after.length + (before ? 2 : 0) + (after ? 2 : 0);
  // Own words of almost a whole sticky leave no room for a quote worth reading; its source still opens it.
  const room = max - said - 2, passage = room >= 24 || room >= words.length ? `“${cutWords(words, room)}”` : "";
  return cutWords([before, words ? passage : "", after].filter(Boolean).join("\n\n"), max);
}

/** A new hand-off id: random letters and digits, new for every press. */
export function boardPutId(random: () => number = Math.random): string {
  let out = "";
  for (let i = 0; i < 16; i++) out += Math.floor(random() * 36).toString(36);
  return out;
}

type Clean = { title: string; items: { text: string; from?: SourceRef }[] };

/** At most eight groups: a long one goes on in the next when there is room for it; past eight, the last group holds the rest. */
function fitGroups(groups: Clean[]): Clean[] {
  const { groups: most, items } = BOARD_PUT_LIMITS;
  const split = groups.flatMap((g) => {
    const out: Clean[] = [];
    for (let i = 0; i < g.items.length; i += items) out.push({ title: out.length ? `${cutWords(g.title, 72)} (${out.length + 1})` : g.title, items: g.items.slice(i, i + items) });
    return out;
  });
  if (split.length <= most) return split;
  if (groups.length <= most) return groups;
  return [...groups.slice(0, most - 1), { title: "Everything else", items: groups.slice(most - 1).flatMap((g) => g.items) }];
}

/** How many notes each group keeps: shared out one at a time, so a long first group does not push out the last. */
function shares(groups: readonly Clean[]): number[] {
  const want = groups.map((g) => Math.min(g.items.length, BOARD_PUT_LIMITS.items)), got = want.map(() => 0);
  for (let room: number = BOARD_PUT_LIMITS.total; room > 0; ) {
    const before = room;
    want.forEach((n, i) => { if (room > 0 && (got[i] ?? 0) < n) { got[i] = (got[i] ?? 0) + 1; room--; } });
    if (room === before) break;
  }
  return got;
}

/** "3 more did not fit on the board." */
export const boardLeftOut = (left: number): string => `${left} more did not fit on the board.`;

/**
 * The hand-off for these groups, or null when none of them has a word in it. Empty notes and empty groups go, a source that
 * does not read is no source, everything is cut to what Canvas takes, and the line under the title says when some did not fit.
 */
export function boardHandoff(input: BoardPutInput, now: { id?: string; at?: number } = {}): BoardPut | null {
  const L = BOARD_PUT_LIMITS;
  const clean = input.groups.map((g) => ({
    title: cutWords(oneLine(g.title), L.groupTitle) || "Notes",
    items: g.items.flatMap((i) => {
      const text = cutWords(tidy(i.text), L.item), from = parseSource(i.from);
      return text ? [{ text, ...(from ? { from } : {}) }] : [];
    }),
  })).filter((g) => g.items.length > 0);
  const all = clean.reduce((n, g) => n + g.items.length, 0);
  if (!all) return null;
  const fit = fitGroups(clean), keep = shares(fit);
  const groups = fit.map((g, i) => ({ title: g.title, items: g.items.slice(0, keep[i]) }));
  const count = groups.reduce((n, g) => n + g.items.length, 0), left = all - count;
  const more = left ? boardLeftOut(left) : "";
  const about = [cutWords(tidy(input.about ?? ""), L.about - more.length - 1), more].filter(Boolean).join("\n");
  return {
    params: { handoff: { v: 1, id: now.id ?? boardPutId(), at: now.at ?? Date.now(), from: input.from, title: cutWords(oneLine(input.title), L.title) || "Notes", ...(about ? { about } : {}), groups } },
    count, left,
  };
}

// ---------------------------------------------------------------- opening Canvas

const CANVAS = "dev.mini.canvas";
/** The little this needs of `mini`, so a test can stand in for the shell. */
export interface BoardHost {
  request(method: string, path: string): Promise<unknown>;
  ui: { openView(o: { app: string; view: string; slot?: "pane"; params?: unknown }): void };
}
export type BoardSent = { ok: true } | { ok: false; message: string };
export const NO_CANVAS = "Canvas is not installed here. Install it from the Library, then try again.";
export const CANVAS_OFF = "Canvas is turned off. Turn it on in the Library, then try again.";

/**
 * Open Canvas with what `boardHandoff` built. The shell does not say whether an open worked, so the installed apps are asked
 * first and a missing or switched-off Canvas is said in words. When the list cannot be read, Canvas is opened anyway.
 */
export async function putOnBoard(host: BoardHost, put: BoardPut): Promise<BoardSent> {
  try {
    const apps = await host.request("GET", "/api/v1/apps?context=current").catch(() => null);
    if (Array.isArray(apps)) {
      const canvas = apps.find((a: { id?: unknown } | null) => a?.id === CANVAS) as { enabled?: unknown } | undefined;
      if (!canvas) return { ok: false, message: NO_CANVAS };
      if (canvas.enabled === false) return { ok: false, message: CANVAS_OFF };
    }
    host.ui.openView({ app: CANVAS, view: "main", slot: "pane", params: put.params });
    return { ok: true };
  } catch {
    return { ok: false, message: "Canvas could not be opened. Try again." };
  }
}
