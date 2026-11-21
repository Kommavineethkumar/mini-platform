// Live walkthrough (Prompt 41) over `mini.collab`: one team room per walkthrough, three entries (core/walkthrough.ts
// `walkthroughProblem`). The presenter writes `meta` (who presents, when it ended), `access` (who is invited) and `step` (the
// page and highlight shared last). A teammate never writes an entry: they read, and tell the presenter their mode and the
// step they show through presence `live` — step numbers, never an address.
//
// The Portal stamps every entry's `by` from the writer's token. A teammate learns who presents from the invitation, never
// from the room, and trusts only that person's entries: a project member who overwrites one cannot steer anyone's Browser.
import type { CollabRoom, MiniCollab } from "@mini/sdk";
import {
  WALKTHROUGH_LIMITS, followReducer, followerSignal, initialFollow, parseFollowerSignal, stepFrom, walkthroughProblem,
  type FollowAction, type FollowerSignal, type FollowState, type WalkthroughAccess, type WalkthroughEntry,
  type WalkthroughMeta, type WalkthroughPerson, type WalkthroughStep,
} from "./core/walkthrough";

export type WalkthroughRoom = CollabRoom<WalkthroughEntry, never>;
type Room = Pick<WalkthroughRoom, "scope" | "get" | "update" | "presence" | "setPresence" | "subscribe" | "close">;

/** Opens (or joins) the walkthrough room `name` in the app's current team scope. */
export const openWalkthroughRoom = (collab: MiniCollab, name: string): Promise<WalkthroughRoom> =>
  collab.room<WalkthroughEntry, never>(name, { validate: walkthroughProblem });

function selfOf(room: Room): WalkthroughPerson {
  const self = room.scope.self;
  if (room.scope.kind === "personal" || !self) throw new Error("A walkthrough needs a team workspace or project.");
  return { id: self.id, name: self.name };
}

/** The value of an entry written by `by`, if it is well formed. */
function entryBy<V extends WalkthroughEntry>(room: Room, id: "meta" | "access" | "step", by: string): V | null {
  const e = room.get(id);
  return e && e.by === by && walkthroughProblem(id, e.value) === null ? (e.value as V) : null;
}

// ---------------------------------------------------------------- presenter

export interface FollowerView { id: string; name: string; signal: FollowerSignal | null }

export interface Presenter {
  /** Adds people to the invited list (never the presenter; at most `WALKTHROUGH_LIMITS.guests`). */
  invite(people: WalkthroughPerson[]): Promise<void>;
  /** Takes a person off the invited list: their Browser stops following at once. */
  revoke(id: string): Promise<void>;
  guests(): WalkthroughPerson[];
  /** Publishes a tab and the selected text as the next step; the reason when it cannot be shared, else null. */
  share(tab: { url: string; title: string; private: boolean }, highlight?: string): Promise<string | null>;
  end(): Promise<void>;
  /** Invited teammates in the room now, one row per person (their latest session). */
  followers(): FollowerView[];
  subscribe(cb: () => void): () => void;
  close(): void;
}

