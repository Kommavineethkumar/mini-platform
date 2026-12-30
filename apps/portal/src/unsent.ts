// What somebody has written in a conversation and not sent: kept until it is sent or emptied, also when another conversation
// is opened or Mini is closed. It stays on this computer, in the workspace it was written in, and nobody else sees it.
import { useEffect, useState } from "preact/hooks";
import type { Message } from "@mini/types";
import { MAX_ITEMS, type Person } from "@mini/sdk/conversations";
import { mini } from "./host";
import { sameItem, type PickedItem } from "./sections/MessageItems";

export interface Written { draft: string; subject: string; picked: Person[]; items: PickedItem[] }
/** `to`: the message it answers. */
export interface Unsent extends Written { to?: Pick<Message, "id" | "seq">; at: number }
export const NOTHING: Written = { draft: "", subject: "", picked: [], items: [] };

const DAYS = 30 * 86_400_000, MOST = 100;
/** A keystroke is not a write: they are kept once the typing rests, and when the page goes. */
const REST_MS = 400;

const isEmpty = (w: Written) => !w.draft.trim() && !w.subject.trim() && !w.items.length;
/** `b` after `a`: what came back stands before what has been written since. */
export const joined = (a: Written, b: Written): Written => ({ draft: [a.draft, b.draft].filter(x => x.trim()).join("\n\n"), subject: b.subject || a.subject, picked: [...a.picked, ...b.picked],
  items: [...a.items, ...b.items.filter(x => !a.items.some(y => sameItem(x, y)))].slice(0, MAX_ITEMS) });
/** One line for the list. */
export const unsentWords = (w: Written): string => w.draft.trim().replace(/\s+/g, " ").slice(0, 160) || w.items.map(i => i.label).join(", ") || w.subject.trim();

/** Whether nothing of `v` is lost when `w`, what was read of it, is written in its place. */
function wholly(v: unknown, w: Unsent | null): boolean {
  const r = v as Partial<Unsent> | null | undefined;
  if (r === null || r === undefined) return true;
  // This version only writes these fields. Keep newer fields aside even if the known words are empty.
  if (typeof r !== "object" || Object.keys(r).some(k => !["draft", "subject", "picked", "items", "at", "to"].includes(k))) return false;
  // The composer has also written whole Message objects as reply references; these known fields are not extra draft words.
  if (r.to && typeof r.to === "object" && Object.keys(r.to).some(k => !["id", "seq", "conversation", "via", "body", "subject", "mentions", "replyTo", "hops", "at", "clientId", "origin", "edited", "removed", "pending", "from", "notice"].includes(k))) return false;
  // keep() writes only the address and name of each picked person.
  if (Array.isArray(r.picked) && r.picked.some(p => p && typeof p === "object" && Object.keys(p).some(k => k !== "address" && k !== "name"))) return false;
  // Read as nothing: that is right only for words that are there and empty.
  if (!w) return typeof r === "object" && typeof r.draft === "string" && !r.draft.trim() && Array.isArray(r.items) && !r.items.length && !r.subject;
  return (r.subject === undefined || typeof r.subject === "string") && (r.to === undefined || !!w.to);
}
function read(v: unknown): Unsent | null {
  const r = v as Partial<Unsent> | null;
  if (!r || typeof r !== "object" || typeof r.draft !== "string" || typeof r.at !== "number" || !Array.isArray(r.picked) || !Array.isArray(r.items)) return null;
  const w: Unsent = { draft: r.draft, subject: typeof r.subject === "string" ? r.subject : "", picked: r.picked, items: r.items, at: r.at, ...(r.to && typeof r.to.id === "string" && typeof r.to.seq === "number" ? { to: { id: r.to.id, seq: r.to.seq } } : {}) };
  return isEmpty(w) ? null : w;
}

/** The unsent words of one person on one account, in one workspace of this computer. */
export class UnsentBook {
  private held = new Map<string, Unsent>();
  private due = new Map<string, ReturnType<typeof setTimeout>>();
  private backs = new Map<string, (w: Written) => void>();
  private subs = new Set<() => void>();
  private shown: ReadonlyMap<string, Unsent> = new Map();
  private prefix: string;
  private aside: string;
  /** As they were stored, by conversation: words this version cannot read, or only in part. They stay where they are, and are
   *  copied to a place of their own before anything is written there. */
  private unread = new Map<string, unknown>();
  private moving = new Set<string>();
  /** A sent message that is being changed, by its conversation, with its words so far: kept while the page is open. */
  readonly begun = new Map<string, { id: string; draft: string }>();
  /** Settles once what was kept before is here, or could not be read. */
  readonly ready: Promise<void>;

