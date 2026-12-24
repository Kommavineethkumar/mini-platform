// A search as the person types it: what was found so far, best first, as more of it comes. It asks one thing at a time and lets go of what
// is no longer wanted. Closing the search or opening an article changes nothing here, so coming back finds it as it was.
import { useEffect, useReducer } from "preact/hooks";
import { mini } from "@mini/sdk";
import { call, explain } from "../api";
import { askedFor } from "../core/match";
import type { Found, SearchMore } from "../core/types";
import { keyOf, type Reading } from "./params";

/** Rows shown at first, and more with each press. The worker reads as many ahead. */
export const ROWS = 30;
/** After the last letter, so that a word is not looked for once for each of its letters. */
const REST = 140;

export interface SearchState {
  open: boolean;
  typed: string;
  /** The words that `found` is for, "" when nothing was looked for. */
  of: string;
  found: Found[];
  rows: number;
  looking: boolean;
  /** More were found than were read. */
  more: boolean;
  /** More than anybody goes through. */
  over: boolean;
  /** Some posts have only their first lines here. */
  short: boolean;
  failed: string | null;
}
const NOTHING = { of: "", found: [] as Found[], rows: ROWS, looking: false, more: false, over: false, short: false, failed: null };

export const readingOf = (f: Found, find?: string): Reading => (f.kind === "post" ? { kind: "post", siteId: f.siteId ?? "", id: f.id, ...(find ? { find } : {}) } : { kind: "page", id: f.id, ...(find ? { find } : {}) });

/** Two lists as one, best first. A post and the page saved from it are one thing, and it opens as the page. */
export function together(a: readonly Found[], b: readonly Found[]): Found[] {
  const by = new Map<string, Found>();
  for (const f of [...a, ...b]) {
    const had = by.get(f.same);
    const best = !had ? f : had.kind !== f.kind ? (f.kind === "page" ? f : had) : f.score > had.score ? f : had;
    by.set(f.same, had ? { ...best, score: Math.max(had.score, f.score) } : best);
  }
  return [...by.values()].sort((x, y) => y.score - x.score || y.at - x.at);
}

export class SearchRun {
  state: SearchState = { open: false, typed: "", ...NOTHING };
  /** How far the list was scrolled. */
  scroll = 0;
  private readonly heard = new Set<() => void>();
  private timer = 0;
  private visit = 0;
  private next: SearchMore | undefined;

  private set(patch: Partial<SearchState>): void { this.state = { ...this.state, ...patch }; for (const f of this.heard) f(); }
  listen(f: () => void): () => void { this.heard.add(f); return () => { this.heard.delete(f); }; }

  /** Closed, it stands still, and goes on from there when it is opened again. */
  open(): void { this.set({ open: true }); if (this.state.looking) void this.look(this.settled && !!this.next); }
  close(): void { this.stop(); this.set({ open: false }); }
  stop(): void { clearTimeout(this.timer); this.visit++; }

  type(typed: string): void {
    this.stop();
    this.scroll = 0;
    if (!askedFor(typed).all.length) { this.set({ typed, ...NOTHING }); return; }
    this.set({ typed, looking: true, failed: null });
    this.timer = window.setTimeout(() => { void this.look(); }, REST);
  }
  /** At once: the person pressed Enter, or Try again. */
  now(): void { this.stop(); if (askedFor(this.state.typed).all.length) void this.look(); }
  /** What the results on screen are for is what stands in the field. */
  get settled(): boolean { return this.state.of === this.state.typed && this.state.of !== ""; }

  showMore(): void {
    const rows = this.state.rows + ROWS;
    this.set({ rows });
    if (this.next && this.state.found.length < rows && !this.state.looking) void this.look(true);
  }

  private async look(on = false): Promise<void> {
    const visit = ++this.visit, query = this.state.typed;
    if (!on) this.next = undefined;
    this.set({ looking: true, failed: null });
    try {
      for (let first = !on; ; first = false) {
        const r = await call("articles.search.v1", { query, ...(this.next ? { more: this.next } : {}) });
        if (visit !== this.visit) return;
        this.next = r.more;
        const was = first ? NOTHING : this.state;
        // The rows of the words before stay until there is an answer, so the list does not blink with every letter.
        this.set({ of: query, found: together(was.found, r.found), rows: first ? ROWS : this.state.rows, looking: !!r.looking, more: !!r.more && !r.looking, over: was.over || !!r.over, short: was.short || !!r.short });
        if (!r.looking || !r.more) return;
      }
    } catch (e) { if (visit === this.visit) this.set({ looking: false, failed: explain(e), ...(on ? {} : { of: query, found: [] }) }); }
  }

  titleOf(r: Reading): string | undefined { const key = keyOf(r); return this.state.found.find((f) => keyOf(readingOf(f)) === key)?.title; }
}

export function useSearchRun(run: SearchRun): SearchState {
  const [, draw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => run.listen(() => draw(0)), [run]);
  return run.state;
}

/** Gets what is kept ready to be searched, a little at a time while Articles is on screen: all of it once, and later only what is new. */
export function keepSearchable(wait = 1500, pause = 200): () => void {
  let stopped = false, active = false, wake: (() => void) | null = null;
  const off = mini.onActive((on) => { active = on; if (on) { wake?.(); wake = null; } });
  const rest = (ms: number) => new Promise<void>((done) => { setTimeout(done, ms); });
  void (async () => {
    await rest(wait);
    while (!stopped) {
      if (!active) { await new Promise<void>((done) => { wake = done; }); continue; }
      if (!(await call("articles.search.ready.v1", {})).left) return;
      await rest(pause);
    }
  })().catch(() => { /* searching works without it; the next visit goes on */ });
  return () => { stopped = true; wake?.(); off?.(); };
}
