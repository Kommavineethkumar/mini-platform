// Gravity (lab `labs.gravity`): the `gravity.front` message Notes posts for the note open in its pane (apps/notes/src/
// gravityFront.ts), checked here before anything reads it (state/bridgeMsg.ts). Pure, no imports: what it keeps is ids, a
// title and web addresses; everything else is dropped. Read only from a Notes frame while the lab is on (frame/gravityBrowser.ts).

/** The message Notes posts (apps/notes/src/gravityFront.ts `GRAVITY_FRONT`). */
export const GRAVITY_FRONT = "gravity.front";
/** The Notes app, the only sender the shell listens to. */
export const FRONT_NOTES_APP = "dev.mini.notes";

/** At most this many pages and tabs are read from one message. */
export const FRONT_MAX_PAGES = 40;
export const FRONT_MAX_TABS = 4;

/** What the shell keeps about the note open in one Notes pane. */
export interface FrontNote {
  /** Notes' own id for the note (its sidebar row's id when it is pinned). */
  id: string;
  title: string;
  /** Pages its web links point to, in the note's order (the store writes them as `pageKey` does). */
  pages: string[];
  /** Browser tab ids the note was saved from. */
  tabs: string[];
}

export interface GravityFrontMessage { type: "gravity.front"; note: FrontNote | null }

const ID = /^[A-Za-z0-9_\-:.]{1,120}$/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it refuses
const TAB_ID = (t: string) => t.length <= 200 && t.trim() === t && t !== "" && !/[\u0000-\u001f\u007f]/.test(t);

const webAddress = (p: string): boolean => {
  if (p.length > 2048) return false;
  try { return /^https?:$/.test(new URL(p).protocol); } catch { return false; }
};

/** Check a `gravity.front` message from a frame; null when it is not one. Anything not an id, a title or a web address is dropped. */
export function parseGravityFront(d: Record<string, unknown>): GravityFrontMessage | null {
  if (d.note === null) return { type: GRAVITY_FRONT, note: null };
  const n = d.note;
  if (!n || typeof n !== "object" || Array.isArray(n)) return null;
  const o = n as Record<string, unknown>;
  if (typeof o.id !== "string" || !ID.test(o.id)) return null;
  const title = typeof o.title === "string" ? o.title.replace(/\s+/g, " ").trim().slice(0, 120) : "";
  if (!title) return null;
  const pages: string[] = [];
  if (Array.isArray(o.pages)) {
    for (const p of o.pages.slice(0, FRONT_MAX_PAGES * 2)) {
      if (typeof p === "string" && webAddress(p) && !pages.includes(p)) pages.push(p);
      if (pages.length >= FRONT_MAX_PAGES) break;
    }
  }
  const tabs: string[] = [];
  if (Array.isArray(o.tabs)) {
    for (const t of o.tabs.slice(0, FRONT_MAX_TABS * 2)) {
      if (typeof t === "string" && TAB_ID(t) && !tabs.includes(t)) tabs.push(t);
      if (tabs.length >= FRONT_MAX_TABS) break;
    }
  }
  return { type: GRAVITY_FRONT, note: { id: o.id, title, pages, tabs } };
}
