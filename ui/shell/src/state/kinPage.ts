// Kin in the Browser's Highlights rail (labs.kin, design hub sidebar.html#kin, "Kin crosses apps"). The rail already says
// where a page came from ("Opened from Ring buffers", kept with its highlights). This rule says what else Kin knows about the
// page in front of a Browser pane: the Agent chats whose newest run cited it ("Found in Ring buffers chat") and the notes
// saved from it ("Cited in Queue notes"). The Browser cannot read other apps' sidebar rows, so the shell works it out here
// and tells the Browser frame (frame/kinBrowser.ts); a press on a line opens that chat or note as pressing its row would.
//
// Only what the sidebar already shows, ids and addresses, never page text. Nothing for a private, redacted or agent-driven
// tab, nor for a page that is not a web page. A relative that is private or closed is left out, and with Customs on, one that
// sits in another Room than the window's. Pure, tested in kinPage.test.ts.
//
// Found: the Agent publishes what a chat's newest run cited as `found:` rows (apps/agent/src/ui/sidebar.ts `foundEntries`),
// each with the page's address (origin and path) and a `found` link to its chat. Matched to the tab by address (`pageKey`:
// no `www.`, no trailing slash, no query or fragment), the same way Gravity matches them (gravityResurface.ts).
//
// Cited: a note saved from a tab names the tab's id (apps/notes/src/core.ts `sourceLinks`), and the tab may since have moved
// to another page. So the note's `cites` link also carries the page the tab showed when it was saved (`page`: origin and
// path, CONTRACT § 3.4, kept by the host on a `cites` link only), and a link counts only when it names this tab and its page
// is this page (`pageKey` on both sides). A link with no page (a note saved before Notes kept one) is not claimed: it
// under-claims rather than name a note saved from another page the tab showed before.
import { AGENT_APP, BROWSER_APP } from "./labs";
import { pageKey } from "./gravityResurface";
import { isPrivate as rowPrivate, roomOfEntry, type Room } from "./rooms";
import { keyOf, type SbEntry } from "./sidebarModel";

/** The Notes app (its manifest id). */
export const NOTES_APP = "dev.mini.notes";
/** Lines per relation, at most. */
export const KIN_PAGE_MAX = 3;
/** Characters of a title the Browser is told, at most. */
export const KIN_PAGE_TITLE = 120;

export type KinPageRel = "found" | "cites";

/** One line on the rail, as the Browser is told it: an opaque token, the relation and what the relative is called. */
export interface KinPageRow { ref: string; rel: KinPageRel; title: string }

/** One relative of the page, as the shell keeps it: the row key stays in the shell, never sent. */
export interface KinPageLink { rel: KinPageRel; title: string; key: string }

export interface KinPageOptions {
  /** The Customs lab is on: a relative in another Room than `room` is left out. */
  customs: boolean;
  /** The window's Room, or null in the hallway. */
  room: Room | null;
  /** Adds the shell's own check to the row's mark (frame/kinBrowser.ts: a row Kin may not name now, state/kinMayShow.ts). */
  isPrivate?: (e: SbEntry) => boolean;
}

/** A control character (C0 or DEL). */
const isControl = (ch: string): boolean => { const c = ch.charCodeAt(0); return c < 0x20 || c === 0x7f; };
const clipTitle = (t: string): string => {
  const s = Array.from(t, (ch) => (isControl(ch) ? " " : ch)).join("").replace(/\s+/g, " ").trim();
  return s.length > KIN_PAGE_TITLE ? `${s.slice(0, KIN_PAGE_TITLE - 1)}…` : s;
};

/** Is `e` the Browser's own row for a web page the person keeps: an open tab, not private or redacted, not agent-driven. */
export function kinPageFront(e: SbEntry | null | undefined, isPrivate: (e: SbEntry) => boolean = rowPrivate): e is SbEntry {
  return !!e && e.appId === BROWSER_APP && e.kind === "tab" && !rowPrivate(e) && !isPrivate(e) && !e.state?.agent && !!pageKey(e.url);
}

