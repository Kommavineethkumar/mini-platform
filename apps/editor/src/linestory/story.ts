// The story of a line (Labs, `labsLineStory`): asked when the person asks, kept nowhere. First what git says of the one line; then, as
// they come, the task, the notes and the meetings before it. Each question is on its own: one that fails or that nobody answers is a
// row that is not there. A page is one commit; "Before this change" lays an older one on top. It only reads.
import { mini } from "@mini/sdk";
import type { GitCommitInfo } from "@mini/types";
import { blameAt } from "@mini/types";
import { fileLines, findCode } from "../codenotes/find";
import { bodyWords, sameTitle, tasksIn } from "../commit/trailer";
import { fsx } from "../files";
import { specOf } from "../gitchanges/model";
import { gitHere, repoHere } from "../repos/here";
import { askBoard, type BoardTask } from "../tasks/board";
import type { TaskRef } from "../tasks/model";
import { daysBefore, isMine, lineBefore, type Me, meetingsBefore, meIn, NO_HISTORY, type NoteRef, notesIn, whyNone } from "./words";

export type AskLine = { is: "line"; path: string; line: number;
  /** The text as it is in the editor, when not all of it is saved, with the line ends the file has. */
  text?: string;
  /** The text in the editor, to find in it what notes keep. */
  doc: string;
  /** The line is the empty one after the file's last line end, which git does not count. */
  end?: boolean;
  /** Whose the line is by what the Editor keeps (../tasks). */
  own: TaskRef | null };
export type Ask = AskLine | { is: "commit"; sha: string };

/** `asking` keeps room for one line; `none` is no row. */
export type Row<T> = { is: "asking" } | { is: "none" } | { is: "some"; what: T };
/** `id`: it is on the Board in front, and can be opened there. */
export interface TaskRow { title: string; id?: string; column?: string }
export interface Commit { sha: string; short: string; subject: string; author: string; at: number; /** What the file was called in it, and where the line was. */ path?: string; line?: number; /** The commit before it, and the file's name there; not for one that added the file. */ was?: { sha: string; path: string } }
export type Head = { is: "commit"; commit: Commit } | { is: "now"; unsaved: boolean; savedAt?: number } | { is: "none"; why: string };
export interface Older { sha: string; path: string; line: number }
export interface Page { key: number; head: Head | null; body: string; task: Row<TaskRow>; day: Row<string[]>; older: Row<Older> }
export interface Snap { pages: Page[]; notes: Row<NoteRef[]>; /** Which way the page was turned last. */ turned: "older" | "back" | null; turning: boolean }

const NOTES = "notes.about.v1", EVENTS = "schedule.events.list.v1", MOST_NOTES = 3;
/** git's log of its own steps is read only up to this size. */
const MAX_STEPS = 2_000_000;
const NONE = { is: "none" } as const, ASKING = { is: "asking" } as const;
const some = <T,>(what: T | null | undefined): Row<T> => (what === null || what === undefined || (Array.isArray(what) && !what.length) ? NONE : { is: "some", what });

export class Story {
  snap: Snap;
  private subs = new Set<() => void>();
  private ended = false;
  private keys = 0;
  private offered: Promise<ReadonlySet<string> | null> | null = null;
  private board: ReturnType<typeof askBoard> | null = null;
  private me: Promise<Me | null> | null = null;

  constructor(readonly ask: Ask) {
    this.snap = { pages: [this.page(null)], notes: ask.is === "line" ? ASKING : NONE, turned: null, turning: false };
    void this.begin();
  }
  subscribe = (fn: () => void): (() => void) => { this.subs.add(fn); return () => { this.subs.delete(fn); }; };
  end(): void { this.ended = true; this.subs.clear(); }
  get top(): Page { return this.snap.pages[this.snap.pages.length - 1] as Page; }

  private page(head: Head | null): Page { const is = head && head.is !== "commit" ? NONE : ASKING; return { key: this.keys++, head, body: "", task: ASKING, day: is, older: is }; }
  private say(next: Partial<Snap>): void { if (this.ended) return; this.snap = { ...this.snap, ...next }; for (const fn of [...this.subs]) fn(); }
  private tell(key: number, next: Partial<Page>): void { this.say({ pages: this.snap.pages.map((p) => (p.key === key ? { ...p, ...next } : p)) }); }

  private async begin(): Promise<void> {
    const { ask } = this, { key } = this.top;
    if (ask.is === "commit") { await this.fill(key, { sha: ask.sha }, null); return; }
    void this.askNotes(ask).then((n) => this.say({ notes: n }));
    let head: Head;
    try { head = ask.end ? { is: "none", why: NO_HISTORY.end } : await this.blame(ask.path, ask.line, undefined, ask.text); } catch (e) { head = { is: "none", why: whyNone(e) }; }
    if (head.is === "commit") { this.tell(key, { head }); await this.fill(key, head.commit, ask.own); return; }
    this.tell(key, { head, day: NONE, older: NONE });
    this.tell(key, { task: await this.task([], ask.own) });
  }

  private async blame(path: string, line: number, rev: string | undefined, text?: string): Promise<Head> {
    const b = await gitHere.blame({ path, startLine: line, endLine: line, ...(rev ? { rev } : text !== undefined ? { text } : {}) });
    if (b.state !== "ok") return { is: "none", why: NO_HISTORY[b.state] };
    const at = blameAt(b, line);
    if (!at) return { is: "none", why: NO_HISTORY.end };
    const c = at.commit;
    if (!c) return { is: "now", unsaved: text !== undefined, ...await fsx.stat(path).then((s) => (s.mtime ? { savedAt: s.mtime } : {}), () => ({})) };
    return { is: "commit", commit: { sha: c.sha, short: c.sha.slice(0, 7), subject: c.subject.trim() || "No message", author: c.author, at: c.at, path: at.range.path ?? path, line: (at.range.origStart ?? line) + line - at.range.start, ...(c.previous ? { was: c.previous } : {}) } };
  }

