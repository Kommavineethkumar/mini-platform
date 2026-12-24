// Edit together (Labs, `labsTogether`): one shared text in this Editor. It joins the shared space (`mini.collab`), the order of the
// changes (engine.ts) and the buffer (field.ts), says where this person is, and knows who else is there. desk.ts holds the sessions.
import type { EditorState, Text, TransactionSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { CollabPeer, CollabRoom } from "@mini/sdk";
import { between, type Copy, copyAt, unsent, wordsOf } from "./copy";
import { Engine, type Port, type Row, type Wrote } from "./engine";
import { attach, copyNow, detach, type Hooks, LIVE_MAX, mayType, type Peer, peersNow, receive, scrollTo, showPeers } from "./field";
import type { Words } from "./keep";
import { plain, readCaret } from "./model";

/** What a session needs of the Editor. */
export interface Buffers {
  view(): EditorView | null;
  /** The path of the tab in front. */
  front(): string | null;
  state(path: string): EditorState | undefined;
  /** Change a buffer, in front or not. */
  change(path: string, spec: TransactionSpec): void;
}
export type Room = CollabRoom<unknown, unknown>;
export interface Person { session: string; id: string; name: string; role: string; hue: number; /** The line they are on, when it is known. */ line: number | null }
export interface SessionInfo { id: string; path: string; name: string; mine: boolean; owner: { id: string; name: string } }

/** How long the last words may take to arrive once their tab is closed. */
const LEAVE_MS = 10_000;
const PRESENCE_MS = 400, FRESH_MS = 2_500, TICK_MS = 1_000;
/** Without a sign of the one whose file it is for this long, typing pauses; longer right after coming back, as signs come every 20 seconds. */
const AWAY_MS = 6_000, AWAY_BACK_MS = 26_000;
/** Written with each caret, and what tells one's own steps from others'. */
export const newId = (length = 10): string => Array.from(crypto.getRandomValues(new Uint8Array(length)), (n) => "abcdefghijkmnpqrstuvwxyz23456789"[n % 32]).join("");

/** The shared space as the engine sees it. */
export class RoomPort implements Port {
  /** What was last known of an entry, for while a write of one's own is on its way over it. */
  private known = new Map<string, Row>();
  constructor(readonly room: Room, private readonly current: () => boolean = () => true) {}
  get(id: string): Row | null {
    const e = this.room.get(id);
    if (!e) { this.known.delete(id); return null; }
    if (e.pending) return this.known.get(id) ?? null;
    const was = this.known.get(id);
    if (was?.seq === e.seq) return was;
    const row = { value: e.value, seq: e.seq };
    this.known.set(id, row);
    return row;
  }
  online(): boolean { return this.room.status === "live"; }
  writable(): boolean { return !this.room.readOnly && !!this.room.writeNow; }
  private failed(e: unknown): Wrote {
    const code = (e as { collabCode?: string } | null)?.collabCode;
    if (code === "collab_conflict") return "taken";
    if (code === "collab_forbidden" || code === "collab_too_large") return "refused";
    // "No longer current" is found out before anything is sent.
    return code === "collab_invalid" && this.online() ? "taken" : "later";
  }
  async write(id: string, value: unknown, seq: number): Promise<Wrote> {
    try {
      if (!this.room.writeNow) return "refused";
      await this.room.writeNow({ op: "set", id, value, ifSeq: seq }, () => this.current());
      return "ok";
    } catch (e) { return this.failed(e); }
  }
  async make(rows: { id: string; value: unknown }[]): Promise<Wrote> {
    try { if (!this.online()) return "later"; await this.room.batch(rows.map((r) => ({ op: "set" as const, id: r.id, value: r.value, ifSeq: 0 }))); return this.online() ? "ok" : "later"; } catch (e) { return this.failed(e); }
  }
}

export class Session {
  readonly me = newId();
  readonly engine: Engine;
  path: string;
  people: Person[] = [];
  /** The one whose file it is has not been seen for a while. */
  away = false;
  private stopped = false;
  /** The tab is closed and the last words are still on their way: the text without a buffer. */
  private left: Copy | null = null;
  private leaving: ReturnType<typeof setTimeout> | undefined;
  private offs: (() => void)[] = [];
  private port: RoomPort;
  private open: boolean;
  private seenHost: number;
  private liveSince = 0;
  private wasLive = true;
  private told = "";
  private toldAt = { v: -1 };
  private presence: ReturnType<typeof setTimeout> | undefined;
  private ticking: ReturnType<typeof setInterval>;
  private freshUntil = new Map<string, number>();
  private heads = new Map<string, string>();
  private known = new Set<string>();
  /** The text as this person last changed it: with another workspace the buffers are gone before the shared space is. */
  private last: Copy | null = null;
  private kept = "";
  private wasStep = 0;
  /** The words kept aside are from an earlier time, when the text was closed before they could go out. */
  back = false;

  /** `at`: the text everyone has at version `v`; the buffer may have gone on from it since. */
  constructor(readonly info: SessionInfo, readonly room: Room, private readonly buffers: Buffers, at: { base: Text; v: number; seen: Record<string, number> }, private readonly hosted: () => boolean, private readonly changed: () => void, private readonly tooLong: (typed: boolean) => void, /** Keep on this device what nobody else has yet; null when there is nothing. */ private readonly note: (words: Words | null) => void = () => {}) {
    this.path = info.path;
    this.port = new RoomPort(room, () => !this.stopped);
    this.open = info.mine || !this.readOnly;
    this.seenHost = Date.now();
    const state = buffers.state(this.path), copy = copyAt(at.base, at.v);
    if (!state) throw new Error("the text is not open");
    const since = between(at.base, state.doc);
    buffers.change(this.path, attach(state, since.empty ? copy : { ...copy, waiting: since }, this.open, this.hooks));
    this.engine = new Engine(this.port, {
      copy: () => this.left ?? copyNow(this.buffers.state(this.path)),
      put: (next, changes, by) => {
        if (!this.left) { this.last = next; this.buffers.change(this.path, receive(next, changes, by)); return; }
        this.left = next;
        if (!unsent(next)) this.close(); else this.save();
      },
      holding: () => this.composing,
    }, { now: () => Date.now(), after: (ms, fn) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); } }, this.me, at.seen, () => this.follow());
    this.offs = [
      room.subscribe("change", () => this.engine.wake()),
      room.subscribe("status", () => this.status()), room.subscribe("access", () => this.status()),
      room.subscribe("presence", () => this.follow()),
      // Only empty places are ever kept back by the room, and nobody needs those.
      room.subscribe("unsent", () => { if (room.unsent().length) void room.discardUnsent().catch(() => {}); }),
    ];
    this.ticking = setInterval(() => this.tick(), TICK_MS);
    this.engine.wake();
    this.tell(true);
    this.follow();
  }

  private readonly hooks: Hooks = {
    // Not at once: the view is still being updated.
    onTyped: () => queueMicrotask(() => { if (this.stopped) return; this.last = copyNow(this.buffers.state(this.path)); if (this.stuck) this.save(); if (this.info.mine && (this.buffers.state(this.path)?.doc.length ?? 0) > LIVE_MAX * 1.2) this.tooLong(false); else this.engine.wake(); }),
    onMoved: () => this.tell(),
    onComposed: () => { if (!this.stopped) this.engine.wake(); },
    onTooLong: () => this.tooLong(true),
  };

  /** Letters are being composed (Japanese, Chinese, Korean and others): anything put into the text now would break them off. */
  private get composing(): boolean { if (this.left) return false; const v = this.buffers.front() === this.path ? this.buffers.view() : null; return !!v && (v.composing || v.compositionStarted); }
  get offline(): boolean { return this.room.status === "offline" || this.room.status === "loading"; }
  get shut(): boolean { return this.room.status === "access-removed" || this.room.status === "closed"; }
  get ended(): boolean { return this.engine.ended || this.shut; }
  /** They may not write here, or their Mini is too old to. */
  get readOnly(): boolean { return !this.port.writable(); }
  get aside(): string | null { return this.engine.aside; }
  letGo(): void { this.engine.aside = null; this.back = false; this.save(); this.changed(); }
  /** Typing that nobody else has yet. */
  get holding(): boolean { const c = copyNow(this.buffers.state(this.path)); return !!c && !!unsent(c); }

  /** What is typed now will not go out in a moment. */
  private get stuck(): boolean { return this.offline || this.ended || this.readOnly || this.engine.failing; }
  /** Keep on this device what the others do not have yet, or nothing once they have it. One's own file has its drafts. */
  save(): void {
    if (this.info.mine) return;
    const copy = this.left ?? copyNow(this.buffers.state(this.path)) ?? this.last;
    if (!copy) return;
    const words: Words = { me: this.me, n: this.engine.steps, sent: copy.sent ? wordsOf(copy.sent) : "", waiting: copy.waiting ? wordsOf(copy.waiting) : "", aside: this.aside ?? "" };
    const some = !!(words.sent || words.waiting || words.aside), is = some ? JSON.stringify(words) : "";
    if (is === this.kept) return;
    this.kept = is;
    this.note(some ? words : null);
  }
  /** They were asked about their last words, and let them go. */
  forget(): void { this.left = null; this.last = null; if (this.kept) this.note(null); this.kept = ""; }

  /** End it here. The text stays in its tab as it is. */
  stop(): void {
    if (this.stopped) return;
    this.save();
    this.stopped = true;
    this.engine.stop();
    this.unhook();
  }
  private unhook(): void {
    clearInterval(this.ticking); clearTimeout(this.presence); clearTimeout(this.leaving);
    for (const off of this.offs.splice(0)) off();
    // Once the tab is closed, a buffer at this path is that of someone who joined again.
    if (!this.left && this.buffers.state(this.path)) this.buffers.change(this.path, detach());
  }
  /** Leave the shared space. */
  close(): void { this.stop(); if (this.room.status !== "closed") this.room.close(); }
  /** The tab closes. What was typed just before still goes out, and then the shared space is left. `lost`: it did not arrive. */
  leave(lost: () => void): void {
    const copy = copyNow(this.buffers.state(this.path));
    if (this.stopped || !copy || !unsent(copy)) { this.close(); return; }
    this.unhook();
    this.left = copy;
    this.offs = [
      this.room.subscribe("change", () => this.engine.wake()),
      this.room.subscribe("status", () => { if (this.shut) { this.close(); lost(); } else this.engine.hurry(); }),
    ];
    this.leaving = setTimeout(() => { this.close(); lost(); }, LEAVE_MS);
    this.save();
    this.engine.wake();
  }

  private status(): void {
    const live = this.room.status === "live";
    if (live && !this.wasLive) { this.liveSince = Date.now(); this.engine.hurry(); this.tell(true); }
    this.wasLive = live;
    this.follow();
  }
  private tick(): void {
    // A change to a buffer that is not in front (a file read again from the disk) is heard of here.
    if (this.holding) this.engine.wake();
    // While all goes well a step is gone within a moment, and nothing needs to be written down.
    if (this.kept || this.aside || (this.holding && (this.stuck || this.wasStep === this.engine.steps))) this.save();
    this.wasStep = this.engine.steps;
    const copy = copyNow(this.buffers.state(this.path));
    if (copy && copy.v > this.toldAt.v + 100) this.tell(true);
    this.follow();
  }

  /** Read again who is there and where, and whether this person may type. */
  private follow(): void {
    if (this.stopped) return;
    const now = Date.now(), state = this.buffers.state(this.path), copy = copyNow(state);
    if (!state || !copy) return;
    const peers = this.shut ? [] : this.room.freshPresence?.() ?? this.room.presence();
    const here = (p: CollabPeer) => p.id === this.info.owner.id && (p.live as { h?: unknown } | undefined)?.h === 1;
    if (this.info.mine || peers.some(here) || this.hosted()) this.seenHost = now;
    this.away = !this.info.mine && this.room.status === "live" && now > this.seenHost + AWAY_MS && now > this.liveSince + (this.liveSince ? AWAY_BACK_MS : 0);
    const open = this.info.mine || (!this.away && !this.ended && !this.readOnly);
    if (open !== this.open) { this.open = open; this.buffers.change(this.path, mayType(open)); }

    const mine = unsent(copy), was = new Map(peersNow(state).map((p) => [p.session, p]));
    const list: Peer[] = [];
    for (const p of peers.slice(0, 60)) {
      const at = readCaret(p), old = was.get(p.session);
      if (!at) continue;
      const place = (n: number): number | null => { const b = this.engine.placeNow(n, at.v, at.c); return b === null ? null : Math.min(mine?.mapPos(b, -1) ?? b, state.doc.length); };
      const head = place(at.head) ?? old?.head, anchor = place(at.anchor) ?? old?.anchor;
      if (head === undefined || anchor === undefined) continue;
      // A sign that says the same as the last one is no news, and neither is a place that only moved with the text.
      const said = `${at.anchor}:${at.head}:${at.v}`;
      if (this.heads.get(p.session) !== said) { this.heads.set(p.session, said); if (!old || old.head !== head || old.anchor !== anchor || at.v === copy.v) this.freshUntil.set(p.session, now + FRESH_MS); }
      list.push({ session: p.session, c: at.c, name: plain(p.name, 40) || "Teammate", hue: p.hue, anchor, head, fresh: (this.freshUntil.get(p.session) ?? 0) > now });
    }
    const same = list.length === was.size && list.every((p) => { const o = was.get(p.session); return o && o.anchor === p.anchor && o.head === p.head && o.fresh === p.fresh && o.name === p.name && o.hue === p.hue && o.c === p.c; });
    if (!same && !this.composing) this.buffers.change(this.path, showPeers(list));
    const at = new Map(list.map((p) => [p.session, state.doc.lineAt(p.head).number]));
    // Whoever is in the text says where; a sign without a place is of somebody who only just came, or of another part of Mini.
    this.people = peers.filter((p) => readCaret(p)).map((p) => ({ session: p.session, id: p.id, name: plain(p.name, 40) || "Teammate", role: p.role, hue: p.hue, line: at.get(p.session) ?? null }));
    // Who just came hears of the others only with their next sign: this one comes at once.
    if (peers.some((p) => !this.known.has(p.session))) this.tell(true);
    this.known = new Set(peers.map((p) => p.session));
    this.changed();
  }

  /** Say where this person is. `again`: also when that did not change. */
  private tell(again = false): void {
    if (this.stopped) return;
    if (again) this.told = "";
    this.presence ??= setTimeout(() => {
      this.presence = undefined;
      const state = this.buffers.state(this.path), copy = copyNow(state);
      if (this.stopped || !state || !copy || this.shut) return;
      const back = unsent(copy)?.invertedDesc, { anchor, head } = state.selection.main, at = { anchor: back?.mapPos(anchor, -1) ?? anchor, head: back?.mapPos(head, -1) ?? head };
      const key = `${at.anchor}:${at.head}:${copy.v}`;
      if (key === this.told) return;
      this.told = key;
      this.toldAt = { v: copy.v };
      try { this.room.setPresence({ cursor: at, live: { c: this.me, v: copy.v, ...(this.info.mine ? { h: 1 } : {}) } }); } catch { this.told = ""; /* it is closing */ }
    }, PRESENCE_MS);
  }

  /** Bring a person's place into view. The caret stays where it is. */
  goTo(session: string): boolean {
    const p = peersNow(this.buffers.state(this.path)).find((x) => x.session === session);
    if (!p || this.buffers.front() !== this.path) return false;
    this.buffers.change(this.path, scrollTo(p.head));
    return true;
  }
}
