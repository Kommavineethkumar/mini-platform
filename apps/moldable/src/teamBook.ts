// The notebook pages of the team this Moldable is open in, over one room of the app's own. Beside pageBook.ts, which holds the
// person's own pages: nothing goes from there to here except a copy the person shares.
//
// Words typed here wait 400 ms as a draft, then go up against the text they were typed on: the room joins changes to different
// lines. When someone changed the same words, both stay: theirs in the snippet, the person's own in a new one below it. What can no
// longer go into a page (it was removed, or refused) is handed back through `takeRescued`, for a page of the person's own.
import { mergeText, type CollabOp, type CollabRoom, type MiniCollab } from "@mini/sdk";
import { COLLAB_LIMITS, type CollabEntry, type CollabPeer } from "@mini/types";
import type { Page, SnippetKind } from "./core/notebook";
import type { PartNow } from "./core/pageSeen";
import { asksSaid, readQuestion } from "./core/questions";
import {
  ENTRY_MOST, PARTS_MOST, TITLE_MOST, byTitle, calledBy, cleanLine, cleanText, entriesOf, entryBytes, entryProblem, newPartId, newTeamId, pageKey, pagesOf, partKey, readKey,
  type PartEntry, type TeamEntry, type TeamPage,
} from "./core/teamPages";
import { SeenStore, type SeenKv } from "./seenPages";
import { Edits, type Did } from "./teamDid";

export const PAGES_ROOM = "notebook-pages";
const SAVE_DELAY = 400;
/** How long a page that went without word of who removed it stays as it was. */
const GONE_DELAY = 1000;

type Room = CollabRoom<TeamEntry, string[]>;
/** `base`: the entry these words were typed on. `busy`: a write of them is on its way. */
interface Draft { text: string; base: TeamEntry; busy: boolean; problem?: string; timer?: ReturnType<typeof setTimeout>; sending?: Promise<void> }
/** A page a teammate removed, as it last read here. */
export interface GonePage { page: TeamPage; who?: string; /** It was on this person's screen, who is offered a copy. */ open: boolean }
export interface Rescued { title: string; kind: SnippetKind; source: string }

const wordsOf = (e: TeamEntry): string => ("title" in e ? cleanLine(e.title, TITLE_MOST) : cleanText(e.source));
const withWords = (e: TeamEntry, text: string): TeamEntry => ("title" in e ? { ...e, title: text } : { ...e, source: text });
const bothNote = (who: string): string => `${who} changed the same words while you wrote, so both are kept. This is yours.`;
const deletedNote = (who: string): string => `${who} deleted this snippet while you were writing in it, so your version stays.`;
const notPutBack = (who: string): string => `${who} changed this snippet again, so nothing was put back.`;
const PUT_BACK = "put a snippet back";
const notAnswered = (who: string, mine: string): string => `${who} answered this first, so your answer${mine && `, “${mine}”,`} was not kept.`;
const notChanged = (who: string): string => `${who} changed or answered this question first, so your change was not saved.`;
const codeOf = (e: unknown): string => String((e as { collabCode?: unknown } | null)?.collabCode ?? "");

/** Why a change was not taken, for the screen. */
function said(e: unknown, value?: TeamEntry): string {
  const code = codeOf(e);
  if (code === "collab_forbidden") return "Not saved: you can look at shared pages, but not change them.";
  if (code === "collab_too_large") {
    return value && entryBytes(value) > ENTRY_MOST ? "Not saved: this snippet is too long for a shared page. Make it shorter, or split it in two."
      : "Not saved: there is no more room for shared pages here. Remove a page that nobody needs.";
  }
  return "Not saved. Check your connection, then try again.";
}

export interface Around {
  /** This device's storage, for the pages as they were last seen, and the workspace they belong to. */
  kv?: SeenKv;
  workspace?: string;
  /** Hears what this person did, once the team has it. */
  did?: Did;
  /** Hears the key of a page of theirs that this person took back. */
  gone?: (page: string) => void;
}

