// Unfinished cards: words typed in a lane's add field and not added yet, and edits of a card not saved yet. They are there
// again when the person comes back to the session, and also after Creative was closed. Kept in this app's own storage on this
// device (`mini.kv`), under the workspace or project and the person who wrote them, and never sent anywhere: someone else who
// signs in here does not see them. They are forgotten once added or cancelled, when the session is no longer on the list, and
// after 30 days without a change. What this version cannot read is not forgotten: it stays as it is, and is copied to a place
// of its own (`ASIDE_PREFIX`) before new words are written there.
import type { Kv } from "@mini/sdk";
import { LIMITS, validItem, type Card, type Item } from "./model";

/** A card's edit under way. `back`: it was left unfinished when the person went away from the session, and is open again.
 *  `aside`: Escape closed it with its words kept; the card reads as it is until Edit opens them again. */
export type CardDraft = { base: Card; text: string; back?: boolean; aside?: boolean };
/** An edit as it is kept: its words, and that it was closed. */
export const keptEdit = ({ base, text, aside }: CardDraft): CardDraft => ({ base, text, ...(aside ? { aside } : {}) });

/** Words in a card's notes that are not stored yet (useCardDetails.tsx) stand beside the lanes' under this mark: the text and what it was written from. */
export const NOTES_LEFT = "d:";
const NOTES_LEFT_MAX = 40_000;

/** Where a lane's unsent words, or a card's unsaved edit, are kept, by session and then lane or card. */
export const unsentKey = (session: string, laneOrCard: string): string => `${session}\u0001${laneOrCard}`;
const sessionOf = (key: string): string => key.slice(0, key.indexOf("\u0001"));
/** The sessions these hold something for. */
export const unfinishedIn = (...kept: readonly ReadonlyMap<string, unknown>[]): ReadonlySet<string> =>
  new Set(kept.flatMap((m) => [...m.keys()].map(sessionOf)));

export const UNFINISHED_PREFIX = "creative.unfinished.v1:";
export const ASIDE_PREFIX = "creative.unfinished.aside:";
/** Words nobody has touched for this long are let go of. */
export const KEEP_FOR_MS = 30 * 86_400_000;
/** How long after the first new letter the words are written; typing on does not put it off. */
export const KEEP_AFTER_MS = 500;

/** Whose words these are, and where. */
export interface Owner { scope: string; person: string; workspace?: string }
/** The person in a scope, or null when it does not say who is signed in: nothing is kept then. A personal workspace names nobody. */
export function ownerOf(scope: { kind: string; key: string; workspaceId?: string; self?: { id: string } } | undefined): Owner | null {
  const person = scope?.self?.id || (scope?.kind === "personal" ? "me" : "");
  return scope && person ? { scope: scope.key, person, ...(scope.workspaceId ? { workspace: scope.workspaceId } : {}) } : null;
}

/** One session's words as they are stored: by lane, by card, and when they last changed. */
interface Words { lanes: Record<string, string>; edits: Record<string, CardDraft> }
const prefixOf = (o: Owner): string => `${UNFINISHED_PREFIX}${JSON.stringify([o.scope, o.person]).slice(0, -1)},`;
export const unfinishedKey = (o: Owner, session: string): string => `${prefixOf(o)}${JSON.stringify(session)}]`;
function sessionIn(o: Owner, key: string): string | null {
  try {
    const session: unknown = JSON.parse(key.slice(prefixOf(o).length, -1));
    return typeof session === "string" && unfinishedKey(o, session) === key ? session : null;
  } catch { return null; }
}

/** A stored value read strictly: only words within a card's limit, and edits of a card this version can read. `odd`: something in
 *  it is not in `words`. */
function readWords(value: unknown): { words: (Words & { at: number }) | null; odd: boolean } {
  if (value === null || value === undefined) return { words: null, odd: false };
  const v = value as { at?: unknown; lanes?: unknown; edits?: unknown };
  if (typeof value !== "object" || typeof v.at !== "number" || !Number.isFinite(v.at)) return { words: null, odd: true };
  let odd = false;
  const entries = (o: unknown): [string, unknown][] => {
    if (typeof o === "object" && o !== null) return Object.entries(o);
    if (o !== undefined && o !== null) odd = true;
    return [];
  };
  const lanes = entries(v.lanes).flatMap(([lane, text]): [string, string][] => {
    const max = lane.startsWith(NOTES_LEFT) ? NOTES_LEFT_MAX : LIMITS.text;
    if (typeof text !== "string" || text.length > max) odd = true;
    return typeof text === "string" && text.trim() !== "" ? [[lane, text.slice(0, max)]] : [];
  });
  const edits = entries(v.edits).flatMap(([id, e]): [string, CardDraft][] => {
    const { base, text, aside } = (typeof e === "object" && e !== null ? e : {}) as { base?: Item; text?: unknown; aside?: unknown };
    if (typeof text !== "string" || validItem(id, base) !== null || base?.t !== "card") { odd = true; return []; }
    return text !== base.text ? [[id, keptEdit({ base, text, aside: aside === true })]] : [];
  });
  return { words: lanes.length + edits.length > 0 ? { at: v.at, lanes: Object.fromEntries(lanes), edits: Object.fromEntries(edits) } : null, odd };
}

