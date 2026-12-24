// Say it, land it (Labs, labs.sayland; docs/design/mini-vision/mobile.html#say-it-land-it), the Mac's pure part. The phone's
// side and everything both ends share (the digest, the wire, the word rules) is apps/remote/src/sayland.ts; the runtime here
// is state/saylandStore.ts. This file: which words of a Room the digest carries, whether a capture lands now or waits for its
// Room, and the small record the shell keeps of captures (waiting, landed, what the phone is told).
import type { CaptureWire, DigestSource, LandResult, LandTo, ResultState } from "../../../../apps/remote/src/sayland";
import { MAX_RESULTS, parseWire } from "../../../../apps/remote/src/sayland";
import type { Room } from "./rooms";

/** A Room as the digest sees it: its name and the titles of what it holds (tabs it remembers, members). Never an address. */
export function digestSource(r: Room): DigestSource {
  const titles: string[] = [];
  for (const t of Object.values(r.tabs)) {
    if (!t) continue;
    if (t.active?.title) titles.push(t.active.title);
    for (const e of t.recent) if (e.title) titles.push(e.title);
  }
  for (const m of r.members) if (m.title) titles.push(m.title);
  return { id: r.id, name: r.name, titles };
}

export type Landing = { kind: "now" } | { kind: "wait"; reason: string };

/** A capture lands at once when it is for what is on screen or for the Room open now; otherwise it waits for its Room. */
export function landingFor(c: CaptureWire, w: { current: string | null; rooms: readonly { id: string; name: string }[] }): Landing {
  if (c.room === null || c.room === w.current) return { kind: "now" };
  const room = w.rooms.find((r) => r.id === c.room);
  if (room) return { kind: "wait", reason: `It lands when ${room.name} is open on your computer.` };
  return { kind: "wait", reason: `${c.roomName || "That Room"} is not in the workspace open on your computer. It lands when it is open.` };
}

/** One capture that landed: enough to take it back (the same line out of the same app). */
export interface Landed {
  id: string; to: LandTo; line: string; roomName: string;
  /** The Room it landed in (null: no Room was open), so Undo is only tried where the line is. Absent on older records. */
  room?: string | null;
}

export interface SayState {
  v: 1;
  /** Captures waiting for their Room, oldest first. */
  inbox: CaptureWire[];
  /** What the phone is told, newest last. */
  results: LandResult[];
  landed: Landed[];
  /** Ids already taken, so a capture sent twice lands once. */
  seen: string[];
}

export const MAX_INBOX = 20;
export const MAX_SEEN = 60;
export const emptySay = (): SayState => ({ v: 1, inbox: [], results: [], landed: [], seen: [] });

/** Record what happened to a capture; the oldest results go first, never one still waiting in the inbox. */
export function withResult(s: SayState, r: LandResult): SayState {
  const results = [...s.results.filter((x) => x.id !== r.id), r];
  while (results.length > MAX_RESULTS) {
    const i = results.findIndex((x) => x.state !== "waiting" || !s.inbox.some((c) => c.id === x.id));
    results.splice(Math.max(i, 0), 1);
  }
  return { ...s, results };
}

export const resultOf = (c: CaptureWire, state: ResultState, reason?: string): LandResult =>
  ({ id: c.id, state, roomName: c.roomName || "what is open on your computer", to: c.to, ...(reason ? { reason } : {}) });

/** Take a capture in: false when it was seen before (the phone sent it again). */
export function admit(s: SayState, c: CaptureWire): SayState | null {
  if (s.seen.includes(c.id)) return null;
  return { ...s, seen: [...s.seen, c.id].slice(-MAX_SEEN) };
}

export const toInbox = (s: SayState, c: CaptureWire): SayState => ({ ...s, inbox: [...s.inbox.filter((x) => x.id !== c.id), c].slice(-MAX_INBOX) });
export const fromInbox = (s: SayState, id: string): SayState => ({ ...s, inbox: s.inbox.filter((x) => x.id !== id) });
export const withLanded = (s: SayState, l: Landed): SayState => ({ ...s, landed: [...s.landed.filter((x) => x.id !== l.id), l].slice(-MAX_RESULTS) });

/** The waiting captures for the Room open now (or for what is on screen), oldest first. */
export const dueNow = (s: SayState, current: string | null): CaptureWire[] => s.inbox.filter((c) => c.room === null || c.room === current);

/** The record read back from storage; anything malformed reads as empty. */
export function parseSay(raw: unknown): SayState {
  const s = emptySay();
  if (!raw || typeof raw !== "object") return s;
  const r = raw as Record<string, unknown>;
  if (r.v !== 1) return s;
  const inbox = Array.isArray(r.inbox) ? r.inbox.map(parseWire).filter((c): c is CaptureWire => c?.kind === "capture").slice(-MAX_INBOX) : [];
  const results = Array.isArray(r.results) ? r.results.filter((x): x is LandResult => !!x && typeof x === "object" && typeof (x as LandResult).id === "string" && ["landed", "waiting", "held", "undone"].includes((x as LandResult).state)).slice(-MAX_RESULTS) : [];
  const landed = Array.isArray(r.landed) ? r.landed.filter((x): x is Landed => !!x && typeof x === "object" && typeof (x as Landed).id === "string" && typeof (x as Landed).line === "string" && ((x as Landed).to === "notes" || (x as Landed).to === "agent")).slice(-MAX_RESULTS) : [];
  const seen = Array.isArray(r.seen) ? r.seen.filter((x): x is string => typeof x === "string").slice(-MAX_SEEN) : [];
  return { v: 1, inbox, results, landed, seen };
}
