// The part of what the Portal app keeps on this computer (keptHere.ts) that Messages shows without a connection: the list with its
// last lines, and the last page of the conversations the person was in lately. Loaded with Messages.
import { useEffect, useRef } from "preact/hooks";
import type { Address, ChatMessage, Conversation, MailItem, Message } from "@mini/types";
import type { MiniMessages } from "@mini/sdk";
import { PAGE, byRecent, type Names } from "@mini/sdk/conversations";
import { mini, toPortalError } from "./host";
import { ROOT, droppers, enc, put, read, space } from "./keptHere";
import { notReached } from "./reach";

/** Writes wait this long, so a run of messages is one write. */
const REST_MS = 1_500;
/** Conversations whose messages are kept, and the most room one record takes. */
export const MOST_THREADS = 20;
const ROOM = 200_000;
/** The kept copies are read again a while after Messages opened, one after another, when they are older than this. */
const SETTLED_MS = 4_000, FRESH_MS = 3_600_000;

export interface KeptList { at: number; rows: MailItem[]; last: Record<string, Message>; names: Names }
export interface KeptThread { at: number; conv: Conversation; items: Message[]; names: Names; /** There are older messages than these. */ more: boolean }

/** The newest of `items` that fit: whole messages, never a part of one. */
function newestThatFit(items: readonly ChatMessage[]): Message[] {
  const out: Message[] = [];
  let room = ROOM;
  for (let i = items.length - 1; i >= 0 && out.length < PAGE; i--) {
    const m = items[i]!;
    if (m.pending) continue;
    room -= JSON.stringify(m).length;
    if (room < 0) break;
    out.unshift(m);
  }
  return out;
}
/** Only the names these need: a large organisation has thousands. */
function namesFor(convs: readonly (Conversation & Pick<Partial<MailItem>, "last">)[], items: readonly Message[], names: Names): Names {
  const out: Names = {};
  const add = (a: string | undefined) => { const name = a && names[a as Address]; if (name) out[a as Address] = name; };
  for (const c of convs) { c.members.slice(0, 50).forEach(add); add(c.last?.from); }
  for (const m of items) { add(m.from); m.mentions?.forEach(add); }
  return out;
}

export class KeptMessages {
  private due = new Map<string, { timer: ReturnType<typeof setTimeout>; make: () => unknown }>();
  /** The conversations this page has written, and the newest message of each. */
  private upTo = new Map<string, number>();
  /** Copies from before this may hold words that were changed since. */
  private sure = 0;
  constructor(private prefix: string, private workspace: string | undefined) {}

  private later(key: string, make: () => unknown) {
    const had = this.due.get(key);
    if (had) clearTimeout(had.timer);
    this.due.set(key, { make, timer: setTimeout(() => this.write(key), REST_MS) });
  }
  private write(key: string) {
    const d = this.due.get(key);
    if (!d) return;
    clearTimeout(d.timer);
    this.due.delete(key);
    void put(key, d.make(), this.workspace);
  }
  flush() { for (const key of [...this.due.keys()]) this.write(key); }
  drop() { for (const d of this.due.values()) clearTimeout(d.timer); this.due.clear(); this.upTo.clear(); }

  /** The list as the portal has it now, with the last line of each. */
  keepList(rows: readonly MailItem[], last: Record<string, ChatMessage | undefined>, names: Names) {
    this.later(`${this.prefix}list`, () => {
      const lines: Record<string, Message> = {};
      let room = ROOM;
      const kept: MailItem[] = [];
      for (const c of [...rows].sort(byRecent)) {
        const m = last[c.id], line = m && !m.pending ? { ...m, body: m.body.slice(0, 300) } : undefined;
        room -= JSON.stringify(c).length + (line ? JSON.stringify(line).length : 0);
        if (room < 0) break;
        kept.push(c);
        if (line) lines[c.id] = line;
      }
      return { at: Date.now(), rows: kept, last: lines, names: namesFor(kept, Object.values(lines), names) } satisfies KeptList;
    });
  }
  async list(): Promise<KeptList | null> {
    const v = await read<KeptList>(`${this.prefix}list`, this.workspace);
    return v && Array.isArray(v.rows) ? { at: v.at, rows: v.rows, last: v.last ?? {}, names: v.names ?? {} } : null;
  }

