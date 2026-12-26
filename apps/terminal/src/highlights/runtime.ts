// Highlights at work: the rules in use, a layer on every open terminal, and the alerts. Loaded once the person has a highlight that is on.
import { mini } from "@mini/sdk";
import type { LiveSession } from "../live";
import { Gate, alertOf, shownLine } from "./alerts";
import { Engine } from "./engine";
import { readKept } from "./keep";
import { HighlightLayer } from "./layer";
import type { Rule } from "./model";

export interface RuntimeDeps {
  live: () => ReadonlyMap<string, LiveSession>;
  /** Is this terminal on screen, with the person there? */
  looking: (id: string) => boolean;
  titleOf: (id: string) => string;
  profileOf: (id: string) => string;
  /** A rule was switched off because it was slow. */
  slow: (rule: Rule) => void;
}

export class Runtime {
  readonly engine: Engine;
  private readonly layers = new Map<string, { of: LiveSession; layer: HighlightLayer }>();
  private readonly gate = new Gate();
  private rules: readonly Rule[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private over = false;

  constructor(private readonly d: RuntimeDeps) { this.engine = new Engine((r) => {
      // Not in the middle of the drawing that found it out.
      setTimeout(() => { if (this.over) return; this.redraw(); d.slow(r); });
    }); }
  static read = readKept;

  set(rules: readonly Rule[]): void {
    for (const r of this.rules) if (JSON.stringify(r) !== JSON.stringify(rules.find((x) => x.id === r.id))) this.gate.forget(r.id);
    const told = rules.some((r) => r.on && r.tell && !this.rules.some((x) => x.id === r.id && x.on && x.tell && x.find === r.find));
    this.rules = rules;
    this.engine.set(rules);
    this.all();
    // What is on the screens already is not new to a rule that begins to tell now.
    if (told) for (const { layer } of this.layers.values()) layer.looked();
    this.redraw();
  }
  private redraw(): void { for (const { layer } of this.layers.values()) layer.refresh(); }

  /** A layer on every terminal that is open, and none on those that are gone. */
  all(): void {
    const live = this.d.live(), any = this.rules.some((r) => r.on);
    for (const [id, l] of this.layers) if (!any || live.get(id) !== l.of) { l.layer.dispose(); if (l.of.highlights === l.layer) l.of.highlights = null; this.layers.delete(id); if (!live.has(id)) this.gate.looked(id); }
    if (any) for (const id of live.keys()) this.touch(id);
  }
  /** This terminal is about to print something. */
  touch(id: string): void {
    const s = this.d.live().get(id);
    if (!s || this.layers.get(id)?.of === s || !s.term?.buffer || !s.term.registerDecoration || !this.rules.some((r) => r.on)) return;
    this.layers.get(id)?.layer.dispose();
    const layer = new HighlightLayer(s.term, {
      engine: this.engine, profile: () => this.d.profileOf(id), theme: () => s.colours, shown: () => s.shown, looking: () => this.d.looking(id),
      isTold: (r) => this.gate.isTold(r.id, id), tell: (r, line) => { this.gate.add({ rule: r.id, name: r.name, session: id, line: shownLine(line) }, Date.now()); this.send(); },
    });
    layer.seen = this.d.looking(id);
    s.highlights = layer;
    this.layers.set(id, { of: s, layer });
  }
  /** What the person can see has changed: they have seen what is there. */
  looked(): void {
    this.all();
    for (const [id, { layer }] of this.layers) {
      const now = this.d.looking(id);
      if (now) this.gate.looked(id);
      if (now || layer.seen) layer.looked();
      layer.seen = now;
    }
  }

  private send(): void {
    clearTimeout(this.timer);
    const { send, wait } = this.gate.next(Date.now());
    if (wait !== null) this.timer = setTimeout(() => this.send(), wait);
    if (!send) return;
    const a = alertOf(send, this.d.titleOf(send.session));
    void mini.activities?.trigger(a.name, a.data, a.fallback).catch(() => {});
  }

  stop(): void {
    this.over = true;
    clearTimeout(this.timer);
    for (const { of, layer } of this.layers.values()) { layer.dispose(); if (of.highlights === layer) of.highlights = null; }
    this.layers.clear();
  }
}
