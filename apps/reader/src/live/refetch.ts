// Live reviews: when to ask the Portal for the review again. A teammate's window says "something was written"; this turns
// any number of such words into few reads. Words that come together are one read, reads keep a distance, a window nobody
// sees asks nothing until it is looked at again, and words that keep bringing nothing are listened to less and less, so a
// broken or hostile client cannot make every reader's window hammer the Portal. Pure: the clock and the read are given.

export const SETTLE_MS = 400;
/** Added at random, so ten readers told at once do not all ask in the same instant. */
export const SPREAD_MS = 600;
export const GAP_MS = 4_000;
export const MAX_GAP_MS = 60_000;
/** How soon to look again when the panel was in the middle of something that a fresh review would disturb. */
export const HOLD_MS = 1_000;

/** `new`: something had changed. `same`: nothing had. `held`: not a good moment. `failed`: no answer. `over`: stop asking. */
export type ReadResult = "new" | "same" | "held" | "failed" | "over";

export interface RefetchDeps {
  read(): Promise<ReadResult>;
  hidden(): boolean;
  now?(): number;
  random?(): number;
}

/** `told`: a teammate's window said so. `back`: this window came back, from being hidden or from having no connection. */
export type Why = "told" | "back";
export interface Refetcher { ask(why: Why): void; visibility(): void; stop(): void }

/** Reads that fail in a row before Reader waits to be asked again. */
export const MAX_FAILS = 5;

export function makeRefetcher(d: RefetchDeps): Refetcher {
  const now = d.now ?? Date.now, random = d.random ?? Math.random;
  let due = false, told = false, fails = 0, running = false, stopped = false, gap = GAP_MS, last = Number.NEGATIVE_INFINITY;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const plan = (wait: number) => {
    if (stopped || running || !due || timer !== undefined || d.hidden()) return;
    timer = setTimeout(() => { timer = undefined; void go(); }, wait);
  };
  const next = () => plan(Math.max(SETTLE_MS + random() * SPREAD_MS, last + gap - now()));
  const go = async () => {
    if (stopped || d.hidden()) return;
    const wasTold = told;
    due = told = false;
    running = true;
    const started = now();
    const result = await d.read().catch((): ReadResult => "failed");
    running = false;
    if (stopped) return;
    if (result === "over") { stopped = true; return; }
    if (result === "held") { due = true; told ||= wasTold; plan(HOLD_MS); return; }
    last = started;
    if (result === "new") gap = GAP_MS;
    else if (wasTold || result === "failed") gap = Math.min(MAX_GAP_MS, gap * 2);
    fails = result === "failed" ? fails + 1 : 0;
    if (fails && fails < MAX_FAILS) { due = true; told ||= wasTold; }
    next();
  };
  return {
    ask(why) { due = true; told ||= why === "told"; next(); },
    visibility() {
      if (d.hidden()) { clearTimeout(timer); timer = undefined; } else next();
    },
    stop() { stopped = true; clearTimeout(timer); timer = undefined; },
  };
}
