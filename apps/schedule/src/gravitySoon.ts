// Gravity (labs, core setting `labs.gravity`; design hub sidebar.html#gravity, "Relevance signal needs care (opened note,
// agent run, calendar)"). Tabs the person left alone sink into Later; when an event on their schedule is on now or starts
// soon and its notes or its join link point to a sunk tab's page, the shell's sidebar offers that tab back with the reason
// ("linked in Audit review, starting in 5 min"), and only their press of Bring back moves it, with Undo
// (ui/shell/src/state/gravitySoon.ts).
//
// What Schedule tells the shell, while it is open and only while the lab is on: for at most `SOON_MAX` events that are on
// now or start within `SOON_AHEAD_MIN` minutes, the occurrence's id, its title, its start and end, and the pages its notes
// and its join link point to (origin and path only: no query, fragment, mail link or any of the notes' words). An event
// that points to no page is not told. Nothing is told to the Agent, and nothing is written. The switch is a core setting
// Schedule cannot read: the shell says `labs.gravity {on}` (ui/shell/src/frame/gravityBrowser.ts).
import { useEffect, useRef } from "preact/hooks";
import { mini } from "@mini/sdk";
import { MINUTE, expandEvents, type Stored } from "./model";

/** The command the shell sends (the same name as `GRAVITY_COMMAND` in ui/shell/src/frame/gravityBrowser.ts). */
export const GRAVITY_COMMAND = "labs.gravity";
/** The message Schedule posts (ui/shell/src/state/gravitySoonMsg.ts `GRAVITY_SOON`). */
export const GRAVITY_SOON = "gravity.soon";
/** An event counts from this many minutes before it starts until it ends. */
export const SOON_AHEAD_MIN = 15;
/** At most this many events are told (the shell reads no more). */
export const SOON_MAX = 3;
/** At most this many pages per event are told. */
export const SOON_MAX_PAGES = 20;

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

/** The pages the web links in `text` point to, each once, in the order written, at most `max`. Pure. */
export function linkedPages(text: string, max = SOON_MAX_PAGES): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(LINK)) {
    // A link written in parentheses or at the end of a sentence: the closing marks are not part of it.
    let url = m[0].replace(/[.,;:!?*_~]+$/, "");
    while (url.endsWith(")") && (url.match(/\(/g)?.length ?? 0) < (url.match(/\)/g)?.length ?? 0)) url = url.slice(0, -1).replace(/[.,;:!?*_~]+$/, "");
    const p = pageOf(url);
    if (p && !out.includes(p)) out.push(p);
    if (out.length >= max) break;
  }
  return out;
}

export interface SoonEvent { id: string; title: string; start: number; end: number; pages: string[] }

/**
 * The events to tell the shell about at `now`: on now or starting within `SOON_AHEAD_MIN` minutes, soonest first, each with
 * the pages its join link and its notes point to (the join link first). Events that point to no page are left out. Pure.
 */
export function soonOf(stored: readonly Stored[], now: number): SoonEvent[] {
  const ahead = now + SOON_AHEAD_MIN * MINUTE;
  const out: SoonEvent[] = [];
  const near = expandEvents([...stored], { start: now, end: ahead + 1 })
    .filter((o) => o.value.end > now && o.value.start <= ahead)
    .sort((a, b) => a.value.start - b.value.start || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const o of near) {
    const pages = linkedPages(`${o.value.link ?? ""}\n${o.value.notes ?? ""}`);
    const title = o.value.title.replace(/\s+/g, " ").trim();
    if (!pages.length || !title) continue;
    out.push({ id: o.id, title, start: o.value.start, end: o.value.end, pages });
    if (out.length >= SOON_MAX) break;
  }
  return out;
}

type Post = (msg: { type: string; events: SoonEvent[] }) => void;
const postToShell: Post = (msg) => { try { window.parent?.postMessage({ mini: 1, ...msg }, "*"); } catch { /* the shell is gone */ } };

/** Tells the shell only when what it would be told changed. */
export function soonTeller(post: Post = postToShell): (events: SoonEvent[]) => void {
  let last = "[]";
  return (events) => {
    const key = JSON.stringify(events);
    if (key === last) return;
    last = key;
    post({ type: GRAVITY_SOON, events });
  };
}

/**
 * Keep the shell told about the events on now or soon while the lab is on: when the events or the time change (the app's own
 * clock ticks every 30 s) and when the lab changes; nothing when the lab goes off or the view goes away.
 */
export function useGravitySoon(stored: readonly Stored[], now: number, post?: Post): void {
  const live = useRef({ stored, now });
  live.current = { stored, now };
  const tell = useRef<(() => void) | null>(null);
  useEffect(() => {
    const teller = soonTeller(post);
    const say = () => { const s = live.current; teller(gravityLab.on ? soonOf(s.stored, s.now) : []); };
    tell.current = say;
    say();
    const off = gravityLab.subscribe(say);
    return () => { off(); tell.current = null; teller([]); };
  }, []);
  useEffect(() => { tell.current?.(); }, [stored, now]);
}
