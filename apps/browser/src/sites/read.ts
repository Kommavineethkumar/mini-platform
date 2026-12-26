// Reading a page from this computer, for the two links that are about the page being built (./live, ./looks): which tabs may be read,
// what the script in the page answers, its pictures, and the ring on it.
import { onThisComputer } from "../core/onThisComputer";
import type { Tab } from "../core/types";
import { evalIn, pages } from "../pages";
import { asData, bodyOf } from "../partcode/page/raw";
import realSource from "../partcode/page/real.js?raw";
import { tabs } from "../state";
import type { Overlay } from "./core";
import ringSource from "./page/ring.js?raw";
import siteSource from "./page/site.js?raw";
import { placeOf, type Seen, seenIn, shoot, type Shot } from "./shots";

/** What a page needs to draw new code, and how far apart the two pictures are that tell what moves by itself. */
export const DRAW_MS = 350, MOVES_MS = 250;
/** Longer pages are looked at only where they are in sight: a picture of all of it would take too long. In its own px. */
const LONG = 7000;

export interface Look { born: number; hot: number; live: boolean; ready: boolean; moved: number; uses: boolean; overlay: Overlay | null; blank: boolean; high: number }

const REAL = bodyOf(realSource), SCRIPT = bodyOf(siteSource);
export const siteScript = (ask: Record<string, unknown>): string => `${SCRIPT}(${asData(ask)}, ${ask.do === "find" ? REAL : "null"})`;

export const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
export const str = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");
/** What the script answered, checked: a page can patch anything it uses. */
function lookOf(v: unknown): Look | null {
  const o = v as Record<string, unknown> | null, over = o?.overlay as Record<string, unknown> | null | undefined;
  if (!o || typeof o !== "object" || !num(o.born)) return null;
  const words = str(over?.words, 1000);
  return { born: num(o.born), hot: num(o.hot), live: o.live === true, ready: o.ready === true, moved: num(o.moved), uses: o.uses === true, overlay: words ? { words, place: str(over?.place, 1000) } : null, blank: o.blank === true, high: num(o.high) };
}
export const lookAt = async (id: string, ask: Record<string, unknown>): Promise<Look | null> => lookOf(await evalIn<unknown>(id, siteScript(ask)).catch(() => null));

/** Open here, from this computer, and the person's own: never a private tab or an agent's. */
const own = (t: Tab): boolean => !t.private && !t.agent && !!pages.value[t.id]?.wvId && onThisComputer(t.url);
/** Those tabs, the one used last first. Follows both signals. */
export const ownPages = (most: number): Tab[] => tabs.value.tabs.filter(own).sort((a, b) => b.lastActive - a.lastActive).slice(0, most);

/** A picture of the page as it is now; none of a page that shows nothing, or its build's own message. */
export async function shotOf(id: string, wvId: string): Promise<Shot | null> {
  const now = await lookAt(id, { do: "look" });
  return now && !now.blank && !now.overlay ? shoot(wvId, now.high > LONG) : null;
}
/** The page beside how it looked: what is otherwise (null: nothing), and the picture to compare with next. Undefined when that cannot be told, or `still` ended. */
export async function beside(id: string, wvId: string, was: Shot, still: () => boolean, sleep: (ms: number) => Promise<void>): Promise<{ now: Shot; seen: Seen | null } | undefined> {
  await sleep(DRAW_MS);
  const one = still() ? await shotOf(id, wvId) : null;
  if (!one) return undefined;
  await sleep(MOVES_MS);
  const two = still() ? await shotOf(id, wvId) : null;
  return still() ? { now: one, seen: seenIn(was, one, two) } : undefined;
}

/** Ring the part on the page, for a moment. `words`: what the button says that leads there when it is not in sight. */
export function ringOn(id: string, seen: Seen, words: string): void {
  const at = placeOf(seen);
  if (at) void evalIn(id, `${bodyOf(ringSource)}(${asData({ ...at, words, color: getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() })})`).catch(() => { /* the page went on */ });
}
