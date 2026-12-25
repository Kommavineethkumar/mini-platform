// Edit together (Labs, `labsTogether`), the part that holds everything together while the switch is on: which files of the team are
// being edited together, starting one's own, joining and leaving, and what to do with one that Mini closed on. Loaded with the switch.
// One text is session.ts; what is drawn is Together.tsx. Nothing about a file goes out before `start`.
import type { Text } from "@codemirror/state";
import { type CollabScope, type MiniCollab, mini } from "@mini/sdk";
import { mayHaveComments, mayHoldSecret } from "../comments/policy";
import { basename } from "../paths";
import { didShared, goneShared, nameShared } from "../sharedItem";
import { between, bytesOf } from "./copy";
import { firstRows, textNow } from "./engine";
import { lostWords, type Note, Notes } from "./keep";
import { HEAD, ID, KEY, type Live, LOBBY, liveId, readLive, roomOf, START_BYTES, TAB } from "./model";
import { type Buffers, newId, type Person, type Room, RoomPort, Session } from "./session";
import "./together.css";

/** The tab in front, as far as this feature cares. */
export interface Front { path: string; name: string; /** A text file of this folder, as it is on disk or edited since. */ file: boolean }
export interface EditorHost extends Buffers {
  tab(): Front | null;
  workspace(): string;
  /** Open a file of this folder and put it in front. */
  open(path: string): Promise<unknown>;
  /** A tab for a text that is no file here, in front. False when it cannot be made. */
  addTab(path: string, name: string, text: string): Promise<boolean>;
  show(path: string): void;
  /** `ask`: this person's last words in it reached nobody, so it is asked before they go. */
  closeTab(path: string, ask: boolean): void;
  /** The text in this tab is over as a shared one: from now on it is a draft of one's own. */
  keepTab(path: string): void;
  saveCopy(path: string): void;
}

/** What the bar above the text says and offers. */
export interface Bar {
  id: string; path: string; name: string; mine: boolean; owner: string; people: Person[];
  /** Over for this person: the text stays until they close it. */ ended: boolean;
  /** What they typed last reached nobody, and can no longer: it is only here. */ lost: boolean;
  /** Words that no longer have a place in the text are kept aside. */ aside: boolean;
  state: "live" | "offline" | "away" | "looking" | "ended" | "shut" | "aside" | "back" | "refused" | "long" | "slow";
}
export interface Snap {
  /** The team's name, or null where nothing of this shows. */
  team: string | null;
  /** Others' files that can be joined now. */
  others: Live[];
  bar: Bar | null;
  /** A file of this person's that Mini closed on while it was being edited together. With `owner`: words of theirs in a teammate's text that is over. */
  offer: { id: string; name: string; owner?: string } | null;
  /** The question before starting, and the list of what can be joined. */
  dialog: { file: { path: string; name: string; secrets: number[] } | null } | null;
  busy: boolean;
  error: string | null;
}
interface Kept { files: Record<string, string>; ending: string[] }

const KEPT = "mini.editor.together.v1:", OFFER_MS = 1_500, SWEEP_MS = 1_500, AGAIN_MS = 30_000, QUIT_MS = 8_000, BEAT_MS = 25_000, SIGN_MS = 75_000, OPS = 50, PARTS = 8;
const api = (): MiniCollab | undefined => (mini as { collab?: MiniCollab }).collab;
const readKept = (x: unknown): Kept => {
  const r = (typeof x === "object" && x !== null ? x : {}) as { files?: unknown; ending?: unknown };
  const files = Object.entries(typeof r.files === "object" && r.files !== null ? r.files : {}).filter((e): e is [string, string] => ID.test(e[0]) && mayHaveComments(e[1])).slice(0, 20);
  return { files: Object.fromEntries(files), ending: (Array.isArray(r.ending) ? r.ending : []).filter((s): s is string => typeof s === "string" && ID.test(s)).slice(0, 20) };
};
const wait = (ms: number) => new Promise<void>((ok) => { setTimeout(ok, ms); });

