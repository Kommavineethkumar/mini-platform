// Edit together (Labs, `labsTogether`): the order of all changes to one text, sending one's own, and the snapshots that keep the shared
// space small. It knows neither the SDK nor a view: `Port` is the shared space, `Screen` the text on screen, `Clock` the time.
// Design and the reasons: docs/design/editor-edit-together.md.
import type { ChangeDesc, ChangeSet, Text } from "@codemirror/state";
import { arrived, bytesOf, caughtUp, type Copy, received, split } from "./copy";
import { changeOf, EMPTY_PART, EMPTY_PLACE, type Head, HEAD, MAX_SEEN, partId, partsOf, PLACE_BATCH, placeId, PLACES, readHead, readPart, readStep, STEP_BYTES, type Step, textOf } from "./model";

export interface Row { value: unknown; seq: number }
/** `taken`: something else is there now. `later`: nobody knows whether it arrived. `refused`: it never will. */
export type Wrote = "ok" | "taken" | "later" | "refused";
export interface Port {
  /** What is known to be there; a write that is still on its way is not. */
  get(id: string): Row | null;
  online(): boolean;
  writable(): boolean;
  /** One exact write over what stands at `seq`: tried once, never kept to be sent later. */
  write(id: string, value: unknown, seq: number): Promise<Wrote>;
  /** Make entries that are not there yet. Those that are stay as they are. */
  make(rows: { id: string; value: unknown }[]): Promise<Wrote>;
}
export interface Screen {
  copy(): Copy | null;
  /** The copy from now on, and what that changes in the text on screen. `by`: the writer whose step it was. */
  put(copy: Copy, changes: ChangeSet | null, by: string | null): void;
  /** Letters are being composed: nothing may be put into the text now. */
  holding(): boolean;
}
export interface Clock { now(): number; after(ms: number, fn: () => void): () => void }

/** Typing waits this long for more of it. */
export const BATCH_MS = 200;
const EVERY = 160, EVERY_BYTES = 500_000, MOST_BYTES = 1_200_000;
/** Someone else's snapshot that is not done after this long is taken over. */
const CLAIM_MS = 8_000;
const LARGE = 2_000;

interface Job { v: number; bank: 0 | 1; parts: string[]; len: number; seen: Record<string, number>; i: number; stage: "claim" | "parts" | "head" | "tidy"; tidy: string[] }

/** The entries a text starts with, `head` last: it is there only once everything is. */
export function firstRows(text: string): { id: string; value: unknown }[] | null {
  const parts = partsOf(text);
  if (!parts) return null;
  const head: Head = { t: "head", v: 0, bank: 0, n: parts.length, len: text.length, seen: {} };
  return [
    ...parts.map((x, i) => ({ id: partId(0, i), value: { t: "part", v: 0, x } })),
    ...Array.from({ length: PLACE_BATCH }, (_, i) => ({ id: placeId(i), value: EMPTY_PLACE })),
    { id: HEAD, value: head },
  ];
}
/** The last snapshot, or null while parts of it are not here. */
export function snapshotOf(port: Pick<Port, "get">): { head: Head; base: Text } | null {
  const head = readHead(port.get(HEAD)?.value);
  if (!head) return null;
  const parts: string[] = [];
  for (let i = 0; i < head.n; i++) { const p = readPart(port.get(partId(head.bank, i))?.value); if (p?.v !== head.v) return null; parts.push(p.x); }
  const text = parts.join("");
  return text.length === head.len ? { head, base: textOf(text) } : null;
}

/** The text as it is now: the last snapshot, and every step since that is here. */
export function textNow(port: Pick<Port, "get">): { base: Text; v: number; seen: Record<string, number> } | null {
  const found = snapshotOf(port);
  if (!found) return null;
  let { base } = found, { v } = found.head;
  const seen = { ...found.head.seen };
  for (;; v++) {
    const step = readStep(port.get(placeId(v))?.value);
    if (!step || step.n !== v || step.gone) return { base, v, seen };
    base = changeOf(step.d, base)?.apply(base) ?? base;
    seen[step.c] = Math.max(seen[step.c] ?? 0, step.i);
  }
}

export class Engine {
  /** Steps of the text just passed, to move a caret that was sent for an earlier version. */
  private past: { v: number; by: string; step: ChangeDesc | null }[] = [];
  private sizes = new Map<number, number>();
  private seen: Record<string, number>;
  private count = 0;
  /** What was last written as this person's `count`th step, word for word. */
  private onWay = "";
  private due: number | null = null;
  private wait = { until: 0, tries: 0, refused: 0 };
  private timer: { at: number; stop: () => void } | null = null;
  private job: Job | null = null;
  private jobAfter = 0;
  private claim = { key: "", since: 0 };
  private busy = false;
  private again = false;
  private stopped = false;
  private lastBy = "";
  private making = false;
  /** A step from the future stands where the next one goes, since when. */
  private ahead = { seq: 0, since: 0 };
  /** Words that could not be put back in their place. */
  aside: string | null = null;
  ended = false;
  /** This person's steps are refused time and again, or the text became too long to share. */
  problem: "refused" | "long" | null = null;

