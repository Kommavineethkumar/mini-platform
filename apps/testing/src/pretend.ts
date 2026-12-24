// The part of the model behind "Pretend server" (Labs, `labsPretend`): which answers are kept, the server while it runs, and
// what called it. The server is the host's (`net.listen`): it runs as long as this view reads its stream, and never by itself.
// Calls are held in memory, 200 at most, with keys covered, and go when it stops.
import { type Call, type Given, type Heard, MAX_CALLS, MAX_KEPT, NO_PRETEND, type Pretend, type Row, coverGiven, fromAnswer, readCall, rowsOf, tableOf } from "./core/pretend";
import { troubleOf } from "./core/run";
import { loadPretends, savePretend } from "./core/store";
import type { Collection } from "./core/types";
import { explain } from "./host";
import type { State, Tests } from "./model";

export interface Standing {
  set: string; state: "starting" | "on" | "off";
  id?: string; url?: string; down: boolean;
  calls: Call[];
  /** How often each answer was given. It stays after a stop, for what the program should have asked. */
  counts: Record<string, number>;
  error?: string;
  /** The port it had last time is in use, so its program would call something else. */
  taken?: boolean;
}

export class Pretending {
  private stopper?: AbortController;
  private sent = "";
  private seen?: Pick<State, "sets" | "pretends" | "values" | "kept">;
  constructor(private m: Tests) {}

  async load(ids: string[]): Promise<void> { try { this.m.put({ pretends: await loadPretends(this.m.host.cap, ids) }); } catch { /* It can still answer with what is written now. */ } }
  of(set: string): Pretend { return this.m.state.pretends[set] ?? NO_PRETEND; }
  rows(c: Collection): Row[] { return rowsOf(c, this.of(c.id), this.m.look); }
  show(set: string): void { this.m.put({ set, view: "pretend" }); }
  /** The server of this collection, when it runs or ran. */
  at(set: string): Standing | undefined { const { pretending: p } = this.m.state; return p?.set === set ? p : undefined; }
  running(): boolean { const { pretending: p } = this.m.state; return !!p && p.state !== "off"; }

  // ---------------------------------------------------------------- what is kept

  private save(set: string, next: Pretend): boolean {
    const { m } = this, c = m.setOf(set), pretend: Pretend = { ...next, answers: next.answers.filter((g) => !g.req || c?.requests.some((r) => r.id === g.req)) };
    if (JSON.stringify(pretend).length > MAX_KEPT) { m.say("These answers together are too long to keep. Take one out or make one shorter.", undefined, true); return false; }
    m.put({ pretends: { ...m.state.pretends, [set]: pretend } });
    savePretend(m.host.cap, set, pretend).catch((e) => m.put({ saveError: `Your changes are not being saved. ${explain(e)}` }));
    return true;
  }
  /** Keeps an answer, new or changed, with passwords and keys replaced. Says how many were. */
  keep(set: string, g: Given): boolean {
    const { given, covered } = coverGiven(g), { answers, ...rest } = this.of(set), there = answers.some((x) => x.id === g.id);
    const ok = this.save(set, { ...rest, answers: there ? answers.map((x) => (x.id === g.id ? given : x)) : [...answers, given] });
    if (ok && covered) this.m.say(sayCovered(covered));
    return ok;
  }
  mood(set: string, id: string, patch: Partial<Pick<Given, "mood" | "times" | "seconds">>): void {
    const g = this.of(set).answers.find((x) => x.id === id);
    if (g) this.keep(set, { ...g, ...patch, ...(patch.mood === "normal" ? { times: 0 } : {}) });
  }
  drop(set: string, id: string): void {
    const p = this.of(set), g = p.answers.find((x) => x.id === id);
    if (!g || !this.save(set, { ...p, answers: p.answers.filter((x) => x.id !== id) })) return;
    this.m.say("Answer deleted", () => { const now = this.of(set); this.save(set, { ...now, answers: [...now.answers, g] }); });
  }
  /** The requests whose last answer is still here and not kept yet. */
  ready(c: Collection): Row[] { return this.rows(c).filter((r) => r.req && !r.given && this.m.state.outcomes[r.req.id]?.answer); }
  /** Keeps the last answer of each request given. Only a press does this: an answer may hold somebody's data. */
  useLast(c: Collection, ids: string[]): void {
    let kept = 0, covered = 0, no = "";
    const p = this.of(c.id), answers = [...p.answers];
    for (const r of c.requests.filter((x) => ids.includes(x.id))) {
      const a = this.m.state.outcomes[r.id]?.answer, i = answers.findIndex((g) => g.req === r.id), was = answers[i];
      const made = a && fromAnswer(r, a, was);
      if (!made) continue;
      if ("error" in made) { no = made.error; continue; }
      kept++; covered += made.covered;
      if (i < 0) answers.push(made.given); else answers[i] = made.given;
    }
    if (kept && !this.save(c.id, { ...p, answers })) return;
    if (no) this.m.say(ids.length > 1 && kept ? `Kept ${kept}. ${no}` : no, undefined, true);
    else if (kept) this.m.say(`${kept === 1 ? "Answer kept" : `${kept} answers kept`}${covered ? `. ${sayCovered(covered)}` : ""}`);
  }