/**
 * What Kin knows about the page in front of a Browser pane, as the shell keeps it (row keys included): the chats whose newest
 * run cited it, newest first, then the notes saved from this tab while it showed this page. At most `KIN_PAGE_MAX` of each.
 */
export function kinPageLinks(front: SbEntry | null | undefined, all: readonly SbEntry[], rooms: readonly Room[], o: KinPageOptions): KinPageLink[] {
  const priv = (e: SbEntry) => rowPrivate(e) || !!o.isPrivate?.(e);
  if (!kinPageFront(front, priv)) return [];
  const page = pageKey(front.url);
  if (!page) return [];
  const walled = (e: SbEntry) => {
    if (!o.customs || !o.room) return false;
    const r = roomOfEntry(rooms, e);
    return !!r && r.id !== o.room.id;
  };
  const byKey = new Map(all.map((e) => [keyOf(e), e] as const));
  const usable = (e: SbEntry | undefined): e is SbEntry => !!e && !priv(e) && !walled(e) && !!clipTitle(e.title);

  // Found: the Agent's `found:` rows for this page, each pointing at its chat (same app unless it names another).
  const found: { key: string; title: string; at: number }[] = [];
  for (const e of all) {
    if (e.appId !== AGENT_APP || !e.id.startsWith("found:") || priv(e) || pageKey(e.url) !== page) continue;
    for (const l of e.from ?? []) {
      if (l.rel !== "found") continue;
      const chat = byKey.get(keyOf({ appId: l.appId ?? e.appId, id: l.id }));
      if (!usable(chat) || chat.appId !== AGENT_APP || chat.id.startsWith("found:")) continue;
      const key = keyOf(chat);
      const at = e.lastActiveAt ?? chat.lastActiveAt ?? 0;
      const had = found.find((x) => x.key === key);
      if (had) had.at = Math.max(had.at, at);
      else found.push({ key, title: clipTitle(chat.title), at });
    }
  }
  found.sort((a, b) => b.at - a.at);

  // Cited: a note that names this tab as where it was saved from, while the tab still shows the page it was saved from.
  const fk = keyOf(front);
  const cites: { key: string; title: string; at: number }[] = [];
  for (const e of all) {
    if (e.appId !== NOTES_APP || !usable(e)) continue;
    if (!e.from?.some((l) => l.rel === "cites" && keyOf({ appId: l.appId ?? e.appId, id: l.id }) === fk && typeof l.page === "string" && pageKey(l.page) === page)) continue;
    if (cites.some((x) => x.key === keyOf(e))) continue;
    cites.push({ key: keyOf(e), title: clipTitle(e.title), at: e.lastActiveAt ?? 0 });
  }
  cites.sort((a, b) => b.at - a.at);

  return [
    ...found.slice(0, KIN_PAGE_MAX).map((x) => ({ rel: "found" as const, title: x.title, key: x.key })),
    ...cites.slice(0, KIN_PAGE_MAX).map((x) => ({ rel: "cites" as const, title: x.title, key: x.key })),
  ];
}

/** The lines as the Browser is told them, each with a fresh token from `nextRef`, and which row each token stands for. */
export function kinPageWire(links: readonly KinPageLink[], nextRef: () => string): { rows: KinPageRow[]; refs: Map<string, string> } {
  const refs = new Map<string, string>();
  const rows = links.map((l) => {
    const ref = nextRef();
    refs.set(ref, l.key);
    return { ref, rel: l.rel, title: l.title };
  });
  return { rows, refs };
}

/** What the Browser is told about the page in front: "k1", "k2"… stand for the rows; no row id leaves the shell. */
export function kinPageRows(front: SbEntry | null | undefined, all: readonly SbEntry[], rooms: readonly Room[], o: KinPageOptions): KinPageRow[] {
  let n = 0;
  return kinPageWire(kinPageLinks(front, all, rooms, o), () => `k${++n}`).rows;
}

/** A signature of what a frame was told, to tell a change from a repeat (the tokens are left out: they change every time). */
export const kinPageSig = (tabId: string | null, links: readonly KinPageLink[]): string =>
  JSON.stringify([tabId, links.map((l) => [l.rel, l.key, l.title])]);
