// Live sessions at the top of Mini (Labs: Creative `labsLiveDoor`). The pure part, what the entry says and when, is liveDoor.ts;
// this keeps the one entry in Mini's top band in step with it through `mini.activities` (CONTRACT § 3.11).
//
// Only while the lab is on, the session list is loaded and Creative is out of sight: while you look at Creative, the list and
// the session already say all of this, so the entry steps aside at once (no "ended" words, nothing to read twice). Join and
// Go back open the session the way Schedule's "Join in Mini" does, through Creative's own view with the session's details, so
// the shell brings Creative forward. Nothing is written to any room and nobody else sees the entry.
import { useEffect, useRef, useState } from "preact/hooks";
import { frameHidden, onFrameHidden } from "@mini/kit";
import { mini, type CollabEntry } from "@mini/sdk";
import { APP_ID } from "./handoff";
import { listSessions, type SessionInfo } from "./model";
import {
  arrivals, DOOR_ID, doorFields, doorView, endWords, FRESH_MS, GHOST_MS, liveDoorLab, liveRows, MAX_WAVE_MS, nextBoundary, nextGhosts,
  REFRESH_MS, WAVE_MS, type DoorRow, type DoorView, type Ghost,
} from "./liveDoor";

type Fields = ReturnType<typeof doorFields>;
/** The part of `mini.activities` the door uses; injected in tests. */
export interface DoorActivities {
  start(spec: Record<string, unknown>): Promise<unknown>;
  update(id: string, patch: Record<string, unknown>): Promise<void>;
  end(id: string, opts?: { final?: Record<string, unknown>; dismissAfterMs?: number }): Promise<void>;
  onAction(fn: (e: { id: string; action: string }) => unknown): () => void;
  onDismiss(fn: (e: { id: string }) => unknown): () => void;
}
export interface DoorHost {
  activities?: DoorActivities;
  openView(o: { app: string; view: string; params: unknown }): void;
  now(): number;
}

const defaultHost = (): DoorHost => ({
  activities: (mini as unknown as { activities?: DoorActivities }).activities,
  openView: (o) => { void Promise.resolve(mini.ui.openView(o as Parameters<typeof mini.ui.openView>[0])).catch(() => undefined); },
  now: () => Date.now(),
});

/** Creative's own `labsLiveDoor` setting, followed live. */
export function useLiveDoorLab(): boolean {
  const [on, setOn] = useState(() => { try { return liveDoorLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(liveDoorLab(s))); } catch { return undefined; } }, []);
  return on;
}

/** Whether this frame is out of sight (parked by the shell, or its window hidden), followed live. */
export function useFrameHidden(): boolean {
  const [hidden, setHidden] = useState(() => frameHidden());
  useEffect(() => onFrameHidden(setHidden), []);
  return hidden;
}

/** Drop the null "clear this" values a start does not take. */
const startFields = (f: Fields) => Object.fromEntries(Object.entries(f).filter(([, v]) => v !== null));

export interface LiveDoorProps {
  on: boolean;
  /** The workspace's session list, and whether it has loaded. */
  entries: readonly CollabEntry<SessionInfo>[];
  ready: boolean;
  /** The workspace the list belongs to: a new one starts afresh, with nothing "ended". */
  scope: string | null;
  /** This person's id, so their own sessions say "set up by you". */
  me?: string;
  /** The session open in Creative now, if any. */
  inSession?: string | null;
  hidden: boolean;
  host?: DoorHost;
}

