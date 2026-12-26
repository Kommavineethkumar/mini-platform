// Data from other apps that stays up to date: `const stop = mini.watch("<action id>", input, (answer, problem) => …)`
// (docs/design/builder-cross-app-data.md, "Staying up to date"). It reads what `mini.use` reads, over the same route and with the same
// permission (crossApp.ts finds both in the script), and calls back with the first answer and then only when the answer has changed.
//
// Mini's event stream tells an app about its own storage only (CONTRACT § 7, "Visibility"): no event says that another app's data
// changed, and an app may not ask for one. So the page reads again when there is a reason to: it comes to the front, something it
// sent or opened is done, or a while has gone by on screen. Never while it is hidden, and in the preview only once.
// Pure: no DOM at module level, no Preact. `bootWatch` is serialised with `toString()`, so it references nothing outside its body.

/** `mini.watch` as a call or a test, never `somemini.watch` or `x.mini.watch`. */
export const WATCH_USE = /(?<![\w$.])mini\s*\.\s*watch(?![\w$])/;

/** How the app calls it, for the models. */
export const WATCH_CALL = `mini.watch("<id>", { ...input }, function (answer, problem) { ... }) calls back with the answer, and again when it has changed, so no Refresh button. problem is "" or a sentence to show; answer is then the last one, or null. Call it once per list, at the start (at most 6), never in a redraw, job or tool; it returns a function to stop it.`;
/**
 * The same for whoever writes the code without the list of actions (crossApp.ts `catalogText`): the builder of a new app, whose brief
 * names it, and a change to an app that has it. Nothing otherwise, so most prompts carry none of it.
 */
export const watchText = (said: string | undefined): string => (said !== undefined && WATCH_USE.test(said) ? `STAYING UP TO DATE WITH ANOTHER APP\n- ${WATCH_CALL}` : "");

export const WATCH_LIMITS = {
  /** The most reads one page keeps up to date at a time. */
  max: 6,
  /** How long a page on screen waits before it reads again (ms). Doubled each time nothing changed or the read failed, up to `slowestMs`. */
  everyMs: 60_000,
  slowestMs: 300_000,
  /** Coming to the front reads again at most this often (ms): a press in the page counts as coming to the front, too. */
  gapMs: 5_000,
  /** Several reasons at once (visibility, focus, page shown) are one read (ms). */
  settleMs: 120,
} as const;

/** The source the generated page runs after the runtime, only for an app whose script uses `mini.watch`. */
export function watchBootSource(): string {
  return `\n(${bootWatch.toString()})(window,${JSON.stringify(WATCH_LIMITS)});`;
}

interface WatchHost {
  cap(capability: string, op: string, args: Record<string, unknown>): Promise<unknown>;
  page?(fn: (what: "leaving" | "back") => void): void;
  /** Only the preview's own host has it (runtime.ts `memory`). */
  dump?: unknown;
  [way: string]: unknown;
}

type WatchPlug = (host: unknown, local: unknown, fail: (err: unknown) => void, mini: () => Record<string, unknown>) => Record<string, unknown>;