export async function present(room: Room, title: string, now: () => number = Date.now): Promise<Presenter> {
  const self = selfOf(room);
  const meta = room.get("meta");
  if (meta && meta.by !== self.id) throw new Error("Someone else is presenting this walkthrough.");
  if (meta && (meta.value as WalkthroughMeta).ended !== undefined) throw new Error("This walkthrough has ended.");
  if (!meta) {
    const value: WalkthroughMeta = { title: title.trim().slice(0, WALKTHROUGH_LIMITS.titleChars) || "Walkthrough", started: now() };
    await room.update("meta", value, { ifSeq: 0 });
  }

  // The presenter's own copy of what they published. Teammates ignore an entry anyone else writes, so when someone
  // overwrites one, the copy goes back in for whoever joins next; step numbers never restart.
  const own: { meta: WalkthroughMeta | null; access: WalkthroughAccess; step: WalkthroughStep | null } = {
    meta: entryBy<WalkthroughMeta>(room, "meta", self.id),
    access: entryBy<WalkthroughAccess>(room, "access", self.id) ?? { guests: [] },
    step: entryBy<WalkthroughStep>(room, "step", self.id),
  };
  const put = async <K extends keyof typeof own>(id: K, value: NonNullable<(typeof own)[K]>) => {
    own[id] = value;
    await room.update(id, value);
  };
  const repair = () => {
    for (const id of ["meta", "access", "step"] as const) {
      const mine = own[id], e = room.get(id);
      // A repair that fails (offline, access lost) is retried by the next change; nobody is waiting on it.
      if (mine && e && e.by !== self.id) room.update(id, mine).catch(() => undefined);
    }
  };
  const unsubs: (() => void)[] = [room.subscribe("change", repair)];
  repair();

  return {
    guests: () => own.access.guests,
    async invite(people) {
      const byId = new Map(own.access.guests.map((g) => [g.id, g]));
      for (const p of people) if (p.id !== self.id && !byId.has(p.id)) byId.set(p.id, { id: p.id, name: p.name.slice(0, WALKTHROUGH_LIMITS.titleChars) });
      await put("access", { guests: [...byId.values()].slice(0, WALKTHROUGH_LIMITS.guests) });
    },
    async revoke(id) {
      const list = own.access.guests;
      if (list.some((g) => g.id === id)) await put("access", { guests: list.filter((g) => g.id !== id) });
    },
    async share(tab, highlight) {
      const next = stepFrom(tab, highlight, (own.step?.seq ?? 0) + 1, now());
      if (!next.ok) return next.reason;
      await put("step", next.step);
      return null;
    },
    async end() {
      if (own.meta && own.meta.ended === undefined) await put("meta", { ...own.meta, ended: now() });
    },
    followers() {
      const invited = new Set(own.access.guests.map((g) => g.id));
      const latest = new Map<string, FollowerView & { at: number }>();
      for (const p of room.presence()) {
        if (!invited.has(p.id) || (latest.get(p.id)?.at ?? -Infinity) > p.at) continue;
        latest.set(p.id, { id: p.id, name: p.name, signal: parseFollowerSignal(p.live), at: p.at });
      }
      return [...latest.values()].map(({ id, name, signal }) => ({ id, name, signal }));
    },
    subscribe(cb) {
      const offs = [room.subscribe("change", cb), room.subscribe("presence", cb)];
      const off = () => offs.forEach((f) => f());
      unsubs.push(off);
      return off;
    },
    close() {
      unsubs.splice(0).forEach((f) => f());
      room.close();
    },
  };
}

// ---------------------------------------------------------------- teammate

export interface Follower {
  state(): FollowState;
  /** Stop following to look around; published steps keep arriving and wait. */
  explore(): void;
  /** Back to the presenter's latest step. */
  rejoin(): void;
  /** The teammate's own Browser opened step `seq`. */
  opened(seq: number): void;
  /** The teammate's own Browser could not open step `seq` (e.g. "403 Forbidden"); it is never retried with anyone else's sign-in. */
  failed(seq: number, reason: string): void;
  subscribe(cb: (s: FollowState) => void): () => void;
  close(): void;
}

/** Follows the walkthrough `presenter` (their person id, as the invitation names them) publishes in `room`. */
export function follow(room: Room, presenter: string): Follower {
  const self = selfOf(room);
  const subs = new Set<(s: FollowState) => void>();
  let s = initialFollow(), signalSent = "";

  const apply = (a: FollowAction) => {
    const next = followReducer(s, a);
    if (next === s) return;
    s = next;
    const signal = followerSignal(s), sent = JSON.stringify(signal);
    if (sent !== signalSent) { signalSent = sent; room.setPresence({ live: signal ? { ...signal } : null }); }
    subs.forEach((cb) => cb(s));
  };

  const read = () => {
    const access = entryBy<WalkthroughAccess>(room, "access", presenter);
    if (access) apply({ type: "access", guests: access.guests, self: self.id });
    const step = entryBy<WalkthroughStep>(room, "step", presenter);
    if (step) apply({ type: "step", step });
    if (entryBy<WalkthroughMeta>(room, "meta", presenter)?.ended !== undefined) apply({ type: "ended" });
  };

  const seen = (peers: { id: string }[]) => apply({ type: "presenter", here: peers.some((p) => p.id === presenter) });

  const offs = [room.subscribe("change", read), room.subscribe("presence", (e) => seen(e.peers))];
  read();
  const peers = room.presence();
  if (peers.length) seen(peers);

  return {
    state: () => s,
    explore: () => apply({ type: "explore" }),
    rejoin: () => apply({ type: "rejoin" }),
    opened: (seq) => apply({ type: "opened", seq }),
    failed: (seq, reason) => apply({ type: "failed", seq, reason }),
    subscribe(cb) { subs.add(cb); return () => { subs.delete(cb); }; },
    close() {
      offs.splice(0).forEach((f) => f());
      subs.clear();
      room.close();
    },
  };
}
