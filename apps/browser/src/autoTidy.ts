// Tidy inactive tabs automatically: once a local day, when Browser is open, close the few tabs that have sat unused for the
// person's number of days, through the same path as the menu's "Tidy inactive tabs" (`runTidy`, sidebar.ts), so the never-touch
// rules, the closed ring and "Bring back" are the same. Started by `startSidebarPublisher` and stopped with it.
import { effect } from "@preact/signals";
import { autoTidyDue, localDay } from "./core/tidy";
import { KV } from "./core/types";
import { mini, viewInstance } from "./mini";
import { ready, settings } from "./state";

/** After Browser opens (or a workspace switch) it waits this long before the first look, so the restored tabs have settled. */
export const TIDY_AUTO_FIRST_DELAY_MS = 45_000;
/** How often it looks again: cheap, and it catches midnight, a laptop waking and a switch turned on. */
export const TIDY_AUTO_CHECK_MS = 15 * 60_000;
/** After writing its claim for the day, a view waits this long and reads it back: another view's later claim wins. */
const CLAIM_SETTLE_MS = 400;

export interface AutoTidyDeps {
  /** The one tidy (sidebar.ts). `quiet` says nothing unless tabs were closed. */
  runTidy: (opts: { quiet: boolean }) => Promise<"closed" | "none" | "failed" | "busy">;
}

type Claim = { day: string; by: string };

/** The stored claim, or null for anything that is not one (never written, or damaged). */
const readClaim = (raw: unknown): Claim | null => {
  if (!raw || typeof raw !== "object") return null;
  const { day, by } = raw as { day?: unknown; by?: unknown };
  return typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day) ? { day, by: typeof by === "string" ? by : "" } : null;
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Start the daily tidy. Returns a stop function. Nothing runs while the switch is off or the days row is 0, until Browser has its
 * tabs back, or while the window is hidden. Two open Browser views share one run (claim the day, wait, check the claim is still
 * ours), and a workspace switch drops a run in progress and starts the wait again.
 */
export function startAutoTidy({ runTidy }: AutoTidyDeps): () => void {
  let live = true;
  let round = 0;
  let busy = false;
  let first: ReturnType<typeof setTimeout> | undefined;
  const workspace = () => mini.context?.workspace;

  const attempt = async (): Promise<void> => {
    if (!live || busy || !ready.peek()) return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    const mine = round;
    const ws = workspace();
    const still = () => live && mine === round && workspace() === ws;
    busy = true;
    let previous: Claim | null = null;
    let claimed = false;
    try {
      // Off, or no days set: nothing to read from the store (an unknown last day counts as "never ran").
      if (!autoTidyDue(settings.peek(), undefined, Date.now())) return;
      previous = readClaim(await mini.kv.get<unknown>(KV.autoTidy, ws));
      if (!still()) return;
      const now = Date.now();
      if (!autoTidyDue(settings.peek(), previous?.day, now)) return;
      const me = viewInstance();
      await mini.kv.set(KV.autoTidy, { day: localDay(now), by: me }, ws);
      claimed = true;
      await sleep(CLAIM_SETTLE_MS);
      if (!still()) return;
      const after = readClaim(await mini.kv.get<unknown>(KV.autoTidy, ws));
      // Another Browser view wrote its claim after ours: it runs the tidy, this one does not.
      if (!still() || after?.by !== me) { claimed = false; return; }
      // The person may have turned it off, or changed the days, during the short wait.
      if (!autoTidyDue(settings.peek(), previous?.day, Date.now())) return;
      const outcome = await runTidy({ quiet: true });
      // Nothing closed because something went wrong (or a manual tidy was running): today is not used up, so the next look tries again.
      if (outcome !== "failed" && outcome !== "busy") claimed = false;
    } catch {
      // Not reachable store or a failed tidy: today stays open and the next look tries again. Nothing to tell the person.
    } finally {
      busy = false;
      if (claimed) await giveBack(previous, ws).catch(() => {});
    }
  };
  const giveBack = async (previous: Claim | null, ws: string | undefined) => {
    if (previous) await mini.kv.set(KV.autoTidy, previous, ws);
    else await mini.kv.delete(KV.autoTidy, ws);
  };

  // No timer runs while the switch is off or the days row is 0, so a person who never turns this on pays nothing for it.
  const enabled = () => settings.peek().autoTidy === true && settings.peek().tidyAfterDays >= 1;
  const arm = () => {
    if (first) clearTimeout(first);
    first = enabled() ? setTimeout(() => { first = undefined; void attempt(); }, TIDY_AUTO_FIRST_DELAY_MS) : undefined;
  };
  let check: ReturnType<typeof setInterval> | undefined;
  const stopWatching = effect(() => {
    const on = settings.value.autoTidy === true && settings.value.tidyAfterDays >= 1;
    if (on && !check) check = setInterval(() => { void attempt(); }, TIDY_AUTO_CHECK_MS);
    if (!on) {
      if (check) clearInterval(check);
      check = undefined;
      if (first) clearTimeout(first);
      first = undefined;
    }
  });
  const onVisible = () => { void attempt(); };
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisible);
  // A workspace switch: tabs and settings are those of another workspace now; wait for them to settle before looking.
  const offCtx = mini.on?.("context", () => { round++; arm(); }) ?? (() => {});
  arm();
  return () => {
    live = false;
    round++;
    if (first) clearTimeout(first);
    if (check) clearInterval(check);
    stopWatching();
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisible);
    offCtx();
  };
}
