// Gravity (labs, core setting `labs.gravity`; design hub sidebar.html#gravity, "float back the moment something you are doing
// makes them relevant": "you open ADMP audit design, and Elasticsearch bulk API is cited in it"). A tab the person left alone
// sinks into Later; when they open a note that links to its page, was saved from it, or opened it, the shell's sidebar offers
// it back with the reason, and only their press of Bring back moves it, with Undo (ui/shell/src/state/gravityFront.ts).
//
// What Notes tells the shell, for the note open in this pane and only while the lab is on: the note's id and title, the pages
// its web links point to (origin and path only: no query, fragment, mail link or any of the note's words) and the Browser tab
// it was saved from (an id). Only for a note of a personal workspace that is not in Trash, and nothing when it links to no
// page and was saved from no tab. The shell keeps it in memory and reads it while this pane is on screen (focused first). The
// switch is a core setting Notes cannot read: the shell says `labs.gravity {on}` (ui/shell/src/frame/gravityBrowser.ts).
import { useEffect, useRef } from "preact/hooks";
import { mini } from "@mini/sdk";
import { titleOf, type Note } from "./core";

/** The command the shell sends (the same name as `GRAVITY_COMMAND` in ui/shell/src/frame/gravityBrowser.ts). */
export const GRAVITY_COMMAND = "labs.gravity";
/** The message Notes posts (ui/shell/src/state/gravityFrontMsg.ts `GRAVITY_FRONT`). */
export const GRAVITY_FRONT = "gravity.front";
/** The app a note's `source` must name to be told: the Browser, whose tab it was saved from. */
export const SOURCE_BROWSER = "dev.mini.browser";
/** At most this many pages are told (the shell reads no more). */
export const FRONT_MAX_PAGES = 40;
/** How long the text must rest before a change is told again. */
export const FRONT_SETTLE_MS = 600;

let on = false;
const subs = new Set<(on: boolean) => void>();

/** Whether the shell said Gravity is on. */
export const gravityLab = {
  get on(): boolean { return on; },
  set(next: boolean): void {
    if (next === on) return;
    on = next;
    for (const fn of [...subs]) fn(on);
  },
  subscribe(fn: (on: boolean) => void): () => void { subs.add(fn); return () => { subs.delete(fn); }; },
};

/** Follow the shell's `labs.gravity` command; returns a function that stops it. Safe to call before the handshake. */
export function watchGravity(m: Pick<typeof mini, "on"> = mini): () => void {
  return m.on("command", ({ name, args }) => {
    if (name !== GRAVITY_COMMAND) return;
    gravityLab.set((args as { on?: unknown } | undefined)?.on === true);
  });
}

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

/** The pages a note's web links point to, each once, in the order written, at most `FRONT_MAX_PAGES`. Pure. */
export function linkedPages(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(LINK)) {
    let url = m[0];
    // A link written in parentheses or at the end of a sentence: the closing marks are not part of it.
    const proseEnd = /[.,;:!?]+$/;
    url = url.replace(proseEnd, "");
    while (url.endsWith(")") && (url.match(/\(/g)?.length ?? 0) < (url.match(/\)/g)?.length ?? 0)) url = url.slice(0, -1).replace(proseEnd, "");
    // These characters are valid at the end of a URL. Drop them only when a matching delimiter precedes the link.
    const at = m.index ?? 0;
    const wrap = text.slice(Math.max(0, at - 2), at).match(/(?:\*{1,2}|_{1,2}|~~)$/)?.[0];
    if (wrap && url.endsWith(wrap)) url = url.slice(0, -wrap.length);
    const p = pageOf(url);
    if (p && !out.includes(p)) out.push(p);
    if (out.length >= FRONT_MAX_PAGES) break;
  }
  return out;
}

export interface FrontNote { id: string; title: string; pages: string[]; tabs: string[] }

/**
 * What the shell is told about the open note `note` with text `text`, or null: nothing open, a note in Trash, a team note, or
 * a note that links to no page and was saved from no tab. Pure.
 */
export function frontOf(note: Pick<Note, "id" | "trashedAt" | "source"> | null | undefined, text: string, personal: boolean): FrontNote | null {
  if (!note || !personal || note.trashedAt !== undefined) return null;
  const pages = linkedPages(text);
  const tabs = note.source?.appId === SOURCE_BROWSER && note.source.id ? [note.source.id] : [];
  if (!pages.length && !tabs.length) return null;
  const title = titleOf(text).trim() || "Untitled";
  return { id: note.id, title, pages, tabs };
}

type Post = (msg: { type: string; note: FrontNote | null }) => void;
const postToShell: Post = (msg) => { try { window.parent?.postMessage({ mini: 1, ...msg }, "*"); } catch { /* the shell is gone */ } };

/** Tells the shell only when what it would be told changed. */
export function frontTeller(post: Post = postToShell): (front: FrontNote | null) => void {
  let last = "null";
  return (front) => {
    const key = JSON.stringify(front);
    if (key === last) return;
    last = key;
    post({ type: GRAVITY_FRONT, note: front });
  };
}

/**
 * Keep the shell told about the open note while the lab is on: at once when another note opens or the lab changes, after the
 * text rests for `FRONT_SETTLE_MS` while it is typed, and null when nothing is open, the lab goes off or the view goes away.
 */
export function useGravityFront(note: Note | null | undefined, text: string, personal: boolean, post?: Post): void {
  const live = useRef({ note, text, personal });
  const tell = useRef<(() => void) | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stop = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; };
  useEffect(() => {
    const teller = frontTeller(post);
    const now = () => { const s = live.current; teller(gravityLab.on ? frontOf(s.note, s.text, s.personal) : null); };
    tell.current = now;
    now();
    const off = gravityLab.subscribe(() => { stop(); now(); });
    return () => { off(); stop(); tell.current = null; teller(null); };
  }, []);
  useEffect(() => {
    const was = live.current;
    live.current = { note, text, personal };
    const opened = note?.id !== was.note?.id || note?.trashedAt !== was.note?.trashedAt || note?.source?.id !== was.note?.source?.id || personal !== was.personal;
    if (!opened && text === was.text) return;
    stop();
    if (opened) tell.current?.();
    else timer.current = setTimeout(() => { timer.current = null; tell.current?.(); }, FRONT_SETTLE_MS);
  }, [note?.id, note?.trashedAt, note?.source?.id, text, personal]);
}