/** The shared pages of the team this app is open in. Rejects when the room cannot be opened. */
export async function openTeamBook(collab: Pick<MiniCollab, "room">, around: Around = {}): Promise<TeamBook> {
  return new TeamBook(await collab.room<TeamEntry, string[]>(PAGES_ROOM, { scope: "team", validate: entryProblem, maxEntryBytes: ENTRY_MOST }), around);
}

export class TeamBook {
  pages: TeamPage[] = [];
  /** Pages that went while this view was open, by id. */
  readonly gone = new Map<string, GonePage>();
  /** What to say beside a snippet that holds the person's own version, by snippet id, and beside a page's title, by page id. */
  readonly notes = new Map<string, string>();
  private drafts = new Map<string, Draft>();
  private rescued: Rescued[] = [];
  /** The last words kept apart, by the snippet they were typed in: one clash can be reported twice. */
  private keptWords = new Map<string, string>();
  private removing = new Set<string>();
  /** Pages missing just now, by id. A room that loads again can miss a page for a moment and then bring it back (it was shared while
   * the room was being read), so it stays on the screen, and its words wait, until it is sure to be gone. */
  private missing = new Map<string, { sure: boolean; timer: ReturnType<typeof setTimeout> }>();
  /** Names of people seen here, for a change that arrives after they left. */
  private names = new Map<string, string>();
  private where: string | null = null;
  /** The pages that `seen` was last told of, so that it hears of them only when that changes. */
  private told: string | undefined;
  private listeners = new Set<() => void>();
  private movers = new Set<(from: string, to: string) => void>();
  private offs: (() => void)[];
  /** Goes up with each change in the room, and not with words typed here that have not gone there yet. */
  rev = 0;
  /** The pages as this person last saw them. */
  readonly seen: SeenStore | undefined;
  private edits = new Edits((page, words) => this.did(page, words));
  /** Snippets on their way to other words, put there whole (`swap`). `waits`: on this device, for a connection. `refused` and `gone`: what to say when a teammate was first. */
  private swapping = new Map<string, { waits: boolean; refused(who: string): string; gone: string }>();

  constructor(private room: Room, private around: Around = {}) {
    const { scope } = room;
    this.seen = around.kv && scope.self ? new SeenStore(around.kv, scope.key, scope.self.id, around.workspace) : undefined;
    this.offs = [
      // First, so that whoever is told of the change by what follows reads the new number.
      ...(["change", "arrange", "status", "access", "replaced"] as const).map((t) => room.subscribe(t, () => { this.rev++; })),
      room.subscribe("change", (e) => this.took(e.entries, e.removed, e.by, e.origin === "local")),
      room.subscribe("arrange", () => this.read()),
      room.subscribe("conflict", (e) => this.clash(e.id, e.mine, e.theirs)),
      room.subscribe("unsent", () => this.takeUnsent()),
      ...(["presence", "status", "access", "replaced"] as const).map((t) => room.subscribe(t, () => this.read())),
    ];
    this.at(null);
    this.read();
    this.takeUnsent();
  }

  // ---- what is there
  get scope(): Room["scope"] { return this.room.scope; }
  get status(): Room["status"] { return this.room.status; }
  get canWrite(): boolean { return !this.room.readOnly && this.room.status !== "closed"; }
  page(id: string): TeamPage | undefined { return this.pages.find((p) => p.id === id); }
  /** The snippets of a page as the room has them, in the page's order. Null while the room does not have the page. */
  parts(page: string): PartNow[] | null {
    const p = this.missing.has(page) ? undefined : this.page(page);
    return p ? p.snippets.flatMap((s) => {
      const e = this.room.get(partKey(page, s.id));
      return e && "kind" in e.value ? [{ id: s.id, kind: e.value.kind, source: cleanText(e.value.source), seq: e.seq, by: e.by, at: e.at, pending: !!e.pending }] : [];
    }) : null;
  }
  /** The words in a snippet now are this person's. */
  isMine(page: string, part: string): boolean { const key = partKey(page, part); return this.drafts.has(key) || this.room.get(key)?.by === this.me; }
  /** Changes to this page are kept on this device until there is a connection. */
  waiting(id: string): boolean {
    return this.room.status === "offline" && this.room.entries().some((e) => e.pending && readKey(e.id)?.page === id);
  }
  problem(page: string, part?: string): string | undefined { return this.drafts.get(part ? partKey(page, part) : pageKey(page))?.problem; }