  private key = (id: string) => `${this.prefix}c/${enc(id)}`;
  /** Whether the copy of a conversation reaches its newest message and was read a short while ago. */
  async fresh(id: string, head: number): Promise<boolean> {
    if ((this.upTo.get(id) ?? -1) >= head) return true;
    const v = await this.thread(id);
    return !!v && v.at >= this.sure && Date.now() - v.at < FRESH_MS && (v.items.at(-1)?.seq ?? 0) >= head;
  }
  /** Changes were missed: every copy is read again. */
  missed() { this.upTo.clear(); this.sure = Date.now(); }
  keepThread(id: string, conv: Conversation, items: readonly ChatMessage[], names: Names, more: boolean) {
    this.upTo.set(id, items.reduce((n, m) => (m.pending ? n : Math.max(n, m.seq)), 0));
    this.later(this.key(id), () => {
      const kept = newestThatFit(items);
      return { at: Date.now(), conv, items: kept, names: namesFor([conv], kept, names), more: more || kept.length < items.filter((m) => !m.pending).length } satisfies KeptThread;
    });
  }
  async thread(id: string): Promise<KeptThread | null> {
    const v = await read<KeptThread>(this.key(id), this.workspace);
    return v && v.conv?.id === id && Array.isArray(v.items) ? { ...v, names: v.names ?? {} } : null;
  }
  /** The person may not read it any more, or what it says has changed. */
  forget(id: string) {
    const d = this.due.get(this.key(id));
    if (d) { clearTimeout(d.timer); this.due.delete(this.key(id)); }
    this.upTo.delete(id);
    void put(this.key(id), undefined, this.workspace);
  }
  /** Leaves only these conversations' messages: the rest were left, or are long ago. */
  async only(ids: ReadonlySet<string>): Promise<void> {
    const start = `${this.prefix}c/`;
    try { for (const key of await mini.kv.list(start, this.workspace)) { const id = decodeURIComponent(key.slice(start.length)); if (!ids.has(id)) this.forget(id); } } catch { /* the next read of the list tries again */ }
  }
}

const books = new Map<string, KeptMessages>();
const dropUnder = (start: string) => { for (const [who, book] of books) if (who.startsWith(start)) { book.drop(); books.delete(who); } };
export function keptMessages(account: string, org: string, person: string): KeptMessages {
  const workspace = space(), prefix = `${ROOT}${enc(account)}/${enc(org)}/${enc(person)}/`;
  // One account can stand open in several workspaces, one after another.
  const who = `${prefix}\n${workspace ?? ""}`;
  let book = books.get(who);
  if (!book) {
    if (!books.size && typeof window !== "undefined") {
      const flush = () => { for (const b of books.values()) b.flush(); };
      window.addEventListener("pagehide", flush);
      document.addEventListener("visibilitychange", () => { if (document.hidden) flush(); });
    }
    droppers.add(dropUnder);
    book = new KeptMessages(prefix, workspace);
    books.set(who, book);
  }
  return book;
}
/** Test hook: a new start of the app. */
export function forgetKept() { for (const b of books.values()) b.drop(); books.clear(); }

/** The portal answered that this conversation is not there for the person any more. */
export const isGone = (e: unknown): boolean => ["not_found", "forbidden"].includes(toPortalError(e).code);

/**
 * Keeps the list, and the last page of the newest conversations, for the next time there is no connection. A conversation that was
 * left, and one that is no longer among the newest, goes; what was corrected or taken back in one is read again.
 */
export function useKept({ book, msgs, rows, last, names, openId, changes, on }: {
  book: KeptMessages; msgs: MiniMessages; rows: readonly MailItem[]; last: Record<string, ChatMessage | undefined>; names: Names; openId: string | null;
  /** Moves when a kept conversation has to be read again. */
  changes: number;
  /** The list is the portal's own, and the portal answers. */
  on: boolean;
}): void {
  useEffect(() => { if (on) book.keepList(rows, last, names); }, [on, book, rows, last, names]);
  const now = useRef({ rows, names, openId });
  now.current = { rows, names, openId };
  const newest = [...rows].sort(byRecent).slice(0, MOST_THREADS).map((c) => `${c.id}:${c.head}`).sort().join();
  useEffect(() => {
    if (!on) return;
    let live = true;
    const timer = setTimeout(async () => {
      const recent = [...now.current.rows].sort(byRecent).slice(0, MOST_THREADS);
      await book.only(new Set([...recent.map((c) => c.id), ...(now.current.openId ? [now.current.openId] : [])]));
      for (const c of recent) {
        // The open one is kept by its own page.
        if (!live || document.visibilityState === "hidden") return;
        if (c.id === now.current.openId || c.head < 1 || await book.fresh(c.id, c.head)) continue;
        const h = msgs.open(c.id);
        try {
          const page = await h.history(undefined, PAGE);
          const first = page.find((m) => !m.pending);
          if (live) book.keepThread(c.id, c, page, now.current.names, !!first && !first.pending && first.seq > 1);
        } catch (e) {
          if (isGone(e)) book.forget(c.id);
          else if (notReached(e)) return;
        } finally { h.close(); }
      }
    }, SETTLED_MS);
    return () => { live = false; clearTimeout(timer); };
  }, [on, book, msgs, newest, changes]);
}
