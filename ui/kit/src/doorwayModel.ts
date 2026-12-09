// Doorway, the model: who is arriving, who is here, who just left and who came back, from one presence list to the next.
// Pure and clock-free (callers pass `now`), so the motion in doorway.tsx and the words it announces are tested here.
//
// The rules, in the order a room sees them:
// - The first list is the people already here when you look: they unfold from the first place ("unfold"), with no
//   announcement, since nobody arrived.
// - A new person steps in ("enter"). Arrivals close together form one wave: each starts a beat after the one before,
//   even when the room reports them one at a time, so five people joining at once read as a line, not a flash.
// - Someone who leaves does not vanish: they stay as a ghost ("leaving") for a short grace, then fold away.
// - Coming back inside that grace, on the same session or a new one, is a return ("back"), not a leave and a join: a
//   dropped connection does not make a person blink out and walk in again.
// - Order is stable: people keep their place while others come and go, and newcomers join at the end.

/** What the model needs of a peer; an SDK `CollabPeer` and a live-session person both fit. */
export interface DoorPeerLike { id: string; name: string; session?: string }

export type DoorPhase = "unfold" | "enter" | "here" | "back" | "leaving";

export interface DoorItem<P extends DoorPeerLike = DoorPeerLike> {
  /** `session ?? id`: one place per open session, as the presence stack draws them. */
  key: string;
  id: string;
  /** The peer as last seen (a ghost keeps where its pointer last was). */
  peer: P;
  phase: DoorPhase;
  /** When this phase began (ms). */
  since: number;
  /** How long after `since` its motion starts (ms): the place in its wave. */
  delay: number;
}

export interface DoorEvent<P extends DoorPeerLike = DoorPeerLike> { kind: "join" | "leave" | "back"; peer: P }

export interface DoorTrack<P extends DoorPeerLike = DoorPeerLike> { items: DoorItem<P>[] }

export interface DoorOpts {
  /** How long someone who left stays as a ghost, and how long a return still counts as coming back (ms). */
  graceMs?: number;
  /** The beat between two arrivals of one wave (ms). */
  staggerMs?: number;
  /** How long an arrival's motion is given before it counts as here (ms). */
  settleMs?: number;
  /** A wave never waits longer than this many beats: the tenth of ten people still arrives promptly. */
  maxBeats?: number;
}

export const DOOR = { graceMs: 6000, staggerMs: 70, settleMs: 900, maxBeats: 6 } as const;

const opts = (o: DoorOpts = {}) => ({ ...DOOR, ...o });
export const doorKey = (p: DoorPeerLike): string => p.session ?? p.id;

/** Every place for one list, de-duplicated by key (a room that lists a session twice draws it once). */
function unique<P extends DoorPeerLike>(peers: readonly P[]): P[] {
  const seen = new Set<string>();
  return peers.filter((p) => { const k = doorKey(p); if (seen.has(k)) return false; seen.add(k); return true; });
}

/**
 * The next track for a new presence list, and what changed. Pass `null` the first time: everyone listed is already
 * here and unfolds, and nothing is announced.
 */
export function trackPresence<P extends DoorPeerLike>(prev: DoorTrack<P> | null, peers: readonly P[], now: number, o?: DoorOpts): { track: DoorTrack<P>; events: DoorEvent<P>[] } {
  const c = opts(o);
  const list = unique(peers);
  if (!prev) {
    return { track: { items: list.map((p, i) => ({ key: doorKey(p), id: p.id, peer: p, phase: "unfold", since: now, delay: Math.min(i, c.maxBeats) * c.staggerMs })) }, events: [] };
  }
  const next = new Map(list.map((p) => [doorKey(p), p] as const));
  const events: DoorEvent<P>[] = [];
  const items: DoorItem<P>[] = [];
  for (const it of prev.items) {
    const p = next.get(it.key);
    if (p) {
      if (it.phase === "leaving") { items.push({ ...it, peer: p, phase: "back", since: now, delay: 0 }); events.push({ kind: "back", peer: p }); }
      else items.push(it.peer === p ? it : { ...it, peer: p });
    } else if (it.phase !== "leaving") {
      items.push({ ...it, phase: "leaving", since: now, delay: 0 });
      events.push({ kind: "leave", peer: it.peer });
    } else items.push(it);
  }
  const placed = new Set(items.map((i) => i.key));
  // The wave so far: the latest moment an arrival still waiting to move is due to start.
  let lastStart = -Infinity;
  for (const it of items) if (it.phase === "enter" || it.phase === "unfold") lastStart = Math.max(lastStart, it.since + it.delay);
  for (const p of list) {
    const key = doorKey(p);
    if (placed.has(key)) continue;
    placed.add(key);
    // The same person on a new session, while their old one is still a ghost: they came back.
    const ghost = items.findIndex((it) => it.phase === "leaving" && it.id === p.id && !next.has(it.key));
    const was = items[ghost];
    if (was) {
      items[ghost] = { ...was, key, peer: p, phase: "back", since: now, delay: 0 };
      events.push({ kind: "back", peer: p });
      continue;
    }
    const due = lastStart + c.staggerMs;
    const delay = Math.min(Math.max(0, due - now), c.maxBeats * c.staggerMs);
    lastStart = now + delay;
    items.push({ key, id: p.id, peer: p, phase: "enter", since: now, delay });
    events.push({ kind: "join", peer: p });
  }
  return { track: { items }, events };
}