  /** Everyone else in the shared pages, once each. */
  others: CollabPeer[] = [];
  private present(): CollabPeer[] {
    const seen = new Map<string, CollabPeer>();
    for (const p of this.room.presence()) {
      if (p.id === this.me || (seen.get(p.id)?.at ?? 0) > p.at) continue;
      seen.set(p.id, { ...p, name: calledBy(p.name) });
    }
    return [...seen.values()];
  }
  writer(page: string, part: string): CollabPeer | undefined { return this.others.find((p) => p.selection?.[0] === page && p.selection[1] === part); }
  /**
   * This person has `page` open, and writes in `part` of it. The others are told only of the writing: who has a page open is Mini's to
   * say. `editing` is shown to people by Mini's own bar, so it is the page's title, not an id.
   */
  at(page: string | null, part?: string): void {
    if (this.where && this.where !== page) this.edits.finish(this.where);
    this.where = page;
    const title = page && this.page(page)?.title;
    this.room.setPresence({ selection: page && part ? [page, part] : [], editing: part ? title || "a shared page" : null });
  }

  onChange(f: () => void): () => void { this.listeners.add(f); return () => { this.listeners.delete(f); }; }
  /** The person's own words went from one snippet to a new one: the keyboard follows them. Told before the page is drawn again. */
  onMoved(f: (from: string, to: string) => void): () => void { this.movers.add(f); return () => { this.movers.delete(f); }; }

  // ---- changes
  /** Start an empty page. Its first snippet is `part`. Rejects like `share`. */
  async create(title: string): Promise<{ id: string; part: string }> {
    const id = await this.share({ title, snippets: [{ id: "", kind: "text", source: "" }] });
    return { id, part: this.page(id)?.snippets[0]?.id ?? "" };
  }

  /** Put a copy of a page here. Rejects, with words for the screen, when it did not go; nothing of it stays then. */
  async share(page: Pick<Page, "title" | "snippets">): Promise<string> {
    const id = newTeamId(), entries = entriesOf(page, id, this.myName, Date.now());
    if (page.snippets.length > PARTS_MOST) throw new Error(`This page has more than ${PARTS_MOST} snippets, too many to share. Split it into two pages.`);
    const long = entries.findIndex((e) => entryBytes(e.value) > ENTRY_MOST);
    if (long > 0) throw new Error(`Snippet ${long} is too long to share. Make it shorter, or split it in two.`);
    try { await this.put(entries); } catch (e) { throw new Error(said(e)); }
    this.did(id, "shared it");
    return id;
  }

  setTitle(page: string, title: string): void { this.notes.delete(page); this.type(pageKey(page), cleanLine(title, TITLE_MOST)); }
  /** `from`: what the field showed before this change, when a teammate's words may have come in since (a field holds them back while a word is composed). */
  write(page: string, part: string, source: string, from?: string): void {
    this.notes.delete(part);
    this.type(partKey(page, part), cleanText(source), from === undefined ? undefined : cleanText(from));
  }

  /**
   * A new snippet at this place, for a new one, a copy, or one put back: always under an id of its own, so it never writes over anyone's
   * words. `how`: what the team is told of it.
   */
  insert(page: string, kind: SnippetKind, source: string, at: number, how: "added" | "put back" | "undone" = "added"): string {
    const id = newPartId(), ids = this.page(page)?.snippets.map((s) => s.id) ?? [];
    this.notes.delete(page);
    if (ids.length >= PARTS_MOST) { this.notes.set(page, `A shared page holds at most ${PARTS_MOST} snippets.`); this.tell(); return id; }
    const ops: CollabOp<TeamEntry, string[]>[] = [{ op: "set", id: partKey(page, id), value: this.newPart(kind, cleanText(source)) }];
    // At the foot nothing has to be arranged, so it takes nothing from a teammate who is moving snippets.
    if (at < ids.length) ops.push({ op: "arr", key: page, value: [...ids.slice(0, at), id, ...ids.slice(at)] });
    this.room.batch(ops).then(() => {
      if (how === "added") this.saved(partKey(page, id), true); else if (how === "put back") this.did(page, PUT_BACK);
    }, (e) => this.failed(page, e));
    return id;
  }