/** What is stored with what was changed here laid over it. */
const over = <V>(stored: Record<string, V> | undefined, here: Record<string, V>, changed: ReadonlySet<string> | undefined): Record<string, V> =>
  ({ ...Object.fromEntries(Object.entries(stored ?? {}).filter(([k]) => !changed?.has(k))), ...Object.fromEntries(Object.entries(here).filter(([k]) => !changed || changed.has(k))) });

/** A map that says when something in it is set or taken out. */
class Noted<V> extends Map<string, V> {
  private note?: (key: string, gone: boolean) => void;
  constructor(note: (key: string, gone: boolean) => void) { super(); this.note = note; }
  override set(key: string, value: V): this { super.set(key, value); this.note?.(key, false); return this; }
  override delete(key: string): boolean { const had = super.delete(key); if (had) this.note?.(key, true); return had; }
  /** From storage, or for a new owner: nothing to write. */
  put(key: string, value: V): void { super.set(key, value); }
  drop(key: string): void { super.delete(key); }
}

export type UnfinishedKv = Pick<Kv, "get" | "set" | "delete" | "list">;

export class UnfinishedCards {
  /** Words in a lane's add field, and edits whose words differ from the card's, both by `unsentKey`. */
  readonly unsent = new Noted<string>((k, gone) => this.changed(k, gone));
  readonly unsaved = new Noted<CardDraft>((k, gone) => this.changed(k, gone));
  private owner: Owner | null = null;
  /** What storage holds for each session, to tell a change from a redraw. Null until it has been read: nothing is written before. */
  private stored: Map<string, string> | null = null;
  /** What storage holds for a session and could not be read, or only in part, as it is. */
  private unread = new Map<string, unknown>();
  private due = new Set<string>();
  /** The lanes and cards of each session that were changed here and are not written yet: only those are changed in what is stored. */
  private mine = new Map<string, Set<string>>();
  /** What was stored for each session when it was last read or written here, with the words of other windows. */
  private last = new Map<string, Words>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private writes: Promise<unknown> = Promise.resolve();
  private turn = 0;
  private tidied = false;
  private clock: () => number;
  private store: () => UnfinishedKv | undefined;
  constructor(store: () => UnfinishedKv | undefined, clock: () => number = Date.now) { this.store = store; this.clock = clock; }

  /** Turns to this person's words, letting go of anyone else's. Resolves once they are here; null when there is nothing to wait for. */
  open(owner: Owner | null): Promise<void> | null {
    this.flush();
    const turn = ++this.turn;
    this.owner = owner; this.stored = null; this.unread = new Map(); this.tidied = false; this.due.clear(); this.mine = new Map(); this.last = new Map();
    Map.prototype.clear.call(this.unsent); Map.prototype.clear.call(this.unsaved);
    const kv = owner ? this.store() : undefined;
    return owner && kv ? this.read(owner, kv, turn) : null;
  }

  private async read(owner: Owner, kv: UnfinishedKv, turn: number): Promise<void> {
    try {
      const keys = (await kv.list(prefixOf(owner), owner.workspace)).flatMap((key) => { const session = sessionIn(owner, key); return session === null ? [] : [{ key, session }]; });
      const values = await Promise.all(keys.map(({ key }) => kv.get<unknown>(key, owner.workspace)));
      if (turn !== this.turn) return;
      this.stored = new Map();
      for (const [i, { key, session }] of keys.entries()) {
        const { words, odd } = readWords(values[i]);
        if (odd) this.unread.set(session, values[i]);
        if (!words || this.clock() - words.at > KEEP_FOR_MS) { if (!odd) this.write(() => kv.delete(key, owner.workspace)); continue; }
        this.last.set(session, words);
        this.stored.set(session, JSON.stringify({ lanes: words.lanes, edits: words.edits }));
        // Words typed before the read came back win.
        for (const [lane, text] of Object.entries(words.lanes)) { const at = unsentKey(session, lane); if (!this.unsent.has(at)) this.unsent.put(at, text); }
        for (const [card, edit] of Object.entries(words.edits)) { const at = unsentKey(session, card); if (!this.unsaved.has(at)) this.unsaved.put(at, edit); }
      }
      if (this.due.size > 0) this.flush();
    } catch { /* unreadable: the words last while Creative is open, and nothing is written over what could not be read */ }
  }

