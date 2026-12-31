// The part of the model behind "Run by itself" (Labs, `labsWatchTests`): turning it on after one try with the person there, and
// keeping Mini's schedule in step with what is kept. The runs themselves are the worker's.
import { noteRun } from "./core/history";
import { copyReq } from "./core/request";
import { changeBook, dropTime, dropWatch, loadTimes, loadWatches, saveWatch, setTime } from "./core/store";
import { changesData } from "./core/compare";
import { type Collection, newId } from "./core/types";
import { type Watch, tryOut } from "./core/watch";
import { explain } from "./host";
import type { Tests } from "./model";

export interface Trying { set: string; live: boolean; why: string[] }

export class Watching {
  private turn = 0;
  constructor(private m: Tests) {}

  /** Reads what is kept, and puts the schedule right: a time that is missing is set, one nothing is kept about goes. */
  async load(ids = this.m.state.sets.map((s) => s.id)): Promise<void> {
    const { m } = this, { cap } = m.host;
    if (!m.state.labs.watch) return;
    try {
      const [watches, times] = await Promise.all([loadWatches(cap, ids), loadTimes(cap)]), on = Object.entries(watches).filter(([, w]) => !w.stopped);
      const missing = on.filter(([id, w]) => times[id]?.every !== w.every), extra = Object.keys(times).filter((id) => !on.some(([x]) => x === id));
      await Promise.all([...missing.map(([id, w]) => setTime(cap, id, w.every)), ...extra.map((id) => dropTime(cap, id))]);
      m.put({ watches, times: missing.length ? await loadTimes(cap) : times });
    } catch { /* What runs by itself goes on; only what is said about it here is old. */ }
  }

  async turnOn(c: Collection, every: number, setId: string | undefined): Promise<boolean> {
    const { m } = this, set = m.state.values.sets.find((s) => s.id === setId), turn = ++this.turn, on = () => turn === this.turn;
    m.put({ trying: { set: c.id, live: true, why: [] } });
    try {
      const t = await tryOut(c, set, every, { ...m.deps, fillChecks: m.state.labs.rows }, () => !on());
      if (!on()) return false;
      if (!t.ok) { m.put({ trying: { set: c.id, live: false, why: t.why } }); return false; }
      await saveWatch(m.host.cap, c.id, t.watch);
      await setTime(m.host.cap, c.id, every);
      const book = await changeBook(m.host.cap, c, (b) => noteRun(b, c, t.result, newId("u"), m.state.values.sets.length > 1 ? set?.name : undefined));
      m.put({ trying: undefined, watches: { ...m.state.watches, [c.id]: t.watch }, times: await loadTimes(m.host.cap), books: { ...m.state.books, [c.id]: book }, run: undefined });
      return true;
    } catch (e) { if (on()) m.put({ trying: { set: c.id, live: false, why: [`It could not be turned on. ${explain(e)}`] } }); return false; }
  }
  /** Leaves the try: what is on its way is not waited for, and nothing is turned on. */
  leave(): void { if (this.m.state.trying) { this.turn++; this.m.put({ trying: undefined }); } }
  async pace(id: string, every: number): Promise<void> {
    const { m } = this, w = m.state.watches[id];
    if (!w) return;
    const next: Watch = { ...w, every };
    try { await saveWatch(m.host.cap, id, next); await setTime(m.host.cap, id, every); m.put({ watches: { ...m.state.watches, [id]: next }, times: await loadTimes(m.host.cap) }); } catch (e) { m.say(explain(e), undefined, true); }
  }
  async turnOff(id: string): Promise<void> {
    const { m } = this, { [id]: gone, ...watches } = m.state.watches, { [id]: _time, ...times } = m.state.times;
    if (!gone) return;
    try { await dropTime(m.host.cap, id); await dropWatch(m.host.cap, id); m.put({ watches, times }); } catch (e) { m.say(`It still runs by itself. ${explain(e)}`, undefined, true); }
  }
  /** With the Undo of a deleted collection, it runs by itself again as it did. */
  async back(id: string, w: Watch): Promise<void> {
    const { m } = this;
    try { await saveWatch(m.host.cap, id, w); if (!w.stopped) await setTime(m.host.cap, id, w.every); m.put({ watches: { ...m.state.watches, [id]: w }, times: await loadTimes(m.host.cap) }); } catch (e) { m.say(`It does not run by itself any more. ${explain(e)}`, undefined, true); }
  }
  /** A collection beside this one with only what reads, which may run by itself. */
  copyThatReads(c: Collection): void { this.m.addSet({ ...c, id: newId("c"), name: `${c.name}, only reading`, requests: c.requests.filter((r) => !changesData(r)).map(copyReq) }); const { set } = this.m.state; if (set) this.m.showRun(set); }
}