  constructor(private readonly port: Port, private readonly screen: Screen, private readonly clock: Clock, readonly me: string, seen: Record<string, number> = {}, private readonly told: () => void = () => {}) { this.seen = { ...seen }; }

  stop(): void { this.stopped = true; this.timer?.stop(); this.timer = null; }
  /** How many steps this person began: the last of them may still be on its way. */
  get steps(): number { return this.count; }
  /** The last try went unanswered or was refused. */
  get failing(): boolean { return this.wait.tries + this.wait.refused > 0; }
  /** Two tries in a row went unanswered. */
  get stalled(): boolean { return this.wait.tries > 1; }

  /** Something may have changed: the shared space, the text on screen, the connection. */
  wake(): void {
    if (this.stopped) return;
    if (this.busy) { this.again = true; return; }
    // The view refused a change (another part of the Editor was in the middle of one): nothing is lost, it is tried again.
    this.run().catch((e: unknown) => { console.error("[editor] edit together", e instanceof Error ? e.message : ""); this.at(this.clock.now() + 500); });
  }
  /** Back online: no reason to wait any longer. */
  hurry(): void { this.wait = { until: 0, tries: 0, refused: 0 }; this.wake(); }

  private async run(): Promise<void> {
    this.busy = true;
    try {
      do {
        this.again = false;
        this.follow();
        if (this.stopped || this.ended || this.screen.holding()) break;
        if (await this.send()) this.again = true;
        if (!this.stopped && await this.snapshot()) this.again = true;
      } while (this.again && !this.stopped);
    } finally { this.busy = false; }
  }
  private at(when: number): void {
    if (this.stopped || (this.timer && this.timer.at <= when)) return;
    this.timer?.stop();
    this.timer = { at: when, stop: this.clock.after(Math.max(0, when - this.clock.now()), () => { this.timer = null; this.wake(); }) };
  }

  // ------------------------------------------------------------------ what the others did

  /** Take every step that is here, in order. */
  private follow(): void {
    let moved = false;
    for (;;) {
      const copy = this.screen.copy(), head = readHead(this.port.get(HEAD)?.value);
      if (!copy || this.stopped) return;
      if (!head) { if (this.port.online() && !this.ended) { this.ended = true; moved = true; } break; }
      if (this.screen.holding()) break;
      const step = readStep(this.port.get(placeId(copy.v))?.value);
      if (step && step.n === copy.v && !step.gone) { this.take(copy, step); moved = true; continue; }
      // Not written yet, unless the text went on without this copy: then the way back is the last snapshot.
      if ((head.v > copy.v || (step && step.n > copy.v)) && this.reload(copy)) { moved = true; continue; }
      break;
    }
    if (moved) this.told();
  }
  private take(copy: Copy, step: Step): void {
    const set = changeOf(step.d, copy.base), mine = step.c === this.me && !!copy.sent && step.i === this.count && JSON.stringify(step.d) === this.onWay;
    if (mine) { this.screen.put(arrived(copy), null, this.me); this.wait = { until: 0, tries: 0, refused: 0 }; if (this.problem === "refused") this.problem = null; }
    else if (set) { const r = received(copy, set); this.screen.put(r.copy, r.changes, step.c); }
    else this.screen.put({ ...copy, v: copy.v + 1 }, null, step.c);
    this.past.push({ v: copy.v, by: step.c, step: set?.desc ?? null });
    if (this.past.length > 200) this.past.shift();
    this.sizes.set(copy.v, bytesOf(step.d ?? null));
    this.lastBy = step.c;
    // The latest writer last, so that the longest quiet one is forgotten first.
    const was = this.seen[step.c] ?? 0;
    delete this.seen[step.c];
    this.seen[step.c] = Math.max(was, step.i);
    const known = Object.keys(this.seen);
    if (known.length > MAX_SEEN * 2) delete this.seen[known[0] as string];
  }
  private reload(copy: Copy): boolean {
    const found = snapshotOf(this.port);
    if (!found || found.head.v <= copy.v) return false;
    const { head, base } = found, had = !!copy.sent && (head.seen[this.me] ?? 0) >= this.count;
    const r = caughtUp(copy, base, head.v, had);
    this.seen = { ...head.seen };
    this.past = []; this.sizes.clear(); this.job = null;
    if (r.aside) this.aside = this.aside ? `${this.aside}\n${r.aside}` : r.aside;
    this.screen.put(r.copy, r.changes, null);
    return true;
  }