  /** Lets go of the words of sessions that are not on the list any more, once for each reading. `open`: the session on screen.
   *  Says whether there were any. */
  tidy(listed: ReadonlySet<string>, open?: string): boolean {
    if (!this.stored || this.tidied) return false;
    this.tidied = true;
    for (const session of [...this.stored.keys()]) {
      if (listed.has(session) || session === open) continue;
      for (const m of [this.unsent, this.unsaved]) for (const key of [...m.keys()]) if (sessionOf(key) === session) m.drop(key);
      this.due.add(session);
      this.mine.delete(session); // all of it goes
    }
    const any = this.due.size > 0;
    this.flush();
    return any;
  }

  private changed(key: string, gone: boolean): void {
    if (!this.owner) return;
    const session = sessionOf(key);
    this.due.add(session);
    this.mine.set(session, (this.mine.get(session) ?? new Set<string>()).add(key.slice(session.length + 1)));
    // Words that were added or cancelled are cleared away at once, so they cannot come back.
    if (gone) { this.flush(); return; }
    this.timer ??= setTimeout(() => this.flush(), KEEP_AFTER_MS);
  }

  /** Writes what is waiting now: the timer, the view being hidden or closed, or another person's turn. `closing`: there is no time to
   *  read what another window wrote since. */
  flush(closing = false): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    const { owner, stored, unread, mine, last } = this, kv = this.store();
    if (!owner || !stored || !kv) return;
    for (const session of this.due) {
      const now = this.wordsOf(session), was = stored.get(session), key = unfinishedKey(owner, session);
      if (now === was) continue;
      if (now === undefined) stored.delete(session); else stored.set(session, now);
      // Not kept this time: the next change tries again.
      const changed = mine.get(session), at = this.clock();
      mine.delete(session);
      const missed = () => {
        if (changed) mine.set(session, new Set([...changed, ...(mine.get(session) ?? [])]));
        if (stored.get(session) !== now) return;
        if (was === undefined) stored.delete(session); else stored.set(session, was);
      };
      const run = async () => {
        // Another window may have this session open: its words stay. A session that is gone takes them all along.
        let theirs = changed ? last.get(session) : undefined;
        if (changed && !closing) { const { words } = readWords(await kv.get<unknown>(key, owner.workspace)); theirs = words && at - words.at <= KEEP_FOR_MS ? words : undefined; }
        const { lanes, edits } = now === undefined ? { lanes: {}, edits: {} } : (JSON.parse(now) as Words);
        const all: Words = { lanes: over(theirs?.lanes, lanes, changed), edits: over(theirs?.edits, edits, changed) };
        if (Object.keys(all.lanes).length + Object.keys(all.edits).length > 0) await kv.set(key, { at, ...all }, owner.workspace);
        else await kv.delete(key, owner.workspace);
        last.set(session, all);
      };
      this.write(async () => {
        // The copy comes first: without it nothing is written over what could not be read.
        if (unread.has(session)) { await kv.set(`${ASIDE_PREFIX}${key.slice(UNFINISHED_PREFIX.length)}:${at}`, unread.get(session), owner.workspace); unread.delete(session); }
        await run();
      }, missed);
    }
    this.due.clear();
  }

  private wordsOf(session: string): string | undefined {
    const here = unsentKey(session, ""), mine = <V>(m: ReadonlyMap<string, V>) => [...m].filter(([k]) => k.startsWith(here)).map(([k, v]) => [k.slice(here.length), v] as const);
    const lanes = mine(this.unsent), edits = mine(this.unsaved).map(([id, d]) => [id, keptEdit(d)] as const);
    return lanes.length + edits.length > 0 ? JSON.stringify({ lanes: Object.fromEntries(lanes), edits: Object.fromEntries(edits) }) : undefined;
  }

  /** One write after another, so words cleared a moment after they were kept stay cleared. */
  private write(run: () => Promise<unknown>, missed?: () => void): void {
    this.writes = this.writes.then(run).catch(() => missed?.());
  }
}
