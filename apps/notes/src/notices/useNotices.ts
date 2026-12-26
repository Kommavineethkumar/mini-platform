// Sends the notices of notice.ts. Sending hangs off the room, not the boxes people type in: a person is told once the room
// confirms the entry that names them, also when it was written offline and reaches the team later, and never for one it refuses. What is still to be told is kept on
// this device (due.ts), and sent when Notes is next opened there.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini, type CollabRoom, type ConversationHandle, type MiniMessages } from "@mini/sdk";
import { userAddress, type CollabEntry, type CollabScope } from "@mini/types";
import { dropDue, dueAt, keepDue, readDue } from "./due";
import { NOTICE_TRIES, missedText, noticeId, type Notice } from "./notice";

/** What is saved while the people in it were not told. */
export interface Missed { text: string; retry?: () => void; dismiss: () => void }

type Kept = { notice: Notice; tries: number; again: boolean };
type Failure = { status?: unknown; detail?: { code?: unknown } } | null;
/** The portal has this message already: from another window, or from before a restart. */
const isTold = (e: unknown): boolean => (e as Failure)?.status === 409;
const isReadOnly = (e: unknown): boolean => (e as Failure)?.status === 403 && (e as Failure)?.detail?.code === "read_only";

/** `mini.messages`, when this Mini has it (an older one, a headless test and a mock may not). */
const messagesApi = (): MiniMessages | undefined => (mini as { messages?: MiniMessages }).messages;
const bare = (id: string): string => id.slice(id.lastIndexOf("/") + 1);
function place(scope: CollabScope): { kind: "workspace" | "project"; id: string } | null {
  if (scope.kind === "workspace") return { kind: "workspace", id: bare(scope.workspaceId) };
  return scope.kind === "project" && scope.projectId ? { kind: "project", id: bare(scope.projectId) } : null;
}

export function useNotices<V>(o: {
  room: CollabRoom<V, unknown> | null;
  /** What names the notice an entry of mine calls for; null when it calls for none. Asked of every entry at every change. */
  seedOf: (e: CollabEntry<V>, me: string) => string | null;
  notice: (e: CollabEntry<V>, seed: string, scope: CollabScope) => Notice | null;
  /** "Your comment", "comments". */
  one: string; several: string;
}): Missed | null {
  const live = useRef(o);
  live.current = o;
  const { room } = o;
  const [missed, setMissed] = useState<{ room: CollabRoom<V, unknown>; kept: ReadonlyMap<string, Kept>; send(n: Notice, tries: number): void } | null>(null);

  useEffect(() => {
    const scope = room?.scope, mine = scope?.self?.id, me = mine ? userAddress(mine) : null, where = scope && place(scope), messages = messagesApi();
    if (!messages || !room || !scope?.account || !mine || !me || !where) return;
    const api = messages.at({ account: scope.account, org: scope.orgId });
    let gone = false, sending = 0;
    // `known` was here before it could have been written now; `fresh` (entry -> seed) was written here and is not confirmed yet.
    const known = new Set<string>(), fresh = new Map<string, string>();
    const channels = new Map<string, Promise<ConversationHandle>>(), handles = new Set<ConversationHandle>(), sent = new Map<string, { notice: Notice; tries: number }>();
    /** What Notes was closed before telling, from an earlier time here. */
    const at = dueAt(scope.key, mine), left = new Set<string>();

    const fail = (k: Kept) => { if (!gone) setMissed((was) => ({ room, send, kept: new Map(was?.room === room ? was.kept : []).set(k.notice.seed, k) })); };
    const join = (title: string) => {
      const was = channels.get(title);
      if (was) return was;
      const now = api.create({ kind: "channel", title, scope: where, members: [], open: true, from: me }).then((c) => {
        const h = api.open(c.id);
        handles.add(h);
        // One that waited in Mini's queue (the portal could not be reached) and was refused in the end.
        h.subscribe("error", (f) => {
          const s = sent.get(f.clientId);
          sent.delete(f.clientId);
          if (s && !isTold(f.error)) fail({ notice: s.notice, tries: s.tries + 1, again: !isReadOnly(f.error) });
        });
        return h;
      });
      channels.set(title, now);
      return now;
    };
    // A notice on its way is not given up because its writer went elsewhere.
    const close = () => { if (gone && !sending) for (const h of handles) h.close(); };
    const tell = async (notice: Notice, tries: number) => {
      let asked = false;
      sending++;
      try {
        const h = await join(notice.channel);
        // A refusal may have been the answer to a send that did arrive: look before trying under another id.
        if (tries && await h.sendReceipt?.(noticeId(notice.seed, tries - 1), me)) return;
        const attemptId = noticeId(notice.seed, tries);
        sent.set(attemptId, { notice, tries });
        asked = true;
        const m = await h.send({ body: notice.body, from: me, attemptId });
        if (!m.pending) sent.delete(attemptId);
      } catch (e) {
        if (asked && isTold(e)) return;
        // The channel may be gone: a new try joins it again.
        channels.delete(notice.channel);
        fail({ notice, tries: asked ? tries + 1 : tries, again: !isReadOnly(e) });
      } finally { sending--; dropDue(at, notice.seed); close(); }
    };
    const send = (notice: Notice, tries: number) => { void tell(notice, tries); };

    const look = (entries: readonly CollabEntry<V>[], all = false) => {
      for (const e of entries) {
        const seed = live.current.seedOf(e, mine);
        if (e.pending) { if (seed && !known.has(seed)) { if (fresh.get(e.id) !== seed) keepDue(at, seed); fresh.set(e.id, seed); } else fresh.delete(e.id); continue; }
        const wrote = fresh.get(e.id);
        fresh.delete(e.id);
        const late = !!seed && left.delete(seed);
        if (!seed || (known.has(seed) && !late)) continue;
        known.add(seed);
        const notice = wrote === seed || late ? live.current.notice(e, seed, scope) : null;
        if (notice?.people.length) send(notice, 0);
        else if (wrote || late) dropDue(at, seed);
      }
      // The room is here and does not have it: it was deleted, changed or refused.
      if (all && room.status === "live") for (const seed of left) if (![...fresh.values()].includes(seed)) { left.delete(seed); dropDue(at, seed); }
    };
    const lookAll = () => look(room.entries(), true);
    lookAll();
    const written = () => new Set([...known, ...fresh.values()]), before = written();
    void readDue(at).then((seeds) => {
      // What was written since is told in the usual way.
      const now = written();
      for (const s of seeds) if (before.has(s) || !now.has(s)) left.add(s);
      if (!gone && left.size) lookAll();
    }, () => { /* this device cannot say: nobody is told twice, and what is written now is told */ });
    const forget = (id: string) => { const seed = fresh.get(id); if (seed) { fresh.delete(id); dropDue(at, seed); } };
    const offs = [room.subscribe("change", (c) => { for (const id of c.removed) forget(id); if (left.size) lookAll(); else look(c.entries); }), room.subscribe("status", () => { if (left.size) lookAll(); })];
    return () => { gone = true; for (const off of offs) off(); close(); };
  }, [room]);

  if (!missed || missed.room !== room || !missed.kept.size) return null;
  const all = [...missed.kept.values()], again = all.filter((k) => k.again && k.tries < NOTICE_TRIES);
  return {
    text: missedText(all.map((k) => k.notice), o.one, o.several),
    ...(again.length ? { retry: () => { setMissed(null); for (const k of again) missed.send(k.notice, k.tries); } } : {}),
    dismiss: () => setMissed(null),
  };
}
