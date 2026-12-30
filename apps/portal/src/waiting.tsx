// What waits for this person in Portal and is not in the inbox feed: unread messages, and agent runs a teammate offered. One
// reader for the nav's counts and for Needs you, so both always say the same number.
//
// Nothing here runs on a timer. Messages are read again when one arrives and when the window comes back; offers when Home shows,
// when the window comes back and when the organisation changes. While the view is hidden nothing is read; it catches up when shown.
import { createContext, type ComponentChildren } from "preact";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { previewText } from "@mini/sdk/conversations";
import { addressParts, noticeText, type Address, type Conversation, type Message, type MiniEvent } from "@mini/types";
import type { MiniMessages } from "@mini/sdk";
import * as api from "./portal";
import { mini } from "./host";
import { onMissed } from "./missed";
import type { HandoffInbox, RunHandoff } from "./runHandoffs";
import { nextExpiry, offersAnswered, offersWaiting, seenKey, seenOf, withSeen } from "./runOffers";
import { asRead } from "./sendTo";
import { useLive, useSession, type Session } from "./session";
import { unreadCount, unreadTalks, type Talk, type TalkRow } from "./unreadTalk";
import { bare } from "./util";

export interface Waiting {
  /** Unread direct messages and mail, for the nav. */
  unread: number;
  talks: readonly Talk[];
  /** The messages could not be read: nobody may say that nothing waits. */
  talkFailed: boolean;
  /** Runs offered to this person, and answers to the runs they offered that this device has not shown as read. */
  offers: { waiting: readonly RunHandoff[]; answered: readonly RunHandoff[] };
  /** The answer to an offer was seen: it is not told again on this device. */
  sawAnswer: (id: string) => void;
  /** Reads the offers again: Home shows, or one was just decided here. */
  lookAtOffers: (decided?: boolean) => void;
  details: Map<string, { name: string; line?: string }>;
}
const NONE: Waiting = { unread: 0, talks: [], talkFailed: false, offers: { waiting: [], answered: [] }, sawAnswer: () => {}, lookAtOffers: () => {}, details: new Map() };
const Ctx = createContext<Waiting>(NONE);
export const useWaiting = (): Waiting => useContext(Ctx);

/** A conversation was read here: its count goes at once, without asking the Portal. */
type Read = { account: string; org: string; id: string; seq: number };
const readers = new Set<(r: Read) => void>();
export function tellRead(s: Pick<Session, "account" | "org">, id: string, seq: number): void {
  for (const f of [...readers]) f({ account: s.account, org: bare(s.org.id), id, seq });
}

const meOf = (s: Session) => `user:${s.me.user.id}` as Address;
function client(s: Session): MiniMessages | undefined {
  try { return mini.messages?.at({ account: s.account, org: bare(s.org.id) }); } catch { return undefined; }
}
/** Runs `back` when the window or this view is looked at again. */
export function useReturn(back: () => void): void {
  const ref = useRef(back);
  ref.current = back;
  useEffect(() => {
    const f = () => { if (mini.visible !== false) ref.current(); };
    const off = mini.onActive?.(on => { if (on) ref.current(); });
    window.addEventListener("focus", f);
    return () => { off?.(); window.removeEventListener("focus", f); };
  }, []);
}

// ---------------------------------------------------------------- messages

/** An arriving message settles for this long before the list is read, so a burst is one read. */
export const SETTLE_MS = 400;

function useTalks(s: Session): Pick<Waiting, "unread" | "talks" | "talkFailed"> {
  const org = bare(s.org.id), me = meOf(s), msgs = useMemo(() => client(s), []);
  const [list, setList] = useState<readonly Conversation[]>([]);
  const [reads, setReads] = useState<ReadonlyMap<string, number>>(new Map());
  const [talkFailed, setFailed] = useState(false);
  const turn = useRef(0);
  const load = useCallback(async () => {
    if (!msgs || mini.visible === false) return;
    const mine = ++turn.current;
    try {
      const got = await msgs.conversations();
      if (mine === turn.current) { setList(got); setFailed(false); }
    } catch { if (mine === turn.current) setFailed(true); }
  }, []);
  useReturn(() => void load());
  useEffect(() => {
    void load();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => {
      // What arrived is newer than any answer on its way.
      turn.current++;
      timer ??= setTimeout(() => { timer = undefined; void load(); }, SETTLE_MS);
    };
    const ours = (e: MiniEvent) => (!e?.account || e.account === s.account) && typeof e?.orgId === "string" && bare(e.orgId) === org;
    const offs: (() => void)[] = [];
    try {
      // A channel's messages change neither the count nor a row here.
      offs.push(mini.on("portal.message.created", e => { if (ours(e) && (e.data as { kind?: string } | undefined)?.kind !== "channel") soon(); }));
      offs.push(onMissed(s.account, org, soon));
    } catch { /* no host events: the window coming back still reads */ }
    const read = (r: Read) => {
      if (r.account === s.account && r.org === org) setReads(was => ((was.get(r.id) ?? 0) >= r.seq ? was : new Map(was).set(r.id, r.seq)));
    };
    readers.add(read);
    return () => { turn.current++; clearTimeout(timer); readers.delete(read); for (const f of offs) f(); };
  }, []);
  return useMemo(() => ({ unread: unreadCount(list, me, reads), talks: unreadTalks(list, me, reads), talkFailed }), [list, me, reads, talkFailed]);
}