export class Desk {
  private subs = new Set<() => void>();
  private gen = 0;
  private scope: CollabScope | null = null;
  private lobby: Room | null = null;
  private offs: (() => void)[] = [];
  private stopScope: () => void = () => {};
  private sessions = new Map<string, Session>();
  private kept: Kept = { files: {}, ending: [] };
  private notes: Notes | null = null;
  /** What was typed in teammates' texts the last time and reached nobody, as far as was known. */
  private words: Note[] = [];
  private clearing = new Set<string>();
  private joining = new Set<string>();
  private mayOffer = false;
  private stopped = false;
  private wanted: string | null = null;
  private ui: Pick<Snap, "dialog" | "busy" | "error"> = { dialog: null, busy: false, error: null };
  private told = "";
  /** When the entry of a file last changed, as far as is known: its owner writes it anew while their Editor is out of sight. */
  private signs = new Map<string, { seq: number; at: number; heard: boolean }>();
  private hidden = false;
  private beating: ReturnType<typeof setInterval>;
  private stopVisible: () => void;
  snap: Snap = { team: null, others: [], bar: null, offer: null, dialog: null, busy: false, error: null };

  constructor(private readonly host: EditorHost) {
    const c = api();
    if (c) this.stopScope = c.onScope((s) => { if (s.key !== this.scope?.key || this.lobby?.status === "closed") void this.enter(); else { this.scope = s; this.changed(); } });
    // Out of sight, a room says no more who is there. The others would take that for having left, and stop typing.
    this.stopVisible = mini.on("visibility", (v) => { this.hidden = v === false; if (this.hidden) this.saveWords(); this.beat(); });
    window.addEventListener("pagehide", this.saveWords);
    this.beating = setInterval(() => this.beat(), BEAT_MS);
    void this.enter();
  }
  private readonly saveWords = (): void => { for (const s of this.sessions.values()) s.save(); };
  private beat(): void {
    if (this.hidden && this.online) for (const s of this.sessions.values()) if (s.info.mine && !s.ended) void this.list(s.info.id, s.path);
    this.changed();
  }
  /** Write, or write anew, the entry others find a file by. */
  private async list(id: string, path: string): Promise<void> {
    const self = this.self, e = this.lobby?.get(liveId(id)), was = e ? readLive(liveId(id), e.value, e.by) : null, now = Date.now();
    if (self) try { await this.lobby?.update(liveId(id), { t: "file", name: basename(path), by: { id: self.id, name: self.name }, at: was?.at ?? now, sign: now }); } catch { /* the next sign tries again */ }
  }
  subscribe = (fn: () => void): (() => void) => { this.subs.add(fn); return () => { this.subs.delete(fn); }; };

  /** The shared spaces are left with a teammate's text still open: it stays, as a draft of one's own, with what was typed. */
  private keepTexts(): void {
    const names: string[] = [];
    for (const s of this.sessions.values()) if (!s.info.mine) { s.close(); this.host.keepTab(s.path); names.push(s.info.name); }
    if (names.length) mini.ui.toast(names.length === 1 ? `${names[0]} is no longer shared with you here. Its text stays open as a draft of your own.` : "Your teammates' texts are no longer shared with you here. They stay open as drafts of your own.");
  }
  /** The switch went off: one's own files stop for everyone, and what the team has of them goes before the shared spaces are left. */
  async quit(): Promise<void> {
    this.subs.clear();
    this.keepTexts();
    for (const s of [...this.sessions.values()]) if (s.info.mine) this.stopFile(s.info.id);
    for (const end = Date.now() + QUIT_MS; this.clearing.size && Date.now() < end;) await wait(200);
    this.stop();
  }
  /** The Editor closes: the others see this person go, and the next opening offers to go on. */
  stop(): void {
    this.stopped = true;
    this.gen++;
    this.stopScope(); this.stopVisible();
    window.removeEventListener("pagehide", this.saveWords);
    clearInterval(this.beating);
    this.leave();
    nameShared("together", null);
  }

