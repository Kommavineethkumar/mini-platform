// Live windows (Labs: Creative `labsLiveWindow`; docs/design/live-windows.md). A session's link pasted into another Mini app (a
// note, for now) becomes a small window on the session: its lanes filling up, the newest cards arriving as people write them,
// and Hop in. Creative serves `work.glance.creative` (@mini/sdk workGlance.ts) only while the lab is on.
//
// It reads a session the way New cards from the session does (cardsLink.ts): the room a session screen here already has open,
// or one opened just to read, with presence off, so looking from a note never shows this person in the session. A `watch`
// keeps up to four such rooms open for 45 seconds and publishes every change, so a card lands in the note's window the moment
// it lands on the board; when nobody renews the watch, the rooms close again.
//
// What leaves: the session's title and kind, each lane's title and how many cards it holds, the newest five cards' words and
// lanes under an opaque id (`cardIdOf`, the same id Put on a board uses). Who is there only when this device has the session
// open: a count and three presence hues, as `work.here` sends them. Never a name, a vote or a count of votes, a reaction, a
// draft, a stack, or a card an app wrote. Only a session listed in this workspace.
import { useEffect, useRef, useState } from "preact/hooks";
import { fitWorkGlance, glanceState, mini, serveWorkGlance, workHereOf, WORK_GLANCE_LIMITS, WORK_GLANCE_WATCH_MS, type CollabRoom, type LinkProvider, type MiniCollab, type MiniLink, type WorkGlance } from "@mini/sdk";
import { followBox } from "./boxHere";
import { cardIdOf } from "./cardsLink";
import { boardOf, roomOf, validItem, type Entry, type Item, type SessionInfo } from "./model";
import { openRoomEntries, openRoomOf, roomSettled } from "./trail";

/** Creative's own Labs switch, in its manifest (default off). */
export const LIVE_WINDOW_SETTING = "labsLiveWindow";
/** The lab is on only when the setting is exactly `true`. */
export function liveWindowLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[LIVE_WINDOW_SETTING] === true;
}

/** What the session's More menu row says, and what Creative says once the link is copied. */
export const COPY_LIVE_WINDOW = "Copy a live window";
export const LIVE_WINDOW_COPIED = "Copied. Paste it on a line of its own in a note to watch this session live there.";
export const LIVE_WINDOW_NOT_COPIED = "Could not copy the live window. Try again.";

type Peer = { id?: string; session?: string; hue: number };

/**
 * A session as a live window shows it, from its room's entries. The board is read with no person (`me` empty) and never by
 * votes, so nothing about votes shapes it. Cards an app wrote are not counted and never shown. Null when the id is not a
 * session id.
 */
export function sessionGlance(session: string, info: Pick<SessionInfo, "title" | "kind">, entries: Iterable<{ id: string; value: unknown }>, here: { peers: readonly Peer[]; self: string | null | undefined } | null, at: number): WorkGlance | null {
  const valid: Entry<Item>[] = [];
  for (const e of entries) if (validItem(e.id, e.value) === null) valid.push({ id: e.id, value: e.value as Item });
  const board = boardOf(valid, info.kind, "", false);
  const lanes = board.lanes.slice(0, WORK_GLANCE_LIMITS.lanes).map(({ lane, cards }) => ({ title: lane.title, count: cards.filter((c) => !c.card.fromApp).length }));
  const written = board.lanes.slice(0, WORK_GLANCE_LIMITS.lanes).flatMap(({ cards }, lane) =>
    cards.filter((c) => !c.card.fromApp).map((c) => ({ id: cardIdOf(session, c.id), text: c.card.text, lane, at: c.card.at })));
  written.sort((a, b) => a.at - b.at);
  const people = here ? workHereOf(here.peers, here.self, at) : null;
  return fitWorkGlance({
    session, title: info.title, kind: info.kind, lanes,
    latest: written.slice(-WORK_GLANCE_LIMITS.latest),
    ...(people && people.count > 0 ? { here: { count: people.count, hues: people.hues } } : {}),
    at,
  });
}

/** What the provider reads of Creative at the moment it is asked. */
export interface GlancePane {
  collab: MiniCollab | undefined;
  /** A session as the list of sessions has it in this workspace, or undefined when it is not listed here. */
  listed: (session: string) => SessionInfo | undefined;
  now?: () => number;
}

type ReadRoom = Pick<CollabRoom<Item, unknown>, "status" | "entries" | "close" | "subscribe">;
/** Who is in a session open on this device: only a session screen's own room knows (a read-only room has presence off). */
const hereIn = (session: string) => {
  const r = openRoomOf(session);
  if (!r) return null;
  try { return { peers: r.freshPresence?.() ?? r.presence(), self: r.scope.self?.id }; } catch { return null; }
};

/**
 * Serves the link and keeps watched sessions open. One per Creative frame, made while the lab is on. Rooms opened to read are
 * always opened with presence off and closed when their watch runs out or the lab goes off.
 */
export class GlanceServer {
  private watched = new Map<string, { until: number; room: ReadRoom | null; off: (() => void) | null; opening: boolean }>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private sweep: ReturnType<typeof setInterval> | null = null;
  private provider: LinkProvider | null = null;
  private closed = false;

  constructor(private pane: () => GlancePane, link: Pick<MiniLink, "provide">) {
    this.provider = serveWorkGlance(link, { glance: (s) => this.read(s), watch: (list) => this.watch(list) });
    // Who is here changes without a card changing, and a watch runs out: look again now and then while anything is watched.
    this.sweep = setInterval(() => this.tick(), 10_000);
  }

