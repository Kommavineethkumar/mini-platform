// Tell me when it's live (Labs, Creative `labsLiveNotify`): the bell a person rings on a session, the ear Creative keeps on
// the rooms of the sessions with a rung bell, and the telling. The rules are in liveNotify.ts.
//
// Listening never shows the person in a session: each followed session's room is opened with presence off, and only the
// live-session key (`mini.live`, who started it and when) is read. Nothing is written to any room and nothing is sent to
// anyone: the bells and what was already told stay on this device.
import "./liveNotify.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon, IconButton, motionLevel } from "@mini/kit";
import { LIVE_KEY, mini, parseLiveState, type MiniCollab } from "@mini/sdk";
import { roomOf, validItem, type Kind, type Opening } from "./model";
import {
  bellLabel, FOLLOWS_KEY, followsIn, GATHER_MS, hopParams, isFollowed, liveNotifyLab, markTold, noteFor, readFollows, readTold,
  toastFor, toggleFollow, TOLD_KEY, toldKey, waitBeforeToast, wayFor, type Follows, type Started, type Told,
} from "./liveNotifyRules";

const collabApi = (): MiniCollab | undefined => { try { return (mini as { collab?: MiniCollab }).collab; } catch { return undefined; } };
const scopeKey = (): string | null => { try { return collabApi()?.scope().key ?? null; } catch { return null; } };

/** Creative's `labsLiveNotify` setting, followed live. */
export function useLiveNotifyLab(): boolean {
  const [on, setOn] = useState(() => { try { return liveNotifyLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(liveNotifyLab(s))); } catch { return undefined; } }, []);
  return on;
}

// ---------------------------------------------------------------- the bells, shared by every bell and the listener

let follows: Follows = {};
let loaded: Promise<void> | null = null;
const followSubs = new Set<() => void>();
const ringSubs = new Set<(session: string) => void>();

function loadFollows(): Promise<void> {
  loaded ??= Promise.resolve().then(() => mini.kv.get(FOLLOWS_KEY)).then((raw) => { follows = readFollows(raw); for (const cb of followSubs) cb(); }, () => undefined);
  return loaded;
}

/** For tests: forget what this window loaded. */
export function resetLiveNotify(): void { follows = {}; loaded = null; }

function useFollows(): Follows {
  const [f, setF] = useState(follows);
  useEffect(() => {
    const cb = () => setF(follows);
    followSubs.add(cb);
    void loadFollows();
    cb();
    return () => { followSubs.delete(cb); };
  }, []);
  return f;
}

function useScope(): string | null {
  const [scope, setScope] = useState(scopeKey);
  // A host that cannot say when the workspace changes keeps the one it opened with.
  useEffect(() => { const c = collabApi(); if (!c) return; setScope(scopeKey()); try { return c.onScope((s) => setScope(s.key)); } catch { return undefined; } }, []);
  return scope;
}

/** A bell rings for a moment when its session goes live while the person is looking. */
function useRinging(session: string): boolean {
  const [ringing, setRinging] = useState(false);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const cb = (s: string) => {
      if (s !== session || motionLevel() === "off") return;
      setRinging(false);
      requestAnimationFrame(() => setRinging(true));
      clearTimeout(t);
      t = setTimeout(() => setRinging(false), 1_800);
    };
    ringSubs.add(cb);
    return () => { ringSubs.delete(cb); clearTimeout(t); };
  }, [session]);
  return ringing;
}

/**
 * The bell on a session: rung, Creative tells this person when someone starts the session. Nothing while the lab is off.
 * Ringing it is a choice kept on this device; nobody in the session sees it.
 */
