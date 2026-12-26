// Ask teammates to look at a change (Labs, `labsComments`): the part that holds it together while the switch is on. The shared changes
// of the workspace or project the person is in, the one that is open, and everything that is sent. model.ts has the rules.
import { type CollabRoom, type CollabScope, type MiniCollab, mini } from "@mini/sdk";
import { drawn, newId } from "../comments/model";
import type { Named } from "../comments/mentions";
import { mayHaveComments, pathKey } from "../comments/policy";
import { didShared, goneShared, nameShared } from "../sharedItem";
import * as m from "./model";

export interface Snap {
  /** The team workspace or project the person is in: without one, nothing of this shows. */
  team: string | null;
  /** `live`: what is here is what the team has. `away`: it is what was seen last, or nothing yet. */
  state: "loading" | "live" | "away" | "shut" | "failed";
  /** This person may answer and share, and can now. */
  canWrite: boolean;
  /** This person may only look, whatever the connection. */
  onlyLooks: boolean;
  me: string;
  list: m.Change[];
  /** Those that name this person and wait for them. */
  forMe: number;
  /** The one that is open over the text. */
  open: m.Change | null;
  /** It was open and was deleted while this person was writing about it: as it was, for the words they did not send. */
  lost: m.Change | null;
  busy: boolean;
  /** Things that could not be sent, kept on this device. */
  unsent: number;
  said: string;
}
/** Words that were typed about a change and not sent. `at`: the line they are for, or null for "What needs changing". `of` and `n`: the lines and the version they are about. */
export interface Draft { key: string; at: { side: m.Side; line: number } | null; of: string; n: number; text: string }
export interface Ask { path: string; parts: m.Part[]; left: number; /** The words of the parts left out, kept here only. */ out?: readonly string[]; words: string; to: Named[]; from: m.Base }
/** Null: it is shared. Otherwise what went wrong, in words. */
export type Failed = string | null;

type Room = CollabRoom<m.Value, unknown>;
const api = (): MiniCollab | undefined => (mini as { collab?: MiniCollab }).collab;
const AWAY = "You are offline. Try again when you are back online.", FULL = "There is no room for more changes here. Close the ones that are done, then try again.";
export const NOT_HERE = "That change is not here any more";

function explain(e: unknown): string {
  const code = (e as { collabCode?: string } | null)?.collabCode;
  if (code === "collab_too_large") return FULL;
  if (code === "collab_forbidden") return "You can look at this, but not change it.";
  if (code === "collab_conflict") return "This was changed somewhere else just now. Look at it again, then try again.";
  if (code === "collab_closed") return "You left the workspace this was meant for, so it was not sent.";
  if (code === "collab_offline") return AWAY;
  return "That did not go through. Try again.";
}

export class Looks {
  private subs = new Set<() => void>();
  private offs: (() => void)[] = [];
  private gen = 0;
  private room: Room | null = null;
  private scope: CollabScope | null = null;
  private list: m.Change[] = [];
  private heard = false;
  private failed = false;
  private openId: string | null = null;
  private lost: m.Change | null = null;
  private linked: string | null = null;
  /** Where the person was told that the linked change opens later. */
  private told: string | null = null;
  private busy = false;
  private said = "";
  private stopped = false;
  private readonly stopScope: () => void = () => {};
  /** What was typed and not sent, for this session: by place, change, lines and what it is. */
  private readonly drafts = new Map<string, Draft>();
  /** What was left out of a version shared from here, for this session: by its change, with the version it belongs to. */
  private readonly out = new Map<string, { of: string; texts: string[] }>();
  snap: Snap;

  constructor(private readonly host: { workspace(): string }) {
    this.snap = this.make();
    const c = api();
    if (c) this.stopScope = c.onScope((s) => { if (s.key !== this.scope?.key || this.room?.status === "closed") void this.enter(); else { this.scope = s; this.changed(); } });
    void this.enter();
  }

  subscribe = (fn: () => void): (() => void) => { this.subs.add(fn); return () => { this.subs.delete(fn); }; };
  stop(): void { this.stopped = true; this.gen++; this.stopScope(); this.leave(); }

  private leave(): void {
    for (const off of this.offs.splice(0)) off();
    if (this.room && this.room.status !== "closed") this.room.close();
    this.room = null; this.list = []; this.heard = false; this.failed = false; this.openId = null; this.lost = null; this.busy = false; this.said = "";
    nameShared("looks", null);
  }