  /**
   * Puts earlier words in the place of `over`, what the person was shown the snippet to say. Words that are newer than that stay. Answers
   * why nothing was put back, for the screen. `undo`: it takes back a putting back, which the team is not told of.
   */
  async putBack(page: string, part: string, words: string, over: string, undo = false): Promise<string | null> {
    const problem = await this.swap(page, part, words, over, { refused: notPutBack, gone: "This snippet was deleted meanwhile, so nothing was put back." });
    if (!problem && !undo) this.did(page, PUT_BACK);
    return problem;
  }

  /** Puts a question on the page, at its foot. Rejects, with words for the screen, when it did not go. */
  async ask(page: string, source: string): Promise<string> {
    if ((this.page(page)?.snippets.length ?? 0) >= PARTS_MOST) throw new Error(`A shared page holds at most ${PARTS_MOST} snippets.`);
    const id = newPartId();
    try { await this.room.batch([{ op: "set", id: partKey(page, id), value: this.newPart("text", cleanText(source)) }]); } catch (e) { throw new Error(said(e)); }
    this.saved(partKey(page, id), true);
    return id;
  }

  /** Answers the question a snippet holds: `source` is the snippet with the answer in it, `over` what the person saw. Answers why it was not taken. */
  async answer(page: string, part: string, source: string, over: string): Promise<string | null> {
    const mine = readQuestion(source)?.answer;
    const problem = await this.swap(page, part, source, over, { refused: (who) => notAnswered(who, String(mine ?? "")), gone: "This question was deleted meanwhile, so your answer was not saved." }, this.signed);
    if (!problem) this.did(page, "answered a question");
    return problem;
  }

  /** Changes what a question asks: `source` is the snippet as it should read, `over` what the person saw. Answers why it was not taken. */
  async change(page: string, part: string, source: string, over: string): Promise<string | null> {
    const mine = readQuestion(source);
    const problem = await this.swap(page, part, source, over, {
      refused: notChanged, gone: "This question was deleted meanwhile, so your change was not saved.", had: mine ? ` You had written ${asksSaid(mine)}.` : "",
    }, this.signed);
    if (!problem) this.did(page, "changed a question");
    return problem;
  }
  /** Who this person is, kept beside what they answer or ask. */
  private get signed(): { id: string; name: string } | undefined {
    const { self } = this.room.scope;
    return self && { id: self.id, name: cleanLine(self.name, 60).trim() };
  }

  /** Who wrote a snippet last, and when. `by` is absent for this person. */
  last(page: string, part: string): { by?: string; at: number; waiting: boolean } | undefined {
    const e = this.room.get(partKey(page, part));
    return e && { ...(e.by === this.me ? {} : { by: this.writerOf(e) }), at: e.at, waiting: !!e.pending };
  }
  /** Who wrote an entry last. The name in it helps when that person was never seen here. */
  private writerOf(e: CollabEntry<TeamEntry> | undefined): string {
    const who = e?.value && "kind" in e.value ? e.value.who : undefined;
    return who && typeof who.name === "string" && who.id === e?.by && who.id !== this.me ? calledBy(who.name) : this.nameOf(e?.by);
  }

