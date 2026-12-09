// First look (Labs, off by default; Builder's `labsFirstLook` switch): an app whose manifest has an `intro` introduces itself with a
// short note the first time a person opens each new version of it. This is the pure part: which notes show for the view that is open,
// what was already seen (kept on this device, per app and version), and the defensive clean-up of what the manifest says. The card is
// frame/FirstLook.tsx. The note is display only: plain text, clamped to the host's limits (crates/mini-contract INTRO_*), no links.
import type { IntroBlock } from "@mini/types";

/** The host's limits: notes per intro, characters per field. A manifest past them was refused at install; these only guard. */
export const FIRST_LOOK_LIMITS = { notes: 3, title: 60, body: 200, badge: 12, appName: 40 } as const;
/** Where this device keeps what was seen: `{ [appId]: { version, notes } }`. One version per app, so an update starts afresh. */
export const SEEN_KEY = "mini.firstLook.seen";

export interface SeenEntry { version: string; notes: number[] }
export type SeenMap = Record<string, SeenEntry>;

/** One step of the card. `index` is the note's place in the manifest, which is what "seen" remembers. */
export interface FirstLookStep { index: number; title: string; body: string }
/**
 * What the card shows. `appName` is the installed app's own `name` (plain text, clamped), drawn above the title so the note says
 * whose it is under a frame that draws no pane header (Ruler, Island); empty when the manifest has none. It is the name the app
 * gives itself, not a claim about who published it.
 */
export interface FirstLookShow { appId: string; appName: string; version: string; badge?: string; steps: FirstLookStep[] }

/** The app as the shell's list carries it: id, installed version, and the manifest's `intro` if any. */
export interface IntroApp { id: string; version: string; manifest: { name?: string; intro?: IntroBlock } }

/** Plain one-line text: control characters become spaces, runs of space fold, and at most `max` characters (not UTF-16 units). */
export function clampText(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  const one = v.replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").replace(/\s+/g, " ").trim();
  const cs = [...one];
  return cs.length > max ? `${cs.slice(0, max - 1).join("").trimEnd()}…` : one;
}

/** The intro as it will be drawn: at most three notes with a title and a body, each clamped, and the badge if it has one. */
export function cleanIntro(raw: unknown): { badge?: string; notes: { index: number; title: string; body: string; view?: string }[] } | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as { badge?: unknown; notes?: unknown };
  if (!Array.isArray(r.notes)) return null;
  const notes = r.notes.slice(0, FIRST_LOOK_LIMITS.notes).flatMap((n, index) => {
    const o = (n && typeof n === "object" ? n : {}) as { title?: unknown; body?: unknown; view?: unknown };
    const title = clampText(o.title, FIRST_LOOK_LIMITS.title), body = clampText(o.body, FIRST_LOOK_LIMITS.body);
    if (!title || !body) return [];
    return [{ index, title, body, ...(typeof o.view === "string" && o.view ? { view: o.view } : {}) }];
  });
  if (!notes.length) return null;
  const badge = clampText(r.badge, FIRST_LOOK_LIMITS.badge);
  return { ...(badge ? { badge } : {}), notes };
}

/** The notes already seen of this app's installed version (none when the version changed since). */
export function seenNotes(seen: SeenMap, appId: string, version: string): number[] {
  const e = Object.hasOwn(seen, appId) ? seen[appId] : undefined;
  return e && e.version === version ? e.notes : [];
}

/**
 * What to show over an app's pane while `viewId` is open, or null. Nothing while the lab is off. A note with a `view` shows only on
 * that view; one without shows on any. Notes already seen in this version are skipped, so a view-only note still shows later.
 */
export function introFor(app: IntroApp | undefined, viewId: string, seen: SeenMap, on: boolean): FirstLookShow | null {
  if (!on || !app) return null;
  const intro = cleanIntro(app.manifest.intro);
  if (!intro) return null;
  const done = new Set(seenNotes(seen, app.id, app.version));
  const steps = intro.notes.filter((n) => (!n.view || n.view === viewId) && !done.has(n.index)).map(({ index, title, body }) => ({ index, title, body }));
  if (!steps.length) return null;
  return { appId: app.id, appName: clampText(app.manifest.name, FIRST_LOOK_LIMITS.appName), version: app.version, ...(intro.badge ? { badge: intro.badge } : {}), steps };
}