  /** Open the changes of where the person is now. Those of the place they left are closed first: they never come along. */
  async enter(): Promise<void> {
    const gen = ++this.gen, c = api();
    this.leave();
    this.scope = null;
    try { this.scope = c?.scope() ?? null; } catch { /* not ready: onScope says when */ }
    const scope = this.scope;
    // A link that was to open later was for the place they have left.
    if (scope && this.told !== null && this.told !== scope.key) { this.linked = null; this.told = null; }
    this.changed();
    if (scope?.kind === "personal" && this.linked) { this.linked = null; mini.ui.toast("That change is in a team workspace. Go there, then open the link again."); }
    if (!c || !scope || scope.kind === "personal") return;
    try {
      const room = await c.room<m.Value, unknown>(m.ROOM, { validate: m.problemWith, notifySetConfirmation: true, maxEntryBytes: m.LIMITS.maxEntry });
      if (gen !== this.gen || room.scope.key !== scope.key) { room.close(); return; }
      this.room = room;
      const again = () => { if (this.room === room) this.arrived(); };
      this.offs = [room.subscribe("change", again), room.subscribe("access", again), room.subscribe("status", again), room.subscribe("unsent", again)];
      this.arrived();
    } catch {
      if (gen !== this.gen) return;
      this.failed = true;
      if (this.linked) { this.linked = null; mini.ui.toast("Changes to look at could not be opened. Check your connection, then try the link again."); }
      this.changed();
    }
  }

  private readable(): boolean { return !!this.room && this.room.status !== "closed" && this.room.status !== "access-removed"; }
  private get me(): string { return this.room?.scope.self?.id ?? this.scope?.self?.id ?? ""; }

  private arrived(): void {
    const room = this.room;
    if (!room) return;
    const list = this.readable() ? m.changesOf(room.entries(), this.me) : [], settled = room.status !== "loading";
    // What was there when they first came in is not news; the counts say it.
    if (this.heard) this.said = m.newsOf(this.list, list, this.me) || this.said;
    const had = this.list.find((c) => c.id === this.openId);
    this.list = list;
    if (settled) this.heard = true;
    if (this.openId && !list.some((c) => c.id === this.openId)) { this.openId = null; if (had && this.readable() && this.writtenOn(had).length) this.lost = had; if (this.readable()) this.said = NOT_HERE; }
    if (this.linked && settled) {
      const id = this.linked, found = list.some((c) => c.id === id);
      // Offline this is only what was seen last, so it cannot say that a change is gone.
      if (!found && room.status === "offline") { if (this.told === null) { this.told = room.scope.key; mini.ui.toast("You are offline. That change opens when you are back online."); } }
      else { this.linked = null; this.told = null; if (found) { this.openId = id; this.lost = null; } else mini.ui.toast(NOT_HERE); }
    }
    this.changed();
  }

  private make(): Snap {
    const s = this.scope, room = this.room, team = s && s.kind !== "personal" ? drawn(s.label.project || s.label.workspace || "this workspace") : null;
    const state = this.failed ? "failed" : room?.status === "access-removed" ? "shut" : !room || room.status === "loading" ? "loading" : room.status === "live" ? "live" : "away";
    const onlyLooks = !!room && room.readOnly, me = this.me;
    return {
      team, state, onlyLooks, canWrite: state === "live" && !onlyLooks, me, list: this.list, forMe: onlyLooks ? 0 : this.list.filter((c) => m.waits(c, me) && m.names(c, me)).length,
      open: this.list.find((c) => c.id === this.openId) ?? null, lost: this.lost, busy: this.busy, unsent: room && this.readable() ? room.unsent().length : 0, said: this.said,
    };
  }
  private changed(): void {
    if (this.stopped) return;
    this.snap = this.make();
    const c = this.snap.open;
    // Its name is known to the team already: it came with the change.
    nameShared("looks", c ? { key: m.linkKey(c.id), title: c.name || "A change" } : null);
    for (const fn of [...this.subs]) fn();
  }

  // ---------------------------------------------------------------- one change over the text

  open(id: string): void { this.openId = id; this.lost = null; this.said = ""; this.changed(); }
  close(): void { if (this.openId || this.lost) { this.openId = null; this.lost = null; this.changed(); } }
  /** A teammate's link to a change, through Mini. It waits until the changes are here. */
  openShared(id: string): void {
    this.linked = id; this.told = null;
    if (this.failed || (this.scope?.kind === "personal")) void this.enter();
    else if (this.room && this.room.status !== "loading") this.arrived();
  }