  // ---------------------------------------------------------------- the place the person is in

  private leave(): void {
    for (const off of this.offs.splice(0)) off();
    for (const s of this.sessions.values()) s.close();
    this.sessions.clear();
    if (this.lobby && this.lobby.status !== "closed") this.lobby.close();
    this.lobby = null; this.told = ""; this.mayOffer = false; this.joining.clear(); this.clearing.clear(); this.signs.clear();
    this.kept = { files: {}, ending: [] }; this.notes = null; this.words = [];
    this.ui = { dialog: null, busy: false, error: null };
  }
  private async enter(): Promise<void> {
    const gen = ++this.gen, c = api(), was = this.scope;
    this.scope = null;
    try { this.scope = c?.scope() ?? null; } catch { /* not ready: onScope says when */ }
    // Another workspace brings tabs of its own. In the same one the text would stay, with nothing to say what became of it.
    if (was && was.workspaceId === this.host.workspace() && (!this.scope || this.scope.workspaceId === was.workspaceId)) this.keepTexts();
    this.leave();
    this.changed();
    const scope = this.scope;
    if (!c || !scope || scope.kind === "personal") { this.wantedNow(); return; }
    try {
      const room = await c.room(LOBBY, { notifySetConfirmation: true });
      if (gen !== this.gen || room.scope.key !== scope.key) { room.close(); return; }
      const raw = await Promise.resolve(mini.kv?.get(KEPT + encodeURIComponent(scope.key), scope.workspaceId)).catch(() => null);
      if (gen !== this.gen) { room.close(); return; }
      const notes = new Notes(scope), words = await notes.all();
      if (gen !== this.gen) { room.close(); return; }
      this.kept = readKept(raw);
      this.notes = notes; this.words = words;
      this.lobby = room;
      const again = () => { if (this.lobby === room) { this.watch(room); this.finish(); this.wantedNow(); this.changed(); } };
      this.offs = [room.subscribe("change", again), room.subscribe("access", again), room.subscribe("status", again), 
        // Who just came would hear only with the next sign what can be joined: this one comes at once.
        room.subscribe("presence", (e) => { if (e.joined?.length && this.told) { this.told = "?"; } again(); })];
      // Another window of this Mini may have the file: it says so within a moment.
      setTimeout(() => { if (this.lobby === room) { this.mayOffer = true; this.changed(); } }, OFFER_MS);
      again();
    } catch {
      // Offline as Mini opened: it is looked at again now and then.
      if (gen !== this.gen) return;
      this.changed();
      setTimeout(() => { if (gen === this.gen && !this.lobby) void this.enter(); }, AGAIN_MS);
    }
  }
  private get online(): boolean { return this.lobby?.status === "live"; }
  private get self(): { id: string; name: string } | null { return this.scope?.self ?? null; }

  /** Which files this Editor has going, for the others: without such a sign nobody can join one. */
  private tellHosting(): void {
    const ids = [...this.sessions.values()].filter((s) => s.info.mine && !s.ended).map((s) => s.info.id), key = ids.join();
    if (!this.lobby || key === this.told || (!key && !this.told)) return;
    this.told = key;
    try { this.lobby.setPresence({ live: ids.length ? { h: ids } : null }); } catch { this.told = "?"; }
  }
  private watch(room: Room): void {
    for (const e of room.entries()) {
      const was = this.signs.get(e.id), now = Date.now();
      if (was?.seq !== e.seq && !e.pending) this.signs.set(e.id, { seq: e.seq, at: was ? now : now - Math.abs(now - e.at), heard: !!was });
    }
  }
  /** Whether the Editor of the one whose file it is has it going now. */
  private hosted(id: string, by: string): boolean { return this.seen(id, by) || (this.signs.get(liveId(id))?.at ?? 0) > Date.now() - SIGN_MS; }
  private seen(id: string, by: string): boolean {
    return (this.lobby?.freshPresence?.() ?? this.lobby?.presence() ?? []).some((p) => { const h = (p.live as { h?: unknown } | undefined)?.h; return p.id === by && Array.isArray(h) && h.includes(id); });
  }
  private all(): Live[] { return this.lobby && !["closed", "access-removed"].includes(this.lobby.status) ? this.lobby.entries().flatMap((e) => readLive(e.id, e.value, e.by) ?? []) : []; }