  /** What hangs on the commit: the rest of its message, its task, the hours before it, and the line before it. */
  private async fill(key: number, c: Pick<Commit, "sha"> & Partial<Commit>, own: TaskRef | null): Promise<void> {
    if (c.was) void this.before(c as Commit).then((older) => this.tell(key, { older: some(older) })); else this.tell(key, { older: NONE });
    let info: GitCommitInfo;
    try { info = await gitHere.commitInfo({ rev: c.sha }, c.path); } catch (e) {
      this.tell(key, { day: NONE, ...(c.subject ? {} : { head: { is: "none", why: whyNone(e) } }) });
      this.tell(key, { task: await this.task([], own) });
      return;
    }
    const commit: Commit = { ...c, sha: info.sha, short: info.short, subject: info.subject.trim() || "No message", author: info.author, at: info.at };
    this.tell(key, { head: { is: "commit", commit }, body: bodyWords(info.body) });
    void this.task(tasksIn(info.body), own).then((task) => this.tell(key, { task }));
    void this.day(info).then((day) => this.tell(key, { day }));
  }

  private async before(c: Commit): Promise<Older | null> {
    try {
      const { was, path, line } = c;
      if (!was || !path || !line) return null;
      const before = lineBefore(await gitHere.diff({ base: was.sha, to: c.sha, paths: [specOf(path)], context: 0 }), path, line);
      return before ? { ...was, line: before } : null;
    } catch { return null; }
  }

  // ---------------------------------------------------------------- turning the page

  /** The same line, one change earlier. The page is turned once it can be read. */
  async older(): Promise<void> {
    const { older } = this.top;
    if (older.is !== "some" || this.snap.turning) return;
    const { sha, path, line } = older.what;
    this.say({ turning: true });
    let head: Head;
    try { head = await this.blame(path, line, sha); } catch (e) { head = { is: "none", why: whyNone(e) }; }
    const page = this.page(head);
    this.say({ pages: [...this.snap.pages, page], turned: "older", turning: false });
    if (head.is === "commit") await this.fill(page.key, head.commit, null); else this.tell(page.key, { task: NONE });
  }
  back(): void { if (this.snap.pages.length > 1 && !this.snap.turning) this.say({ pages: this.snap.pages.slice(0, -1), turned: "back" }); }

  // ---------------------------------------------------------------- the other apps

  /** The actions that are there: one nobody offers would be a failed request in Mini's log. Null when the list can't be read, which stops nothing. */
  private has(id: string): Promise<boolean> {
    this.offered ??= Promise.resolve().then(() => mini.cap<{ actions?: { id?: unknown }[] }>("actions.invoke", "list", {})).then((r) => (Array.isArray(r?.actions) ? new Set(r.actions.map((a) => String(a?.id))) : null), () => null);
    return this.offered.then((ids) => !ids || ids.has(id));
  }

  /** The task a commit names, by its title on the Board; else the one the Editor keeps the line for. */
  private async task(titles: readonly string[], own: TaskRef | null): Promise<Row<TaskRow>> {
    const title = titles[0] ?? own?.title;
    if (!title) return NONE;
    this.board ??= askBoard();
    const board = await this.board, all = board.kind === "tasks" ? board.tasks : [];
    const row = (t: BoardTask | undefined): TaskRow | null => (t ? { id: t.id, title: t.title, ...(t.column ? { column: t.column } : {}) } : null);
    for (const t of titles) { const found = row(all.find((x) => x.title === t) ?? all.find((x) => sameTitle(x.title, t))); if (found) return some(found); }
    const kept = own && row(all.find((x) => x.id === own.id));
    return some(kept ?? { title });
  }

  private async askNotes({ path, line, doc }: AskLine): Promise<Row<NoteRef[]>> {
    try {
      if (!await this.has(NOTES)) return NONE;
      const notes = notesIn(await mini.call<unknown>(NOTES, { path, code: true }));
      if (!notes.length) return NONE;
      const file = fileLines(path, doc);
      // Code that a note keeps is looked for as it stands now, so lines put in above it since do not matter.
      const covers = (p: { line: number; to: number; text?: string }): boolean => {
        const found = p.text === undefined ? { state: "same" as const } : findCode(file, { ...p, text: p.text });
        if (found.state === "gone") return false;
        const at = found.state === "same" ? p : found;
        return at.line <= line && line <= at.to;
      };
      return some(notes.filter((n) => n.code.some(covers)).slice(0, MOST_NOTES).map(({ id, title }) => ({ id, title })));
    } catch { return NONE; }
  }

  /** What was on the person's own schedule before a commit of theirs. For anybody else's commit nothing is asked. */
  private async day(c: GitCommitInfo): Promise<Row<string[]>> {
    try {
      this.me ??= who();
      if (!isMine(c, await this.me) || !await this.has(EVENTS)) return NONE;
      return some(meetingsBefore(await mini.call<unknown>(EVENTS, { ...daysBefore(c.at), limit: 100 }), c.at));
    } catch { return NONE; }
  }
}

const read = (path: string): Promise<string> => fsx.stat(path).then((s) => (s.exists === false || s.kind === "dir" || s.size > MAX_STEPS ? "" : fsx.read(path))).catch(() => "");
/** The person's name and address in this folder, from git's own files. A linked copy of a repository has none here: then nobody is taken for them. */
const who = async (): Promise<Me | null> => meIn(await read(repoHere.git("config")), await read(repoHere.git("logs/HEAD")));