  /** `had`: the person's words, said as well when it waited for a connection and they are on no screen any more. */
  private async swap(page: string, part: string, words: string, over: string, say: { refused(who: string): string; gone: string; had?: string }, who?: { id: string; name: string }): Promise<string | null> {
    const key = partKey(page, part);
    await this.send(key);
    const now = this.room.get(key), unsent = this.drafts.get(key);
    if (unsent) return unsent.problem ?? "Your own words here are still being saved. Try again in a moment.";
    if (!now || !("kind" in now.value)) return say.gone;
    if (wordsOf(now.value) !== over) return say.refused(this.writerOf(now));
    this.notes.delete(part);
    const { had = "" } = say, going = { waits: false, refused: (by: string) => say.refused(by) + had, gone: say.gone + had };
    this.swapping.set(key, going);
    // Without the words it was typed on: the room takes it only over the very entry that is here, and joins nothing.
    try { await this.room.update(key, { ...withWords(now.value, words), ...(who && { who }) } as TeamEntry); }
    catch (e) {
      this.swapping.delete(key);
      return codeOf(e) === "collab_conflict" ? say.refused(this.writerOf(this.room.get(key))) : said(e);
    }
    if (this.room.get(key)?.pending) going.waits = true; else this.swapping.delete(key);
    return null;
  }

  move(page: string, part: string, by: -1 | 1): void {
    const ids = this.page(page)?.snippets.map((s) => s.id) ?? [], i = ids.indexOf(part);
    if (i < 0 || !(i + by in ids)) return;
    this.notes.delete(page);
    [ids[i], ids[i + by]] = [ids[i + by], ids[i]];
    this.room.arrange({ [page]: ids }).catch((e) => this.failed(page, e));
  }

  /**
   * Only as it reads here: words a teammate wrote in it that had not arrived yet keep it (`clash` says so). `as`: what it said when it
   * came, for an Undo; whoever wrote in it since keeps it. Answers why it is still here.
   */
  removePart(page: string, part: string, as?: string): string | undefined {
    const key = partKey(page, part), now = this.room.get(key);
    if (as !== undefined && now && "kind" in now.value && (this.drafts.has(key) || wordsOf(now.value) !== cleanText(as))) return "This snippet was changed since, so it is still here.";
    this.notes.delete(page);
    this.drop(key);
    this.room.remove(key, now && !now.pending ? { ifSeq: now.seq } : undefined).catch((e) => { if (codeOf(e) !== "collab_conflict") this.failed(page, e); });
    return undefined;
  }

  /** Take a page away for everyone. The page's own entry goes first, so nobody sees it empty out. */
  async removePage(page: string): Promise<void> {
    this.removing.add(page);
    const mine = this.room.get(pageKey(page))?.by === this.me;
    const ids = [pageKey(page), ...this.room.entries().map((e) => e.id).filter((k) => readKey(k)?.part && readKey(k)?.page === page)];
    for (const id of ids) this.drop(id);
    const ops: CollabOp<TeamEntry, string[]>[] = ids.map((id) => ({ op: "del", id }));
    if (this.room.arrangement()[page]) ops.push({ op: "arr", key: page, value: null });
    try { await this.room.batch(ops); }
    catch (e) { this.removing.delete(page); throw new Error(said(e)); }
    if (mine) this.around.gone?.(page);
  }

  /** Send what waits, now. False when some of it was not taken. */
  async flush(): Promise<boolean> {
    await Promise.all([...this.drafts.keys()].map((k) => this.send(k)));
    return this.drafts.size === 0;
  }

  /** The person's own words that no longer have a place here. Each is given once. */
  takeRescued(): Rescued[] { return this.rescued.splice(0); }

  /** Save what waits, then leave the room. What was not taken comes back as `takeRescued` gives it. */
  async close(): Promise<Rescued[]> {
    this.at(null);
    await this.flush();
    this.edits.finishAll();
    for (const [key, d] of this.drafts) this.rescue(key, d.text, d.base);
    this.drafts.clear();
    for (const off of this.offs) off();
    for (const m of this.missing.values()) clearTimeout(m.timer);
    this.listeners.clear();
    this.movers.clear();
    this.seen?.close();
    this.room.close();
    return this.takeRescued();
  }

