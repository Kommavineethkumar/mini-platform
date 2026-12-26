// The polls among the messages of one open conversation: read with them, followed live, voted on with a press, and read again
// at the moment one closes.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { ChatMessage, Message } from "@mini/types";
import { mini, toPortalError } from "./host";
import { toast } from "./kitx";
import { pollWords, pressed, withVote, type Poll, type PollInput } from "./polls";
import * as api from "./portal";
import { lookAgain, notReached } from "./reach";
import { bare } from "./util";

/** The most messages one read covers. */
const SPAN = 500;
/** A timer longer than this would go off at once. */
const LONGEST = 2_000_000_000;

export type PollState = { poll: Poll } | "loading" | "failed" | /** Only words, or a portal without polls. */ "none";
export interface Polls {
  of: (m: ChatMessage) => PollState;
  /** This person's press on an option, or the end of a poll. */
  press: (poll: Poll, option: number) => void;
  close: (poll: Poll) => Promise<void>;
  retry: () => void;
  /** Asks one here; what went wrong is thrown. Absent where this person may not. */
  ask?: (input: PollInput, clientId: string) => Promise<Message | null>;
  canBePrivate: boolean;
  /** How many people are in the conversation, for how many of them voted. */
  people: number;
}

export function usePolls({ account, org, conversation, me, items, ready }: { account: string; org: string; conversation: string; me: string; items: readonly ChatMessage[]; ready: boolean }): Polls {
  const [rows, setRows] = useState<ReadonlyMap<string, Poll>>(new Map());
  const [about, setAbout] = useState({ ask: false, private: false, people: 0, failed: false });
  const held = useRef(rows);
  const put = (next: ReadonlyMap<string, Poll>) => { held.current = next; setRows(next); };
  // One visit of one conversation: what was asked during another is dropped.
  const visit = useRef(0);
  // The messages whose polls are known, also that there is none.
  const [settled, setSettled] = useState<ReadonlySet<number>>(new Set());
  const asked = useRef(new Set<number>());
  // Votes on their way, and when a poll was last changed by one: a read begun before that is older than it.
  const votes = useRef(new Map<string, { left: number; tail: Promise<void>; /** As the portal has it, for when a vote does not reach it. */ base: Poll }>());
  const clock = useRef(0), touched = useRef(new Map<string, number>());
  // How far this computer's clock is behind the portal's.
  const behind = useRef(0);
  const seqs = useRef<number[]>([]);
  seqs.current = items.flatMap((m) => (m.pending ? [] : [m.seq]));

  const read = useCallback(async (after: number, to: number) => {
    const here = visit.current;
    for (let from = after; from < to; from += SPAN) {
      const began = clock.current, end = Math.min(to, from + SPAN);
      for (const s of seqs.current) if (s > from && s <= end) asked.current.add(s);
      let got: api.PollsRead | null;
      try { got = await api.conversationPolls(account, org, conversation, from, end - from); }
      catch (e) {
        if (here !== visit.current) return;
        if (notReached(e)) lookAgain();
        for (const s of [...asked.current]) if (s > from && s <= end) asked.current.delete(s);
        setAbout((was) => ({ ...was, failed: true }));
        return;
      }
      if (here !== visit.current) return;
      if (got) {
        behind.current = got.at - Date.now();
        setAbout({ ask: got.canPoll, private: got.canBePrivate, people: got.people, failed: false });
        const keep = (id: string) => votes.current.has(id) || (touched.current.get(id) ?? 0) > began;
        const next = new Map([...held.current].filter(([id, p]) => p.seq <= from || p.seq > end || keep(id)));
        for (const p of got.polls) if (!keep(p.message)) next.set(p.message, p);
        put(next);
      } else setAbout((was) => ({ ...was, failed: false }));
      setSettled((was) => new Set([...was, ...seqs.current.filter((s) => s > from && s <= end)]));
    }
  }, [account, org, conversation]);

  useEffect(() => {
    visit.current++;
    asked.current = new Set(); votes.current = new Map(); touched.current = new Map();
    put(new Map()); setSettled(new Set()); setAbout({ ask: false, private: false, people: 0, failed: false });
    return () => { visit.current++; };
  }, [account, org, conversation]);

  // Read once for what is held, which also says whether one may be asked here; then for each message that reads like a poll.
  const first = useRef(-1);
  const like = items.flatMap((m) => (!m.pending && !m.removed && pollWords(m.body) ? [m.seq] : []));
  const more = like.filter((s) => !asked.current.has(s)).join();
  const load = useCallback(() => {
    const wanted = like.filter((s) => !asked.current.has(s));
    if (first.current !== visit.current) {
      first.current = visit.current;
      // An empty conversation is asked too: its first message may be a poll.
      void read(seqs.current.length ? Math.min(...seqs.current) - 1 : 0, Math.max(1, ...seqs.current));
    } else if (wanted.length) void read(Math.min(...wanted) - 1, Math.max(...wanted));
  }, [more, read]);
  useEffect(() => { if (ready) load(); }, [ready, more, load]);
  const retry = () => { setAbout((was) => ({ ...was, failed: false })); first.current = -1; load(); };

  useEffect(() => {
    const held = (seq: number) => seqs.current.includes(seq);
    const offs = [
      mini.on?.("portal.event", (e) => {
        if (e?.action !== "message.polled" || e.account !== account || bare(String(e.orgId ?? "")) !== org || e.targetId !== conversation) return;
        const seq = (e.detail as { seq?: unknown } | undefined)?.seq;
        if (typeof seq === "number" && held(seq)) void read(seq - 1, seq);
      }),
      mini.on?.("portal.resync", (e) => {
        if ((e?.account && e.account !== account) || !seqs.current.length || first.current !== visit.current) return;
        void read(Math.min(...seqs.current) - 1, Math.max(...seqs.current));
      }),
    ];
    return () => { for (const off of offs) off?.(); };
  }, [account, org, conversation, read]);

  // Nobody tells that a poll reached its time: it is read again then, by the portal's clock.
  const due = Math.min(...[...rows.values()].flatMap((p) => (p.closesAt !== undefined && p.closedAt === undefined ? [p.closesAt] : [])));
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!ready || !Number.isFinite(due)) return;
    const wait = due - (Date.now() + behind.current) + 300;
    const timer = setTimeout(() => {
      for (const p of held.current.values()) if (p.closedAt === undefined && p.closesAt !== undefined && p.closesAt <= Date.now() + behind.current) void read(p.seq - 1, p.seq);
      setRound((n) => n + 1);
    }, Math.min(LONGEST, Math.max(wait, round ? 5_000 : 0)));
    return () => clearTimeout(timer);
  }, [ready, due, round, read]);

  const one = (p: Poll) => { const next = new Map(held.current); next.set(p.message, p); put(next); };
  const press = (poll: Poll, option: number) => {
    const now = held.current.get(poll.message);
    if (!now?.canVote) return;
    const here = visit.current, choices = pressed(now, option);
    one(withVote(now, me, choices));
    const mine = votes.current.get(poll.message) ?? { left: 0, tail: Promise.resolve(), base: now };
    mine.left++;
    votes.current.set(poll.message, mine);
    // One after another, so the last press is what stays.
    mine.tail = mine.tail.then(async () => {
      let said: Poll | null = null, failed = false;
      try { said = await api.votePoll(account, org, conversation, poll.message, choices); }
      catch (e) { failed = true; if (notReached(e)) lookAgain(); toast(toPortalError(e).message, "error"); }
      if (here !== visit.current) return;
      touched.current.set(poll.message, ++clock.current);
      if (said) mine.base = said;
      if (--mine.left > 0) return;
      votes.current.delete(poll.message);
      one(mine.base);
      // Refused because it closed meanwhile, or taken back: what it is now is what is shown.
      if (failed) void read(poll.seq - 1, poll.seq);
    });
  };
  const close = async (poll: Poll) => {
    const here = visit.current, said = await api.closePoll(account, org, conversation, poll.message);
    if (here !== visit.current || !said) return;
    touched.current.set(poll.message, ++clock.current);
    one(said);
  };
  const ask = async (input: PollInput, clientId: string) => {
    const here = visit.current, { message, poll } = await api.askPoll(account, org, conversation, input, clientId);
    if (here !== visit.current) return null;
    if (poll) {
      asked.current.add(poll.seq);
      touched.current.set(poll.message, ++clock.current);
      one(poll);
    }
    return message;
  };

  const of = useCallback((m: ChatMessage): PollState => {
    if (m.pending || m.removed) return "none";
    const poll = rows.get(m.id);
    if (poll) return { poll };
    if (!pollWords(m.body) || settled.has(m.seq)) return "none";
    return about.failed ? "failed" : "loading";
  }, [rows, settled, about.failed]);
  return { of, press, close, retry, ...(about.ask ? { ask } : {}), canBePrivate: about.private, people: about.people };
}