/** Remember notes as seen. Another version of the app replaces what was kept for it. */
export function markSeen(seen: SeenMap, appId: string, version: string, notes: readonly number[]): SeenMap {
  const had = seenNotes(seen, appId, version);
  const all = [...new Set([...had, ...notes])].sort((a, b) => a - b);
  return { ...seen, [appId]: { version, notes: all } };
}

/** "1 of 3"; empty for a single note. */
export const stepLabel = (i: number, n: number): string => (n > 1 ? `${i + 1} of ${n}` : "");

// ---- storage (this device). Unavailable or damaged storage reads as nothing seen and is never fatal.

export interface StorageLike { getItem(key: string): string | null; setItem(key: string, value: string): void }

export function parseSeen(text: string | null): SeenMap {
  if (!text) return {};
  try {
    const raw = JSON.parse(text) as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    const out: SeenMap = {};
    for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof v === "string") { out[id] = { version: v, notes: [0, 1, 2] }; continue; } // `{ [appId]: version }`: every note seen
      const e = (v && typeof v === "object" ? v : {}) as { version?: unknown; notes?: unknown };
      if (typeof e.version !== "string") continue;
      const notes = Array.isArray(e.notes) ? e.notes.filter((n): n is number => Number.isInteger(n) && n >= 0 && n < FIRST_LOOK_LIMITS.notes) : [];
      out[id] = { version: e.version, notes };
    }
    return out;
  } catch { return {}; }
}

export function readSeen(storage: StorageLike | null): SeenMap {
  try { return parseSeen(storage?.getItem(SEEN_KEY) ?? null); } catch { return {}; }
}

export function writeSeen(storage: StorageLike | null, seen: SeenMap): void {
  try { storage?.setItem(SEEN_KEY, JSON.stringify(seen)); } catch { /* full or private storage: the note may show again next time */ }
}

/** The page's localStorage, or null where it is missing or throws (sandboxed, disabled). */
export function deviceStorage(): StorageLike | null {
  try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; }
}

// ---- where the card sits: inside the pane, just under its header, its arrow pointing up at the pane's title. Frames draw different
// heads (the classic .phead, Poster's band, Leaf's crumb, none at all), so the header is measured as the room above the pane's body.

export interface PaneBox { left: number; top: number; width: number; height: number }
export const CARD_W = 320;
export const CARD_INSET = 12;
/** Room between the header and the card for the arrow. */
export const ARROW_GAP = 10;

/**
 * How tall the pane's header is, from what the frame drew: the offset of the body's top from the pane's top when the body is inside
 * the pane, else the classic header's height, else 0 (a frame with no head).
 */
export function headHeight(paneTop: number, paneHeight: number, bodyTop: number | null, phead: number | null): number {
  if (bodyTop !== null && Number.isFinite(bodyTop) && bodyTop >= paneTop && bodyTop < paneTop + paneHeight) return bodyTop - paneTop;
  return phead !== null && Number.isFinite(phead) && phead > 0 ? phead : 0;
}

/** The card's place (fixed, CSS px) for a pane at `pane` whose header is `head` px tall; null for a pane with no area (hidden). */
export function placeCard(pane: PaneBox, head: number, vp: { w: number; h: number }): { left: number; top: number; width: number } | null {
  if (!(pane.width > 0 && pane.height > 0)) return null;
  const width = Math.round(Math.max(Math.min(CARD_W, pane.width - 2 * CARD_INSET), Math.min(200, vp.w - 2 * CARD_INSET)));
  const left = Math.round(Math.max(CARD_INSET, Math.min(pane.left + CARD_INSET, vp.w - width - CARD_INSET)));
  const top = Math.round(Math.max(CARD_INSET, pane.top + Math.max(0, head) + ARROW_GAP));
  return { left, top, width };
}