  /** A place in version `v` in the text everyone has now, or null when that is not known. `by`: whose caret it is; it goes along with what they type. */
  placeNow(pos: number, v: number, by: string): number | null {
    const copy = this.screen.copy();
    if (!copy || v > copy.v) return null;
    let at = pos;
    if (v < copy.v) {
      const i = this.past.findIndex((p) => p.v === v);
      if (i < 0) return null;
      for (const p of this.past.slice(i)) if (p.step) at = p.step.mapPos(Math.min(at, p.step.length), p.by === by ? 1 : -1);
    }
    return Math.min(at, copy.base.length);
  }

  // ------------------------------------------------------------------ what this person typed

  private open(): boolean { return !this.ended && this.port.online() && this.port.writable() && this.clock.now() >= this.wait.until; }
  private answered(w: Wrote): void {
    if (w === "ok") return;
    this.wait.tries += w === "later" ? 1 : 0;
    this.wait.refused += w === "refused" ? 1 : 0;
    if (this.wait.refused > 5 && !this.problem) this.problem = "refused";
    const ms = w === "taken" ? 0 : Math.min(8_000, 250 * 2 ** (this.wait.tries + this.wait.refused));
    if (ms) { this.wait.until = this.clock.now() + ms; this.at(this.wait.until); }
    this.told();
  }
  private since(copy: Copy, head: Head): { steps: number; bytes: number } {
    let bytes = 0;
    for (const [v, n] of this.sizes) if (v >= head.v) bytes += n; else this.sizes.delete(v);
    return { steps: copy.v - head.v, bytes };
  }

  /** Try once to write the next step. Whether there is more to do at once. */
  private async send(): Promise<boolean> {
    let copy = this.screen.copy();
    if (!copy || (!copy.sent && !copy.waiting)) { this.due = null; return false; }
    if (!this.port.writable() || this.ended) return false;
    const now = this.clock.now();
    this.due ??= now + BATCH_MS;
    if (!copy.sent && now < this.due) { this.at(this.due); return false; }
    if (!this.open()) { if (this.port.online() && this.wait.until > now) this.at(this.wait.until); return false; }
    const head = readHead(this.port.get(HEAD)?.value);
    // Behind the last snapshot: this copy catches up first (`follow`), as soon as all of it is here.
    if (!head || head.v > copy.v) return false;
    const next = this.port.get(placeId(copy.v)), there = readStep(next?.value);
    if (next && there && there.n > copy.v) {
      // So does one that finds a later step in its place. If no snapshot explains it in a while, it is no step of this text.
      if (this.ahead.seq !== next.seq) this.ahead = { seq: next.seq, since: now };
      if (now < this.ahead.since + CLAIM_MS) { this.at(this.ahead.since + CLAIM_MS); return false; }
    }
    const since = this.since(copy, head);
    // The last snapshot still needs the step that stands there: a newer snapshot comes first.
    if (since.steps >= PLACES - 5 || since.bytes > MOST_BYTES) { this.at(now + 300); return false; }
    if (!copy.sent) {
      const [first, rest] = split(copy.waiting as ChangeSet, STEP_BYTES);
      this.count++;
      this.onWay = "";
      copy = { ...copy, sent: first, waiting: rest };
      this.screen.put(copy, null, null);
      this.due = rest ? now : null;
    }
    const id = placeId(copy.v), row = this.port.get(id);
    if (!row) {
      const made = await this.makePlaces(copy.v);
      this.answered(made);
      if ((made === "ok" || made === "taken") && !this.port.get(id)) { this.wait.until = this.clock.now() + 60; this.at(this.wait.until); return false; }
      return made === "ok" || made === "taken";
    }
    const d = (copy.sent as ChangeSet).toJSON(), step: Step = { t: "step", n: copy.v, c: this.me, i: this.count, d };
    this.onWay = JSON.stringify(d);
    const wrote = await this.port.write(id, step, row.seq);
    this.answered(wrote);
    if (wrote === "taken") {
      // What is there now arrives with the answer or right after it. Until then trying again would only be refused again.
      const seen = this.port.get(id);
      if (!seen || seen.seq === row.seq) { this.wait.until = this.clock.now() + 60; this.at(this.wait.until); return false; }
    }
    if (wrote === "ok" && copy.v + 10 < PLACES && !this.port.get(placeId(copy.v + 10))) void this.makePlaces(copy.v + 10);
    return wrote === "ok" || wrote === "taken";
  }
  private async makePlaces(from: number): Promise<Wrote> {
    if (this.making) return "ok";
    const rows: { id: string; value: unknown }[] = [];
    for (let n = from; n < from + PLACES && rows.length < PLACE_BATCH; n++) if (!this.port.get(placeId(n))) rows.push({ id: placeId(n), value: EMPTY_PLACE });
    if (!rows.length) return "ok";
    this.making = true;
    try { return await this.port.make(rows); } finally { this.making = false; }
  }

