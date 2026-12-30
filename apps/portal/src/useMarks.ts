// The marks on the messages of one open conversation: read with them, followed live, and changed by a press.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { ChatMessage } from "@mini/types";
import { mini, toPortalError } from "./host";
import { onMissed } from "./missed";
import { toast } from "./kitx";
import { isMine, patched, withMine, type Mark, type Marked } from "./marks";
import * as api from "./portal";
import { bare } from "./util";

/** The most messages one read covers. */
const SPAN = 500;
const NONE: readonly Mark[] = [];

export interface Marks {
  /** The marks on a message. */
  of: (message: string) => readonly Mark[];
  /** Puts one's own mark on a message, or takes it off. Absent where there is none to put. */
  press?: (m: { id: string; seq: number }, emoji: string) => void;
  /** Whether the portal lets people correct or take back what they wrote here. */
  canChange: boolean;
}

export function useMarks({ account, org, conversation, me, items, ready }: { account: string; org: string; conversation: string; me: string; items: readonly ChatMessage[]; ready: boolean }): Marks {
  const [rows, setRows] = useState<ReadonlyMap<string, Marked>>(new Map());
  const [can, setCan] = useState({ react: false, change: false });
  const held = useRef(rows);
  const put = (next: ReadonlyMap<string, Marked>) => { held.current = next; setRows(next); };
  // One visit of one conversation: what was asked during another is dropped.
  const visit = useRef(0);
  // Presses on their way, and when a message was last changed by one: a read begun before that is older than it.
  const presses = useRef(new Map<string, { left: number; tail: Promise<void> }>());
  const clock = useRef(0);
  const touched = useRef(new Map<string, number>());
  const covered = useRef(0);

  const read = useCallback(async (after: number, to: number) => {
    const here = visit.current;
    for (let from = after; from < to; from += SPAN) {
      const began = clock.current, limit = Math.min(SPAN, to - from);
      const got = await api.messageMarks(account, org, conversation, from, limit).catch(() => null);
      if (!got || here !== visit.current) return;
      setCan({ react: got.canReact, change: got.canChange });
      put(patched(held.current, from, from + limit, got.reactions, (id) => presses.current.has(id) || (touched.current.get(id) ?? 0) > began));
    }
  }, [account, org, conversation]);

  useEffect(() => {
    visit.current++;
    presses.current = new Map(); touched.current = new Map(); covered.current = 0;
    put(new Map()); setCan({ react: false, change: false });
    return () => { visit.current++; };
  }, [account, org, conversation]);

  const seqs = items.flatMap((m) => (m.pending ? [] : [m.seq]));
  const oldest = seqs.length ? Math.min(...seqs) : 0, newest = seqs.length ? Math.max(...seqs) : 0;
  const span = useRef({ oldest, newest });
  span.current = { oldest, newest };
  // The messages held when it opens, then each earlier page. What is written from then on has its marks told by the event.
  useEffect(() => {
    if (!ready || !oldest || (covered.current && covered.current <= oldest)) return;
    const to = covered.current ? covered.current - 1 : newest;
    covered.current = oldest;
    void read(oldest - 1, to);
  }, [ready, oldest, read]);

  useEffect(() => {
    const again = () => { if (covered.current) void read(span.current.oldest - 1, span.current.newest); };
    const offs = [
      mini.on?.("portal.event", (e) => {
        if ((e?.action !== "message.reacted" && e?.action !== "message.changed") || e.account !== account || bare(String(e.orgId ?? "")) !== org || e.targetId !== conversation) return;
        const seq = (e.detail as { seq?: unknown } | undefined)?.seq;
        if (typeof seq === "number" && covered.current && seq >= span.current.oldest) void read(seq - 1, seq);
      }),
      onMissed(account, org, again),
    ];
    return () => { for (const off of offs) off?.(); };
  }, [account, org, conversation, read]);

  const press = (m: { id: string; seq: number }, emoji: string) => {
    const here = visit.current, was = held.current.get(m.id)?.marks ?? NONE, on = !isMine(was, emoji, me);
    const show = (marks: Mark[]) => { const next = new Map(held.current); if (marks.length) next.set(m.id, { message: m.id, seq: m.seq, marks }); else next.delete(m.id); put(next); };
    show(withMine(was, emoji, me, on));
    const mine = presses.current.get(m.id) ?? { left: 0, tail: Promise.resolve() };
    mine.left++;
    presses.current.set(m.id, mine);
    // One after another, so the last press is what stays.
    mine.tail = mine.tail.then(async () => {
      const said = await api.markMessage(account, org, conversation, m.id, emoji, on).catch((e: unknown) => { toast(toPortalError(e).message, "error"); return null; });
      if (here !== visit.current) return;
      touched.current.set(m.id, ++clock.current);
      const last = --mine.left === 0;
      if (last) presses.current.delete(m.id);
      if (!said) show(withMine(held.current.get(m.id)?.marks ?? NONE, emoji, me, !on));
      else if (last) show(said);
    });
  };

  const of = useCallback((id: string) => rows.get(id)?.marks ?? NONE, [rows]);
  return { of, canChange: can.change, ...(can.react ? { press } : {}) };
}