  // ---------------------------------------------------------------- what is drawn

  frontChanged(): void { this.changed(); }

  private changed(): void {
    if (this.stopped) return;
    const team = this.scope && this.scope.kind !== "personal" && this.host.workspace() === this.scope.workspaceId ? this.scope.label.project ?? this.scope.label.workspace : null;
    const front = this.host.front(), s = [...this.sessions.values()].find((x) => x.path === front), me = this.self?.id;
    this.tellHosting();
    const others = team ? this.all().filter((l) => l.by.id !== me && !this.sessions.has(l.id) && this.hosted(l.id, l.by.id)).sort((a, b) => b.at - a.at) : [];
    const left = this.mayOffer && this.online && me ? Object.entries(this.kept.files).find(([id]) => !this.sessions.has(id) && !this.kept.ending.includes(id) && !this.seen(id, me) && !(this.signs.get(liveId(id))?.heard && this.hosted(id, me))) : undefined;
    // Of a text that is still there they come back with it (join).
    const words = !left && this.mayOffer && this.online ? this.words.find((w) => !this.sessions.has(w.id) && !this.lobby?.get(liveId(w.id))) : undefined;
    const next: Snap = { team, others, bar: s ? this.barOf(s) : null, offer: left ? { id: left[0], name: basename(left[1]) } : words ? { id: words.me, name: words.name, owner: words.owner } : null, ...this.ui };
    nameShared("together", s && !s.ended ? { key: KEY + s.info.id, title: s.info.mine ? `${basename(s.path)}, together` : `${s.info.name}, together` } : null);
    if (JSON.stringify(next) === JSON.stringify(this.snap)) return;
    this.snap = next;
    for (const fn of [...this.subs]) fn();
  }
  private barOf(s: Session): Bar {
    const e = s.engine;
    const state: Bar["state"] = s.ended ? (s.shut && !e.ended ? "shut" : "ended") : s.aside ? (s.back ? "back" : "aside") : s.offline ? "offline" : s.away ? "away" : s.readOnly ? "looking" : e.problem === "refused" ? "refused" : e.problem === "long" ? "long" : e.stalled && s.holding ? "slow" : "live";
    return { id: s.info.id, path: s.path, name: s.info.mine ? basename(s.path) : s.info.name, mine: s.info.mine, owner: s.info.owner.name, people: s.people, ended: s.ended, lost: !s.info.mine && s.ended && (s.holding || !!s.aside), aside: !!s.aside, state };
  }

  // ---------------------------------------------------------------- starting

  /** Whether the file in front may be started: a text of this folder, not too large, and none that holds keys. */
  get canStart(): boolean {
    const t = this.host.tab();
    if (!this.snap.team || !this.lobby || this.lobby.readOnly || !this.lobby.writeNow || !this.self || !t?.file || this.snap.bar || !mayHaveComments(t.path)) return false;
    const doc = this.host.state(t.path)?.doc;
    return !!doc && doc.length <= START_BYTES && new TextEncoder().encode(doc.toString()).length <= START_BYTES;
  }
  /** The one row in More, or null. `ask`: it opens the dialog. */
  get row(): { words: string; ask: boolean } | null {
    const { others } = this.snap, can = this.canStart, one = others[0];
    if (!one) return can ? { words: "Edit together…", ask: true } : null;
    const ask = can || others.length > 1;
    return { words: others.length > 1 ? "Join a teammate…" : `Join ${one.by.name} in ${one.name}${ask ? "…" : ""}`, ask };
  }
  pressRow(): void {
    const row = this.row, one = this.snap.others[0];
    if (!row) return;
    if (!row.ask && one) { void this.join(one.id); return; }
    const t = this.canStart ? this.host.tab() : null, doc = t ? this.host.state(t.path)?.doc : undefined;
    this.ui = { dialog: { file: t && doc ? { path: t.path, name: t.name, secrets: secretLines(doc) } : null }, busy: false, error: null };
    this.changed();
  }
  closeDialog(): void { if (this.ui.busy) return; this.ui = { dialog: null, busy: false, error: null }; this.changed(); }

