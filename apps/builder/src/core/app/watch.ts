// Data from other apps that stays up to date: `const stop = mini.watch("<action id>", input, (answer, problem) => …)`
// (docs/design/builder-cross-app-data.md, "Staying up to date"). It reads what `mini.use` reads, over the same route and with the same
// permission (crossApp.ts finds both in the script), and calls back with the first answer and then only when the answer has changed.
//
// Mini's event stream tells an app about its own storage only (CONTRACT § 7, "Visibility"): no event says that another app's data
// changed, and an app may not ask for one. So the page reads again when there is a reason to: it comes to the front, something it
// sent or opened is done, or a while has gone by on screen. Never while it is hidden, and in the preview only once.
// Website data (`mini.web`, webData.ts) is kept up to date by the same timers. Mini would tell a page about it (`app.event`), but over
// an event stream that most made apps do not open; reading what Mini already holds is cheap and asks nothing of the website.
// Pure: no DOM at module level, no Preact. `bootWatch` is serialised with `toString()`, so it references nothing outside its body.

import type { WebReader } from "./webData";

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
  /** Newer rows of a website are on their way: looked for this soon, then at twice the time each (ms). */
  soonMs: 5_000,
} as const;

/**
 * The source the generated page runs after the runtime, only for an app whose script uses `mini.watch`, or website data: `web` is then
 * the expression that makes its reader (webData.ts), and the page gets `mini.web` and `mini.webRead`.
 */
export function watchBootSource(web?: string): string {
  return `\n(${bootWatch.toString()})(window,${JSON.stringify(WATCH_LIMITS)}${web ? `,${web}` : ""});`;
}

interface WatchHost {
  cap(capability: string, op: string, args: Record<string, unknown>): Promise<unknown>;
  page?(fn: (what: "leaving" | "back") => void): void;
  /** Only the preview's own host has it (runtime.ts `memory`). */
  dump?: unknown;
  [way: string]: unknown;
}

type WatchPlug = (host: unknown, local: unknown, fail: (err: unknown) => void, mini: () => Record<string, unknown>) => Record<string, unknown>;

/**
 * Adds `mini.watch(action, input, fn)` through the runtime's `__mb.plug`, and with `web` also `mini.web(id, input, fn)`, which is kept
 * up to date the same way. It never throws: what is wrong comes to `fn` in words.
 */
function bootWatch(win: Window & { __mb?: unknown }, cfg: typeof WATCH_LIMITS, web?: WebReader) {
  const mb = win.__mb as { plug?: (plug: WatchPlug) => void } | undefined;
  if (!mb || typeof mb.plug !== "function") return;
  const doc = win.document;

  interface Watching {
    name: string;
    read: () => Promise<unknown>;
    fn: (answer: unknown, problem: string) => void;
    /** The last answer as text; undefined before the first one. */
    text: string | undefined;
    /** The part of it whose change is news. */
    news: string | undefined;
    /** Newer rows were on their way at the last read. */
    coming: boolean;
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
      let answer: unknown = null, problem = "", no = false;
      try {
        answer = (await w.read()) ?? null;
      } catch (e) {
        problem = (e instanceof Error && e.message) || "This could not be read. Try again later.";
        const why = e as { status?: unknown; code?: unknown } | null;
        no = w.name === "web" && (why?.status === 403 || why?.code === "request_expired");
      }
      w.reading = false;
      if (w.over) return;
      const text = JSON.stringify(answer);
      let part = text, slowest: number = cfg.slowestMs, coming = false;
      if (w.name === "web" && answer && typeof answer === "object") {
        // When the site was asked last is not news; that the rows changed, or that they are old and why, is.
        const a = answer as { fields?: unknown; rows?: unknown; every?: unknown; renewing?: unknown; stale?: { says?: unknown } };
        part = JSON.stringify([a.fields, a.rows, a.stale?.says]);
        coming = a.renewing === true;
        // Rows that count as old after a minute are looked at every minute.
        slowest = Math.min(Math.max(Number(a.every) * 60_000 || 0, cfg.everyMs), cfg.slowestMs);
      }
      const news = problem ? problem !== w.problem : part !== w.news || w.problem !== "";
      if (!problem) {
        w.text = text;
        w.news = part;
      }
      w.problem = problem;
      if (coming) w.wait = w.coming ? Math.min(w.wait * 2, slowest) : cfg.soonMs;
      else w.wait = news && !problem ? cfg.everyMs : Math.min(Math.max(w.wait, cfg.everyMs / 2) * 2, slowest);
      w.coming = coming;
      // The person said no, or did not answer: reading again would only ask them again. It begins anew when the app is opened again.
      if (no) {
        w.over = true;
        all.delete(w);
      }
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

    /** `mini.watch` and `mini.web`: the same call, over another way to read. At most `max` of each. */
    const keeper = (name: string, reader: (what: string, input: unknown) => Promise<unknown>) => (what: unknown, input: unknown, fn: unknown): (() => void) => {
      const call = typeof input === "function" && fn === undefined ? input : fn;
      if (typeof call !== "function") {
        fail(new Error(`mini.${name} needs a function that shows the answer: mini.${name}("<${name === "web" ? "id" : "action id"}>", {}, function (answer, problem) { ... }).`));
        return () => {};
      }
      const sent = typeof input === "function" ? {} : (input ?? {});
      const w: Watching = {
        name, read: () => reader(String(what), sent), fn: call as Watching["fn"],
        text: undefined, news: undefined, coming: false, problem: "", wait: cfg.everyMs, readAt: 0, reading: false, again: false, over: false, timer: undefined, due: 0,
      };
      if (Array.from(all).filter((x) => x.name === name).length >= cfg.max) {
        fail(new Error(`mini.${name} keeps at most ${cfg.max} reads up to date in one app. Call it once for each when the app opens, not at every redraw, or stop one first.`));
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
    };
    return {
      watch: keeper("watch", async (action, input) => {
        // Through `mini.use`, so that what the person chose this app reads (sources.ts) holds here as well.
        const { use } = mini() as { use?: (action: string, input: unknown) => Promise<unknown> };
        if (!use) throw new Error("This app may not use that.");
        return use(action, input);
      }),
      // What Mini has is shown at once, however old; newer rows come with a later read.
      ...(web ? { web: keeper("web", (id, input) => web(host, id, input, true)), webRead: (id: unknown, input: unknown) => web(host, id, input) } : {}),
    };
  });
}
