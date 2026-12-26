// Dashboard that writes itself, the Dashboard's live side (labs.dashwrite; the rules are core/dashWrite.ts). Holds the shell's
// hints, the per-workspace tally and the person's answers, and does what the person presses: Add, Remove, Not now, Undo, and
// "Forget what it noticed". Nothing here changes the layout on its own: every change is one of those presses.
// Toggle what you did this week: a line switched off under Why? stops counting, the proposal is worked out again in place, and a
// status line says what changed; "Count everything again" switches the lines back on.
import { effect, signal } from "@preact/signals";
import type { DashWriteHint } from "@mini/types";
import { DISMISSALS_TO_DROP, DW_KEY, UNDO_MS, countAgain, emptyLedger, forget, notNow, noteDay, notePress, parseHints, parseLedger, propose, setAside, setLines, syncTiles, type DwLedger, type Proposal, type ProposeInput } from "./core/dashWrite";
import type { Kv, Store } from "./store";

export interface WriterOptions {
  now?: () => number;
  workspace?: () => string;
  saveDelayMs?: number;
  /** Tell the shell to forget the app opens it noticed (bridge `dashwrite.clear`). */
  clearShell?: () => void;
}

/** The last Add or Remove, while its Undo is offered. */
export interface Recent { text: string; at: number; undo: () => void }

export class DashWriter {
  /** The lab is on and nothing blocks suggestions (the shell says so with every `dashwrite` message). */
  readonly on = signal(false);
  readonly hints = signal<DashWriteHint[]>([]);
  readonly ledger = signal<DwLedger>(emptyLedger());
  readonly recent = signal<Recent | null>(null);
  /** The proposal whose Why? is open. */
  readonly why = signal<string | null>(null);
  /** What the last switch changed, said in the row ("Up next now rests on ..."). */
  readonly status = signal<string | null>(null);

  private now: () => number;
  private workspace: () => string;
  private saveDelay: number;
  private clearShell: () => void;
  private loadedWs: string | null = null;
  private loading: Promise<void> | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private stop: () => void;
  /** The Suggested shelf the row last drew with, so a switch works the proposals out exactly as the row will. */
  private shelf: ReadonlySet<string> | undefined;

  constructor(private store: Store, private kv: Kv, o: WriterOptions = {}) {
    this.now = o.now ?? Date.now;
    this.workspace = o.workspace ?? (() => "");
    this.saveDelay = o.saveDelayMs ?? 400;
    this.clearShell = o.clearShell ?? (() => {});
    // Tiles added or removed by any means start or end their count; only while on, and only once the tally is read.
    this.stop = effect(() => {
      const doc = this.store.doc.value;
      // It counts and suggests for the first dashboard only: the others are as the person made them.
      if (!this.on.value || !this.store.pages.first.value || this.loadedWs !== this.workspace()) return;
      this.commit(syncTiles(this.ledger.peek(), doc, this.now()));
    });
  }

  /** The shell's `dashwrite {on, hints}`. Turning on reads the tally; turning off keeps it but notices nothing more. */
  fromShell(v: { on?: unknown; hints?: unknown }): void {
    const on = v.on === true;
    this.hints.value = on ? parseHints(v.hints) : [];
    this.on.value = on;
    if (!on) { this.why.value = null; this.status.value = null; return; }
    void this.ensure().then(() => { if (!this.store.hidden) this.visible(); });
  }

  /** Read this workspace's tally once (and again after a workspace switch). */
  ensure(): Promise<void> {
    const ws = this.workspace();
    if (this.loadedWs === ws) return Promise.resolve();
    if (this.loading) return this.loading;
    this.loading = Promise.resolve()
      .then(() => this.kv.get(DW_KEY, ws))
      .then((v) => parseLedger(v), () => emptyLedger())
      .then((l) => {
        this.loading = null;
        if (this.workspace() !== ws) return this.ensure();
        this.loadedWs = ws;
        this.ledger.value = this.store.pages.first.peek() ? syncTiles(l, this.store.doc.peek(), this.now()) : l;
      });
    return this.loading;
  }

  /** The Dashboard is on screen: today counts as a day it was used. */
  visible(): void {
    if (!this.on.peek() || !this.store.pages.first.peek()) return;
    if (this.loadedWs !== this.workspace()) { void this.ensure().then(() => this.visible()); return; }
    this.commit(noteDay(syncTiles(this.ledger.peek(), this.store.doc.peek(), this.now()), this.now()));
  }

  /** The person pressed something in a tile. */
  press(inst: string): void {
    if (!this.on.peek() || !this.store.pages.first.peek() || this.loadedWs !== this.workspace()) return;
    this.commit(notePress(this.ledger.peek(), inst, this.now()));
  }

  /** What to show now. `shelf` is the Suggested shelf's `app/widget` keys, so nothing is offered twice. */
  proposals(shelf?: ReadonlySet<string>): Proposal[] {
    if (!this.on.value) return [];
    this.shelf = shelf;
    // A widget kept for a project is off screen most days by the person's own choice.
    return propose(this.input(this.ledger.value, shelf)).filter((p) => p.kind === "add" || !Object.hasOwn(this.store.projectTiles.record.value ?? {}, p.inst));
  }

  /** How many proposals the switched-off lines set aside right now. */
  setAside(shelf?: ReadonlySet<string>): number {
    return this.on.value ? setAside(this.input(this.ledger.value, shelf)) : 0;
  }

  private input(ledger: DwLedger, shelf: ReadonlySet<string> | undefined): ProposeInput {
    const s = this.store;
    return { hints: this.hints.value, doc: s.doc.value, decls: s.decls.value, ledger, now: s.minute.value, shelf, titleOf: (i) => s.titleOf(i), fixed: s.fixed.value };
  }