  /** Put the file the dialog names where the team can open it. Everything it sends was said there. */
  async start(): Promise<void> {
    const file = this.ui.dialog?.file, self = this.self, scope = this.scope, c = api(), lobby = this.lobby, gen = this.gen;
    if (!file || !self || !scope || !c || !lobby || this.ui.busy) return;
    const fail = (error: string) => { if (gen !== this.gen) return; this.ui = { ...this.ui, busy: false, error }; this.changed(); };
    if (!this.online) { fail("You are offline. Connect, then try again."); return; }
    const doc = this.host.state(file.path)?.doc, rows = doc ? firstRows(doc.toString()) : null;
    if (!doc || !rows) { fail("This text is too long to edit together."); return; }
    this.ui = { ...this.ui, busy: true, error: null }; this.changed();
    const id = newId(12);
    let room: Room | null = null;
    try {
      // Kept first: if Mini closes in the middle, the next opening finds it and can clear it.
      this.kept.files[id] = file.path;
      await this.keep();
      room = await c.room(roomOf(id), { notifySetConfirmation: true });
      if (room.scope.key !== scope.key || room.status !== "live") throw new Error("not there");
      const set = (r: { id: string; value: unknown }) => ({ op: "set" as const, id: r.id, value: r.value, ifSeq: 0 });
      const parts = rows.filter((r) => bytesOf(r.value) > 200 && r.id !== HEAD), small = rows.filter((r) => bytesOf(r.value) <= 200 && r.id !== HEAD);
      for (let i = 0; i < parts.length; i += PARTS) await room.batch(parts.slice(i, i + PARTS).map(set));
      for (let i = 0; i < small.length; i += OPS) await room.batch(small.slice(i, i + OPS).map(set));
      await room.batch(rows.filter((r) => r.id === HEAD).map(set));
      if (room.status !== "live") throw new Error("not sent");
      if (gen !== this.gen) { room.close(); return; }
      const path = this.kept.files[id];
      if (!path || !this.host.state(path)) throw new Error("the file was closed");
      this.begin(new Session({ id, path, name: basename(path), mine: true, owner: self }, room, this.host, { base: doc, v: 0, seen: {} }, () => true, () => this.changed(), (typed) => this.tooLong(id, typed)));
      await this.list(id, path);
      if (gen !== this.gen) return;
      if (!lobby.get(liveId(id))) throw new Error("not listed");
      this.ui = { dialog: null, busy: false, error: null };
      this.changed();
      if (this.host.front() === path) didShared("together", "opened it for typing together");
    } catch {
      if (gen !== this.gen) { room?.close(); return; }
      this.sessions.get(id)?.close(); this.sessions.delete(id);
      if (room && room.status !== "closed") room.close();
      this.end(id);
      fail("That did not work, and nobody can open the file. Check your connection, then try again.");
    }
  }
  private begin(s: Session): void { this.sessions.set(s.info.id, s); this.changed(); }
  private tooLong(id: string, typed: boolean): void {
    const s = this.sessions.get(id);
    if (typed) mini.ui.toast("That would make the text too long to edit together, so it was left out");
    else if (s?.info.mine) { const name = basename(s.path); this.stopFile(id); mini.ui.toast(`${name} became too long to edit together, so that has stopped`); }
  }