// ---------------------------------------------------------------- offers

function useOffers(s: Session): Pick<Waiting, "offers" | "sawAnswer" | "lookAtOffers"> {
  const org = bare(s.org.id), user = s.me.user.id, key = seenKey({ account: s.account, user, org });
  const [inbox, setInbox] = useState<HandoffInbox>();
  const [seen, setSeen] = useState<ReadonlySet<string>>();
  const [, tick] = useState(0);
  const turn = useRef(0), at = useRef(0);
  const load = useCallback(async (always = true) => {
    // Coming back is said twice, by the window and by the shell.
    if (mini.visible === false || (!always && Date.now() - at.current < 1000)) return;
    at.current = Date.now();
    const mine = ++turn.current;
    try {
      const got = await api.runHandoffs(s.account, org, user);
      if (mine === turn.current) setInbox(got);
    } catch { /* an older Portal, or no connection: what is known stays, and Requests says what went wrong */ }
  }, []);
  useEffect(() => {
    let live = true;
    void load(false);
    // An answer waits until it is known which ones were seen; storage that cannot be read forgets when this page goes.
    Promise.resolve().then(() => mini.kv.get(key)).then(seenOf, () => []).then(ids => { if (live) setSeen(was => new Set([...ids, ...(was ?? [])])); });
    return () => { live = false; turn.current++; };
  }, []);
  useReturn(() => void load(false));
  // Not on "tasks": a task that changes never changes an offer, and tasks change all day.
  useLive(["members", "tree"], () => load());
  const now = Date.now();
  const waiting = offersWaiting(inbox, now), next = nextExpiry(waiting);
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => tick(n => n + 1), Math.min(2_147_483_647, Math.max(0, next - Date.now()) + 1));
    return () => clearTimeout(timer);
  }, [next]);
  const sawAnswer = useCallback((id: string) => {
    setSeen(was => new Set([...(was ?? []), id]));
    // Another window may have written since: add to what is there.
    void (async () => { try { await mini.kv.set(key, withSeen(seenOf(await mini.kv.get(key)), [id])); } catch { /* it is told once more next time */ } })();
  }, []);
  const lookAtOffers = useCallback((decided = false) => void load(decided), []);
  const ids = waiting.map(o => o.id).join();
  const offers = useMemo(() => ({ waiting, answered: seen ? offersAnswered(inbox, now, seen) : [] }), [inbox, seen, ids]);
  return { offers, sawAnswer, lookAtOffers };
}

// ---------------------------------------------------------------- one for the page

export function WaitingProvider({ children }: { children?: ComponentChildren }) {
  const s = useSession();
  // An account that was signed in to by somebody else starts from nothing.
  return <Held key={JSON.stringify([s.account, bare(s.org.id), s.me.user.id])} s={s}>{children}</Held>;
}
function Held({ s, children }: { s: Session; children?: ComponentChildren }) {
  const talk = useTalks(s), offer = useOffers(s), details = useMemo(() => new Map<string, { name: string; line?: string }>(), []);
  const value = useMemo(() => ({ ...talk, ...offer, details }), [talk, offer.offers]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** The unread conversations worth reading a line of: Needs you shows a handful, the rest are in Messages. */
const TALK_ROWS = 20;

/** The rows Needs you shows: each conversation with its person's name and newest line. A row waits until both were asked for. */
export function useTalkRows(): TalkRow[] {
  const s = useSession(), { talks, details } = useWaiting();
  const [, drawn] = useState(0);
  const list = talks.slice(0, TALK_ROWS), key = (t: Talk) => `${t.id}:${t.head}`;
  const want = list.map(key).join();
  useEffect(() => {
    const msgs = client(s), todo = list.filter(t => !details.has(key(t)));
    if (!msgs || !todo.length) return;
    let live = true;
    void (async () => {
      for (let i = 0; i < todo.length && live; i += 4) {
        await Promise.all(todo.slice(i, i + 4).map(async t => { details.set(key(t), await readTalk(msgs, t, s)); }));
        if (live) drawn(n => n + 1);
      }
    })();
    return () => { live = false; };
  }, [want]);
  return list.flatMap(t => { const d = details.get(key(t)); return d ? [{ ...t, ...d }] : []; });
}

async function readTalk(msgs: MiniMessages, t: Talk, s: Session): Promise<{ name: string; line?: string }> {
  const line = async () => {
    const h = msgs.open(t.id);
    try { return (await h.history(Math.max(0, t.head - 1), 1)).find((m): m is Message => !m.pending); } finally { h.close(); }
  };
  const [conv, m] = await Promise.all([msgs.get(t.id).catch(() => undefined), line().catch(() => undefined)]);
  const names = conv?.names ?? {}, who = addressParts(t.with);
  const name = names[t.with] ?? (who?.kind !== "user" ? who?.bot : who.host ? `${who.id}@${who.host}` : s.nameOf(who.id)) ?? "a teammate";
  return { name, ...(m ? { line: m.notice ? noticeText(m.notice) : previewText(asRead(m).body, names) } : {}) };
}