  /** Told to Mini for "What changed", unless it waits for a connection or was refused. */
  private did(page: string, words: string): void {
    const p = this.page(page);
    if (p && this.room.status === "live" && !this.missing.has(page) && this.room.get(pageKey(page))) this.around.did?.(words, { key: page, title: p.title.trim() || "Untitled" });
  }
  private saved(key: string, added = false): void {
    const at = readKey(key);
    if (at && this.room.status === "live" && !this.room.get(key)?.pending) this.edits.saved(at.page, at.part, added);
  }

  // ---- drafts
  get me(): string | undefined { return this.room.scope.self?.id; }
  private get myName(): string { return this.room.scope.self?.name || "A teammate"; }
  private newPart(kind: SnippetKind, source: string): PartEntry { return { v: 1, kind, source, made: Date.now() }; }

  private async put(entries: { id: string; value: TeamEntry }[]): Promise<void> {
    if (this.room.entries().length + entries.length > COLLAB_LIMITS.roomEntries) throw Object.assign(new Error("full"), { collabCode: "collab_too_large" });
    try { await this.room.batch(entries.map((e) => ({ op: "set" as const, ...e }))); }
    catch (e) {
      // A long page goes up in several requests: take back what arrived before the one that was refused.
      const there = entries.filter((x) => this.room.get(x.id));
      if (there.length) await this.room.batch(there.map((x) => ({ op: "del" as const, id: x.id }))).catch(() => {});
      throw e;
    }
  }

  private failed(page: string, e: unknown): void { this.notes.set(page, said(e)); this.tell(); }

  private type(key: string, typed: string, from?: string): void {
    const now = this.room.get(key), d = this.drafts.get(key), base = now?.value ?? this.shown(key), shows = d?.text ?? (now && wordsOf(now.value));
    let text = typed;
    if (from !== undefined && shows !== undefined && from !== shows) {
      if (typed === from) return;
      const joined = mergeText(from, typed, shows);
      if (joined === null) {
        if (now) this.keepApart(key, typed, now.value, bothNote(this.nameOf(now.by)));
        return;
      }
      text = joined;
    }
    if (d) { d.text = text; d.problem = undefined; }
    else if (base) this.drafts.set(key, { text, base, busy: false });
    else return;
    this.later(key);
    this.read();
  }

  /** The entry as the screen has it, while its page is missing. */
  private shown(key: string): TeamEntry | undefined {
    const at = readKey(key), p = at && this.missing.has(at.page) ? this.page(at.page) : undefined;
    if (!at?.part) return p && { v: 1, title: p.title, by: p.by };
    const s = p?.snippets.find((x) => x.id === at.part);
    return s && { v: 1, kind: s.kind, source: s.source, made: 0 };
  }

  private later(key: string): void {
    const d = this.drafts.get(key);
    if (!d) return;
    clearTimeout(d.timer);
    d.timer = setTimeout(() => { void this.send(key); }, SAVE_DELAY);
  }

  private drop(key: string): Draft | undefined {
    const d = this.drafts.get(key);
    clearTimeout(d?.timer);
    this.drafts.delete(key);
    return d;
  }

  /** One write at a time for each entry: words typed meanwhile go after it, on top of what came of it. */
  private async send(key: string): Promise<void> {
    const d = this.drafts.get(key);
    if (!d) return;
    clearTimeout(d.timer);
    if (this.missing.has(readKey(key)?.page ?? "")) { this.later(key); return; }
    if (d.sending) {
      await d.sending;
      if (this.drafts.get(key) === d && !d.problem) await this.send(key);
      return;
    }
    d.sending = this.writeDraft(key, d).finally(() => { d.sending = undefined; });
    await d.sending;
  }

  private async writeDraft(key: string, d: Draft): Promise<void> {
    const was = d.base, sent = d.text;
    if (sent === wordsOf(was)) { this.drop(key); return; }
    const value = withWords(this.room.get(key)?.value ?? was, sent);
    d.busy = true;
    d.base = value;
    d.problem = undefined;
    try { await this.room.update(key, value, { base: was }); this.saved(key); }
    catch (e) {
      // A clash was already told as `conflict`, which took the draft.
      if (this.drafts.get(key) === d) { d.base = was; d.problem = said(e, value); }
    }
    d.busy = false;
    if (this.drafts.get(key) === d && !d.problem) {
      if (d.text === sent) this.drafts.delete(key);
      else { this.catchUp(key, d); this.later(key); }
    }
    this.read();
  }