  // ---------------------------------------------------------------- joining and leaving

  async join(id: string): Promise<void> {
    const live = this.all().find((l) => l.id === id), c = api(), scope = this.scope, gen = this.gen;
    if (this.sessions.has(id)) { this.host.show(this.sessions.get(id)?.path ?? ""); return; }
    if (!live || !c || !scope || this.joining.has(id)) return;
    this.joining.add(id);
    this.ui = { ...this.ui, busy: !!this.ui.dialog, error: null }; this.changed();
    let room: Room | null = null;
    try {
      room = await c.room(roomOf(id), { notifySetConfirmation: true });
      const port = new RoomPort(room);
      let found = room.scope.key === scope.key ? textNow(port) : null;
      for (let i = 0; !found && i < 20 && gen === this.gen; i++) { await wait(150); found = textNow(port); }
      if (gen !== this.gen) { room.close(); return; }
      if (!found) throw new Error("no text");
      // A text joined before may still be open as a draft of one's own: it is not written over.
      const path = this.host.state(TAB + id) ? `${TAB}${id}:${newId(4)}` : TAB + id;
      if (!await this.host.addTab(path, live.name, found.base.toString())) throw new Error("no tab");
      if (gen !== this.gen) { room.close(); return; }
      const notes = this.notes, before = (await notes?.all() ?? []).filter((n) => n.id === id);
      if (gen !== this.gen) { room.close(); return; }
      const s: Session = new Session({ id, path, name: live.name, mine: false, owner: live.by }, room, this.host, found, () => this.hosted(id, live.by.id), () => this.changed(), (typed) => this.tooLong(id, typed),
        (w) => { if (w) notes?.keep({ ...w, id, name: live.name, owner: live.by.name, at: Date.now() }); else notes?.drop({ id, me: s.me }); });
      // What was typed here the last time and is not in the text: kept with this one from now on.
      const back = before.map((n) => lostWords(n, found.seen[n.me] ?? 0)).filter(Boolean).join("\n");
      if (back) { s.engine.aside = back; s.back = true; s.save(); }
      for (const n of before) notes?.drop(n);
      this.words = this.words.filter((n) => n.id !== id);
      this.joining.delete(id);
      this.ui = { dialog: null, busy: false, error: null };
      this.begin(s);
    } catch {
      room?.close();
      if (gen !== this.gen) return;
      this.joining.delete(id);
      const error = `${live.by.name}'s text could not be opened. Try again in a moment.`;
      this.ui = this.ui.dialog ? { ...this.ui, busy: false, error } : { dialog: null, busy: false, error: null };
      if (!this.ui.dialog) mini.ui.toast(error);
      this.changed();
    }
  }
  /** Mini's link to a text ("Go there"). It may come before the shared spaces are open. */
  openShared(key: string): void { this.wanted = key.slice(KEY.length); this.wantedNow(); }
  private wantedNow(): void {
    const id = this.wanted;
    if (id === null) return;
    const mine = this.sessions.get(id), live = this.all().find((l) => l.id === id);
    const settled = !!this.scope && (this.scope.kind === "personal" || (this.lobby && this.lobby.status !== "loading"));
    if (!mine && !live && !settled) return;
    this.wanted = null;
    if (mine) this.host.show(mine.path);
    else if (live && live.by.id !== this.self?.id) void this.join(id);
    else mini.ui.toast(live ? `${live.name} is your own file, open in another window` : "That text is no longer being edited together");
  }

