// Gravity (labs, core setting `labs.gravity`; design hub sidebar.html#gravity, "float back the moment something you are doing
// makes them relevant"). Notes already tells the shell what the open note links to (apps/notes/src/gravityFront.ts), so a tab
// that sank to Later and is cited in that note is offered back. Research is just as often a Markdown file in the Editor (a
// design doc, a README, a reading list) beside the Browser. Now the Editor tells the shell the same, for the file open in this
// pane: its path (its sidebar row id when it is pinned), its name and the pages its web links point to (origin and path only:
// no query, fragment or any of the file's words). Only while the lab is on, only for a saved text file (never a draft), and
// nothing when it links to no page. The shell keeps it in memory per pane (ui/shell/src/state/gravityFront.ts) and offers
// related sunk tabs back with the reason ("cited in design.md"); only the person's press of Bring back moves them, with Undo.
//
// It is told when another file opens, when the file is saved or reloaded, when its unsaved mark changes and when the lab
// changes; not on every key. The switch is a core setting the Editor cannot read: the shell says `labs.gravity {on}`
// (ui/shell/src/frame/gravityBrowser.ts), heard by placeLight.ts.
import { useEffect, useRef } from "preact/hooks";
import type { GravityWord } from "./placePane";
import { pinnable } from "./place";

/** The message posted (ui/shell/src/state/gravityFrontMsg.ts `GRAVITY_FRONT`, the same message Notes posts). */
export const GRAVITY_FRONT = "gravity.front";
/** At most this many pages are told (the shell reads no more). */
export const FRONT_MAX_PAGES = 40;
/** Only this much of a file is read for links, so a huge file costs no more than a long one. */
export const FRONT_SCAN_CHARS = 256 * 1024;

/** A web address as the shell compares it with a tab: origin and path, no query or fragment, no trailing slash. */
export function pageOf(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    const path = u.pathname.length > 1 ? u.pathname.replace(/\/+$/, "") : "";
    return `${u.protocol}//${u.host.toLowerCase().replace(/^www\./, "")}${path}`;
  } catch {
    return null;
  }
}

const LINK = /https?:\/\/[^\s<>"'`\][]+/gi;
const TRAILING = /[.,;:!?*_~]+$/;
const count = (s: string, c: string) => s.split(c).length - 1;

/** The pages a file's web links point to, each once, in the order written, at most `FRONT_MAX_PAGES`. Pure. */
export function linkedPages(text: string): string[] {
  const out: string[] = [];
  for (const m of text.slice(0, FRONT_SCAN_CHARS).matchAll(LINK)) {
    // A link written in parentheses or at the end of a sentence: the closing marks are not part of it.
    let url = m[0].replace(TRAILING, "");
    while (url.endsWith(")") && count(url, "(") < count(url, ")")) url = url.slice(0, -1).replace(TRAILING, "");
    const p = pageOf(url);
    if (p && !out.includes(p)) out.push(p);
    if (out.length >= FRONT_MAX_PAGES) break;
  }
  return out;
}

/** What the shell keeps of the file in front (its `FrontNote`): an id, a title, pages, and no tabs (a file is saved from none). */
export interface FrontFile { id: string; title: string; pages: string[]; tabs: string[] }

/** The open file, as far as this needs it. */
export interface OpenFile { path: string; name: string; kind: "text" | "binary" | "large"; draft?: boolean }

/** What the shell is told about `file` with text `text`, or null: nothing open, a draft, a file that is not text, or no links. Pure. */
export function frontOf(file: OpenFile | null | undefined, text: string): FrontFile | null {
  if (!file || file.draft || file.kind !== "text" || !pinnable(file.path)) return null;
  const pages = linkedPages(text);
  if (!pages.length) return null;
  const title = file.name.trim() || file.path;
  return { id: file.path, title, pages, tabs: [] };
}

type Post = (msg: { type: string; note: FrontFile | null }) => void;
const postToShell: Post = (msg) => { try { window.parent?.postMessage({ mini: 1, ...msg }, "*"); } catch { /* the shell is gone */ } };

/** Tells the shell only when what it would be told changed (it starts out knowing of nothing). */
export function frontTeller(post: Post = postToShell): (front: FrontFile | null) => void {
  let last = "null";
  return (front) => {
    const key = JSON.stringify(front);
    if (key === last) return;
    last = key;
    post({ type: GRAVITY_FRONT, note: front });
  };
}

/**
 * Keep the shell told about the open file while the lab is on: at once when it opens, when `version` changes (a save, a reload,
 * the unsaved mark) or the lab changes, and null when nothing is open, the lab goes off or the view goes away. `read` gives the
 * file's text as the editor holds it at that moment.
 */
export function useGravityFront(file: OpenFile | null, read: () => string, version: unknown, lab: GravityWord, post?: Post): void {
  const live = useRef({ file, read });
  live.current = { file, read };
  const tell = useRef<(() => void) | null>(null);
  useEffect(() => {
    const teller = frontTeller(post);
    const now = () => {
      const { file: f, read: r } = live.current;
      teller(lab.on && f ? frontOf(f, r()) : null);
    };
    tell.current = now;
    now();
    const off = lab.subscribe(now);
    return () => { off(); tell.current = null; teller(null); };
  }, []);
  useEffect(() => { tell.current?.(); }, [file?.path, file?.name, file?.kind, file?.draft, version]);
}