  // ------------------------------------------------------------------ snapshots

  /** One write towards a new snapshot, when one is due and it is this person's to make. */
  private async snapshot(): Promise<boolean> {
    if (!this.open()) return false;
    const copy = this.screen.copy(), raw = this.port.get(HEAD), head = readHead(raw?.value), now = this.clock.now();
    if (!copy || !raw || !head) return false;
    const { steps, bytes } = this.since(copy, head);
    let job = this.job;
    if (!job) {
      const mine = this.lastBy === this.me, must = steps >= PLACES - 40 || bytes > MOST_BYTES * 0.8;
      if (steps < 1 || now < this.jobAfter || !(must || steps >= EVERY + 40 || bytes >= EVERY_BYTES * 1.3 || (mine && (steps >= EVERY || bytes >= EVERY_BYTES)))) return false;
      // One's own claim without a job is one whose answer was lost: go on with it at once.
      if (head.claim && head.claim.c !== this.me) {
        const key = `${head.claim.c}:${head.claim.v}`;
        if (this.claim.key !== key) this.claim = { key, since: now };
        // At the same version the parts are the same, so two who write them at once do no harm. A claim ahead of everybody is no claim.
        const free = this.claim.since + (copy.v < head.claim.v ? 3 * CLAIM_MS : CLAIM_MS);
        if (now < free) { this.at(free); return false; }
      }
      const text = copy.base.toString(), parts = partsOf(text);
      if (!parts) { if (!this.problem) { this.problem = "long"; this.told(); } this.jobAfter = now + 30_000; return false; }
      job = this.job = { v: copy.v, bank: head.bank ? 0 : 1, parts, len: text.length, seen: Object.fromEntries(Object.entries(this.seen).slice(-MAX_SEEN)), i: 0, stage: "claim", tidy: [] };
    }
    const give = (ms: number): boolean => { this.job = null; this.jobAfter = this.clock.now() + ms; this.at(this.jobAfter); return false; };
    if (job.stage !== "tidy" && head.v >= job.v) return give(0);
    if (job.stage === "claim") {
      const w = await this.port.write(HEAD, { ...head, claim: { v: job.v, c: this.me } }, raw.seq);
      if (w === "ok") { job.stage = "parts"; return true; }
      this.answered(w);
      return give(500);
    }
    const held = head.claim?.c === this.me && head.claim.v === job.v;
    if (job.stage !== "tidy" && !held) return give(1_000);
    if (job.stage === "parts") {
      const id = partId(job.bank, job.i), row = this.port.get(id), there = readPart(row?.value);
      let w: Wrote;
      if (!row) {
        const rows = job.parts.flatMap((_, i) => { const p = partId(job.bank, i); return this.port.get(p) ? [] : [{ id: p, value: EMPTY_PART }]; });
        w = await this.port.make(rows);
      } else if (there?.v === job.v && there.x === job.parts[job.i]) { w = "ok"; job.i++; } // a lost answer: it did arrive
      else if (there && there.v > job.v) return give(1_000);
      else { w = await this.port.write(id, { t: "part", v: job.v, x: job.parts[job.i] }, row.seq); if (w === "ok") job.i++; }
      if (job.i >= job.parts.length) job.stage = "head";
      this.answered(w);
      return w === "ok" || w === "taken";
    }
    if (job.stage === "head") {
      const w = await this.port.write(HEAD, { t: "head", v: job.v, bank: job.bank, n: job.parts.length, len: job.len, seen: job.seen } satisfies Head, raw.seq);
      if (w !== "ok") { this.answered(w); return w === "taken"; }
      if (this.problem === "long") { this.problem = null; this.told(); }
      job.stage = "tidy";
      job.parts = [];
      for (let i = 0; i < PLACES; i++) { const s = readStep(this.port.get(placeId(i))?.value); if (s && !s.gone && s.n < job.v && bytesOf(s.d ?? null) > LARGE) job.tidy.push(placeId(i)); }
      return true;
    }
    const id = job.tidy.pop(), row = id ? this.port.get(id) : null, s = readStep(row?.value);
    if (!id) { this.job = null; return false; }
    // Only what the snapshot has; a step written there since is newer than what this write expects, and stays.
    if (row && s && s.n < job.v) await this.port.write(id, { t: "step", n: s.n, c: s.c, i: s.i, d: null, gone: true } satisfies Step, row.seq);
    return true;
  }
}