  /** Close a joined text, with its tab. */
  leaveText(id: string): void { const s = this.sessions.get(id); if (s && !s.info.mine) this.host.closeTab(s.path, this.losing(s.path)); }
  /** Whether closing this tab would throw away words of this person's that nobody else has. */
  losing(path: string): boolean { const s = [...this.sessions.values()].find((x) => x.path === path); return !!s && !s.info.mine && (!!s.aside || (s.holding && (s.ended || s.offline || s.readOnly || s.engine.stalled || !!s.engine.problem))); }
  /** The Editor closed the tab of `path`. */
  tabClosed(path: string): void {
    const s = [...this.sessions.values()].find((x) => x.path === path);
    if (!s) return;
    if (s.info.mine) { mini.ui.toast(`${basename(path)} is closed, so editing it together has stopped`); this.stopFile(s.info.id); return; }
    // The person was asked about words that could not go out, and closed it all the same.
    if (this.losing(path)) { s.close(); s.forget(); } else s.leave(() => mini.ui.toast(`The last of what you typed in ${s.info.name} did not reach your teammates`));
    this.sessions.delete(s.info.id);
    this.changed();
  }
  /** Teammates can type in this file now, so closing it would end that. */
  shares(path: string): boolean { return [...this.sessions.values()].some((s) => s.path === path); }
  /** Files moved within the folder: `to` gives the new path, or null for one that stays. */
  renamed(to: (path: string) => string | null): void {
    let any = false;
    for (const [id, path] of Object.entries(this.kept.files)) {
      const next = to(path), s = this.sessions.get(id);
      if (next === null) continue;
      any = true;
      this.kept.files[id] = next;
      if (!s) continue;
      s.path = next;
      if (!mayHaveComments(next)) { this.stopFile(id); mini.ui.toast(`${basename(next)} may hold keys, so editing it together has stopped`); }
      else void this.list(id, next);
    }
    if (any) { void this.keep(); this.changed(); }
  }

  /** Stop for everyone: the others keep the text they have, and the shared space is emptied. */
  stopFile(id: string): void {
    const s = this.sessions.get(id);
    if (!s?.info.mine) return;
    // What the team has can be cleared only by someone who may change it.
    if (!this.online || this.lobby?.readOnly) mini.ui.toast(this.lobby?.readOnly
      ? `You stopped here, but may no longer change what the team shares: its copy of ${basename(s.path)} goes only when you can`
      : `You stopped here. The team's copy of ${basename(s.path)} goes when you are back online`);
    s.close();
    this.sessions.delete(id);
    this.end(id);
    this.changed();
  }
  async copyAside(id: string, copy: (text: string) => Promise<boolean>): Promise<void> {
    const s = this.sessions.get(id), text = s?.aside;
    if (!s || !text) return;
    if (await copy(text)) { s.letGo(); mini.ui.toast("Copied. Paste it where it belongs."); } else mini.ui.toast("That could not be copied. Try again.");
  }
  goTo(id: string, session: string): void { this.sessions.get(id)?.goTo(session); }
  saveCopy(id: string): void { const s = this.sessions.get(id); if (s) this.host.saveCopy(s.path); }
  /** A text is being shared from here, or read here: the Editor should not be put to sleep. */
  get busy(): boolean { return [...this.sessions.values()].some((s) => !s.ended); }

  // ---------------------------------------------------------------- clearing, and what Mini closed on