  private now() { return (this.pane().now ?? Date.now)(); }

  /** The session as it is now, from the room a session screen has open, a watched room, or one opened just to read. */
  async read(session: string): Promise<WorkGlance | null> {
    const pane = this.pane();
    const info = pane.listed(session);
    if (!info || !pane.collab) return null;
    const open = openRoomEntries(session);
    if (open) return sessionGlance(session, info, open, hereIn(session), this.now());
    const w = this.watched.get(session)?.room;
    if (w && w.status !== "loading" && w.status !== "access-removed") return sessionGlance(session, info, w.entries(), null, this.now());
    let room: ReadRoom | null = null;
    try {
      room = await pane.collab.room<Item, unknown>(roomOf(session), { validate: validItem, presenceMs: 0 });
      await roomSettled(room as never);
      if (room.status === "access-removed" || room.status === "loading") return null;
      return sessionGlance(session, info, room.entries(), null, this.now());
    } catch {
      return null;
    } finally {
      room?.close();
    }
  }

  /** Keep these sessions open and publish their changes for a while. Sessions not listed here are left out. */
  watch(list: readonly string[]): void {
    if (this.closed) return;
    const until = this.now() + WORK_GLANCE_WATCH_MS;
    const pane = this.pane();
    for (const s of list) {
      if (!pane.listed(s)) continue;
      const w = this.watched.get(s);
      if (w) { w.until = until; continue; }
      // Four at most: the one whose watch ends first makes room.
      if (this.watched.size >= WORK_GLANCE_LIMITS.sessions) {
        const oldest = [...this.watched.entries()].sort((a, b) => a[1].until - b[1].until)[0];
        if (oldest) this.drop(oldest[0]);
      }
      const entry = { until, room: null as ReadRoom | null, off: null as (() => void) | null, opening: true };
      this.watched.set(s, entry);
      void this.openRoom(s, entry);
    }
    this.soon();
  }

  private async openRoom(session: string, entry: { room: ReadRoom | null; off: (() => void) | null; opening: boolean }) {
    // A session screen here already has the room: its changes reach us through the sweep and each publish reads it.
    const collab = this.pane().collab;
    if (!collab || openRoomEntries(session)) { entry.opening = false; return; }
    try {
      const room = await collab.room<Item, unknown>(roomOf(session), { validate: validItem, presenceMs: 0 });
      if (this.closed || this.watched.get(session) !== entry) { room.close(); return; }
      entry.room = room;
      const offChange = room.subscribe("change", () => this.soon());
      const offStatus = room.subscribe("status", () => this.soon());
      // What the Agent or the widget writes goes straight to the store: this room is told of it as one on screen is.
      const offBox = followBox(roomOf(session), () => (entry.room === room ? room : null));
      entry.off = () => { offChange(); offStatus(); offBox(); };
    } catch {
      /* unreadable: the window keeps what it had */
    } finally {
      entry.opening = false;
      this.soon();
    }
  }

  private drop(session: string) {
    const w = this.watched.get(session);
    if (!w) return;
    this.watched.delete(session);
    w.off?.();
    try { w.room?.close(); } catch { /* already gone */ }
  }

  /** Publish soon: several changes in a quarter second are one publish. */
  soon() {
    if (this.closed || this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; this.publish(); }, 250);
  }

  private tick() {
    const now = this.now();
    for (const [s, w] of [...this.watched]) if (w.until <= now) this.drop(s);
    if (this.watched.size) this.publish();
  }

  /** The watched sessions as they are now, as the link's state. */
  glances(): WorkGlance[] {
    const pane = this.pane();
    const out: WorkGlance[] = [];
    for (const [s, w] of this.watched) {
      const info = pane.listed(s);
      if (!info) continue;
      const open = openRoomEntries(s);
      const entries = open ?? (w.room && w.room.status !== "loading" && w.room.status !== "access-removed" ? w.room.entries() : null);
      if (!entries) continue;
      const g = sessionGlance(s, info, entries, open ? hereIn(s) : null, this.now());
      if (g) out.push(g);
    }
    return out;
  }

  publish() {
    if (this.closed) return;
    try { this.provider?.publish(glanceState(this.glances())); } catch { /* the link is gone */ }
  }

  close() {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.sweep) clearInterval(this.sweep);
    for (const s of [...this.watched.keys()]) this.drop(s);
    try { this.provider?.close(); } catch { /* already closed */ }
    this.provider = null;
  }
}

const linkApi = (): MiniLink | undefined => { try { return (mini as { link?: MiniLink }).link; } catch { return undefined; } };

/** Serve `work.glance.creative` while Creative's Live windows lab is on. `pane` is read at each call. Off, nothing answers. */
export function useServeSessionGlance(on: boolean, pane: () => Omit<GlancePane, "now">): void {
  const now = useRef(pane);
  now.current = pane;
  useEffect(() => {
    const link = linkApi();
    if (!on || !link) return;
    let server: GlanceServer | null = null;
    try { server = new GlanceServer(() => now.current(), link); } catch { return; }
    return () => server?.close();
  }, [on]);
}

/** Creative's `labsLiveWindow` setting, followed live; off when Creative is not hosted. */
export function useLiveWindowLab(): boolean {
  const [on, setOn] = useState(() => { try { return liveWindowLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(liveWindowLab(s as Record<string, unknown>))); } catch { return undefined; } }, []);
  return on;
}
