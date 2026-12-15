// Live walkthrough (Prompt 41) over `mini.collab`: one team room per walkthrough, three entries (core/walkthrough.ts
// `walkthroughProblem`). The presenter writes `meta` (who presents, when it ended), `access` (who is invited) and `step` (the
// page and highlight shared last). A teammate never writes an entry: they read, and tell the presenter their mode and the
// step they show through presence `live` — step numbers, never an address.
//
// The Portal stamps every entry's `by` from the writer's token. A teammate learns who presents from the invitation, never
// from the room, and trusts only that person's entries: a project member who overwrites one cannot steer anyone's Browser.
import type { CollabRoom, MiniCollab } from "@mini/sdk";
import { COLLAB_LIMITS, COLLAB_ROOM_NAME, type CollabScope } from "@mini/types";
import {
  WALKTHROUGH_LIMITS, followReducer, followerSignal, initialFollow, parseFollowerSignal, stepFrom, walkthroughProblem,
  type FollowAction, type FollowerSignal, type FollowState, type WalkthroughAccess, type WalkthroughEntry,
  type WalkthroughMeta, type WalkthroughPerson, type WalkthroughStep,
} from "./core/walkthrough";

export type WalkthroughRoom = CollabRoom<WalkthroughEntry, never>;
type Room = Pick<WalkthroughRoom, "scope" | "get" | "update" | "presence" | "setPresence" | "subscribe" | "close">;

/** Opens (or joins) the walkthrough room `name` in the app's current team scope. */
export const openWalkthroughRoom = (collab: MiniCollab, name: string, options?: { observeSteps: true }): Promise<WalkthroughRoom> =>
  collab.room<WalkthroughEntry, never>(name, {
    validate: walkthroughProblem, ...(options?.observeSteps ? { liveSnapshotIds: ["meta", "access", "step"] } : {}),
  });

/** A fresh room name, so two walkthroughs in one project never share a room. */
export const newWalkthroughRoomName = (): string => `walkthrough-${crypto.randomUUID().slice(0, 13)}`;

// ---------------------------------------------------------------- invitation
//
// The presenter copies an invite code to a teammate by any channel they like. It names the room and the presenter's id —
// no address, sign-in or secret — so a teammate trusts only that person's entries. Opening the room puts the teammate on
// the presenter's waiting list; nothing is shown until the presenter adds them to the invited list.

export interface WalkthroughInvite { room: string; presenter: string }

const INVITE_PREFIX = "walkthrough:";
const PERSON_ID_CHARS = 128;

export const inviteCode = (invite: WalkthroughInvite): string =>
  `${INVITE_PREFIX}${invite.room}/${encodeURIComponent(invite.presenter)}`;

/** The invitation in a pasted code, or null when it is not one. */
export function parseInviteCode(text: string): WalkthroughInvite | null {
  const code = text.trim();
  if (!code.startsWith(INVITE_PREFIX)) return null;
  const [room = "", id = "", ...rest] = code.slice(INVITE_PREFIX.length).split("/");
  if (rest.length > 0 || !COLLAB_ROOM_NAME.test(room)) return null;
  let presenter: string;
  try { presenter = decodeURIComponent(id); } catch { return null; }
  return presenter && presenter.length <= PERSON_ID_CHARS ? { room, presenter } : null;
}

/**
 * How the teammate's Browser opens published steps for the room's `scope`: in their own identity, never the presenter's.
 * Project-scoped identities (Prompt 33) are not built yet, so today that is the normal, non-private store; this stays
 * the single place that picks it.
 */
export const identityFor = (_scope: CollabScope): { private: false } => ({ private: false });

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

type Peer = ReturnType<Room["presence"]>[number];

/** One row per person in the room — their latest session — for whom `keep` holds. */
function people(room: Room, keep: (id: string) => boolean): Peer[] {
  const latest = new Map<string, Peer>();
  for (const p of room.presence()) if (keep(p.id) && (latest.get(p.id)?.at ?? -Infinity) <= p.at) latest.set(p.id, p);
  return [...latest.values()];
}