export function FollowBell({ session, title, kind, live }: { session: string; title: string; kind: Kind; live?: boolean }) {
  const lab = useLiveNotifyLab();
  const f = useFollows();
  const scope = useScope();
  const ringing = useRinging(session);
  const [swing, setSwing] = useState(0);
  const [said, setSaid] = useState("");
  if (!lab || !scope) return null;
  const on = isFollowed(f, scope, session);
  const press = () => {
    void loadFollows().then(() => {
      const r = toggleFollow(follows, scope, { session, title, kind }, Date.now());
      follows = r.follows;
      for (const cb of followSubs) cb();
      setSwing((n) => n + 1);
      setSaid(r.on ? `I'll tell you when ${title} goes live${r.dropped ? `. ${r.dropped.title} is no longer followed` : ""}` : `You won't be told about ${title}`);
      void Promise.resolve().then(() => mini.kv.set(FOLLOWS_KEY, follows)).catch(() => undefined);
    });
  };
  return (
    <span class={`follow-bell${on ? " on" : ""}${ringing ? " ringing" : ""}${live ? " live" : ""}`} data-swing={swing % 2}>
      <button type="button" class="follow-bell-btn" aria-pressed={on} aria-label={bellLabel(title, on)} title={bellLabel(title, on)} onClick={(e) => { e.stopPropagation(); press(); }}>
        <Icon name="bell" size={14} />
      </button>
      <span class="sr-only" role="status">{said}</span>
    </span>
  );
}

// ---------------------------------------------------------------- listening and telling

interface Heard extends Started { endedAt: number | null }

const looking = (): boolean => { try { return document.visibilityState === "visible" && document.hasFocus(); } catch { return false; } };
async function dndOn(): Promise<boolean> {
  try { return (await mini.notify.dnd()).on === true; } catch { return false; /* an older host: its own Do Not Disturb still holds back native notifications */ }
}

export interface LiveNotifyProps {
  /** The session on this person's screen, if any: it is never told. */
  here: string | null;
  /** Title and kind as the list of sessions has them now, so a renamed session is told by its new name. */
  listed: (session: string) => { title: string; kind: Kind } | undefined;
  /** Open a session from the note, through the normal open. */
  onHop: (opening: Opening) => void;
}