/** Adds `mini.watch(action, input, fn)` through the runtime's `__mb.plug`. It never throws: what is wrong comes to `fn` in words. */
function bootWatch(win: Window & { __mb?: unknown }, cfg: typeof WATCH_LIMITS) {
  const mb = win.__mb as { plug?: (plug: WatchPlug) => void } | undefined;
  if (!mb || typeof mb.plug !== "function") return;
  const doc = win.document;

  interface Watching {
    action: string;
    input: unknown;
    fn: (answer: unknown, problem: string) => void;
    /** The last answer as text, to compare with; undefined before the first one. */
    text: string | undefined;
    problem: string;
    wait: number;
    readAt: number;
    reading: boolean;
    /** Asked for while a read was under way: that read may be older than the reason, so there is one more. */
    again: boolean;
    over: boolean;
    timer: ReturnType<typeof setTimeout> | undefined;
    /** When `timer` reads again. */
    due: number;
  }

  mb.plug((given, _local, fail, mini) => {
    const host = given as WatchHost | null;
    if (!host) return {};
    const live = typeof host.dump !== "function";
    const all = new Set<Watching>();
    const hidden = () => doc.visibilityState === "hidden" || doc.documentElement.hasAttribute("data-frame-hidden");

    const later = (w: Watching, ms: number) => {
      clearTimeout(w.timer);
      w.timer = live && !w.over && !hidden() ? setTimeout(() => void read(w), ms) : undefined;
      w.due = Date.now() + ms;
    };
    const read = async (w: Watching): Promise<void> => {
      if (w.over) return;
      if (w.reading) {
        w.again = true;
        return;
      }
      clearTimeout(w.timer);
      w.timer = undefined;
      w.reading = true;
      w.again = false;
      w.readAt = Date.now();
      let text: string | undefined, problem = "";
      try {
        // Through `mini.use`, so that what the person chose this app reads (sources.ts) holds here as well.
        const { use } = mini() as { use?: (action: string, input: unknown) => Promise<unknown> };
        if (!use) throw new Error("This app may not use that.");
        text = JSON.stringify((await use(w.action, w.input)) ?? null);
      } catch (e) {
        problem = (e instanceof Error && e.message) || "This could not be read. Try again later.";
      }
      w.reading = false;
      if (w.over) return;
      const news = problem ? problem !== w.problem : text !== w.text || w.problem !== "";
      if (!problem) w.text = text;
      w.problem = problem;
      w.wait = news && !problem ? cfg.everyMs : Math.min(w.wait * 2, cfg.slowestMs);
      if (w.again) {
        w.again = false;
        later(w, cfg.settleMs);
      } else later(w, w.wait);
      if (!news) return;
      try {
        // A copy of its own each time, so what the app does to an answer is not mistaken for news.
        w.fn(w.text === undefined ? null : JSON.parse(w.text), problem);
      } catch (e) {
        fail(e);
      }
    };

    /** There is a reason to look again: `now` when something this app did may have changed it, else at most every `gapMs`. */
    const look = (now: boolean) => {
      for (const w of all) {
        if (hidden()) {
          clearTimeout(w.timer);
          w.timer = undefined;
          continue;
        }
        w.wait = cfg.everyMs;
        if (w.reading) w.again = w.again || now;
        else {
          // One reason after another never puts a read off that was already coming.
          const wait = Math.max(cfg.settleMs, now ? 0 : w.readAt + cfg.gapMs - Date.now());
          if (!w.timer || w.due > Date.now() + wait) later(w, wait);
        }
      }
    };
    if (live) {
      const front = () => look(false);
      win.addEventListener("focus", front);
      win.addEventListener("pageshow", front);
      doc.addEventListener("visibilitychange", front);
      const Observer = (win as unknown as { MutationObserver?: typeof MutationObserver }).MutationObserver;
      if (typeof Observer === "function") new Observer(front).observe(doc.documentElement, { attributes: true, attributeFilter: ["data-frame-hidden"] });
      host.page?.((what) => {
        if (what === "back") front();
      });
      // What the app hands over (sends.ts) or opens (shows.ts) goes through these; when that is done, so may be what it shows.
      for (const way of ["send", "show"]) {
        const real = host[way];
        if (typeof real === "function")
          host[way] = async (...args: unknown[]) => {
            try {
              return await real.apply(host, args);
            } finally {
              look(true);
            }
          };
      }
    }

    return {
      watch: (action: unknown, input: unknown, fn: unknown): (() => void) => {
        const call = typeof input === "function" && fn === undefined ? input : fn;
        if (typeof call !== "function") {
          fail(new Error('mini.watch needs a function that shows the answer: mini.watch("<action id>", {}, function (answer, problem) { ... }).'));
          return () => {};
        }
        const w: Watching = {
          action: String(action), input: typeof input === "function" ? {} : (input ?? {}), fn: call as Watching["fn"],
          text: undefined, problem: "", wait: cfg.everyMs, readAt: 0, reading: false, again: false, over: false, timer: undefined, due: 0,
        };
        if (all.size >= cfg.max) {
          fail(new Error(`mini.watch keeps at most ${cfg.max} reads up to date in one app. Call it once for each when the app opens, not at every redraw, or stop one first.`));
          void Promise.resolve().then(() => w.fn(null, "This app already keeps as many lists up to date as it can.")).catch(fail);
          return () => {};
        }
        all.add(w);
        void read(w);
        return () => {
          w.over = true;
          clearTimeout(w.timer);
          all.delete(w);
        };
      },
    };
  });
}