  private async keep(): Promise<void> {
    const s = this.scope, kept = this.kept, key = s ? KEPT + encodeURIComponent(s.key) : "";
    if (!s) return;
    try { if (Object.keys(kept.files).length || kept.ending.length) await mini.kv?.set(key, { files: { ...kept.files }, ending: [...kept.ending] }, s.workspaceId); else await mini.kv?.delete(key, s.workspaceId); } catch { /* no storage: the offer after a restart is lost, nothing else */ }
  }
  /** Not shared any more from now on. What is in the shared space goes now, or as soon as that can be done. */
  private end(id: string): void {
    goneShared(KEY + id);
    delete this.kept.files[id];
    if (!this.kept.ending.includes(id)) this.kept.ending.push(id);
    void this.keep();
    this.finish();
  }
  private finish(): void { if (this.online && !this.lobby?.readOnly) for (const id of this.kept.ending) if (!this.clearing.has(id)) void this.clear(id); }
  private async clear(id: string): Promise<void> {
    const c = api(), lobby = this.lobby, gen = this.gen;
    if (!c || !lobby) return;
    this.clearing.add(id);
    let room: Room | null = null;
    try {
      if (lobby.get(liveId(id))) await lobby.remove(liveId(id));
      room = await c.room(roomOf(id), { notifySetConfirmation: true });
      if (room.scope.key !== lobby.scope.key || room.status !== "live") throw new Error("not there");
      // `head` first: without it the text is over for everybody. Then the rest, and what somebody was just writing.
      if (room.get(HEAD)) await room.remove(HEAD);
      for (let round = 0; round < 2; round++) {
        const ids = room.entries().map((e) => e.id);
        for (let i = 0; i < ids.length; i += OPS) await room.batch(ids.slice(i, i + OPS).map((x) => ({ op: "del" as const, id: x })));
        if (!round) await wait(SWEEP_MS);
      }
      if (gen !== this.gen || room.status !== "live") throw new Error("not done");
      this.kept.ending = this.kept.ending.filter((x) => x !== id);
      await this.keep();
    } catch { if (gen === this.gen) setTimeout(() => { if (gen === this.gen) { this.clearing.delete(id); this.finish(); } }, 10_000); return; } finally { room?.close(); }
    if (gen === this.gen) this.clearing.delete(id);
  }

  /** Go on with a file Mini closed on: the shared text goes into it as one more edit, and the others can type again. */
  async goOn(id: string): Promise<void> {
    const path = this.kept.files[id], c = api(), scope = this.scope, self = this.self, gen = this.gen;
    if (!path || !c || !scope || !self || this.ui.busy) return;
    this.ui = { ...this.ui, busy: true }; this.changed();
    let room: Room | null = null;
    try {
      await this.host.open(path);
      room = await c.room(roomOf(id), { notifySetConfirmation: true });
      const port = new RoomPort(room), found = room.scope.key === scope.key ? textNow(port) : null, state = this.host.state(path);
      if (gen !== this.gen) { room.close(); return; }
      if (!state || room.status !== "live") throw new Error("not there");
      if (!found) { room.close(); this.end(id); this.ui = { ...this.ui, busy: false }; this.changed(); mini.ui.toast(`Nothing is left of ${basename(path)} to go on with. You can start again.`); return; }
      const step = between(state.doc, found.base);
      if (!step.empty) this.host.change(path, { changes: step, userEvent: "input.together" });
      this.begin(new Session({ id, path, name: basename(path), mine: true, owner: self }, room, this.host, found, () => true, () => this.changed(), (typed) => this.tooLong(id, typed)));
      await this.list(id, path);
      if (!step.empty) mini.ui.toast(`${basename(path)} has what was typed together. Undo brings back your own.`);
    } catch {
      room?.close();
      if (gen !== this.gen) return;
      mini.ui.toast(`${basename(path)} could not be opened to go on. Try again in a moment.`);
    }
    if (gen !== this.gen) return;
    this.ui = { ...this.ui, busy: false };
    this.changed();
  }
  dropOffer(id: string): void { this.end(id); this.changed(); }
  /** The words of a text that is over (`offer.id`): copied, or let go. */
  async copyWords(id: string, copy: (text: string) => Promise<boolean>): Promise<void> {
    const n = this.words.find((w) => w.me === id);
    if (!n) return;
    if (await copy(lostWords(n))) { this.dropWords(id); mini.ui.toast("Copied. Paste it where it belongs."); } else mini.ui.toast("That could not be copied. Try again.");
  }
  dropWords(id: string): void { for (const n of this.words) if (n.me === id) this.notes?.drop(n); this.words = this.words.filter((n) => n.me !== id); this.changed(); }
}

/** The numbers of the lines that look as if they held a password or a key, the first few. */
export function secretLines(doc: Text): number[] {
  const out: number[] = [];
  for (let n = 1; n <= doc.lines && out.length < 4; n++) if (mayHoldSecret(doc.line(n).text)) out.push(n);
  return out;
}
