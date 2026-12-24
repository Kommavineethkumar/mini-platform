// The to-dos this person gave teammates, from the typing until the one who is named can be told. The notes' own room knows
// notes, not what was given in them, so this stands in for a room to useNotices.ts: a to-do is an entry of it, waiting until the
// caret has left its line and the team's room has the note with that line, and then sent like any other notice. What waits
// is kept on this device, so closing Notes, or being offline, loses nothing.
import { mini, type CollabRoom } from "@mini/sdk";
import type { CollabEntry, CollabScope } from "@mini/types";
import { shortHash } from "@mini/types/itemDiscussion";
import type { Note } from "../core";
import { follow, markOf, openLines, openWords, type Gift, type Mate } from "./model";

/** A to-do that was given, as it is told. */
export interface Given extends Gift { note: string }
type Entry = CollabEntry<Given>;
type Heard = { entries: Entry[]; removed: string[] };
/** The part of the notes' room that is looked at. */
export type Notes = Pick<CollabRoom<Note, unknown>, "get" | "entries" | "status" | "scope">;

const PREFIX = "todo-given:";
/** What could not be told for a week is let go: the note may have waited that long to be sent. */
export const KEEP_MS = 7 * 86_400_000;
/** The notes' room does not say when an edit of a note has reached the team, so while something waits it is looked at this often. */
const LOOK_MS = 3000;
/** The message is on its way long before this. */
const SENT_MS = 10_000;

export class GivenTodos {
  readonly scope: CollabScope;
  /** What is being written, by note; "" is a new note that has no name yet. */
  private writing = new Map<string, Gift[]>();
  private all = new Map<string, Entry>();
  /** Kept from an earlier time: let go when its line is not there. */
  private old = new Set<string>();
  private subs = new Set<(h: Heard) => void>();
  private readonly at: string;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private closed = false;
  constructor(readonly notes: Notes, private readonly now: () => number = Date.now) {
    this.scope = notes.scope;
    this.at = `${PREFIX}${shortHash(`${notes.scope.key} ${notes.scope.self?.id ?? ""}`)}:`;
  }

  // ---- as useNotices.ts sees a room
  get status(): string { return this.notes.status; }
  entries(): Entry[] { return [...this.all.values()]; }
  subscribe(kind: string, fn: (h: Heard) => void): () => void { if (kind === "change") this.subs.add(fn); return () => { this.subs.delete(fn); }; }
  private tell(entries: Entry[], removed: string[] = []): void { for (const fn of [...this.subs]) fn({ entries, removed }); }

  /** This person typed in `note` (null: not saved yet). */
  typed(note: string | null, was: string, now: string, people: readonly Mate[], gives: boolean): void {
    const key = note ?? "", had = this.writing.get(key) ?? [];
    // One whose words are written on before it was told goes on being written.
    const back = [...this.all.values()].filter((e) => e.pending && e.value.note === key && !now.includes(e.value.text));
    const next = follow(was, now, [...had, ...back.map((e) => e.value)], people, gives).map(({ who, text }) => ({ who, text }));
    for (const e of back) this.drop(e.id);
    if (next.length) this.writing.set(key, next); else this.writing.delete(key);
  }
  /** The new note is gone from the screen for `note`, which reads `text`: most often it is that note, saved for the first time, else one that was opened after it. */
  named(note: string, text: string): void {
    const gifts = this.writing.get("") ?? [];
    this.writing.delete("");
    const has = (words: string, g: Gift) => openLines(words).some((l) => l.text === g.text);
    const rest = this.notes.entries().map((e) => e.value).sort((a, b) => b.createdAt - a.createdAt);
    for (const g of gifts) {
      const id = has(text, g) ? note : rest.find((n) => has(n.text, g))?.id;
      if (id) this.writing.set(id, [...(this.writing.get(id) ?? []), g]);
    }
  }
  /** The caret is on `line` of `note`, or nowhere (null): every other to-do is as it was meant. */
  settle(note: string | null, line: string | null): void {
    const here = line === null ? null : openWords(line);
    for (const [key, gifts] of [...this.writing]) {
      if (!key) continue;
      const stay = key === note && here !== null ? gifts.filter((g) => g.text === here) : [];
      for (const g of gifts) if (!stay.includes(g)) this.wait({ ...g, note: key }, this.now());
      if (stay.length) this.writing.set(key, stay); else this.writing.delete(key);
    }
    this.look();
  }
  private idOf = (g: Given): string => `${g.note}|${g.who.id}|${markOf(g.text)}`;
  private wait(value: Given, at: number, old = false): void {
    const id = this.idOf(value);
    // Told, or waiting already: the same words for the same person are one.
    if (this.all.has(id)) return;
    const e: Entry = { id, value, seq: 0, by: this.scope.self?.id ?? "", at, pending: true };
    this.all.set(id, e);
    if (old) this.old.add(id);
    else void this.kv(() => mini.kv.set(this.at + shortHash(id), { v: 1, at, ...value }));
    this.tell([e]);
  }
  private drop(id: string): void { if (!this.all.delete(id)) return; this.old.delete(id); this.forget(id); this.tell([], [id]); }
  private forget(id: string): void { void this.kv(() => mini.kv.delete(this.at + shortHash(id))); }
  private kv = async (what: () => Promise<unknown>): Promise<void> => { try { await what(); } catch { /* it is told while Notes stays open */ } };

  /** Which of those that wait the team can see now. */
  look(): void {
    for (const e of [...this.all.values()]) {
      if (!e.pending) continue;
      const row = this.notes.get(e.value.note), there = !!row && openLines(row.value.text).some((l) => l.text === e.value.text);
      if (row && !row.pending && there) {
        const done: Entry = { id: e.id, value: e.value, seq: 1, by: e.by, at: e.at };
        this.all.set(e.id, done); this.old.delete(e.id);
        this.tell([done]);
        // Should Notes be closed before that, it is sent again under the same id, which the portal keeps once.
        setTimeout(() => this.forget(e.id), SENT_MS);
      } else if (this.old.has(e.id) && this.notes.status === "live" && !there) this.drop(e.id);
    }
    clearTimeout(this.timer);
    if (!this.closed && [...this.all.values()].some((e) => e.pending)) this.timer = setTimeout(() => this.look(), LOOK_MS);
  }
  /** Another team, or the switch is off: what waits is on this device for the next time. */
  close(): void { this.settle(null, null); this.closed = true; clearTimeout(this.timer); }
  /** What was left waiting on this device. */
  async load(): Promise<void> {
    await this.kv(async () => {
      for (const key of await mini.kv.list(this.at)) {
        const v = await mini.kv.get<Partial<Given & { v: number; at: number }> | null>(key);
        if (v?.v === 1 && typeof v.note === "string" && typeof v.text === "string" && typeof v.who?.id === "string" && typeof v.who.name === "string" && typeof v.at === "number" && this.now() - v.at <= KEEP_MS) this.wait({ note: v.note, text: v.text, who: { id: v.who.id, name: v.who.name } }, v.at, true);
        else await mini.kv.delete(key);
      }
      this.look();
    });
  }
}