/** Keeps the one top-band entry for the sessions on now. Renders nothing. */
export function useLiveDoor({ on, entries, ready, scope, me, inSession, hidden, host: given }: LiveDoorProps): void {
  const host = useRef(given ?? defaultHost()).current;
  const s = useRef({
    scope: null as string | null,
    prev: [] as DoorRow[],
    ghosts: [] as Ghost[],
    seen: new Map<string, number>(),
    closed: new Set<string>(),
    active: false,
    sent: "",
    view: null as DoorView | null,
    waveFrom: 0,
    waveDue: 0,
    timer: undefined as ReturnType<typeof setTimeout> | undefined,
    chain: Promise.resolve() as Promise<unknown>,
  }).current;
  const props = useRef({ on, entries, ready, scope, me, inSession, hidden });
  props.current = { on, entries, ready, scope, me, inSession, hidden };

  const send = (f: () => Promise<unknown>) => { s.chain = s.chain.then(f).catch(() => undefined); };
  const quiet = () => {
    if (!s.active) return;
    s.active = false; s.sent = ""; s.view = null;
    const a = host.activities;
    if (a) send(() => a.end(DOOR_ID, { dismissAfterMs: 0 }));
  };

  const run = () => {
    const p = props.current, a = host.activities, now = host.now();
    if (s.timer !== undefined) { clearTimeout(s.timer); s.timer = undefined; }
    // A new workspace: its sessions are not arrivals and the old ones did not end.
    if (p.scope !== s.scope) { quiet(); s.scope = p.scope; s.prev = []; s.ghosts = []; s.seen.clear(); s.closed.clear(); s.waveDue = 0; s.waveFrom = 0; }
    if (!p.ready || !a) { quiet(); return; }
    const rows = liveRows(listSessions(p.entries, now));
    const before = s.prev;
    s.ghosts = nextGhosts(before, rows, s.ghosts, now);
    const came = arrivals(before, rows);
    s.prev = rows;
    for (const r of came) if (!s.seen.has(r.session)) s.seen.set(r.session, now);
    const live = new Set(rows.map((r) => r.session));
    for (const id of [...s.seen.keys()]) if (!live.has(id) && !s.ghosts.some((g) => g.session === id)) s.seen.delete(id);
    for (const id of [...s.closed]) if (!live.has(id)) s.closed.delete(id);
    // A session that was not there when the person closed the entry opens the door again.
    if (came.some((r) => !s.closed.has(r.session))) s.closed.clear();
    // Wake again when the clock changes what is on, when a ghost fades, and every minute to keep the times true.
    const wake = [nextBoundary(p.entries.map((e) => e.value), now), ...s.ghosts.map((g) => g.until), s.active ? now + REFRESH_MS : undefined]
      .filter((t): t is number => t !== undefined && t > now);
    if (wake.length) s.timer = setTimeout(run, Math.min(...wake) - now + 5);
    if (!p.on || !p.hidden) { quiet(); return; }
    if (rows.length > 0 && rows.every((r) => s.closed.has(r.session))) { s.active = false; s.sent = ""; s.view = null; return; }
    // Waves: arrivals gather for WAVE_MS (never past MAX_WAVE_MS from the first), unless the entry must change for another reason.
    if (came.length > 0 && s.active) {
      if (s.waveDue <= now) s.waveFrom = now;
      s.waveDue = Math.min(now + WAVE_MS, s.waveFrom + MAX_WAVE_MS);
    }
    if (s.waveDue > now) {
      if (s.timer !== undefined) clearTimeout(s.timer);
      s.timer = setTimeout(run, s.waveDue - now + 5);
      return;
    }
    const fresh = new Set([...s.seen].filter(([, at]) => now - at < FRESH_MS).map(([id]) => id));
    const view = doorView(rows, { now, inSession: p.inSession ?? null, ...(p.me !== undefined ? { me: p.me } : {}), ghosts: s.ghosts, fresh });
    if (!view) {
      if (!s.active) return;
      const final = endWords(s.ghosts);
      s.active = false; s.sent = ""; s.view = null;
      send(() => a.end(DOOR_ID, final ? { final, dismissAfterMs: GHOST_MS } : { dismissAfterMs: 0 }));
      return;
    }
    const fields = doorFields(view, now);
    // Compare without the stale time, which moves on every refresh.
    const key = JSON.stringify({ ...fields, staleAt: 0 });
    const refresh = s.active && key === s.sent;
    s.view = view;
    if (refresh) { send(() => a.update(DOOR_ID, { staleAt: fields.staleAt })); return; }
    s.sent = key;
    if (s.active) send(() => a.update(DOOR_ID, fields));
    else { s.active = true; send(() => a.start({ id: DOOR_ID, kind: "call", ...startFields(fields) })); }
  };

  useEffect(() => { run(); }, [on, entries, ready, scope, me, inSession, hidden]);

  useEffect(() => {
    const a = host.activities;
    if (!a) return undefined;
    const offAction = a.onAction((e) => {
      if (e.id !== DOOR_ID) return undefined;
      const pick = s.view?.actions.find((x) => x.id === e.action);
      const row = pick && s.prev.find((r) => r.session === pick.session);
      if (!row) return { ok: false };
      host.openView({ app: APP_ID.creative, view: "main", params: { session: row.session, title: row.title, kind: row.kind, ...(row.starts !== undefined && row.ends !== undefined ? { starts: row.starts, ends: row.ends } : {}) } });
      return { ok: true };
    });
    const offDismiss = a.onDismiss((e) => {
      if (e.id !== DOOR_ID) return undefined;
      // Closed stays closed until another session goes live.
      s.closed = new Set(s.prev.map((r) => r.session));
      s.active = false; s.sent = ""; s.view = null;
      return { ok: true };
    });
    return () => {
      offAction(); offDismiss();
      if (s.timer !== undefined) clearTimeout(s.timer);
      s.timer = undefined;
      quiet();
    };
  }, []);
}
