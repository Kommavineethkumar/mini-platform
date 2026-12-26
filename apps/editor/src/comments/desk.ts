// Comments on a line (Labs, `labsComments`), the part that holds everything together while the switch is on: the shared
// comments of the workspace or project the person is in, where they stand in the file in front (anchor.ts, commentsField.ts),
// what is being written, what is new, and who else has the file open. Loaded with the switch; the panel draws from it.
import { isolateHistory, undo } from "@codemirror/commands";
import type { Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { formatShortcut } from "@mini/kit";
import { type CollabRoom, type CollabScope, type CollabUnsentWrite, type MiniCollab, mini } from "@mini/sdk";
import { copyText } from "@mini/kit/src/copyText";
import { basename } from "../paths";
import { didShared, nameShared } from "../sharedItem";
import { textHash } from "../undo";
import { type Anchor, capture, locateAll, type Place, stillSays } from "./anchor";
import { type Placed, placedNow, showComments, showLines } from "./commentsField";
import { type Named, mentionsIn } from "./mentions";
import * as m from "./model";
import { mayHaveComments, mayHoldSecret, pathKey } from "./policy";
import { fileHere, NO_FILE, notHere, openPlainly, sharedFileOf } from "./sharedFile";
import * as sg from "./suggest";
import * as task from "./task";
import { NEXT_NEW_KEY } from "./useComments";
import "./comments.css";

/** What the desk needs of the Editor. */
export interface EditorHost {
  view(): EditorView | null;
  /** The file in front whose text may have comments, or null (a draft, a picture, nothing open). */
  front(): string | null;
  /** Its text is on screen, not the preview or a comparison. */
  showing(): boolean;
  workspace(): string;
  /** Open a file at a line, in the text. */
  open(path: string, line?: number): Promise<unknown>;
}

export interface Here { thread: m.Thread; /** Its lines in this copy now; null when they are not here. */ line: number | null; to: number; /** Its lines say something else than they did. */ changed: boolean; fresh: number; /** Words after this were new when the thread was opened. */ upTo: number; /** For the open thread: whether its suggestion can go into this copy. */ fit: sg.Fit | null }
export interface Elsewhere { path: string; open: number; fresh: number; /** How many of them are for this person. */ mine: number; threads: m.Thread[] }
export interface Compose { path: string; anchor: Anchor; text: string; /** The lines suggested in place of the quoted ones; null when none are. */ suggest: string | null; /** A quoted line looks like a password or a key. */ secret: boolean }
export interface Unsent { key: string; words: string; what: string }
/** Everything the panel draws, made again on each change. */
export interface Snap {
  /** The person is in a team workspace or project: without one, nothing of this shows. */
  team: string | null;
  loading: boolean;
  error: string | null;
  offline: boolean;
  /** The person may no longer read these comments. */
  shut: boolean;
  canWrite: boolean;
  front: string | null;
  here: Here[];
  /** Those with something for this person first, then those with something new. */
  others: Elsewhere[];
  /** How many comments, here and in other files, name this person and wait for them. */
  forMe: number;
  /** How many new words are in them. */
  elsewhere: number;
  /** A file with comments that is not in this copy of the project, being read. */
  away: { path: string; list: Here[] } | null;
  open: boolean;
  tab: "open" | "resolved";
  active: string | null;
  compose: Compose | null;
  busy: boolean;
  readers: m.Reader[];
  /** Whom a comment can name: the people of the workspace or project, and those in the comments. */
  people: Named[];
  /** The Board app is here, so a comment can become a task. */
  board: boolean;
  near: boolean;
  full: boolean;
  clearable: number;
  unsent: Unsent[];
  /** Replies this person was writing to comments that are deleted now. */
  left: { of: string; text: string }[];
  said: string;
  /** Rises each time the panel should take the focus, to what `focus` names. */
  asked: number;
  focus: "compose" | "thread" | "panel" | "resolve" | null;
}

type Room = CollabRoom<m.Value, unknown>;
const EDIT_MS = 250, PRESENCE_MS = 450, NEWS_MS = 1_500, SEEN_MS = 400, ROOM_LIMITS = { entries: 2_000, bytes: 4 * 1024 * 1024 };
const SEEN_KEY = "mini.editor.comments.seen.v1:";
/** The list of people is asked for again after this long. */
const PEOPLE_MS = 5 * 60_000;
const api = (): MiniCollab | undefined => (mini as { collab?: MiniCollab }).collab;
/** What was typed and not posted, for this session: by workspace or project, then by what it answers. */
const drafts = new Map<string, string>();
/** The same for suggested lines, with the lines they were for: under other lines they would say something else. */
const suggested = new Map<string, { quote: string; text: string }>();
/** The button on the line that says a suggestion was applied; the shell sends it back as `toast.action`, and "Undo" is a rename's. */
const UNDO_CHANGE = "Undo change";

/** What went wrong, in words a person can use. */
function explain(e: unknown): string {
  const code = (e as { collabCode?: string } | null)?.collabCode;
  if (code === "collab_too_large") return "There is no room for more comments here. Clear old resolved ones, then try again.";
  if (code === "collab_forbidden") return "You can read comments here, but not write them.";
  if (code === "collab_closed") return "You left the workspace this was meant for, so it was not posted.";
  return "That did not work. Your words are still here, so you can try again.";
}

export class Desk {
  private subs = new Set<() => void>();
  private gen = 0;
  private room: Room | null = null;
  private offs: (() => void)[] = [];
  private scope: CollabScope | null = null;
  private error: string | null = null;
  private threads: m.Thread[] = [];
  private files = new Map<string, m.Thread[]>();
  private space = { near: false, full: false, clearable: 0 };
  private seen: m.Seen | null = null;
  /** For the threads opened since: up to when their words had been read before. */
  private opened = new Map<string, number>();
  private heard: Set<string> | null = null;
  private news: string[] = [];
  private awayPath: string | null = null;
  /** A link to a comment, until the comments are here. */
  private linked: string | null = null;
  private members: { list: task.Member[]; at: number; asking: Promise<task.Member[]> | null } = { list: [], at: 0, asking: null };
  private board = false;
  private wanted: { path: string; id: string | null } | null = null;
  private timers: Record<string, ReturnType<typeof setTimeout> | undefined> = {};
  private told = "null";
  private stopped = false;
  /** The suggestion applied last, to undo it and to take back that it was applied. */
  private last: { id: string; path: string; key: string; before: Text; after: Text; was: string[]; now: string[] } | null = null;
  private shownFront: string | null = null;
  private ui = { open: false, tab: "open" as "open" | "resolved", active: null as string | null, compose: null as Compose | null, busy: false, said: "", asked: 0, focus: null as Snap["focus"] };
  snap: Snap;

  constructor(private readonly host: EditorHost) {
    this.snap = this.make();
    const c = api();
    if (c) this.stopScope = c.onScope((s) => { if (s.key !== this.scope?.key || this.room?.status === "closed") void this.enter(); else { this.scope = s; this.changed(); } });
    this.stopUndo = mini.on("command", (c) => { if (c.name === "toast.action" && (c.args as { action?: unknown } | undefined)?.action === UNDO_CHANGE) void this.undoApply(); });
    void this.enter();
  }
  private stopUndo: () => void = () => {};
  private stopScope: () => void = () => {};

  subscribe = (fn: () => void): (() => void) => { this.subs.add(fn); return () => { this.subs.delete(fn); }; };

  stop(): void {
    this.stopped = true;
    this.gen++;
    this.stopScope();
    this.stopUndo();
    nameShared("comments", null);
    this.leave();
    for (const t of Object.values(this.timers)) clearTimeout(t);
    const v = this.host.view();
    if (v) showComments(v, null, null, null);
  }

  // ---------------------------------------------------------------- the shared comments

  private leave(): void {
    for (const off of this.offs.splice(0)) off();
    const room = this.room;
    this.room = null;
    if (room && room.status !== "closed") { try { if (this.told !== "null") room.setPresence({ live: null }); } catch { /* it is closing */ } room.close(); }
    this.told = "null";
    this.threads = []; this.files = new Map(); this.space = { near: false, full: false, clearable: 0 }; this.seen = null; this.heard = null; this.news = []; this.opened.clear();
    this.awayPath = null; this.wanted = null; this.last = null; this.linked = null; this.board = false; this.members = { list: [], at: 0, asking: null };
    this.ui = { ...this.ui, open: false, active: null, compose: null, busy: false, said: "", tab: "open" };
  }

  /** Open the comments of where the person is now. Those of the place they left are closed first: they never come along. */
  async enter(open = false): Promise<void> {
    const gen = ++this.gen, c = api();
    this.leave();
    this.ui.open = open;
    this.scope = null; this.error = null;
    try { this.scope = c?.scope() ?? null; } catch { /* not ready: onScope says when */ }
    const scope = this.scope;
    this.place(); // the marks of the place that was left go at once
    if (scope && this.asked !== null) { const key = this.asked; this.asked = null; void this.openShared(key); }
    if (!c || !scope || scope.kind === "personal") return;
    try {
      const room = await c.room<m.Value, unknown>(m.ROOM, { validate: m.problemWith, notifySetConfirmation: true });
      if (gen !== this.gen || room.scope.key !== scope.key) { room.close(); return; }
      const raw = await Promise.resolve(mini.kv?.get(SEEN_KEY + encodeURIComponent(scope.key), scope.workspaceId)).catch(() => null);
      if (gen !== this.gen) { room.close(); return; }
      this.seen = m.readSeen(raw, Date.now());
      if (!raw) this.keepSeen(); // from now on, what arrives is new
      this.room = room;
      this.keepMe();
      this.lookForBoard();
      const again = () => { if (this.room === room) this.arrived(); };
      this.offs = [room.subscribe("change", again), room.subscribe("access", again), room.subscribe("status", again), room.subscribe("unsent", again), room.subscribe("presence", () => { if (this.room === room) this.changed(); })];
      this.arrived();
    } catch {
      if (gen !== this.gen) return;
      this.error = "Comments could not be opened. Check your connection, then try again.";
      if (this.linked) { this.linked = null; this.ui.open = true; }
      this.changed();
    }
  }

  private readable(): boolean { return !!this.room && this.room.status !== "closed" && this.room.status !== "access-removed"; }

  private arrived(): void {
    const room = this.room;
    if (!room) return;
    this.threads = this.readable() ? m.threadsOf(room.entries(), room.scope.self?.id ?? "") : [];
    this.files = m.byFile(this.threads);
    // Measured here and not as the panel is drawn: it reads every word there is.
    const all = room.entries(), { near, full } = m.usageOf(all, ROOM_LIMITS);
    this.space = { near, full, clearable: near ? m.clearable(all, this.threads, Date.now()).threads : 0 };
    if (this.ui.active && !this.threads.some((t) => t.id === this.ui.active)) this.ui.active = null;
    // What was there when the comments first came in is not news; the counts say it.
    const words = new Map(this.threads.flatMap((t) => m.notesOf(t).map((n) => [n.key, { t, n }] as const)));
    if (this.heard) for (const [key, { n }] of words) if (!this.heard.has(key) && !n.mine) this.news.push(key);
    if (this.heard || room.status !== "loading") this.heard = new Set(words.keys());
    if (this.news.length) this.later("news", NEWS_MS, () => this.tellNews());
    // A task somebody began and never finished: its place is free again then.
    const making = this.threads.flatMap((t) => (t.task?.state === "making" && !task.abandoned(t.task, Date.now()) ? [t.task.at] : []));
    if (making.length) this.later("making", Math.max(1_000, Math.min(...making) + task.MAKING_MS - Date.now() + 500), () => this.arrived());
    this.place();
    if (this.linked && room.status !== "loading") this.openLinked();
  }

  private tellNews(): void {
    const all = new Map(this.threads.flatMap((t) => m.notesOf(t).map((n) => [n.key, { t, n }] as const)));
    const news = this.news.splice(0).flatMap((key): m.News[] => {
      const x = all.get(key);
      if (!x) return [];
      const at = this.placeOf(x.t.id);
      return [{ name: m.nameOf(x.n.by), toMe: x.n.toMe, file: m.drawn(basename(x.t.path)), line: at?.line ?? null, reply: x.n !== x.t.first }];
    });
    if (news.length) { this.ui.said = m.newsWords(news); this.changed(); }
  }

  // ---------------------------------------------------------------- where they stand in the file in front

  /** The file in front, when it belongs to the workspace whose comments these are. */
  private front(): string | null {
    const p = this.host.front();
    return p && this.scope && this.scope.kind !== "personal" && this.host.workspace() === this.scope.workspaceId && mayHaveComments(p) ? p : null;
  }
  private threadsIn(path: string | null): m.Thread[] { return path ? this.files.get(pathKey(path)) ?? [] : []; }

  /** Called when another file comes to the front, or what the front may show changes. */
  frontChanged(): void {
    const path = this.front();
    if (path !== this.shownFront) {
      this.shownFront = path;
      if (this.ui.compose && this.ui.compose.path !== path) this.ui.compose = null;
      if (this.ui.active && !this.threadsIn(path).some((t) => t.id === this.ui.active)) this.ui.active = null;
      if (path) this.awayPath = null;
    }
    this.place();
    const want = this.wanted;
    if (want && path && pathKey(want.path) === pathKey(path)) {
      this.wanted = null;
      const list = this.ordered(), id = want.id ?? (list.find((h) => h.fresh > 0) ?? list.find((h) => !h.thread.resolved))?.thread.id ?? null;
      // The file just took the focus, as any opened file does.
      if (id) this.show(id, null);
    }
  }

  /** Mark the comments of the file in front. Those already marked stay with their lines; the others are looked for by their words. */
  private place(): void {
    const v = this.host.view();
    if (v && !this.stopped) {
      const path = this.front();
      if (!path || !this.room) showComments(v, null, null, null);
      else {
        const threads = this.threadsIn(path), had = new Map(placedNow(v).map((p) => [p.id, p]));
        const lost = threads.filter((t) => !had.has(t.id)), doc = v.state.doc;
        const found = lost.length ? this.find(doc.toJSON(), lost) : [];
        const list: Placed[] = [];
        for (const t of threads) {
          const at = had.get(t.id), f = at ? null : found[lost.indexOf(t)];
          if (at || f) list.push({ id: t.id, from: at ? at.from : doc.line(f?.line ?? 1).from, to: at ? at.to : doc.line(f?.to ?? 1).to, open: !t.resolved, fresh: this.freshIn(t) > 0 });
        }
        const c = this.ui.compose;
        if (c) list.push(had.get(COMPOSE) ?? { id: COMPOSE, from: doc.line(Math.min(c.anchor.line, doc.lines)).from, to: doc.line(Math.min(c.anchor.to, doc.lines)).to, open: false, fresh: false });
        showComments(v, list, c ? COMPOSE : this.ui.active, this.calls);
      }
    }
    this.checkUndone();
    this.changed();
  }
  /** Where threads are by their words, or by the lines suggested in their place, which this copy may have by now: then what is around must agree too. */
  private find(lines: readonly string[], threads: readonly m.Thread[]): (Place | null)[] {
    const at = locateAll(lines, threads.map((t) => t.anchor)), applied = threads.filter((t, i) => !at[i] && t.suggest?.split("\n", 1)[0]?.trim());
    if (applied.length) for (const [i, p] of locateAll(lines, applied.map((t) => ({ ...t.anchor, quote: t.suggest ?? "", alone: false }))).entries()) { const t = applied[i]; if (t && p) at[threads.indexOf(t)] = p; }
    return at;
  }
  private readonly calls = {
    onPress: (ids: string[]) => { const id = ids.find((x) => x !== this.ui.active) ?? ids[0]; if (id) this.show(id, "thread"); },
    onEdit: () => this.later("edit", EDIT_MS, () => { this.capture(); this.place(); }),
    onMove: () => this.tellPresence(),
  };

  private placeOf(id: string): { line: number; to: number; text: string } | null {
    const v = this.host.view(), p = v && this.front() ? placedNow(v).find((x) => x.id === id) : undefined;
    if (!v || !p) return null;
    const doc = v.state.doc, from = doc.lineAt(Math.min(p.from, doc.length)), to = doc.lineAt(Math.min(p.to, doc.length));
    return { line: from.number, to: to.number, text: from.text };
  }

  // ---------------------------------------------------------------- what is new

  private upTo(id: string): number { return this.seen ? m.seenUpTo(this.seen, id) : Number.POSITIVE_INFINITY; }
  private freshIn(t: m.Thread): number { return m.newNotes(t, this.upTo(t.id)).length; }
  /** The thread being read counts as read while the panel shows it and the window is in sight. */
  private look(): void {
    const t = this.ui.open ? this.threads.find((x) => x.id === this.ui.active) : undefined;
    if (!t || !this.seen || document.visibilityState === "hidden") return;
    if (!this.opened.has(t.id)) this.opened.set(t.id, this.upTo(t.id));
    if (!this.freshIn(t)) return;
    this.seen = m.lookedAt(this.seen, t, this.threads);
    this.later("seen", SEEN_MS, () => this.keepSeen());
    this.later("mark", 0, () => this.place());
  }
  private keepSeen(): void {
    const s = this.scope, seen = this.seen;
    if (!s || !seen) return;
    // Best effort: without it, what is new is only remembered until Mini closes.
    try { void Promise.resolve(mini.kv?.set(SEEN_KEY + encodeURIComponent(s.key), seen, s.workspaceId)).catch(() => {}); } catch { /* no storage */ }
  }
  /** Who the person is here, for the agent action: a worker reads the kept comments, which do not say it (agentRead.ts). */
  private keepMe(): void {
    const s = this.scope;
    if (!s) return;
    try { void Promise.resolve(mini.kv?.set(m.ME_KEY + encodeURIComponent(s.key), { v: 1, id: s.self?.id ?? "", in: this.snap.team ?? "", at: Date.now() }, s.workspaceId)).catch(() => {}); } catch { /* no storage */ }
  }

  // ---------------------------------------------------------------- who else has this file open

  /** Say which file is open, by one of its comments, and the line: only while it has comments, so its path is known to them already. */
  private tellPresence(): void {
    this.later("presence", PRESENCE_MS, () => {
      const room = this.room, v = this.host.view(), threads = this.threadsIn(this.front());
      if (!room || !this.readable()) return;
      const file = v && threads.length ? m.openFile(threads, v.state.doc.lineAt(v.state.selection.main.head).number) : null, key = JSON.stringify(file);
      if (key === this.told) return;
      this.told = key;
      try { room.setPresence({ live: file ? { file } : null }); } catch { /* the next move says it again */ this.told = ""; }
    });
  }

  /** Tell Mini which shared item is open: the file in front while it has comments, else none. It is sent only when it changed. */
  private nameFile(): void { const path = this.front(); nameShared("comments", sharedFileOf(path, this.threadsIn(path).length)); }

  goTo(reader: m.Reader): void {
    const v = this.host.view(), path = this.front();
    if (!v || !path) return;
    if (reader.line > v.state.doc.lines) { mini.ui.toast(`${reader.name} is on line ${reader.line.toLocaleString("en-US")}, and your copy of this file is shorter`); return; }
    void this.host.open(path, reader.line).catch(() => {});
  }

  // ---------------------------------------------------------------- the panel

  /** Asked again as a comment's menu opens: the Board app may have been added or taken away since. */
  lookForBoard(): void {
    const room = this.room;
    if (room) void task.boardHere().then((here) => { if (this.room === room && here !== null && here !== this.board) { this.board = here; this.changed(); } });
  }

  private later(name: string, ms: number, fn: () => void): void {
    clearTimeout(this.timers[name]);
    this.timers[name] = setTimeout(() => { if (!this.stopped) fn(); }, ms);
  }

  private hereOf(t: m.Thread): Here {
    const at = this.placeOf(t.id);
    return { thread: t, line: at?.line ?? null, to: at?.to ?? 0, changed: !!at && !stillSays(at.text, t.anchor), fresh: this.freshIn(t), upTo: this.opened.get(t.id) ?? this.upTo(t.id), fit: t.id === this.ui.active ? this.fitOf(t) : null };
  }
  /** Whether the suggestion of `t` can go into the file in front as it is now. */
  private fitOf(t: m.Thread): sg.Fit | null {
    if (t.suggest === null) return null;
    const v = this.host.view(), at = this.placeOf(t.id), doc = v?.state.doc;
    // Lines just taken out: others that say the same may stand near, and are not the ones that were meant.
    if (t.suggest === "" && this.last?.id === t.id && !doc?.eq(this.last.before)) return { can: false, why: "missing" };
    return sg.fitOf({ count: doc?.lines ?? 0, at: (n) => doc?.line(n).text ?? "" }, at, t.anchor, t.suggest, !!v?.state.readOnly);
  }
  /** The comments of the file in front, in the order of its lines, and then those that are not in this copy. */
  private ordered(): Here[] {
    const all = this.threadsIn(this.front()).map((t) => this.hereOf(t));
    return [...all.filter((h) => h.line !== null).sort((a, b) => (a.line ?? 0) - (b.line ?? 0)), ...all.filter((h) => h.line === null)];
  }

  private make(): Snap {
    const room = this.room, s = this.scope, front = this.front(), team = s && s.kind !== "personal" ? s.label.project || s.label.workspace || "this workspace" : null;
    const others = [...this.files].filter(([key]) => !front || key !== pathKey(front)).map(([, threads]): Elsewhere => ({
      path: threads[0]?.path ?? "", threads, open: threads.filter((t) => !t.resolved).length, fresh: threads.reduce((n, t) => n + this.freshIn(t), 0), mine: threads.filter((t) => t.forMe).length,
    })).filter((o) => o.open || o.fresh).sort((a, b) => Number(b.mine > 0) - Number(a.mine > 0) || Number(b.fresh > 0) - Number(a.fresh > 0) || a.path.localeCompare(b.path));
    const { open, tab, active, compose, busy, said, asked, focus } = this.ui;
    return {
      team: team && m.drawn(team), loading: !!team && !room && !this.error, error: this.error, offline: room?.status === "offline", shut: room?.status === "access-removed",
      canWrite: room ? !room.readOnly && this.readable() : false,
      front, here: this.ordered(), others, forMe: this.threads.filter((t) => t.forMe).length, people: this.people(), board: this.board, elsewhere: others.reduce((n, o) => n + o.fresh, 0), away: this.awayPath ? { path: this.awayPath, list: (this.files.get(pathKey(this.awayPath)) ?? []).map((t) => ({ ...this.hereOf(t), line: null, changed: false })) } : null,
      open, tab, active, compose, busy, said, asked, focus,
      readers: room && this.readable() ? m.readersOf(room.freshPresence?.() ?? room.presence(), this.threadsIn(front), room.scope.self?.id ?? "") : [],
      ...this.space,
      left: this.leftReplies(),
      unsent: room ? room.unsent().filter((w) => !w.id.startsWith("k.")).map(unsentOf) : [],
    };
  }
  private leftReplies(): Snap["left"] {
    if (!this.room || this.room.status === "loading" || !this.readable()) return [];
    const on = this.draftKey("reply", "");
    return [...drafts].filter(([key, text]) => key.startsWith(on) && text.trim() && !this.threads.some((t) => t.id === key.slice(on.length))).map(([key, text]) => ({ of: key.slice(on.length), text }));
  }
  putAway(of: string): void { this.keepDraft("reply", of, ""); this.changed(); }
  /** The window is in sight again: what it shows counts as read now. */
  poke(): void { this.changed(); }
  private changed(): void {
    if (this.stopped) return;
    this.look();
    this.snap = this.make();
    this.tellPresence();
    this.nameFile();
    for (const fn of [...this.subs]) fn();
  }

  openPanel(focus: Snap["focus"] = "panel"): void { this.ui = { ...this.ui, open: true, focus, asked: this.ui.asked + 1 }; this.changed(); }
  closePanel(): void {
    this.cancelCompose();
    this.ui = { ...this.ui, open: false, active: null };
    this.opened.clear();
    this.awayPath = null;
    this.place();
    this.host.view()?.focus();
  }
  togglePanel(): void { if (this.ui.open) this.closePanel(); else this.openPanel(); }
  pickTab(tab: "open" | "resolved"): void { this.ui = { ...this.ui, tab, active: null }; this.place(); }

  /** Open a thread, or close it when it is the open one. */
  toggle(id: string): void { if (this.ui.active === id) { this.ui.active = null; this.place(); } else this.show(id, null); }
  /** Read a thread, with its lines in view. */
  show(id: string, focus: Snap["focus"]): void {
    const t = this.threads.find((x) => x.id === id);
    if (!t) return;
    this.cancelCompose();
    if (this.ui.active && this.ui.active !== id) this.opened.delete(this.ui.active);
    this.ui = { ...this.ui, open: true, active: id, tab: t.resolved ? "resolved" : "open", ...(focus ? { focus, asked: this.ui.asked + 1 } : {}) };
    const v = this.host.view(), p = v && this.front() && placedNow(v).find((x) => x.id === id);
    if (v && p) showLines(v, p.from);
    this.place();
  }

  /** The comment on the caret's line, else the next one from there; from an open one, the one after it. Round at the ends. */
  step(dir: 1 | -1): void {
    const list = this.ordered().filter((h) => !h.thread.resolved && h.line !== null), v = this.host.view();
    if (!list.length || !v) {
      const { others, elsewhere } = this.snap;
      mini.ui.toast(elsewhere ? `No open comments ${this.front() ? "in this file" : "here"}. ${formatShortcut(NEXT_NEW_KEY)} goes to the new ones in other files.` : this.front() ? `No open comments in this file${others.length ? ". Comments lists those in other files." : ""}` : "No comments to go to here");
      return;
    }
    const open = this.ui.open ? list.findIndex((h) => h.thread.id === this.ui.active) : -1, line = v.state.doc.lineAt(v.state.selection.main.head).number;
    let next: number;
    if (open >= 0) next = (open + dir + list.length) % list.length;
    else if (dir > 0) next = Math.max(0, list.findIndex((h) => h.to >= line));
    else { next = list.length - 1; while (next > 0 && (list[next]?.line ?? 0) > line) next--; if ((list[next]?.line ?? 0) > line) next = list.length - 1; }
    const id = list[next]?.thread.id;
    if (id) this.show(id, "thread");
  }

  /** The next comment with something new: from the caret's line on in this file, and when it has none left, in the next file. */
  nextNew(): void {
    const { away, here, others } = this.snap, v = this.host.view();
    if (!this.readable()) { mini.ui.toast(this.room ? "You can no longer read these comments" : this.error ?? "Comments are still loading. Try again in a moment."); return; }
    const list = (away?.list ?? here).filter((h) => h.fresh > 0), caret = v && !away ? v.state.doc.lineAt(v.state.selection.main.head).number : 0;
    // A file that is not in this copy was being read: back to the one in front first, then on.
    const next = list.find((h) => h.line !== null && h.line >= caret) ?? list[0] ?? here.find((h) => h.fresh > 0), file = others.find((o) => o.fresh > 0);
    if (next) { if (away && !list.length) this.awayPath = null; this.show(next.thread.id, "thread"); }
    else if (file) void this.goOther(file.path, true);
    else mini.ui.toast("No new comments");
  }

  /** Open another file that has comments, at the first new one or else the first; one that is not in this copy is read here instead. */
  async goOther(of: string, toNew = false, id: string | null = null): Promise<void> {
    const gen = this.gen, path = await fileHere(of);
    if (gen !== this.gen || this.stopped) return;
    if (path === null) { this.readAway(of, toNew, id); return; }
    this.awayPath = null;
    // One that is for this person comes before one that is only new.
    const all = this.threadsIn(path), to = (id ? all.find((t) => t.id === id) : toNew ? undefined : all.find((t) => t.forMe)) ?? null;
    this.wanted = { path, id: to?.id ?? null };
    try {
      await this.host.open(path, (to ?? all.find((t) => this.freshIn(t) > 0) ?? all.find((t) => !t.resolved))?.anchor.line ?? 1);
      this.frontChanged();
      // The focus is in another file now, which nothing else says.
      if (toNew && gen === this.gen) { this.ui.said = `New comment in ${m.drawn(basename(path))}`; this.changed(); }
      // Coming from the preview, the Editor goes to the line once the text is drawn: the line where it was, not where it is.
      this.later("land", 80, () => { const v = this.host.view(), p = v && placedNow(v).find((x) => x.id === this.ui.active); if (v && p) showLines(v, p.from); });
    } catch { if (gen === this.gen) this.wanted = null; }
  }
  /** The comments of a file that is not in this copy, in the panel. */
  private readAway(path: string, toNew = false, one: string | null = null): void {
    this.cancelCompose();
    this.awayPath = path;
    const id = one ?? (toNew ? this.threadsIn(path).find((t) => this.freshIn(t) > 0)?.id ?? null : null);
    this.ui = { ...this.ui, open: true, active: id, focus: id ? "thread" : "panel", asked: this.ui.asked + 1 };
    this.changed();
  }

  private asked: string | null = null;
  /** A teammate's link to a file, through Mini: open it here with its comments beside it. It waits until the workspace is known. */
  async openShared(key: string): Promise<void> {
    const one = m.linkedComment(key);
    if (one && this.scope) {
      if (this.scope.kind === "personal") { mini.ui.toast("That comment is in a team workspace. Go there, then open the link again."); return; }
      this.linked = one;
      if (this.error) { this.linked = null; this.openPanel(); }
      else if (this.room && this.room.status !== "loading") this.openLinked();
      return;
    }
    if (!one && !mayHaveComments(key)) { mini.ui.toast(NO_FILE); return; }
    if (!this.scope && api()) { this.asked = key; return; }
    const gen = this.gen, current = () => gen === this.gen && !this.stopped;
    if (!this.scope || this.scope.kind === "personal") { await openPlainly(key, (p) => this.host.open(p), current); return; }
    const path = await fileHere(key);
    if (!current()) return;
    if (path === null) {
      if (this.error || (this.room && !this.readable())) mini.ui.toast(notHere(key)); // the panel has something else to say
      this.readAway(key);
      return;
    }
    this.awayPath = null;
    this.wanted = null;
    this.ui.open = true;
    this.changed();
    // At the line they were on: nothing is counted as read that they have not chosen to read.
    await this.host.open(path).then(() => this.frontChanged(), () => { /* the Editor has said why */ });
  }
  /** The comment a link leads to, now that the comments are here. */
  private openLinked(): void {
    const id = this.linked, t = this.threads.find((x) => x.id === id);
    this.linked = null;
    if (t) void this.goOther(t.path, false, t.id);
    else if (!this.readable()) this.openPanel(); // it says why
    else mini.ui.toast("That comment is not here any more");
  }
  back(): void { this.awayPath = null; this.ui = { ...this.ui, active: null, focus: "panel", asked: this.ui.asked + 1 }; this.changed(); }

  // ---------------------------------------------------------------- writing

  draft(kind: "new" | "reply" | "edit", of: string): string { return drafts.get(this.draftKey(kind, of)) ?? ""; }
  keepDraft(kind: "new" | "reply" | "edit", of: string, text: string): void {
    const key = this.draftKey(kind, of);
    if (text) drafts.set(key, text); else drafts.delete(key);
  }
  suggestDraft(kind: "new" | "edit", of: string, a: Pick<Anchor, "quote" | "cut">): string | null {
    const had = suggested.get(this.draftKey(kind, of));
    return had && had.quote === a.quote && !a.cut ? had.text : null;
  }
  /** Keep suggested lines as they are typed; what comes back is what would be sent. */
  keepSuggest(kind: "new" | "edit", of: string, quote: string, raw: string | null): string | null {
    const key = this.draftKey(kind, of), text = raw === null ? null : sg.cleaned(raw, quote);
    if (text === null || text === quote) suggested.delete(key); else suggested.set(key, { quote, text });
    return text;
  }
  /** Some words have arrived. Those typed after them while they were on their way were not sent: they stay as the draft, and come back. */
  private sent(kind: "new" | "reply", of: string, words: string): string {
    const now = this.draft(kind, of), more = now.startsWith(words) ? now.slice(words.length).trimStart() : now;
    this.keepDraft(kind, of, more);
    return more;
  }
  private draftKey(kind: string, of: string): string { return `${this.scope?.key ?? ""}\n${kind}\n${of}`; }

  /** Begin a comment on the selected lines, or the caret's. */
  compose(): void {
    const v = this.host.view(), path = this.front();
    if (!this.snap.team || !v) return;
    if (!this.snap.canWrite) { mini.ui.toast(this.room ? "You can read comments here, but not write them" : this.error ?? "Comments are still loading. Try again in a moment."); return; }
    if (!path) { mini.ui.toast(this.host.front() ? "This file holds keys or passwords, so it can't have comments" : "Save this to a file in the project first, then you can comment on its lines"); return; }
    if (!this.host.showing()) { mini.ui.toast("Choose Edit first, then go to the line you want to comment on"); return; }
    const sel = v.state.selection.main, doc = v.state.doc, from = doc.lineAt(sel.from).number;
    let to = doc.lineAt(sel.to).number;
    if (to > from && sel.to === doc.line(to).from) to--; // the selection ends before the first letter of that line
    const anchor = capture(doc.toJSON(), from, to, mayHoldSecret);
    if (!anchor) { mini.ui.toast("This line is empty. Choose one with words on it."); return; }
    showComments(v, placedNow(v).filter((p) => p.id !== COMPOSE), null, this.calls);
    this.ui = { ...this.ui, open: true, active: null, tab: "open", compose: { path, anchor, text: this.draft("new", path), suggest: this.suggestDraft("new", path, anchor), secret: anchor.quote.split("\n").some(mayHoldSecret) }, focus: "compose", asked: this.ui.asked + 1 };
    this.awayPath = null;
    this.place();
  }
  typeCompose(text: string): void { const c = this.ui.compose; if (c) { this.ui.compose = { ...c, text }; this.keepDraft("new", c.path, text); this.changed(); } }
  /** Suggest these lines in place of the quoted ones; null for no suggestion. */
  typeSuggest(text: string | null): void {
    const c = this.ui.compose;
    if (!c) return;
    this.ui.compose = { ...c, suggest: this.keepSuggest("new", c.path, c.anchor.quote, text) };
    this.changed();
  }
  /** Put the composer away; what was typed is kept for this session. */
  cancelCompose(focus = false): void {
    if (!this.ui.compose) return;
    this.ui = { ...this.ui, compose: null };
    this.place();
    if (focus) this.host.view()?.focus();
  }
  /** What the composer shows follows the text. Whether it is still what it was. */
  private capture(): boolean {
    const c = this.ui.compose, v = this.host.view();
    if (!c || !v) return true;
    const at = this.placeOf(COMPOSE), anchor = at && capture(v.state.doc.toJSON(), at.line, at.to, mayHoldSecret);
    if (!anchor) { this.ui.compose = null; mini.ui.toast("The lines you were commenting on are gone. Your words are kept for the next comment in this file."); return false; }
    const same = JSON.stringify(anchor) === JSON.stringify(c.anchor);
    // A suggestion nobody has changed yet goes on saying what the lines say.
    if (!same) this.ui.compose = { ...c, anchor, suggest: c.suggest === c.anchor.quote ? anchor.quote : c.suggest, secret: anchor.quote.split("\n").some(mayHoldSecret) };
    return same;
  }

  get me(): m.Author | null { const s = this.room?.scope.self; return s ? { id: s.id, name: s.name.slice(0, 200) } : null; }

  /** Every change to the shared comments goes through here: one at a time, only where the person still is, and a failure is said. */
  private async write(what: (room: Room, me: m.Author) => Promise<unknown>): Promise<boolean> {
    const room = this.room, me = this.me, gen = this.gen;
    if (!room || !me || room.readOnly || !this.readable() || this.ui.busy) return false;
    this.ui.busy = true; this.changed();
    try { await what(room, me); return gen === this.gen; }
    catch (e) { mini.ui.toastError(explain(e)); return false; }
    finally { if (gen === this.gen) { this.ui.busy = false; this.arrived(); } }
  }

  async post(): Promise<void> {
    if (!this.ui.compose || this.ui.busy) return;
    // What is sent is what was on screen: lines that moved on in the last moment are shown again first.
    const same = this.capture();
    this.place();
    const c = this.ui.compose;
    if (!same) { if (c) mini.ui.toast("Those lines just changed. Look at them again, then post."); return; }
    const suggest = sg.toSend(c.suggest, c.anchor.quote), text = c.text.trim() || (suggest === undefined ? "" : sg.ONLY_SUGGESTED);
    if (!text || text.length > m.MAX_TEXT || (c.suggest !== null && sg.noteOn(c.suggest, c.anchor)?.stops)) return;
    if (this.snap.full) { mini.ui.toastError("There is no room for more comments here. Clear old resolved ones, then try again."); return; }
    const id = m.newId();
    const to = this.named("new", c.path, text), value = { t: "thread" as const, v: 1 as const, path: c.path, ...c.anchor, text, ...(suggest === undefined ? {} : { suggest }), ...(to.length ? { people: to } : {}), at: Date.now() };
    if (!this.fits(value)) return;
    const ok = await this.write((room, by) => room.update(m.threadKey(id), { ...value, by }));
    if (!ok) return;
    const more = this.sent("new", c.path, c.text);
    this.keepSuggest("new", c.path, "", null);
    this.ui.said = "Comment posted";
    this.did(m.threadKey(id), c.path, suggest === undefined ? "added a comment" : "suggested a change");
    // Sending can take a while. Who has gone on to another file, perhaps to write there, is left alone.
    if (this.front() !== c.path) { this.changed(); return; }
    // Still writing: the next comment on the same lines is under way.
    if (more && this.ui.compose) { this.ui.compose = { ...this.ui.compose, text: more, suggest: null }; this.changed(); return; }
    this.ui.compose = null;
    this.show(id, "thread");
  }
  /** For "What changed": only a change that is saved, to the file that is in front. */
  private did(key: string, path: string, words: string): void {
    const e = this.room?.get(key), front = this.front();
    if (e && !e.pending && front && pathKey(front) === pathKey(path)) didShared("comments", words);
  }
  private fits(value: unknown): boolean {
    if (sg.fitsEntry(value)) return true;
    mini.ui.toastError("This is too long to send as one comment. Shorten your words or the suggestion.");
    return false;
  }
  async reply(id: string, words: string): Promise<boolean> {
    const text = words.trim();
    if (!text || text.length > m.MAX_TEXT || !this.threads.some((t) => t.id === id)) return false;
    if (this.snap.full) { mini.ui.toastError("There is no room for more comments here. Clear old resolved ones, then try again."); return false; }
    const to = this.named("reply", id, text);
    const ok = await this.write((room, by) => room.update(m.replyKey(id, m.newId()), { t: "reply", on: id, text, ...(to.length ? { people: to } : {}), by, at: Date.now() }));
    if (ok) { this.sent("reply", id, words); this.ui.said = "Reply posted"; this.changed(); }
    return ok;
  }
  /** Change one's own words, and for a first comment what it suggests: null takes that back, and leaving it out leaves it. */
  async edit(note: m.Note, words: string, suggest?: string | null): Promise<boolean> {
    const v = this.room?.get(note.key)?.value;
    if (!v || (v.t !== "thread" && v.t !== "reply") || !note.mine) return false;
    const { people: _, ...kept } = v, to = this.named("edit", note.key, words, note.to);
    let next: m.ThreadValue | m.ReplyValue = { ...kept, text: words.trim(), ...(to.length ? { people: to } : {}), edited: Date.now() };
    if (next.t === "thread" && suggest !== undefined) {
      const { suggest: _, ...rest } = next, lines = sg.toSend(suggest, next.quote);
      next = lines === undefined ? rest : { ...rest, suggest: lines };
    }
    if (!next.text && next.t === "thread" && next.suggest !== undefined) next.text = sg.ONLY_SUGGESTED;
    if (!next.text || next.text.length > m.MAX_TEXT || !this.fits(next)) return false;
    const ok = await this.write((room) => room.update(note.key, next));
    // Changed again while it was on its way: that stays, still to be saved.
    if (ok) { if (this.draft("edit", note.key) === words) this.keepDraft("edit", note.key, ""); this.keepSuggest("edit", note.key, "", null); this.ui.said = "Changes saved"; this.changed(); }
    return ok;
  }
  /** Delete one's own words. A first comment with replies leaves its place, so the replies still say what they are about. */
  async remove(t: m.Thread, note: m.Note): Promise<void> {
    if (!note.mine) return;
    const first = note === t.first || note.key === m.threadKey(t.id), left = t.replies.filter((r) => r.key !== note.key).length;
    const ok = await this.write(async (room, by) => {
      const head = room.get(m.threadKey(t.id));
      if (first && t.replies.length && head?.value.t === "thread") { const { suggest: _, people: __, ...rest } = head.value; await room.update(head.id, { ...rest, text: "", gone: true, by, edited: Date.now() }); return; }
      const keys = [note.key, ...(first || (!t.first && !left) ? [m.threadKey(t.id), m.stateKey(t.id), m.taskKey(t.id), ...room.entries().map((e) => e.id).filter((k) => k.startsWith(m.appliedKey(t.id, "")))] : [])];
      await room.batch([...new Set(keys)].filter((k) => room.get(k)).map((id) => ({ op: "del" as const, id })));
    });
    if (ok) { this.ui.said = "Deleted"; this.ui.focus = "panel"; this.ui.asked++; this.changed(); }
  }
  async resolve(t: m.Thread, resolved: boolean): Promise<void> {
    const ok = await this.write((room, by) => room.update(m.stateKey(t.id), { t: "state", on: t.id, resolved, by, at: Date.now() }));
    if (!ok) return;
    this.ui.said = resolved ? "Resolved" : "Reopened";
    if (resolved) this.did(m.stateKey(t.id), t.path, "resolved a comment");
    if (resolved) { this.ui = { ...this.ui, active: null, focus: "panel", asked: this.ui.asked + 1 }; this.place(); }
    else this.show(t.id, "thread");
  }

  // ---------------------------------------------------------------- people, and tasks

  /** Whom the words can name, once each: those in the comments are there before the list is, and without it. */
  private people(): Named[] {
    const out = new Map<string, Named>(this.members.list.map((p) => [p.id, { id: p.id, name: p.name }]));
    const add = (p: m.Author) => { const name = m.nameOf(p); if (!out.has(p.id) && p.name.trim()) out.set(p.id, { id: p.id, name }); };
    for (const t of this.threads) for (const n of m.notesOf(t)) add(n.by);
    if (this.room && this.readable()) for (const p of this.room.presence()) add(p);
    out.delete(this.room?.scope.self?.id ?? "");
    return [...out.values()];
  }
  /** The people of this workspace or project, asked for when they are first needed and then kept for a while. */
  async loadPeople(): Promise<task.Member[]> {
    const scope = this.scope, gen = this.gen, had = this.members;
    if (!scope || (had.at && Date.now() - had.at < PEOPLE_MS)) return had.list;
    had.asking ??= task.membersOf(scope);
    try {
      const list = await had.asking;
      if (gen === this.gen) { this.members = { list, at: Date.now(), asking: null }; this.changed(); }
      return list;
    } catch (e) { had.asking = null; throw e; }
  }
  /** The people chosen from the list while writing, by what is written: two may have one name. */
  private picked = new Map<string, Named[]>();
  pick(kind: "new" | "reply" | "edit", of: string, p: Named): void { const key = this.draftKey(kind, of); this.picked.set(key, [p, ...(this.picked.get(key) ?? []).filter((x) => x.name !== p.name)]); }
  /** Who the words name. `had`: those they named before. */
  named(kind: "new" | "reply" | "edit", of: string, text: string, had: readonly Named[] = []): Named[] {
    const me = this.room?.scope.self?.id;
    return mentionsIn(text, [...(this.picked.get(this.draftKey(kind, of)) ?? []), ...had], this.people()).filter((p) => p.id !== me);
  }

  /** The task of a thread; one that somebody began and never finished is none. */
  taskOf(t: m.Thread): m.TaskOf | null { return t.task && !task.abandoned(t.task, Date.now()) ? t.task : null; }
  /** Make the task the form describes. */
  async makeTask(id: string, title: string, who: string, withLines: boolean): Promise<task.Outcome> {
    const room = this.room, by = this.me, scope = this.scope, t = this.threads.find((x) => x.id === id);
    const current = () => this.room === room && this.readable() && this.threads.some((x) => x.id === id);
    if (!room || !by || !scope || !t || room.readOnly || !this.readable()) return { is: "gone" };
    const notes = task.notesFor(t, this.placeOf(id)?.line ?? null, withLines, task.commentLink(scope, id));
    const out = await task.makeTask({ room: room as unknown as task.TaskRoom, thread: id, by, input: { title, notes, ...(who ? { assignee: `user:${who}` } : {}) }, read: () => task.boardNow(scope), create: task.createOn(scope), current });
    if (this.room !== room) return { is: "gone" };
    if (out.is === "made") this.ui.said = "Task made";
    this.arrived();
    return out;
  }
  openTask(id: string): void {
    const scope = this.scope;
    if (task.MAY_OPEN) { if (!task.openTask(id)) mini.ui.toastError("The Board could not be opened"); return; }
    this.copyLink(scope && task.taskLink(scope, id), "Link copied. Paste it in Mini's search to open the task.");
  }
  copyCommentLink(id: string): void { this.copyLink(this.scope && task.commentLink(this.scope, id)); }
  private copyLink(link: string | null, said = "Link copied"): void {
    if (!link) { mini.ui.toastError("Couldn't copy the link"); return; }
    void copyText(link).then((ok) => { if (ok) mini.ui.toast(said); else mini.ui.toastError("Couldn't copy the link"); });
  }

  // ---------------------------------------------------------------- a suggestion, into this copy

  /** Put the suggestion in place of its lines in the text here: one step to undo, saved when the person saves. */
  async apply(t: m.Thread): Promise<void> {
    const v = this.host.view(), path = this.front(), room = this.room;
    if (!v || !path || !room || !this.snap.canWrite || t.suggest === null) return;
    if (!this.host.showing()) { mini.ui.toast("Choose Edit first, then apply the change"); return; }
    const fit = this.fitOf(t), at = this.placeOf(t.id), before = v.state.doc;
    if (!fit?.can || !at) { this.place(); mini.ui.toast("Those lines just changed. Look at them again first."); return; }
    const from = before.line(at.line).from, change = sg.changeFor(from, before.line(at.to).to, before.length, fit.after);
    v.dispatch({ changes: change, selection: { anchor: Math.min(from, change.from) }, annotations: isolateHistory.of("full"), userEvent: "input.suggestion" });
    const mine = t.applied.find((a) => a.mine), key = mine?.key ?? m.appliedKey(t.id, m.newId());
    this.last = { id: t.id, path, key, before, after: v.state.doc, was: fit.before, now: fit.after };
    this.ui = { ...this.ui, said: "Applied to your copy", focus: "resolve", asked: this.ui.asked + 1 };
    this.place();
    mini.ui.toast(fit.after.length ? `Applied to ${m.linesWords(at.line, at.line + fit.after.length - 1).toLowerCase()}` : `Deleted ${m.count(fit.before.length, "line")}`, UNDO_CHANGE);
    const by = this.me;
    if (!by) return;
    try { await room.update(key, { t: "applied", on: t.id, of: textHash(t.suggest), by, at: Date.now() }); }
    catch { if (this.room === room) mini.ui.toastError("It is in your copy, but your teammates could not be told"); }
  }
  copied(ok: boolean): void { if (ok) mini.ui.toast("Copied"); else mini.ui.toastError("Couldn't copy the lines"); }
  /** The toast's button: the text as it was, or only those lines when more was written since. */
  async undoApply(): Promise<void> {
    const last = this.last, gen = this.gen;
    if (!last) return;
    if (this.front() !== last.path) { try { await this.host.open(last.path); } catch { return; } this.frontChanged(); }
    const v = this.host.view();
    if (!v || gen !== this.gen || this.last !== last || this.front() !== last.path) return;
    if (v.state.doc.eq(last.after) && undo(v) && v.state.doc.eq(last.before)) { this.place(); return; }
    const at = this.placeOf(last.id), doc = v.state.doc, now = at ? doc.sliceString(doc.line(at.line).from, doc.line(at.to).to) : null;
    if (!at || now !== last.now.join("\n")) { mini.ui.toast("The file was edited since. Undo in the text takes it back step by step."); return; }
    v.dispatch({ changes: { from: doc.line(at.line).from, to: doc.line(at.to).to, insert: last.was.join("\n") }, annotations: isolateHistory.of("full"), userEvent: "input.suggestion" });
    this.place();
  }
  /** However it was undone here, with the toast or in the text: teammates are no longer told that it is applied. */
  private checkUndone(): void {
    const last = this.last, room = this.room, v = this.host.view(), t = last && this.threads.find((x) => x.id === last.id);
    if (!last || !room || !t || !v || this.front() !== last.path || !this.fitOf(t)?.can) return;
    this.last = null;
    this.ui.said = "Change undone";
    if (room.get(last.key)) void room.remove(last.key).catch(() => {});
  }

  /** Take away threads resolved over a month ago, for everyone. The panel asks first. */
  async clearOld(): Promise<void> {
    const ok = await this.write(async (room) => { const { keys } = m.clearable(room.entries(), this.threads, Date.now()); if (keys.length) await room.batch(keys.map((id) => ({ op: "del" as const, id }))); });
    if (ok) { this.ui.said = "Old resolved comments cleared"; this.changed(); }
  }

  async sendAgain(key: string): Promise<void> {
    const w = this.room?.unsent().find((x) => x.id === key);
    if (!w) return;
    await this.write(async (room) => {
      if (w.op === "del") { if (room.get(w.id)) await room.remove(w.id); }
      else if (w.op === "set") await room.update(w.id, w.value as m.Value);
      await room.discardUnsent([w]);
    });
  }
  async letGo(key: string): Promise<void> {
    const room = this.room, w = room?.unsent().find((x) => x.id === key);
    if (room && w) { await room.discardUnsent([w]).catch(() => {}); this.changed(); }
  }
}

const COMPOSE = "compose";
function unsentOf(w: CollabUnsentWrite): Unsent {
  const v = w.value as { text?: unknown } | undefined;
  return { key: w.id, words: typeof v?.text === "string" ? m.drawn(v.text) : "", what: w.op === "del" ? "Something you deleted" : w.id.startsWith("s.") ? "A comment you resolved or reopened" : w.id.startsWith("a.") ? "That you applied a change" : w.id.startsWith("r.") ? "A reply" : "A comment" };
}