  /** Whether a change to the file in front may be shared from here: not one that holds keys, nor one outside the workspace. */
  mayAsk(path: string | null): boolean { return !!path && !!this.room && this.readable() && !this.snap.onlyLooks && this.host.workspace() === this.scope?.workspaceId && mayHaveComments(path); }
  /** The parts that were left out of this version, where it was shared from here. Nobody else is told which they are. */
  leftOutOf(c: m.Change): string[] | null { const x = this.out.get(c.id); return x && x.of === c.of ? x.texts : null; }
  /** This person's open change of a file: asking about it again is its next version. */
  mineOf(path: string): m.Change | null { return this.list.find((c) => c.mine && !c.closed && pathKey(c.path) === pathKey(path)) ?? null; }

  /** A comment belongs to the lines it was written on, so it never turns up on the same number of the next version. An answer goes along. */
  private draftKey(c: m.Change, at: Draft["at"]): string { return `${this.scope?.key ?? ""}\n${c.id}\n${at ? `${c.of}\n${at.side}${at.line}` : "answer"}`; }
  draft(c: m.Change, at: Draft["at"]): string { return this.drafts.get(this.draftKey(c, at))?.text ?? ""; }
  keepDraft(c: m.Change, at: Draft["at"], text: string): void { const key = this.draftKey(c, at); if (text) this.drafts.set(key, { key, at, of: c.of, n: c.n, text }); else this.letDraftGo(key); }
  letDraftGo(key: string): void { if (this.drafts.delete(key)) this.changed(); }
  /** What was written about lines that are not on show any more, by a newer version or because it was closed. */
  leftOf(c: m.Change): Draft[] { return this.writtenOn(c).filter((d) => c === this.lost || (d.at ? d.of !== c.of : c.closed !== null)); }
  /** All that was written about a change and not sent. */
  private writtenOn(c: m.Change): Draft[] { const on = `${this.scope?.key ?? ""}\n${c.id}\n`; return [...this.drafts.values()].filter((d) => d.key.startsWith(on) && d.text.trim() !== ""); }

  // ---------------------------------------------------------------- what is sent

  /** Everything that is sent goes through here: one at a time, only where the person still is. `did` is for "What changed", once it is saved. */
  private async send(what: (room: Room, by: { id: string; name: string }) => Promise<{ pending?: boolean } | undefined>, did?: string): Promise<Failed> {
    const room = this.room, self = room?.scope.self, gen = this.gen;
    if (!room || !self || !this.readable()) return AWAY;
    if (room.readOnly) return "You can look at this, but not change it.";
    if (room.status !== "live") return AWAY;
    if (this.busy) return "The last one is still being sent. Try again in a moment.";
    this.busy = true; this.changed();
    let failed: Failed = null, pending = false;
    try { pending = !!(await what(room, { id: self.id, name: self.name.slice(0, 200) }))?.pending; }
    catch (e) { failed = explain(e); }
    if (gen !== this.gen) return failed ?? null;
    this.busy = false;
    this.arrived();
    if (!failed && !pending && did) didShared("looks", did);
    return failed;
  }