/** Keeps an ear on the followed sessions of this workspace and tells, as liveNotify.ts says. Draws only the small note. */
export function LiveNotify({ here, listed, onHop }: LiveNotifyProps) {
  const lab = useLiveNotifyLab();
  const f = useFollows();
  const scope = useScope();
  const watched = useMemo(() => (lab ? followsIn(f, scope).map((x) => x.session).sort() : []), [lab, f, scope]);
  const [note, setNote] = useState<Started[]>([]);

  const now = useRef({ here, listed, onHop });
  now.current = { here, listed, onHop };
  const state = useRef({ told: null as Told | null, pending: [] as Heard[], held: new Map<string, Heard>(), latest: new Map<string, Heard>(), lastToast: null as number | null, gather: undefined as ReturnType<typeof setTimeout> | undefined, poll: undefined as ReturnType<typeof setInterval> | undefined });

  const told = useCallback(async (): Promise<Told> => {
    const s = state.current;
    if (!s.told) { try { s.told = readTold(await mini.kv.get(TOLD_KEY), Date.now()); } catch { s.told = {}; } }
    return s.told;
  }, []);
  const remember = useCallback((list: readonly Started[]) => {
    const s = state.current;
    s.told = markTold(s.told ?? {}, list.map((x) => toldKey(x.session, x.startedAt)), Date.now());
    void Promise.resolve().then(() => mini.kv.set(TOLD_KEY, s.told)).catch(() => undefined);
  }, []);

  const tell = useCallback(async (list: Started[], held: boolean) => {
    if (list.length === 0) return;
    remember(list);
    if (looking()) {
      for (const x of list) for (const cb of ringSubs) cb(x.session);
      setNote(list);
      return;
    }
    const t = toastFor(list, held);
    if (!t) return;
    state.current.lastToast = Date.now();
    try { await mini.notify.toast({ text: t.text, action: t.action, view: { viewId: "main", params: t.params }, deliver: true }); } catch { /* a host without toasts: the list still shows them as Live */ }
  }, [remember]);

  const flush = useCallback(async () => {
    const s = state.current;
    s.gather = undefined;
    const batch = s.pending.splice(0);
    if (batch.length === 0) return;
    const at = Date.now();
    const moment = { me: collabApi()?.scope().self?.id ?? "me", here: now.current.here, looking: looking(), dnd: await dndOn(), now: at, told: await told() };
    const go: Started[] = [];
    for (const h of batch) {
      const fresh = s.latest.get(h.session) ?? h;
      const named = { ...fresh, ...(now.current.listed(fresh.session) ?? {}) };
      const way = wayFor(named, moment).way;
      if (way === "hold") s.held.set(named.session, named);
      else if (way === "note" || way === "toast") go.push(named);
    }
    if (go.length && !moment.looking) {
      const wait = waitBeforeToast(s.lastToast, at);
      if (wait > 0) { s.pending.push(...go.map((g) => s.latest.get(g.session) ?? (g as Heard))); s.gather = setTimeout(() => void flush(), wait); return; }
    }
    await tell(go, false);
    if (s.held.size && !s.poll) {
      // Do Not Disturb is asked again each half minute while something waits for it to end.
      s.poll = setInterval(() => {
        void (async () => {
          if (await dndOn()) return;
          clearInterval(s.poll); s.poll = undefined;
          const still = [...s.held.values()].map((h) => s.latest.get(h.session) ?? h).filter((h) => h.endedAt === null && h.session !== now.current.here);
          s.held.clear();
          await tell(still.map((h) => ({ ...h, ...(now.current.listed(h.session) ?? {}) })), true);
        })();
      }, 30_000);
    }
  }, [tell, told]);

  const heard = useCallback((h: Heard) => {
    const s = state.current;
    const was = s.latest.get(h.session);
    s.latest.set(h.session, h);
    if (h.endedAt !== null) { s.held.delete(h.session); return; }
    if (was && was.startedAt === h.startedAt && was.endedAt === null) return;
    s.pending = s.pending.filter((p) => p.session !== h.session);
    s.pending.push(h);
    if (!s.gather) s.gather = setTimeout(() => void flush(), GATHER_MS);
  }, [flush]);

  // One room per followed session, read with presence off. Opened again when the bells or the workspace change.
  const key = watched.join(" ");
  useEffect(() => {
    const c = collabApi();
    if (!c || !key) return;
    const rooms: { close(): void }[] = [];
    let gone = false;
    for (const session of key.split(" ")) {
      void (async () => {
        try {
          const room = await c.room<unknown, unknown>(roomOf(session), { validate: validItem, presenceMs: 0 });
          if (gone) { room.close(); return; }
          rooms.push(room);
          const read = () => {
            const st = parseLiveState(room.arrangement()[LIVE_KEY]);
            if (!st) return;
            const f0 = followsIn(follows, scopeKey()).find((x) => x.session === session);
            heard({ session, title: st.title || f0?.title || "A session", kind: f0?.kind ?? "meeting", startedAt: st.startedAt, endedAt: st.endedAt, host: st.host });
          };
          room.subscribe("arrange", read);
          room.subscribe("status", read);
          read();
        } catch { /* a session that cannot be opened is simply not heard */ }
      })();
    }
    return () => { gone = true; for (const r of rooms) r.close(); };
  }, [key, heard]);

  useEffect(() => () => { const s = state.current; clearTimeout(s.gather); clearInterval(s.poll); }, []);

  // The note goes by itself after a while, unless the pointer or focus is on it.
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (note.length === 0 || held) return;
    const t = setTimeout(() => setNote([]), 12_000);
    return () => clearTimeout(t);
  }, [note, held]);
  // A note about the session now on screen has nothing left to say.
  useEffect(() => { if (here && note.some((n) => n.session === here)) setNote((n) => n.filter((x) => x.session !== here)); }, [here, note]);

  if (!lab || note.length === 0) return null;
  const first = note[0];
  const more = note.length - 1;
  return (
    <aside class="live-note" aria-label="A session you follow is live" onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)} onFocusIn={() => setHeld(true)} onFocusOut={() => setHeld(false)}>
      <span class="live-note-bell" aria-hidden="true"><Icon name="bell" size={14} /></span>
      <span class="live-note-text" role="status">
        <span class="live-dot" aria-hidden="true" />
        {noteFor(first)}{more > 0 ? ` (and ${more} more)` : ""}
      </span>
      <button type="button" class="live-note-hop" onClick={() => { setNote([]); now.current.onHop({ ...hopParams(first) }); }}>Hop in</button>
      <IconButton icon="x" label="Close" onClick={() => setNote([])} />
    </aside>
  );
}