  // ---------------------------------------------------------------- the server

  private table(set: string): object[] { const c = this.m.setOf(set); return c ? tableOf(this.rows(c)) : []; }
  private patch(p: Partial<Standing>, stopper = this.stopper): void { const { pretending } = this.m.state; if (pretending && stopper === this.stopper) this.m.put({ pretending: { ...pretending, ...p } }); }

  /** Only a press on Start gets here. `fresh`: at another address than last time. */
  async start(set: string, fresh = false): Promise<void> {
    const { m } = this, c = m.setOf(set), { port } = this.of(set);
    if (!c || !m.state.labs.pretend || this.at(set)?.state === "starting" || this.at(set)?.state === "on") return;
    if (this.running()) await this.stop();
    const stopper = new AbortController(), answers = this.table(set);
    this.stopper = stopper;
    this.sent = JSON.stringify(answers);
    m.put({ pretending: { set, state: "starting", down: false, calls: [], counts: {} } });
    try {
      for await (const e of m.host.listen({ ...(port && !fresh ? { port } : {}), answers }, stopper.signal)) {
        if (stopper !== this.stopper || stopper.signal.aborted) return;
        if (e.type === "listening") {
          this.patch({ state: "on", id: e.id, url: e.url });
          if (e.port && e.port !== port) this.save(set, { ...this.of(set), port: e.port });
        } else if (e.type === "call") this.heard(e);
      }
      if (!stopper.signal.aborted) this.patch({ state: "off", calls: [], error: "It stopped by itself. Start it again to go on." }, stopper);
    } catch (e) {
      if (stopper.signal.aborted) return;
      const taken = (e as { detail?: { reason?: unknown } } | null)?.detail?.reason === "port_taken";
      this.patch({ state: "off", calls: [], error: taken ? `The address from last time, port ${port}, is used by another program now.` : troubleOf(e).text, ...(taken ? { taken } : {}) }, stopper);
    }
  }
  private heard(e: Heard): void {
    const { pretending: p } = this.m.state, call = readCall(e);
    if (!p) return;
    this.patch({ calls: [call, ...p.calls].slice(0, MAX_CALLS), ...(call.answer ? { counts: { ...p.counts, [call.answer]: (p.counts[call.answer] ?? 0) + 1 } } : {}) });
  }
  async stop(): Promise<void> {
    const { pretending: p } = this.m.state, { stopper } = this;
    if (!p || p.state === "off") return;
    this.stopper = undefined;
    this.m.put({ pretending: { set: p.set, state: "off", down: false, calls: [], counts: p.counts, ...(p.url ? { url: p.url } : {}) } });
    // The host frees the port before it answers, so Start can have the same one again at once.
    if (p.id) await this.tell("stop", { id: p.id });
    stopper?.abort();
  }
  down(on: boolean): void { const { pretending: p } = this.m.state; if (p?.state !== "on") return; this.patch({ down: on }); void this.tell("update", { id: p.id, down: on }); }
  /** An empty list, and "the first 2 times" from the first again. */
  startOver(): void { const { pretending: p } = this.m.state; if (!p) return; this.patch({ calls: [], counts: {} }); if (p.state === "on") void this.tell("update", { id: p.id, reset: true }); }
  private async tell(op: "update" | "stop", args: object): Promise<void> { try { await this.m.host.cap("net.listen", op, args); } catch (e) { if (op === "update") this.m.say(explain(e), undefined, true); } }

  /** While it runs, a change to an answer, an address or a value is what it answers with from now on. */
  follow(): void {
    const { m } = this, { pretending: p, sets, pretends, values, kept } = m.state, { seen } = this;
    if (seen && seen.sets === sets && seen.pretends === pretends && seen.values === values && seen.kept === kept) return;
    this.seen = { sets, pretends, values, kept };
    if (p?.state !== "on") return;
    if (!m.setOf(p.set)) { void this.stop(); return; }
    const answers = this.table(p.set), now = JSON.stringify(answers);
    if (now === this.sent) return;
    this.sent = now;
    void this.tell("update", { id: p.id, answers });
  }
}

export const sayCovered = (n: number): string => (n === 1 ? "One value that looks like a password or key was replaced" : `${n} values that look like passwords or keys were replaced`);