// ---------------------------------------------------------------- presenter

export interface FollowerView { id: string; name: string; signal: FollowerSignal | null }

export type EndStatus = "active" | "pending" | "refused" | "confirmed";
export interface Presenter {
  readonly self: WalkthroughPerson;
  /** Adds people to the invited list (never the presenter; at most `WALKTHROUGH_LIMITS.guests`). */
  invite(people: WalkthroughPerson[]): Promise<void>;
  /** Takes a person off the invited list: their Browser stops following at once. */
  revoke(id: string): Promise<void>;
  guests(): WalkthroughPerson[];
  /** Publishes the tab and selected text as the next step. Null only once confirmed; otherwise a status for the presenter. */
  share(tab: { url: string; title: string; private: boolean }, highlight?: string): Promise<string | null>;
  end(): Promise<EndStatus>;
  /** The room may queue End offline: the presenter's bar stays until the exact end is acknowledged. */
  endStatus(): EndStatus;
  /** Invited teammates in the room now, one row per person (their latest session). */
  followers(): FollowerView[];
  /** People in the room who are not invited yet, one row per person: they see nothing until invited. */
  waiting(): WalkthroughPerson[];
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
    return room.update(id, value);
  };
  // Calculate each guest edit after the prior one settles. The room rolls back a rejected
  // optimistic update; mirror that here so a later invite or retry doesn't build on the refused list.
  let guestWrites = Promise.resolve();
  const editGuests = (edit: (previous: WalkthroughAccess) => WalkthroughAccess | undefined) => {
    const write = guestWrites.then(async () => {
      const before = own.access;
      const next = edit(before);
      if (!next) return;
      try { await put("access", next); }
      catch (error) {
        own.access = entryBy<WalkthroughAccess>(room, "access", self.id) ?? before;
        throw error;
      }
    });
    guestWrites = write.catch(() => {});
    return write;
  };
  let ending: Promise<EndStatus> | undefined;
  let pendingEnd: WalkthroughMeta | undefined;
  let refused = false;
  const matchesEnd = (value: WalkthroughEntry | undefined, intended: WalkthroughMeta): boolean =>
    !!value && walkthroughProblem("meta", value) === null && "started" in value
    && value.started === intended.started && value.ended === intended.ended && value.title === intended.title;
  const endStatus = (): EndStatus => {
    if (pendingEnd) {
      const shown = room.get("meta");
      if (shown && !shown.pending && shown.by === self.id && matchesEnd(shown.value, pendingEnd)) {
        own.meta = pendingEnd;
        pendingEnd = undefined;
      }
    }
    return pendingEnd ? "pending" : own.meta?.ended !== undefined ? "confirmed" : refused ? "refused" : "active";
  };
  const repair = () => {
    for (const id of ["meta", "access", "step"] as const) {
      const mine = own[id], e = room.get(id);
      // A repair that fails (offline, access lost) is retried by the next change; nobody is waiting on it.
      if (id === "meta" && (pendingEnd || refused)) continue;
      if (mine && e && e.by !== self.id) room.update(id, mine).catch(() => undefined);
    }
  };
  const unsubs: (() => void)[] = [
    room.subscribe("change", repair),
    room.subscribe("conflict", ({ id, mine, theirs }) => {
      const intended = pendingEnd;
      if (id !== "meta" || !intended || !matchesEnd(mine, intended) || room.scope.self?.id !== self.id) return;
      // The exact End might already be stored after a replay. Otherwise, an explicit refusal
      // ends only the local attempt; it does not end the walkthrough for anyone.
      if (theirs.by === self.id && theirs.seq > 0 && !theirs.pending && matchesEnd(theirs.value, intended)) {
        own.meta = intended;
      } else refused = true;
      pendingEnd = undefined;
    }),
  ];
  repair();

  return {
    self,
    guests: () => own.access.guests,
    invite(people) {
      return editGuests(({ guests }) => {
        if (ending || endStatus() !== "active") throw new Error("This walkthrough is ending or has ended.");
        const byId = new Map(guests.map((g) => [g.id, g]));
        for (const p of people) if (p.id !== self.id && !byId.has(p.id)) byId.set(p.id, { id: p.id, name: p.name.slice(0, WALKTHROUGH_LIMITS.titleChars) });
        const next = [...byId.values()].slice(0, WALKTHROUGH_LIMITS.guests);
        return next.length === guests.length ? undefined : { guests: next };
      });
    },
    revoke(id) {
      return editGuests(({ guests }) => guests.some((g) => g.id === id) ? { guests: guests.filter((g) => g.id !== id) } : undefined);
    },
    async share(tab, highlight) {
      if (ending || endStatus() !== "active") return "This walkthrough is ending or has ended.";
      const next = stepFrom(tab, highlight, (own.step?.seq ?? 0) + 1, now());
      if (!next.ok) return next.reason;
      const receipt = await put("step", next.step);
      return receipt.pending ? "Page share is queued and not yet confirmed by Portal." : null;
    },
    async end() {
      if (ending) return ending;
      const status = endStatus();
      if ((status !== "active" && status !== "refused") || !own.meta) return status;
      const ended = { ...own.meta, ended: now() };
      pendingEnd = ended;
      refused = false;
      ending = room.update("meta", ended).then((receipt) => {
        if (!receipt.pending) { own.meta = ended; pendingEnd = undefined; refused = false; }
        return endStatus();
      }).catch((error) => {
        pendingEnd = undefined;
        if (status === "refused") refused = true;
        throw error;
      }).finally(() => { ending = undefined; });
      return ending;
    },
    endStatus,
    followers() {
      const invited = new Set(own.access.guests.map((g) => g.id));
      return people(room, (id) => invited.has(id)).map((p) => ({ id: p.id, name: p.name, signal: parseFollowerSignal(p.live) }));
    },
    waiting() {
      const invited = new Set(own.access.guests.map((g) => g.id));
      return people(room, (id) => id !== self.id && !invited.has(id)).map((p) => ({ id: p.id, name: p.name }));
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
export function follow(room: Room, presenter: string, options?: { paused?: boolean }): Follower {
  const self = selfOf(room);
  const subs = new Set<(s: FollowState) => void>();
  let s = initialFollow(), signalSent = "";
  if (options?.paused) s = followReducer(s, { type: "explore" });

  const apply = (...actions: FollowAction[]) => {
    const next = actions.reduce(followReducer, s);
    if (next === s) return;
    s = next;
    const signal = followerSignal(s), sent = JSON.stringify(signal);
    if (sent !== signalSent) { signalSent = sent; room.setPresence({ live: signal ? { ...signal } : null }); }
    subs.forEach((cb) => cb(s));
  };

  const read = () => {
    const access = entryBy<WalkthroughAccess>(room, "access", presenter);
    const step = entryBy<WalkthroughStep>(room, "step", presenter);
    const actions: FollowAction[] = [];
    if (access) actions.push({ type: "access", guests: access.guests, self: self.id });
    if (entryBy<WalkthroughMeta>(room, "meta", presenter)?.ended !== undefined) actions.push({ type: "ended" });
    if (step) actions.push({ type: "step", step });
    // Notify once with a coherent snapshot. An intermediate step can immediately trigger Browser navigation.
    apply(...actions);
  };

  const seen = (peers: { id: string }[]) => apply({ type: "presenter", here: peers.some((p) => p.id === presenter) });

  const offs = [room.subscribe("change", read), room.subscribe("presence", (e) => seen(e.peers))];
  read();
  const peers = room.presence();
  if (peers.length) seen(peers);
  // The SDK expires only peers it has seen. A presenter can leave before our first heartbeat.
  if (s.presenterHere === null) {
    const timer = setTimeout(() => {
      if (s.presenterHere === null) seen(room.presence());
    }, COLLAB_LIMITS.peerSilenceMs);
    offs.push(() => clearTimeout(timer));
  }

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