/** Arrivals whose motion has had its time become "here"; ghosts past the grace fold away. The same track when nothing is due. */
export function settleTrack<P extends DoorPeerLike>(track: DoorTrack<P>, now: number, o?: DoorOpts): DoorTrack<P> {
  const c = opts(o);
  let changed = false;
  const items: DoorItem<P>[] = [];
  for (const it of track.items) {
    if (it.phase === "leaving" && now - it.since >= c.graceMs) { changed = true; continue; }
    if ((it.phase === "enter" || it.phase === "unfold" || it.phase === "back") && now - it.since - it.delay >= c.settleMs) { changed = true; items.push({ ...it, phase: "here" }); continue; }
    items.push(it);
  }
  return changed ? { items } : track;
}

/** Milliseconds until `settleTrack` would change something, or null when everyone is settled. */
export function nextSettle(track: DoorTrack, now: number, o?: DoorOpts): number | null {
  const c = opts(o);
  let at = Infinity;
  for (const it of track.items) {
    if (it.phase === "leaving") at = Math.min(at, it.since + c.graceMs);
    else if (it.phase !== "here") at = Math.min(at, it.since + it.delay + c.settleMs);
  }
  return at === Infinity ? null : Math.max(0, at - now);
}

const firstName = (name: string): string => name.trim().split(/\s+/)[0] || "Someone";

/** "Asha", "Asha and Ben", "Asha, Ben and Chen", "Asha, Ben and 3 others". */
export function namesList(names: readonly string[], show = 2): string {
  const n = names.map(firstName);
  if (n.length <= 1) return n[0] ?? "";
  if (n.length <= show + 1) return `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`;
  const rest = n.length - show;
  return `${n.slice(0, show).join(", ")} and ${rest} others`;
}

/**
 * What one batch of changes says aloud: "Asha joined." "Asha and Ben joined. Chen left." A return says nothing: for
 * the people already here, nothing changed.
 */
export function doorSentence(events: readonly DoorEvent[]): string {
  const ids = (k: DoorEvent["kind"]) => [...new Map(events.filter((e) => e.kind === k).map((e) => [e.peer.id, e.peer.name] as const)).values()];
  const joined = ids("join"), left = ids("leave");
  const parts: string[] = [];
  if (joined.length) parts.push(`${namesList(joined)} joined.`);
  if (left.length) parts.push(`${namesList(left)} left.`);
  return parts.join(" ");
}

/**
 * What changed while you were not looking, net of the comings and goings in between: someone who joined and left again
 * "came and went"; someone who dropped and came back changed nothing. "While you were away, Asha joined and Ben left."
 */
export function awaySentence(events: readonly DoorEvent[]): string {
  const first = new Map<string, DoorEvent>(), last = new Map<string, DoorEvent>();
  for (const e of events) { if (!first.has(e.peer.id)) first.set(e.peer.id, e); last.set(e.peer.id, e); }
  const joined: string[] = [], left: string[] = [], visited: string[] = [];
  for (const [id, f] of first) {
    const l = last.get(id) ?? f;
    const startedIn = f.kind === "join", endedIn = l.kind !== "leave";
    if (startedIn && endedIn) joined.push(l.peer.name);
    else if (startedIn) visited.push(l.peer.name);
    else if (endedIn) continue; // dropped and came back
    else left.push(l.peer.name);
  }
  const parts: string[] = [];
  if (joined.length) parts.push(`${namesList(joined)} joined`);
  if (left.length) parts.push(`${namesList(left)} left`);
  if (visited.length) parts.push(`${namesList(visited)} came and went`);
  if (!parts.length) return "";
  const said = parts.length === 1 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
  return `While you were away, ${said}.`;
}
