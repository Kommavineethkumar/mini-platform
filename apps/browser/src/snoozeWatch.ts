// Pages that are away until they change, as the Browser's worker looks after them: once a minute, with the wake-up of every snoozed
// tab (worker.ts `browser.snooze.wake.v1`), so it goes on with no Browser view open. The page watcher reads the pages, on its own
// schedule and within what background pages may cost; what counts as a change and what comes next is core/snoozeChange.ts.
//
// Each such tab has one watch, named after it (`ref`), which tells nobody (`tell: "off"`). Everything follows from the tab list: a tab
// that waits gets a watch, and a watch whose tab was opened, closed or snoozed anew goes, with all that was kept of the page.
import { firstLook, nextLook, nextStep, readWait, stuckKeepsDate, type BackWhy, type SnoozeBack, type SnoozeChange, type Wait } from "./core/snoozeChange";
import type { Tab } from "./core/types";
import { readMemory, readWatches } from "./watch/store";
import type { Watch } from "./watch/core/types";
import { catchUp, watchActions, type Ctx } from "./watch/worker";

const PREFIX = "snooze:", DAY = 86_400_000;
export const waitKey = (tabId: string) => `browser.snooze.wait.${tabId}`;
const refOf = (tabId: string, since: number) => `${PREFIX}${since}:${tabId}`;
const tabOfRef = (ref: string) => ref.slice(ref.indexOf(":", PREFIX.length) + 1);
/** Once a minute this runs: it starts no more looks after this long, and what is left comes a minute later. */
const BUDGET_MS = 40_000;
/** A page that changed waits this long at most for the watches of the same page, when they cannot be looked at now. */
const TOGETHER_MS = 5 * 60_000;

type Waiting = Tab & { snoozeChange: SnoozeChange };
const waits = (t: Tab): t is Waiting => !t.private && !!t.snoozedUntil && !!t.snoozeChange;
/** What became of a tab that waited: back with a reason (`back`), or away until its latest day after all (`why`). */
export interface Outcome { id: string; since: number; back?: SnoozeBack; /** When the change was first seen. */ first?: number; why?: BackWhy }

/**
 * One round. The caller writes the outcomes to the tab list, then calls `finish`: only then is what was kept of their pages let go, so
 * a change that was found is never lost to a write that failed.
 */
export async function tendWaits(asked: Ctx, tabs: readonly Tab[], from = Date.now()): Promise<{ outcomes: Outcome[]; finish: () => Promise<void> }> {
  // These are the person's own snoozes, whoever's call happened to run the minute's wake-up.
  const { task: _task, ...rest } = asked, ctx: Ctx = { ...rest, actor: { kind: "system" } };
  const waiting = tabs.filter(waits), refs = new Set(waiting.map((t) => refOf(t.id, t.snoozeChange.since)));
  const mine = (await readWatches(ctx)).filter((w) => w.ref?.startsWith(PREFIX));
  if (!waiting.length && !mine.length) return { outcomes: [], finish: async () => {} };
  const forget = async (watch: Watch | undefined, tabId?: string) => {
    if (watch) await watchActions["browser.watch.remove.v1"]({ id: watch.id }, ctx).catch(() => {});
    if (tabId) await ctx.cap("storage.kv", "delete", { key: waitKey(tabId) }).catch(() => {});
  };
  for (const w of mine) {
    if (refs.has(w.ref ?? "")) continue;
    // The tab may wait anew already: what is kept under its name is then the new wait's.
    const id = tabOfRef(w.ref ?? "");
    await forget(w, waiting.some((t) => t.id === id) ? undefined : id);
  }

  const out: Outcome[] = [], over: { watch: Watch | undefined; id: string }[] = [];
  const inTime = () => Date.now() - from < BUDGET_MS;
  // Those put away last first: the person may still be there to hear that a page cannot be watched.
  for (const t of [...waiting].sort((a, b) => b.snoozeChange.since - a.snoozeChange.since)) {
    const { since } = t.snoozeChange, ref = refOf(t.id, since);
    let watch = mine.find((w) => w.ref === ref);
    try {
      let wait = readWait((await ctx.cap("storage.kv", "get", { key: waitKey(t.id) }))?.value, since);
      const keep = async (next: Wait) => { wait = next; await ctx.cap("storage.kv", "set", { key: waitKey(t.id), value: next }); };
      const done = (o: Omit<Outcome, "id" | "since">) => { out.push({ id: t.id, since, ...o }); over.push({ watch, id: t.id }); };
      const stuck = (why: BackWhy) => done(stuckKeepsDate(t.snoozeChange, why) ? { why } : { back: { why, at: Date.now() } });
      // A step may lead straight to the next (a first look is there to judge at once), never further than this.
      for (let i = 0; i < 4; i++) {
        const step = nextStep(t.snoozeChange, wait, watch, Date.now());
        if (step.do === "rest") break;
        if (step.do === "stuck") { stuck(step.why); break; }
        if (step.do === "judge") {
          const m = watch && await readMemory(ctx, watch.id);
          if (!watch?.lastOkAt || !m) break;
          const look = { lines: m.lines, via: m.via, at: watch.lastOkAt };
          if (!wait) { await keep(firstLook(since, look)); break; }
          const said = nextLook(wait, look);
          if (said.news) {
            const all = await catchUp(ctx, watch).catch((e) => { ctx.log?.("snooze until a change: the page's watches look later", String((e as { code?: string })?.code ?? "error")); return true; });
            if (!all && Date.now() - watch.lastOkAt < TOGETHER_MS) break;
            done({ back: { why: "changed", at: Date.now(), ...said.news }, first: wait.at });
            break;
          }
          if (said.restless) { stuck("restless"); break; }
          await keep(said.wait);
          break;
        }
        if (!inTime()) break;
        if (step.do === "begin") {
          const days = Math.min(366, Math.max(1, Math.ceil(((t.snoozedUntil ?? 0) - Date.now()) / DAY) + 1));
          try {
            watch = (await watchActions["browser.watch.create.v1"]({ url: t.url, title: t.title.slice(0, 120), every: "hour", once: false, tell: "off", days, ref, tabId: t.id }, ctx)).watch;
          } catch (e) {
            const code = (e as { code?: string }).code;
            // A full list or a busy store may have room later. Anything else is the watcher's no to this page.
            if (code !== "invalid_input" && code !== "forbidden") throw e;
            stuck("unreadable");
            break;
          }
        } else if (watch) {
          if (wait) await keep({ ...wait, quick: (wait.quick ?? 0) + 1 });
          watch = (await watchActions["browser.watch.check.v1"]({ id: watch.id }, ctx)).watch;
        }
      }
    } catch (e) {
      // Another page is being read, or the list changed meanwhile: a minute from now it is tried again.
      ctx.log?.("snooze until a change: later", String((e as { code?: string })?.code ?? "error"));
    }
  }
  return { outcomes: out, finish: async () => { for (const o of over) await forget(o.watch, o.id); } };
}