  constructor(who: string, private workspace: string | undefined) {
    this.prefix = `unsent/${encodeURIComponent(who)}/`;
    this.aside = `unsent-aside/${encodeURIComponent(who)}/`;
    this.ready = this.load();
  }
  private async load() {
    try {
      const kept = (await mini.kv.getPrefix?.<unknown>(this.prefix, undefined, this.workspace)) ?? [];
      const all = kept.map(({ key, value }) => ({ key, id: key.slice(this.prefix.length), value, w: read(value) })).sort((a, b) => (b.w?.at ?? 0) - (a.w?.at ?? 0));
      const old = Date.now() - DAYS;
      all.forEach(({ key, id, value, w }, i) => {
        const whole = wholly(value, w);
        if (!whole) this.unread.set(id, value);
        if (!w || w.at < old || i >= MOST) { if (whole) void this.put(key); }
        // Written here since the page opened: that is newer.
        else if (!this.held.has(id) && !this.due.has(id)) this.held.set(id, w);
      });
    } catch { /* nothing could be read: what is written now is still kept while this page is open */ }
    this.tell();
  }
  /** Where they cannot be kept, they stand while the page does. */
  private async put(key: string, w?: Unsent) {
    try { await (w ? mini.kv.set(key, w, this.workspace) : mini.kv.delete(key, this.workspace)); } catch { /* as above */ }
  }
  private write(id: string) {
    clearTimeout(this.due.get(id));
    this.due.delete(id);
    if (this.unread.has(id)) { void this.setAside(id); return; }
    void this.put(this.prefix + id, this.held.get(id));
  }

  /** Copies what could not be read, then writes what stands there now. Without the copy nothing is written over it. */
  private async setAside(id: string) {
    if (this.moving.has(id)) return;
    this.moving.add(id);
    try {
      await mini.kv.set(`${this.aside}${id}/${Date.now()}`, this.unread.get(id), this.workspace);
      this.unread.delete(id);
    } catch { /* the next change tries again; until then the new words stand while the page does */ }
    this.moving.delete(id);
    if (!this.unread.has(id)) this.write(id);
  }

  of(id: string): Unsent | undefined { return this.held.get(id); }
  /** Keeps what stands in the box now; an empty one is forgotten. The list hears of it with `tell`. */
  keep(id: string, w: Written, to?: Unsent["to"]) {
    if (isEmpty(w)) { if (!this.held.delete(id)) return; }
    else this.held.set(id, { draft: w.draft, subject: w.subject, picked: w.picked.map(({ address, name }) => ({ address, name })), items: w.items, at: Date.now(), ...(to ? { to } : {}) });
    clearTimeout(this.due.get(id));
    this.due.set(id, setTimeout(() => this.write(id), REST_MS));
  }
  /** What could not be sent after its conversation was left, before anything written there since. */
  giveBack(id: string, w: Written) {
    const had = this.held.get(id), all = had ? joined(w, had) : w;
    this.keep(id, all, had?.to);
    this.backs.get(id)?.(all);
    this.tell();
  }
  /** The box open on that conversation shows what comes back. */
  onBack(id: string, f: (w: Written) => void) {
    this.backs.set(id, f);
    return () => { if (this.backs.get(id) === f) this.backs.delete(id); };
  }
  /** `w` went out. Words written since stay. */
  sent(id: string, w: Written) {
    const had = this.held.get(id);
    if (!had || had.draft !== w.draft || had.items.length !== w.items.length) return;
    this.keep(id, NOTHING);
    this.tell();
  }
  flush() { for (const id of [...this.due.keys()]) this.write(id); }
  /** What waits to be kept is let go. */
  drop() { for (const timer of this.due.values()) clearTimeout(timer); this.due.clear(); }

  /** What the list shows. */
  all = (): ReadonlyMap<string, Unsent> => this.shown;
  tell() { this.shown = new Map(this.held); for (const f of this.subs) f(); }
  follow = (f: () => void) => { this.subs.add(f); return () => { this.subs.delete(f); }; };
}

/** What stands unsent, followed as conversations are left. */
export function useUnsent(book: UnsentBook): ReadonlyMap<string, Unsent> {
  const [, setTold] = useState(0);
  useEffect(() => { const again = () => setTold((n) => n + 1); again(); return book.follow(again); }, [book]);
  return book.all();
}

const books = new Map<string, UnsentBook>();
export function unsentBook(who: string): UnsentBook {
  const workspace = mini.context?.workspace, key = JSON.stringify([workspace, who]);
  let book = books.get(key);
  if (!book) {
    if (!books.size && typeof window !== "undefined") {
      const flush = () => { for (const b of books.values()) b.flush(); };
      window.addEventListener("pagehide", flush);
      document.addEventListener("visibilitychange", () => { if (document.hidden) flush(); });
    }
    book = new UnsentBook(who, workspace);
    books.set(key, book);
  }
  return book;
}
/** Test hook: a new start of the app. A write of the last one must not reach the next. */
export function forgetUnsent() { for (const b of books.values()) b.drop(); books.clear(); }