  /** Switch one line a proposal rests on off or on; the proposal is worked out again and the status line says what changed. */
  setLine(p: Proposal, id: string, on: boolean): void {
    if (!this.on.peek() || this.loadedWs !== this.workspace()) return;
    const line = p.lines.find((l) => l.id === id);
    if (!line || line.on === on) return;
    this.commit(setLines(this.ledger.peek(), [id], on, this.now()));
    const head = on ? `Counting “${line.text}” again.` : `Not counting “${line.text}”.`;
    this.status.value = `${head} ${this.after(p)}`;
  }

  /** "Count everything again": the lines of `p` (or of every proposal, with none) count again. */
  countAgain(p?: Proposal): void {
    if (!this.on.peek() || this.loadedWs !== this.workspace()) return;
    this.commit(countAgain(this.ledger.peek(), p?.lines.map((l) => l.id)));
    this.status.value = p ? `Counting everything behind it again. ${this.after(p)}` : "Counting everything again. Suggestions set aside by what you switched off are back.";
  }

  /** What became of `p` with the lines as they are now. */
  private after(p: Proposal): string {
    const next = propose(this.input(this.ledger.peek(), this.shelf)).find((x) => x.id === p.id);
    const name = p.kind === "add" ? p.decl.title : p.title;
    if (!next) {
      if (this.why.peek() === p.id) this.why.value = null;
      return p.kind === "add"
        ? `Nothing behind ${name} counts any more, so it is set aside. Count everything again brings it back.`
        : `${name} is no longer offered for removal: too few days you had the Dashboard open still count.`;
    }
    const n = next.lines.filter((l) => l.on).length;
    const rests = `${name} now rests on ${n} ${n === 1 ? "line" : "lines"}`;
    return next.because === p.because ? `${rests}; the reason stands: ${next.because}.` : `${rests}. Now: ${next.because}.`;
  }

  /** Add: the one way a proposed widget gets on the Dashboard. Undo takes it off again and counts as Not now. */
  add(p: Extract<Proposal, { kind: "add" }>): boolean {
    if (!this.on.peek()) return false;
    const d = p.decl;
    const r = this.store.place({ app: p.app, widget: p.widget, size: d.sizes.includes(d.defaultSize) ? d.defaultSize : d.sizes[0] ?? "m" });
    if (!r.ok) return false;
    this.store.toastOffer.value = undefined; // the row's own Undo stands for it, and counts as Not now
    this.why.value = null;
    this.recent.value = {
      text: `Added ${d.title} from ${d.appName}.`, at: this.now(),
      undo: () => {
        this.store.remove(r.id);
        this.commit(notNow(this.ledger.peek(), p.id, this.now()));
        this.store.say(`Took ${d.title} off your dashboard.`);
      },
    };
    return true;
  }

  /** Remove: only on the person's press. Undo puts the tile back where it was, with its settings and look. */
  remove(p: Extract<Proposal, { kind: "remove" }>): boolean {
    const doc = this.store.doc.peek();
    const index = doc?.items.findIndex((i) => i.id === p.inst) ?? -1;
    const found = doc && index >= 0 ? doc.items[index] : undefined;
    if (!doc || !found || this.store.fixed.peek()) return false;
    const inst = structuredClone(found);
    const custom = inst.ref.t === "custom" ? structuredClone(doc.customs[inst.ref.id]) : undefined;
    this.store.remove(inst.id);
    this.store.say(`${p.title} removed.`);
    this.why.value = null;
    this.recent.value = {
      text: `Removed ${p.title}.`, at: this.now(),
      undo: () => { if (this.store.restore(inst, index, custom)) this.store.say(`${p.title} is back.`); else this.store.say(`Couldn't put ${p.title} back.`); },
    };
    return true;
  }

  /** Not now: remembered on this device; the second time for the same proposal, for good. */
  notNow(p: Proposal): void {
    const next = notNow(this.ledger.peek(), p.id, this.now());
    this.commit(next);
    if (this.why.peek() === p.id) this.why.value = null;
    if (p.kind === "add") {
      const when = (next.dismissed[p.id] ?? 0) >= DISMISSALS_TO_DROP ? "again" : "for two weeks";
      this.store.say(`Not now. The Dashboard won't suggest ${p.decl.title} ${when}.`);
    } else this.store.say(`Not now. ${p.title} stays.`);
  }

  /** The Undo of the last Add or Remove, for ten minutes. */
  undo(): void {
    const r = this.recent.peek();
    this.recent.value = null;
    if (r && this.now() - r.at <= UNDO_MS) r.undo();
  }

  /** The last Add or Remove while it can still be undone. */
  undoable(): Recent | null {
    const r = this.recent.value;
    return r && this.store.minute.value - r.at <= UNDO_MS && this.now() - r.at <= UNDO_MS ? r : null;
  }

  /** "Forget what it noticed": the tally here and the shell's record of app opens. Not now answers stay. */
  forget(): void {
    this.commit(forget(this.ledger.peek()));
    this.clearShell();
    this.why.value = null;
    this.status.value = null;
    this.store.say("Forgot what the Dashboard noticed on this device. Your Not now answers stay.");
  }

  private commit(next: DwLedger): void {
    if (next === this.ledger.peek()) return;
    this.ledger.value = next;
    const ws = this.loadedWs ?? this.workspace();
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      if (this.workspace() !== ws) return;
      Promise.resolve().then(() => this.kv.set(DW_KEY, this.ledger.peek(), ws)).catch(() => { /* kept for this session */ });
    }, this.saveDelay);
  }

  dispose(): void { this.stop(); if (this.saveTimer) clearTimeout(this.saveTimer); }
}