  /** Bring words not sent yet up to date with a change to the entry they were typed on. */
  private catchUp(key: string, d: Draft): void {
    const now = this.room.get(key)?.value;
    if (d.busy || !now) return;
    const text = mergeText(wordsOf(d.base), d.text, wordsOf(now));
    // The same words: the draft keeps its old base, so that the room refuses it and `clash` keeps both.
    if (text === null) return;
    d.text = text;
    d.base = now;
    if (text === wordsOf(now)) this.drop(key);
  }

  // ---- what comes in
  private took(entries: CollabEntry<TeamEntry>[], removed: string[], by: CollabPeer | undefined, own: boolean): void {
    for (const { id } of entries) { const d = this.drafts.get(id); if (d) this.catchUp(id, d); }
    for (const key of removed) {
      const d = this.drafts.get(key), at = readKey(key);
      if (!d || d.busy || !at?.part || !this.room.get(pageKey(at.page))) continue;
      this.drop(key);
      this.keepApart(key, d.text, d.base, deletedNote(this.nameOf(by?.id)));
    }
    this.read(by, own || by ? removed : []);
  }

  private clash(key: string, mine: TeamEntry | undefined, theirs: CollabEntry<TeamEntry>): void {
    const at = readKey(key);
    if (!at) return;
    if (!mine) {
      // A delete of this person's that was refused, because the words are newer than the ones they saw.
      if (!theirs.value) return;
      this.notes.set(at.page, `${this.nameOf(theirs.by)} changed that snippet just before you deleted it, so it is still here.`);
      this.tell();
      return;
    }
    const swap = this.swapping.get(key);
    if (swap) {
      this.swapping.delete(key);
      // Refused after it waited for a connection: `swap` answered long ago, so it is said beside the snippet, or on the page when that is gone. Earlier words are in what changed, and an answer is in the note.
      if (swap.waits && at.part) {
        this.keptWords.set(key, wordsOf(mine));
        if (theirs.value) this.notes.set(at.part, swap.refused(this.writerOf(theirs))); else this.notes.set(at.page, swap.gone);
        this.tell();
      }
      return;
    }
    const d = this.drop(key), from = d?.base ?? mine;
    const text = d?.text ?? wordsOf(mine), now: TeamEntry | undefined = theirs.value;
    if (now && text === wordsOf(now)) return;
    const who = this.nameOf(theirs.by);
    if (!this.room.get(pageKey(at.page))) { this.rescue(key, text, from); return; }
    if (at.part) this.keepApart(key, text, from, now ? bothNote(who) : deletedNote(who));
    else this.notes.set(at.page, `${who} renamed this page at the same time. You had written “${text}”.`);
  }

  /** The person's words as a snippet of their own, under the one they were typed in (in its place when that one is gone). */
  private keepApart(key: string, text: string, from: TeamEntry, note: string): void {
    const { page, part } = readKey(key) as { page: string; part: string };
    if (!text.trim() || this.keptWords.get(key) === text) return;
    this.keptWords.set(key, text);
    const id = newPartId(), kind = "kind" in from ? from.kind : "text";
    const ids = (this.page(page)?.snippets ?? []).map((s) => s.id);
    const i = ids.indexOf(part);
    if (i < 0) ids.push(id); else if (this.room.get(key)) ids.splice(i + 1, 0, id); else ids[i] = id;
    this.notes.set(id, note);
    for (const f of this.movers) f(part, id);
    this.room.batch([{ op: "set", id: partKey(page, id), value: this.newPart(kind, text) }, { op: "arr", key: page, value: ids }])
      .catch(() => { this.keptWords.delete(key); this.rescue(key, text, from); this.tell(); });
  }