  /** What would be sent, so the dialog can measure it as it is chosen. */
  valueOf(ask: Ask, was: m.Change | null, by: { id: string; name: string } = this.scope?.self ?? { id: "", name: "" }): m.ChangeValue {
    const now = Date.now();
    return { t: "change", v: 1, path: ask.path, n: (was?.n ?? 0) + 1, words: ask.words.trim().slice(0, m.LIMITS.words), to: ask.to.slice(0, m.LIMITS.people).map((p) => ({ id: p.id, name: p.name })), parts: ask.parts, ...(ask.left ? { left: ask.left } : {}), from: ask.from, by: { id: by.id, name: by.name }, at: was?.shared ?? now, shared: now };
  }
  /** Share a change, or the next version of `was`. */
  async share(ask: Ask, was: m.Change | null): Promise<Failed> {
    if (!ask.parts.length || !mayHaveComments(ask.path)) return "There is nothing to share here.";
    const too = m.tooMuch(this.valueOf(ask, was), true);
    if (too) return too;
    const id = was?.id ?? newId();
    let old: string[] = [];
    const failed = await this.send(async (room, by) => {
      // Asked about already, from another window or computer of this person: that one is the change, and this its next version.
      if (!was && this.mineOf(ask.path)) throw Object.assign(new Error("asked already"), { collabCode: "collab_conflict" });
      const entries = room.entries(), value = this.valueOf(ask, was, by);
      old = m.outdated(entries, Date.now());
      const left = old.length ? entries.filter((e) => !old.includes(e.id)) : entries;
      if (!m.roomFor(left, m.bytesOf(value))) throw Object.assign(new Error("full"), { collabCode: "collab_too_large" });
      if (old.length) await room.batch(old.slice(0, 100).map((x) => ({ op: "del" as const, id: x })));
      const sent = await room.update(m.changeKey(id), value, { ifSeq: was?.seq ?? 0 });
      this.openId = id;
      return sent;
    }, was ? "shared a new version" : "asked teammates to look");
    if (!failed) this.out.set(id, { of: m.hashOf(ask.parts), texts: [...(ask.out ?? [])] });
    if (!failed) { this.said = was ? `Version ${was.n + 1} is shared` : "Shared"; this.changed(); }
    return failed;
  }

  /** Say how the lines on show look; null takes the answer back. */
  async answer(c: m.Change, says: m.Says | null, line = ""): Promise<Failed> {
    const key = m.answerKey(c.id, this.me);
    if (c.mine || c.closed) return null;
    const failed = await this.send(async (room, by) => {
      if (!says) { if (room.get(key)) await room.remove(key); return undefined; }
      return room.update(key, { t: "answer", v: 1, n: c.n, of: c.of, says, line: says === "changes" ? m.oneLine(line).slice(0, m.LIMITS.line) : "", by, at: Date.now() });
    }, says === "good" ? "said it looks good" : says ? "said it needs changes" : "took back an answer");
    if (!failed) { this.said = says === "good" ? "You said it looks good" : says ? "You said it needs changes" : "Your answer is taken back"; this.changed(); }
    return failed;
  }

  async comment(c: m.Change, side: m.Side, line: number, quote: string, words: string): Promise<Failed> {
    const text = words.trim();
    if (!text || text.length > m.LIMITS.comment || c.closed) return null;
    const failed = await this.send((room, by) => room.update(m.noteKey(c.id, newId()), { t: "note", v: 1, n: c.n, of: c.of, side, line, quote: quote.slice(0, m.LIMITS.quote).replace(/[\uD800-\uDBFF]$/, ""), text, by, at: Date.now() }), "commented on it");
    if (!failed) { this.said = "Comment posted"; this.changed(); }
    return failed;
  }
  async removeComment(note: m.LineNote): Promise<Failed> {
    if (!note.mine) return null;
    const failed = await this.send(async (room) => { if (room.get(note.key)) await room.remove(note.key); return undefined; });
    if (!failed) { this.said = "Deleted"; this.changed(); }
    return failed;
  }

  /** Close it: its lines go for everyone, the answers stay a while. */
  async finish(c: m.Change): Promise<Failed> {
    if (!c.mine || c.closed) return null;
    return this.send(async (room, by) => {
      const e = room.get(m.changeKey(c.id));
      if (e?.value.t !== "change") return undefined;
      return room.update(e.id, { ...e.value, parts: [], by, closed: Date.now() }, { ifSeq: e.seq });
    }, "closed it");
  }
  /** Take all of it out, for everyone. */
  async remove(c: m.Change): Promise<Failed> {
    if (!c.mine) return null;
    const failed = await this.send(async (room) => { await room.batch(room.entries().filter((e) => e.id.split(".")[1] === c.id).map((e) => ({ op: "del" as const, id: e.id }))); return undefined; });
    if (!failed) goneShared(m.linkKey(c.id));
    return failed;
  }

  async sendAgain(): Promise<void> {
    const failed = await this.send(async (room) => {
      for (const w of room.unsent()) {
        if (w.op === "del") { if (room.get(w.id)) await room.remove(w.id); } else if (w.op === "set") await room.update(w.id, w.value as m.Value);
        await room.discardUnsent([w]);
      }
      return undefined;
    });
    if (failed) mini.ui.toastError(failed);
  }
  async letGo(): Promise<void> { const room = this.room; if (room) { await room.discardUnsent(room.unsent()).catch(() => {}); this.arrived(); } }
}