  private rescue(key: string, text: string, from: TeamEntry): void {
    const at = readKey(key);
    // A title alone is not worth a page, and a page that went from this person's screen is offered to them whole.
    if (!at?.part || !text.trim() || !("kind" in from) || this.gone.get(at.page)?.open || this.keptWords.get(key) === text) return;
    this.keptWords.set(key, text);
    const title = this.page(at.page)?.title ?? this.gone.get(at.page)?.page.title ?? "";
    this.rescued.push({ title, kind: from.kind, source: text });
  }

  /** Changes the room gave up on (it was deleted or restored): the words are the person's, so they go back to them. */
  private takeUnsent(): void {
    const writes = this.room.unsent();
    if (!writes.length) return;
    for (const w of writes) {
      if (w.op !== "set" || entryProblem(w.id, w.value)) continue;
      const value = w.value as TeamEntry, text = wordsOf(value);
      if (![...this.keptWords.values()].includes(text)) this.rescue(w.id, text, value);
    }
    void this.room.discardUnsent(writes);
    this.tell();
  }

  nameOf(id: string | undefined): string {
    if (id && id === this.me) return "Another window of yours";
    return this.names.get(id ?? "") ?? this.seen?.names.get(id ?? "") ?? "Someone";
  }

  /** `removed`: entries that someone is known to have removed. */
  private read(by?: CollabPeer, removed: string[] = []): void {
    const was = this.pages;
    this.others = this.present();
    for (const p of this.others) { this.names.set(p.id, p.name); this.seen?.called(p.id, p.name); }
    for (const [key, { waits }] of this.swapping) if (waits && !this.room.get(key)?.pending) this.swapping.delete(key);
    const there = pagesOf(this.room.entries(), this.room.arrangement());
    for (const { id } of there) { this.gone.delete(id); clearTimeout(this.missing.get(id)?.timer); this.missing.delete(id); }
    this.pages = [...there, ...this.held(was, there, removed)].sort(byTitle).map((p) => this.withDrafts(p));
    // Not when access was taken away: those pages are no longer this person's to keep.
    if (this.room.status !== "access-removed" && this.room.status !== "closed") {
      for (const page of was) {
        if (this.page(page.id)) continue;
        if (!this.removing.has(page.id)) this.gone.set(page.id, { page, open: this.where === page.id, ...(by ? { who: this.nameOf(by.id) } : {}) });
        for (const [key, d] of [...this.drafts]) if (readKey(key)?.page === page.id) { this.drop(key); this.rescue(key, d.text, d.base); }
      }
    } else for (const key of [...this.drafts.keys()]) this.drop(key);
    if (this.room.status === "access-removed") { this.told = undefined; this.seen?.end(); }
    else if (this.room.status === "live") {
      const ids = this.pages.map((p) => p.id).join();
      if (ids !== this.told) { this.told = ids; this.seen?.only(this.pages); }
    }
    this.tell();
  }

  /** The pages missing from `there` that may still come back. */
  private held(was: TeamPage[], there: TeamPage[], removed: string[]): TeamPage[] {
    if (this.room.status === "access-removed" || this.room.status === "closed") return [];
    return was.filter(({ id }) => {
      if (there.some((p) => p.id === id)) return false;
      const m = this.missing.get(id);
      if (removed.includes(pageKey(id)) || m?.sure || this.removing.has(id)) { clearTimeout(m?.timer); this.missing.delete(id); return false; }
      if (!m) {
        const wait = { sure: false, timer: setTimeout(() => { wait.sure = true; this.read(); }, GONE_DELAY) };
        this.missing.set(id, wait);
      }
      return true;
    });
  }

  private withDrafts(p: TeamPage): TeamPage {
    if (!this.drafts.size) return p;
    const title = this.drafts.get(pageKey(p.id))?.text ?? p.title;
    return { ...p, title, snippets: p.snippets.map((s) => { const d = this.drafts.get(partKey(p.id, s.id)); return d ? { ...s, source: d.text } : s; }) };
  }

  private tell(): void { for (const f of [...this.listeners]) f(); }
}
