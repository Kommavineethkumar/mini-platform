// Scheduled jobs of a generated html app (docs/design/builder-app-jobs.md): work it does by itself at set times, also while
// it is closed. The app writes each job as one block of plain JavaScript in its page:
//
//   <script type="text/mini-job" id="daily-summary" data-title="Write the daily summary" data-daily="08:30">
//     const notes = JSON.parse(localStorage.getItem("app:notes") || "[]");
//     ...
//     localStorage.setItem("app:summaries", JSON.stringify(list));
//     return "Summed up 3 notes";
//   </script>
//
// A browser never runs a block of that type. Builder puts the same text in two places:
//   * the package's worker.js, as one worker action per job, with a `background` trigger at the times its attributes name
//     (the host's own background work: off until the person turns it on, paused after failures, listed in Settings);
//   * the page, as a function behind `mini.runJob(id)`, so the person can press a button to run it now, and see it work in
//     Builder's preview. An open app also does a job that is due and that Mini has not done.
// Both run it through `jobKit`, over the same `localStorage` and `mini` calls the page has, in strict mode and without a
// document, so what works in one works in the other. What a job may use is read from its code like the rest of the app's.
//
// `jobKit`, `jobWorkerTable` and `bootJobs` are serialised with `toString()`: none may reference anything outside its body.
// Pure: no DOM at module level, no Preact.
import { ownDate, ownDays } from "./days";
import { attrsOf } from "./look";
import type { PageSaving } from "./runtime";
import { type AppRecord, type kvRecordStore, numberKeeper, NUMBERS_KEY, recordStoreSource, RECORD_LIMITS, RECORD_PREFIX, type recordTools, recordToolsSource, TABLE_USE, type TableSpec, tablesOf } from "./records";
import { workWords } from "./workWords";

/** The `type` of a job's script block. */
export const JOB_TYPE = "text/mini-job";
/** kv prefix of what is known about each job's runs. Outside `ls:`, so the app's localStorage never sees it. */
export const JOB_PREFIX = "mb:job:";
/** kv prefix of the jobs the person switched off inside the app. */
export const JOB_OFF_PREFIX = "mb:joboff:";
/** kv prefix of the daily times the person moved in the panel, as `{ at, was }` (the host keeps the same, bgwork.rs `Moved`). */
export const JOB_AT_PREFIX = "mb:jobat:";

export const JOB_LIMITS = {
  /** Jobs one app may have. */
  max: 4,
  title: 60,
  /** Shortest time between two runs of an `every` job, in minutes; longer for one that asks the AI model. */
  everyMin: 15,
  everyMinAi: 60,
  everyMax: 7 * 24 * 60,
  /** Runs kept for the person to look back on. */
  runs: 7,
  /** Notifications one run may show. */
  notes: 5,
  /** Characters of what a run said. */
  text: 160,
  /** Longest a run may take: with the internet, the AI model or another app, and without. */
  slowMs: 180_000,
  quickMs: 30_000,
  cpuMs: 2_000,
  memoryMb: 32,
  /** For an app whose jobs read its tables, each of which may hold `RECORD_LIMITS.rows`: what every other call to a worker has. */
  tablesMb: 64,
  /** How often an open app looks whether a job ran meanwhile (ms). */
  pollMs: 20_000,
  /** An open app does a job itself once it is this late: Mini has not, because background work is off. */
  lateMs: 2 * 60_000,
} as const;

/**
 * When a job runs: at a time of day (`days` 0 = Sunday, absent: every day; or once a month, on `date` 1 to 28 or the last day),
 * or every so many minutes, which may keep to some hours (`between`: from the first, up to and not after the second) and `days`.
 */
export interface JobWhen {
  daily?: string;
  days?: number[];
  date?: number | "last";
  every?: number;
  between?: [number, number];
}

export interface AppJob {
  id: string;
  title: string;
  when: JobWhen;
  /** The job's script, as written. */
  body: string;
  /** Offset of the block, and of the first character of `body`, in the html it was read from. */
  at: number;
  bodyAt: number;
}

export interface JobProblem {
  /** Offset in the html. */
  at: number;
  message: string;
}

// ---- reading the page ---------------------------------------------------------------------------------------------

const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const ID_RE = /^[a-z][a-z0-9-]{0,23}$/;
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

export const isJobType = (type: string): boolean => type.trim().toLowerCase() === JOB_TYPE;
/** The `type` of a tool's script block (tools.ts): code the app offers Mini's Agent and other apps. */
export const TOOL_TYPE = "text/mini-tool";
/** A block of the app's own code that runs without a page: a job or a tool. The readers of what an app uses take both. */
export const isPagelessType = (type: string): boolean => isJobType(type) || type.trim().toLowerCase() === TOOL_TYPE;

/** `mon wed`, `weekdays` or `weekend` as day numbers; null when a word is not a day. */
function readDays(text: string): number[] | null {
  const out = new Set<number>();
  for (const word of text.toLowerCase().split(/[\s,]+/).filter(Boolean)) {
    if (word === "weekdays") for (const d of [1, 2, 3, 4, 5]) out.add(d);
    else if (word === "weekend" || word === "weekends") for (const d of [0, 6]) out.add(d);
    else if (word === "daily" || word === "everyday") for (const d of [0, 1, 2, 3, 4, 5, 6]) out.add(d);
    else {
      const d = DAYS.indexOf(word.slice(0, 3));
      if (d < 0) return null;
      out.add(d);
    }
  }
  return [...out].sort((a, b) => a - b);
}

/** `9-18` or `09:00-18:00` as two whole hours; null for anything else. */
function readBetween(text: string): [number, number] | null {
  const m = /^(\d{1,2})(?::00)?\s*(?:-|to|\s)\s*(\d{1,2})(?::00)?$/i.exec(text.trim());
  const [from, to] = [Number(m?.[1]), Number(m?.[2])];
  return m && from < to && to <= 24 ? [from, to] : null;
}

/** `30m`, `2h`, `1d` in minutes; null for anything else. */
function readEvery(text: string): number | null {
  const m = /^(\d{1,5})\s*(m|min|mins|minutes?|h|hours?|d|days?)$/i.exec(text.trim());
  if (!m) return null;
  const n = Number(m[1]);
  const unit = (m[2] ?? "").toLowerCase()[0];
  return unit === "h" ? n * 60 : unit === "d" ? n * 24 * 60 : n;
}

/** What a job's code cannot use, because no page is there when it runs. */
export const NOT_THERE: ReadonlyArray<readonly [RegExp, string]> = [
  [/(?<![\w$.])(?:document|window|self|globalThis|navigator|parent|top)\s*[.[]/, "the page (document, window)"],
  [/(?<![\w$.])(?:sessionStorage|indexedDB)(?![\w$])/, "any storage but localStorage"],
  [/(?<![\w$.])(?:setInterval|requestAnimationFrame|alert|confirm|prompt)\s*\(/, "setInterval or a dialog"],
  [/(?<![\w$.])mini\s*\.\s*(?:inbox|open|send|show|watch|change|onOpen|people|comments|links|runJob|onJobRun|tool|fs|net|model|activity)(?![\w$])/, "any mini call but mini.table, mini.fetch, mini.ask, mini.use and mini.notify"],
  [/(?<![\w$.])mini\s*\.\s*web(?![\w$])/, 'mini.web, which keeps a page up to date (read it once with await mini.webRead("<id>", {}))'],
  [/(?<![\w$.])(?:new\s+)?Intl\s*\.\s*(?:RelativeTimeFormat|ListFormat|PluralRules|Segmenter|DisplayNames)|\b(?:dateStyle|timeStyle)\s*:/, 'dateStyle, timeStyle or Intl.RelativeTimeFormat (name the parts instead, like { weekday: "long", month: "short", day: "numeric" })'],
  // What the worker's own `Intl` (crates/mini-runtime/src/intl.js) refuses. The preview's browser has all of it, so only this says so.
  [/\b(?:notation|compactDisplay|signDisplay|currencySign|unitDisplay|trailingZeroDisplay|(?:minimum|maximum)SignificantDigits|fractionalSecondDigits|dayPeriod)\s*:/, "an Intl option Mini has only in the page: notation, signDisplay, unitDisplay or significant digits (leave it out; style, currency and fraction digits work)"],
  [/(?<![\w$.])(?:import|export)(?=[\s({*])/, "import or export"],
];

/** A `currencyDisplay` the worker's `Intl` refuses: any but the three it writes. Read in the code as written, where the word is still there. */
const CURRENCY_WORDS = /\bcurrencyDisplay\s*:(?!\s*["'`](?:symbol|narrowSymbol|code)["'`])/;

/** What `body` uses that is not there when it runs, each once: where, and what to say. `code` is its [`codeOnly`], as long as it. */
export function notThere(body: string, code: string): { at: number; what: string }[] {
  const found = NOT_THERE.flatMap(([re, what]) => {
    const hit = re.exec(code);
    return hit ? [{ at: hit.index, what }] : [];
  });
  const words = CURRENCY_WORDS.exec(body);
  if (words && code.startsWith("currencyDisplay", words.index)) found.push({ at: words.index, what: 'a currencyDisplay Mini has only in the page (use "narrowSymbol", or leave it out)' });
  return found;
}

/** The script with its comments and string text blanked, so a word in a sentence is not taken for code. */
export function codeOnly(script: string): string {
  return script.replace(/\/\*[\s\S]*?\*\/|(?<![:\\])\/\/[^\n]*|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, (m) => (m.startsWith("/") ? m.replace(/[^\n]/g, " ") : `${m[0]}${m.slice(1, -1).replace(/[^\n]/g, " ")}${m[0]}`));
}

/** The jobs an app's page declares, and what is wrong with the ones that cannot run (each written for the model). */
export function readJobs(html: string): { jobs: AppJob[]; problems: JobProblem[] } {
  const jobs: AppJob[] = [];
  const problems: JobProblem[] = [];
  for (const m of html.matchAll(SCRIPT_RE)) {
    const attrs = attrsOf(m[1] ?? "");
    if (!isJobType(attrs.get("type") ?? "")) continue;
    const at = m.index ?? 0;
    const bodyAt = at + m[0].indexOf(">") + 1;
    const body = m[2] ?? "";
    const id = (attrs.get("id") ?? "").trim();
    const bad = (message: string, where = at) => {
      problems.push({ at: where, message: `The job ${id ? `"${id}"` : "block"} ${message}` });
    };
    const before = problems.length;
    if (!ID_RE.test(id)) bad('needs an id of lowercase letters, digits and dashes (at most 24), like id="daily-summary".');
    else if (jobs.some((j) => j.id === id)) bad("has the same id as another job. Give each its own.");
    const title = Array.from((attrs.get("data-title") ?? "").replace(/\s+/g, " ").trim()).slice(0, JOB_LIMITS.title).join("");
    if (!title) bad('needs data-title, what it does in a few plain words, like data-title="Write the daily summary".');
    const daily = attrs.get("data-daily")?.trim();
    const every = attrs.get("data-every")?.trim();
    const daysText = attrs.get("data-days")?.trim();
    const dateText = attrs.get("data-date")?.trim().toLowerCase();
    const when: JobWhen = {};
    if ((daily === undefined) === (every === undefined)) bad('needs exactly one of data-daily="08:30" (add data-days="mon tue" for some days only, or data-date="1" for once a month) or data-every="2h" (add data-between="9-18" and data-days="weekdays" to keep to some hours or days).');
    else if (daily !== undefined) {
      const t = /^(\d{1,2}):(\d{2})$/.exec(daily);
      if (!t || Number(t[1]) > 23 || Number(t[2]) > 59) bad('has a data-daily that is not a time like "08:30" (24-hour).');
      else when.daily = `${(t[1] ?? "").padStart(2, "0")}:${t[2]}`;
      const days = daysText ? readDays(daysText) : [];
      if (!days) bad('has data-days that are not days, like "mon wed fri", "weekdays" or "weekend".');
      else if (days.length > 0 && days.length < 7) when.days = days;
      if (dateText) {
        if (dateText !== "last" && !/^(?:[1-9]|1\d|2[0-8])$/.test(dateText)) bad('has a data-date that is not a day every month has: "1" to "28", or "last" for the last day of the month.');
        else if (when.days) bad("has both data-days and data-date. Use one: some days of the week, or one day of the month.");
        else when.date = dateText === "last" ? "last" : Number(dateText);
      }
    } else {
      const minutes = readEvery(every ?? "");
      const least = /(?<![\w$.])mini\s*\.\s*ask(?![\w$])/.test(body) ? JOB_LIMITS.everyMinAi : JOB_LIMITS.everyMin;
      if (minutes === null || minutes < least || minutes > JOB_LIMITS.everyMax) bad(`has a data-every that is not a time from "${least}m" to "7d".`);
      else when.every = minutes;
      const hours = attrs.get("data-between")?.trim();
      if (hours || daysText) {
        const between = hours ? readBetween(hours) : ([0, 24] as [number, number]);
        const days = daysText ? readDays(daysText) : [];
        // The host's timer line can say these steps only (`hoursCron`).
        const step = minutes === null || (minutes < 60 ? 60 % minutes === 0 : minutes % 60 === 0 && minutes <= 12 * 60);
        if (!between) bad('has a data-between that is not two whole hours, like data-between="9-18".');
        else if (!days) bad('has data-days that are not days, like "mon wed fri", "weekdays" or "weekend".');
        else if (!step) bad('keeps to some hours or days, so its data-every must be "15m", "20m", "30m" or whole hours up to "12h".');
        else {
          when.between = between;
          if (days.length > 0 && days.length < 7) when.days = days;
        }
      }
    }
    const code = codeOnly(body);
    if (!code.trim()) bad("has no code.");
    for (const { at: where, what } of notThere(body, code)) {
      bad(`uses ${what}. A job runs with no page: it reads and saves with localStorage and mini.table, may call mini.fetch, mini.ask, mini.use and mini.notify, and returns one short sentence.`, bodyAt + where);
    }
    if (problems.length === before) jobs.push({ id, title, when, body, at, bodyAt });
  }
  if (jobs.length > JOB_LIMITS.max) {
    for (const extra of jobs.splice(JOB_LIMITS.max)) problems.push({ at: extra.at, message: `The app has more than ${JOB_LIMITS.max} jobs. Do related work in one.` });
  }
  return { jobs, problems };
}

/** The jobs that can run. */
export const jobsOf = (html: string): AppJob[] => readJobs(html).jobs;

/** Every job's and tool's script, for the readers that work out what an app uses. A block that cannot run counts too. */
export function pagelessScripts(html: string): { body: string; at: number }[] {
  const out: { body: string; at: number }[] = [];
  for (const m of html.matchAll(SCRIPT_RE)) {
    if (isPagelessType(attrsOf(m[1] ?? "").get("type") ?? "")) out.push({ body: m[2] ?? "", at: (m.index ?? 0) + m[0].indexOf(">") + 1 });
  }
  return out;
}

// ---- words --------------------------------------------------------------------------------------------------------

/** "Every day at 08:30", "Monday and Friday at 18:00", "Every 2 hours". Serialised into the page too. */
export function jobWords(when: JobWhen): string {
  const names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const days = when.days ?? [];
  const list = days.map((d) => names[d] ?? "");
  const which = days.length === 0 || days.length === 7 ? "Every day" : days.join("") === "12345" ? "Every weekday" : days.join("") === "06" ? "Every weekend day" : list.length === 1 ? `Every ${list[0]}` : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
  if (when.every) {
    const n = when.every;
    if (when.between) {
      const [from, to] = when.between;
      const hour = (h: number) => `${String(h % 24).padStart(2, "0")}:00`;
      return `${which}, every ${n % 60 === 0 ? (n === 60 ? "hour" : `${n / 60} hours`) : `${n} minutes`}${from === 0 && to === 24 ? "" : ` from ${hour(from)} to ${hour(to)}`}`;
    }
    if (n % 1440 === 0) return n === 1440 ? "Every day" : `Every ${n / 1440} days`;
    if (n % 60 === 0) return n === 60 ? "Every hour" : `Every ${n / 60} hours`;
    return `Every ${n} minutes`;
  }
  if (when.date) {
    const n = when.date;
    const end = n === 1 || n === 21 ? "st" : n === 2 || n === 22 ? "nd" : n === 3 || n === 23 ? "rd" : "th";
    return `Every month on the ${n === "last" ? "last day" : `${n}${end}`} at ${when.daily ?? ""}`;
  }
  return `${which} at ${when.daily ?? ""}`;
}

/** What Builder says about each job before the app is added. */
export function jobNotes(html: string): string[] {
  const jobs = jobsOf(html);
  if (jobs.length === 0) return [];
  const list = jobs.map((j) => `${j.title} (${jobWords(j.when).toLowerCase()})`).join("; ");
  return [`It works by itself, also while it is closed: ${list}. That starts once you turn on its background work, which Mini offers right after the app is added.`];
}

// ---- the manifest --------------------------------------------------------------------------------------------------

export const jobActionId = (ns: string, id: string): string => `${ns}.job-${id}.v1`;

const uses = (body: string, call: string) => new RegExp(`(?<![\\w$.])mini\\s*\\.\\s*${call}(?![\\w$])`).test(body);
const isSlow = (body: string) => uses(body, "fetch") || uses(body, "ask") || uses(body, "use") || uses(body, "webRead") || uses(body, "webCall");
/** `mini.fetch` with a method of its own may change something on a website. */
const sends = (body: string) => uses(body, "fetch") && /\bmethod\s*:/.test(body);

/** A cron line cannot say "the last day": such a job is woken on the 28th to the 31st and does nothing on the days that are not it. */
function monthlyCron(when: JobWhen): string {
  const [h, m] = (when.daily ?? "0:0").split(":").map(Number);
  return `${m} ${h} ${when.date === "last" ? "28-31" : when.date} * *`;
}

/** Every so often within some hours: `*\/15 9-17 * * 1-5` or `0 9-18/2 * * *`. The last hour is itself a time only for whole hours. */
function hoursCron(when: JobWhen): string {
  const [from, to] = when.between ?? [0, 24];
  const n = when.every ?? 60;
  const last = n < 60 || to === 24 ? to - 1 : to;
  return `${n < 60 ? `*/${n}` : "0"} ${from}-${last}${n > 60 ? `/${n / 60}` : ""} * * ${when.days?.join(",") ?? "*"}`;
}

export interface JobManifest {
  actions: Record<string, unknown>[];
  triggers: Record<string, unknown>[];
  budget: { timeMs: number; cpuMs: number; memoryMb: number };
  /** Capabilities the jobs' own code uses, among the app's. */
  capabilities: string[];
}

/** The jobs as worker actions and background triggers (ActionDef, BackgroundTrigger), or null when the app has none. */
export function jobManifest(ns: string, name: string, html: string, caps: readonly string[]): JobManifest | null {
  const jobs = jobsOf(html);
  if (jobs.length === 0) return null;
  const wanted = new Set(["storage.kv"]);
  for (const j of jobs) {
    if (uses(j.body, "use")) wanted.add("actions.invoke");
    if (uses(j.body, "webRead")) wanted.add("web.data");
    if (uses(j.body, "webCall")) wanted.add("web.api");
    if (uses(j.body, "notify")) wanted.add("notify");
    if (uses(j.body, "fetch")) wanted.add("net.fetch");
    if (uses(j.body, "ask")) wanted.add("model");
  }
  const timeOf = (j: AppJob) => (isSlow(j.body) ? JOB_LIMITS.slowMs : JOB_LIMITS.quickMs);
  return {
    actions: jobs.map((j) => ({
      id: jobActionId(ns, j.id),
      title: j.title,
      description: `${name} does this by itself: ${jobWords(j.when).toLowerCase()}. Call it to do it now.`,
      input: {
        type: "object",
        properties: { why: { type: "string", enum: ["time", "start"], description: "Set by Mini's own timer. Leave it out." } },
        additionalProperties: false,
      },
      output: { type: "object", properties: { ok: { type: "boolean" }, text: { type: "string" } } },
      sideEffect: sends(j.body) ? "external" : "local",
      handler: "worker",
      timeoutMs: timeOf(j),
    })),
    // One trigger at the job's times, and one when Mini starts, which catches up a run Mini was closed for.
    triggers: jobs.flatMap((j) => {
      const action = jobActionId(ns, j.id);
      const schedule = j.when.between ? { cron: hoursCron(j.when) } : j.when.every ? { every: j.when.every } : j.when.date ? { cron: monthlyCron(j.when) } : { daily: j.when.daily, ...(j.when.days ? { days: j.when.days } : {}) };
      return [
        { id: `job-${j.id}`, on: "schedule", action, schedule, input: { why: "time" } },
        { id: `job-${j.id}-start`, on: "startup", action, input: { why: "start" } },
      ];
    }),
    budget: { timeMs: Math.max(...jobs.map(timeOf)), cpuMs: JOB_LIMITS.cpuMs, memoryMb: jobs.some((j) => TABLE_USE.test(j.body)) ? JOB_LIMITS.tablesMb : JOB_LIMITS.memoryMb },
    // `caps` leaves out `actions.invoke`, `web.data` and `web.api`, which the manifest gains from the ids the code names (crossApp.ts, webData.ts).
    capabilities: ["storage.kv", "notify", "net.fetch", "model", "actions.invoke", "web.data", "web.api"].filter((c) => wanted.has(c) && (c === "actions.invoke" || c === "web.data" || c === "web.api" || caps.includes(c))),
  };
}

// ---- shared by the page and the worker -------------------------------------------------------------------------------

/** One run, as kept for the person. */
export interface JobRun {
  at: number;
  ok: boolean;
  text: string;
  /** The person pressed the button (or an agent asked), rather than the clock. */
  asked?: boolean;
  /** localStorage keys the run changed. */
  keys?: string[];
}

export interface JobState {
  /** When the app was first there to do it: a time before this is not made up. */
  since?: number;
  /** When Mini last woke the job: the background work is, or was, on. */
  woken?: number;
  /** A run began and has not reported back. */
  started?: number;
  runs: JobRun[];
}

type Store = { getItem(key: string): string | null };
/** A job's code: the storage it is given, `mini`, then the names a page has and a job does not. */
export type JobFn = (localStorage: unknown, mini: unknown) => Promise<unknown>;

/** Serialised into both sides. */
export function jobKit(limits: { runs: number; text: number; notes: number }) {
  const clean = (v: unknown): string => {
    if (typeof v !== "string" && typeof v !== "number") return "";
    let out = "";
    for (const ch of String(v)) {
      const c = ch.codePointAt(0) ?? 0;
      out += c < 32 || c === 127 ? " " : ch;
    }
    return Array.from(out.replace(/\s+/g, " ").trim()).slice(0, limits.text).join("");
  };
  const readState = (v: unknown): JobState => {
    const s = v && typeof v === "object" && !Array.isArray(v) ? (v as Partial<JobState>) : {};
    const time = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : undefined);
    const since = time(s.since);
    const woken = time(s.woken);
    const started = time(s.started);
    return {
      ...(since === undefined ? {} : { since }),
      ...(woken === undefined ? {} : { woken }),
      ...(started === undefined ? {} : { started }),
      runs: (Array.isArray(s.runs) ? s.runs : []).filter((r): r is JobRun => !!r && typeof r === "object" && time(r.at) !== undefined).slice(0, limits.runs),
    };
  };
  /** A daily job at the time the person moved it to. `was` is the app's own time then: a version with another one wins. */
  const timed = <W extends { daily?: string }>(when: W, moved: unknown): W => {
    const m = moved && typeof moved === "object" ? (moved as { at?: unknown; was?: unknown }) : {};
    return when.daily && m.was === when.daily && typeof m.at === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(m.at) ? { ...when, daily: m.at } : when;
  };
  /** The last time a daily job was due at or before `now`, on this computer's clock; null for an `every` job. */
  const lastDue = (when: { daily?: string; days?: number[]; date?: number | "last" }, now: number): number | null => {
    if (!when.daily) return null;
    const [h, m] = when.daily.split(":").map(Number);
    const d = new Date(now);
    for (let i = 0; i < (when.date ? 63 : 8); i++) {
      const at = new Date(d.getFullYear(), d.getMonth(), d.getDate() - i, h, m);
      const rightDate = !when.date || (when.date === "last" ? new Date(at.getFullYear(), at.getMonth(), at.getDate() + 1).getDate() === 1 : at.getDate() === when.date);
      if (at.getTime() <= now && rightDate && (!when.days || when.days.includes(at.getDay()))) return at.getTime();
    }
    return null;
  };
  /**
   * What the job sees as localStorage: what is saved, with its own writes on top. They are saved together when it has
   * finished, so a job that fails half-way changes nothing.
   */
  const storageOver = (base: Store, names: () => string[]) => {
    const own = new Map<string, string | null>();
    const all = () => Array.from(new Set([...names().filter((k) => own.get(k) !== null), ...Array.from(own.keys()).filter((k) => own.get(k) !== null)]));
    return {
      storage: Object.freeze({
        get length() {
          return all().length;
        },
        key: (i: number) => all()[i] ?? null,
        getItem: (k: unknown) => {
          const key = String(k);
          return own.has(key) ? (own.get(key) ?? null) : base.getItem(key);
        },
        setItem: (k: unknown, v: unknown) => {
          own.set(String(k), String(v));
        },
        removeItem: (k: unknown) => {
          own.set(String(k), null);
        },
        clear: () => {
          for (const k of all()) own.set(k, null);
        },
      }),
      /** What the job really changed. */
      changes: () => Array.from(own).filter(([k, v]) => base.getItem(k) !== v),
    };
  };
  const addRun = (state: JobState, run: JobRun): JobState => ({
    ...(state.since === undefined ? {} : { since: state.since }),
    ...(state.woken === undefined ? {} : { woken: state.woken }),
    runs: [run, ...state.runs].slice(0, limits.runs),
  });
  /** Whether a time has come since the job last ran (or was first there), and that time. */
  const dueSince = (when: { daily?: string; days?: number[]; date?: number | "last"; every?: number; between?: [number, number] }, state: JobState, now: number): number | null => {
    if (state.since === undefined) return null;
    const last = Math.max(state.runs[0]?.at ?? 0, state.started ?? 0, state.since);
    let due = when.every ? last + when.every * 60_000 : lastDue(when, now);
    if (when.between && due !== null) {
      // Outside its hours nothing is late; a day's first run is due when its hours begin.
      const d = new Date(now);
      const hour = (h: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), h).getTime();
      if (now < hour(when.between[0]) || now > hour(when.between[1]) || (when.days && !when.days.includes(d.getDay()))) return null;
      due = Math.max(due, hour(when.between[0]));
    }
    return due !== null && due > last && due <= now ? due : null;
  };
  /** `mini.notify` of a job: kept until the run has saved its work, so "Your summary is ready" is never said of one that was lost. */
  const noteBox = () => {
    const notes: string[] = [];
    return {
      notes,
      notify: async (text: unknown) => {
        const said = clean(text);
        if (said && notes.length < limits.notes) notes.push(said);
      },
    };
  };
  /** Mini does not run the job by itself: it never has, or the open app had to do the last one (turned off or paused since). */
  const asleep = (state: JobState): boolean => state.woken === undefined || (state.runs.find((r) => !r.asked)?.at ?? 0) > state.woken;
  const errorText = (err: unknown): string => clean(err instanceof Error ? err.message : String(err)) || "It did not work.";
  const sharedText = (app: string): string => clean(`Its records are shared with the workspace, so nothing was changed. Open ${app || "the app"} and press Run now.`);
  return { clean, readState, timed, lastDue, dueSince, storageOver, addRun, noteBox, asleep, errorText, sharedText };
}

/**
 * `mini.table(name)` for a job (records.ts has the page's): the same calls over the records as they were when the run began,
 * with the job's own changes on top, saved together when it has finished. Serialised into both sides.
 */
export function jobTables(tables: TableSpec[], tools: ReturnType<typeof recordTools>, saved: Map<string, AppRecord[]>, max: number) {
  const rows = new Map(tables.map((t) => [t.name, new Map((saved.get(t.name) ?? []).map((r) => [r.id, r] as const))] as const));
  /** `from`: the record as it was when the run began; null where the run made it. */
  const changed = new Map<string, { table: string; id: string; record: AppRecord | null; fresh: boolean; from: AppRecord | null }>();
  const began = new Map(Array.from(rows, ([name, own]) => [name, new Map(own)] as const));
  const rowsOf = (name: string) => tools.over(rows.get(name) ?? new Map<string, AppRecord>());
  const held = new Map(tables.map((t) => [t.name, tools.holder(t, () => rows.get(t.name) as Map<string, AppRecord>)] as const));
  /** The time of the last record made, per table, once one is added. */
  const made = new Map<string, number>();
  const note = (t: TableSpec, id: string, record: AppRecord | null, fresh = false) => {
    const key = `${t.name}:${id}`;
    const had = changed.get(key);
    // Added and removed in one run: nothing to save.
    if (had?.fresh && !record) changed.delete(key);
    else changed.set(key, { table: t.name, id, record, fresh: had?.fresh ?? fresh, from: began.get(t.name)?.get(id) ?? null });
  };
  /**
   * What a change comes to over the record as it is by now (null: it is not there). A run may take minutes, and what a person, the Agent
   * or another window did meanwhile stays: the run's own fields go over it, but not over a field that has another value since. Undefined:
   * nothing is saved, for one that was removed, or that the run would remove and somebody went on with.
   */
  const onto = (c: { record: AppRecord | null; from: AppRecord | null }, now: AppRecord | null): AppRecord | null | undefined => {
    const { record, from } = c;
    if (!from) return now ? undefined : record;
    if (!now) return undefined;
    if (!record) return now.updatedAt === from.updatedAt ? null : undefined;
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    const out: Record<string, unknown> = { ...now };
    for (const k of new Set([...Object.keys(from), ...Object.keys(record)])) {
      if (same(record[k], from[k]) || !same(now[k], from[k])) continue;
      if (record[k] === undefined) delete out[k];
      else out[k] = record[k];
    }
    return { ...out, id: now.id, createdAt: now.createdAt, updatedAt: Math.max(Date.now(), now.updatedAt + 1) } as AppRecord;
  };
  const table = (name: unknown) => {
    const t = tables.find((x) => x.name === String(name).toLowerCase());
    const own = t && rows.get(t.name);
    if (!t || !own) throw new Error(`This app has no table called "${String(name)}".`);
    const copy = (r: AppRecord) => tools.copy(r, t);
    const all = () => Array.from(own.values()).filter((r) => !tools.old(r)).sort(tools.order).map(copy);
    return Object.freeze({
      all,
      ...tools.counting(t, all),
      archived: () => Array.from(own.values()).filter((r) => tools.old(r)).map(copy),
      get: (id: unknown) => {
        const r = own.get(String(id));
        return r ? copy(r) : null;
      },
      add: (input: unknown) => {
        if (own.size >= max) throw new Error(`This app can keep ${max} ${t.many}. Remove some first.`);
        const now = Date.now();
        const last = made.get(t.name) ?? Array.from(own.values()).reduce((n, r) => Math.max(n, r.createdAt), 0);
        const r = tools.act(t, null, { ...tools.rules(t, tools.make(tables, t, tools.start(t, input), null, rowsOf, false, held.get(t.name)?.find), null), id: tools.id(), createdAt: Math.max(now, last < now + 60_000 ? last + 1 : now), updatedAt: now } as AppRecord, "", input);
        own.set(r.id, r);
        held.get(t.name)?.note(r);
        made.set(t.name, r.createdAt);
        note(t, r.id, r, true);
        return copy(r);
      },
      update: (id: unknown, patch: unknown) => {
        const from = own.get(String(id));
        if (!from) throw new Error(`This ${t.one} is not there any more.`);
        const to = { ...from, ...tools.rules(t, tools.make(tables, t, patch, from, rowsOf, false, held.get(t.name)?.find), from), updatedAt: Date.now() } as AppRecord;
        const got = tools.roll(t, from, to, (k) => own.get(k));
        if (got.next && own.size >= max) throw new Error(`This app can keep ${max} ${t.many}. Remove some first.`);
        const early = got.drop && !tools.linked(tables, t, got.drop, rowsOf) ? got.drop : undefined;
        const r = got.drop && !early ? (got.stays ?? got.to) : got.to;
        for (const x of got.next ? [r, got.next] : [r]) {
          own.set(x.id, x);
          held.get(t.name)?.note(x);
          note(t, x.id, x, x === got.next);
        }
        if (early) {
          own.delete(early);
          note(t, early, null);
        }
        return copy(r);
      },
      remove: (id: unknown) => {
        const r = own.get(String(id));
        if (!r) return null;
        own.delete(r.id);
        note(t, r.id, null);
        return copy(r);
      },
    });
  };
  return { table, changes: () => Array.from(changed.values()), onto };
}

/** What the page's records do for a job or a tool that runs there (records.ts `bootRecords`): the records as they are kept, and its changes to them. */
export interface PageRecords {
  rows(table: string): AppRecord[];
  save(changes: ReturnType<ReturnType<typeof jobTables>["changes"]>, onto: ReturnType<typeof jobTables>["onto"]): void;
}

/**
 * What a run without a page saves of the app's records: each change over the record as it is by now, and what it made with its number.
 * Serialised into the worker, for jobs and tools.
 */
export function pagelessChanges(tools: ReturnType<typeof recordTools>, numbering: ReturnType<typeof numberKeeper>) {
  return async (ctx: WorkerCtx, cfg: { records: string; tables: TableSpec[] }, tables: ReturnType<typeof jobTables>, rows: Map<string, AppRecord[]>): Promise<{ put: Array<[string, AppRecord]>; gone: string[] }> => {
    const put: Array<[string, AppRecord]> = [], gone: string[] = [];
    const all = tables.changes();
    for (const t of cfg.tables) {
      const own = all.filter((c) => c.table === t.name), at = (id: string) => `${cfg.records}${t.name}:${id}`;
      const made = own.filter((c) => c.record && !c.from).map((c) => c.record as AppRecord);
      const numbers = await numbering(ctx, t, rows.get(t.name) ?? [], made);
      for (let i = 0; i < own.length; i += 500) {
        const part = own.slice(i, i + 500);
        const now = ((await ctx.cap("storage.kv", "getMany", { keys: part.map((c) => at(c.id)) })) as { values?: Record<string, unknown> } | null)?.values ?? {};
        for (const c of part) {
          const r = tables.onto(c, tools.read(t, now[at(c.id)]));
          if (r) put.push([at(c.id), numbers.get(c.id) ?? r]);
          else if (r === null) gone.push(at(c.id));
        }
      }
    }
    return { put, gone };
  };
}

export const KIT_LIMITS = { runs: JOB_LIMITS.runs, text: JOB_LIMITS.text, notes: JOB_LIMITS.notes };

/** A job's script as a function expression, in two parts around the script. Strict in both places, without the names only a page has. */
export function jobFunctionAround(body: string, first = ""): readonly [string, string] {
  const [open, close] = ownDate(body);
  return [`${open}async function(${first}localStorage,mini,document,window,self,parent,top,sessionStorage){"use strict";`, `\n}${close}`];
}
export const jobFunction = (body: string, first = ""): string => jobFunctionAround(body, first).join(ownDays(body));

// ---- the worker -----------------------------------------------------------------------------------------------------

interface JobWorkerConfig {
  name: string;
  ls: string;
  prefix: string;
  offPrefix: string;
  atPrefix: string;
  sites: readonly string[];
  /** The app may show notifications, so it says when a job stops working while nobody has it open. */
  tell: boolean;
  jobs: Array<{ id: string; title: string; action: string; when: JobWhen }>;
  /** The app's tables, when a job uses them. */
  tables: TableSpec[];
  records: string;
  rows: number;
}

/** What `jobTables` needs, passed in only when a job uses the app's tables. */
export interface TableKit {
  tools: ReturnType<typeof recordTools>;
  over: typeof jobTables;
  store: typeof kvRecordStore;
  /** What the worker saves of it. The page has its own way (`PageRecords`). */
  keep?: ReturnType<typeof pagelessChanges>;
}
const tablesFor = (jobs: readonly AppJob[], html: string): TableSpec[] => (jobs.some((j) => TABLE_USE.test(j.body)) ? tablesOf(html) : []);
export const tableKitSource = (tables: readonly TableSpec[], html: string, worker = false): string =>
  tables.length === 0 ? "null" : `((tools)=>({tools,over:(${jobTables.toString()}),store:${recordStoreSource()}${worker ? `,keep:(${pagelessChanges.toString()})(tools,(${numberKeeper.toString()})(tools,${JSON.stringify(`ls:${NUMBERS_KEY}`)}))` : ""}}))(${recordToolsSource(tables, workWords(html))})`;

export interface WorkerCtx {
  cap(capability: string, op: string, args?: Record<string, unknown>): Promise<unknown>;
  invoke(action: string, input?: unknown): Promise<unknown>;
}

/** An expression that gives the jobs' part of the worker's action table, or null when the app has no job. */
export function jobWorkerSource(ns: string, name: string, html: string, ls: string, sites: readonly string[], mini = pagelessMini.toString()): string | null {
  const jobs = jobsOf(html);
  if (jobs.length === 0) return null;
  const tables = tablesFor(jobs, html);
  const config: JobWorkerConfig = { tables, records: RECORD_PREFIX, rows: RECORD_LIMITS.rows, name, ls, prefix: JOB_PREFIX, offPrefix: JOB_OFF_PREFIX, atPrefix: JOB_AT_PREFIX, sites, tell: jobs.some((j) => uses(j.body, "notify")), jobs: jobs.map((j) => ({ id: j.id, title: j.title, action: jobActionId(ns, j.id), when: j.when })) };
  const bodies = jobs.map((j) => `${JSON.stringify(j.id)}:${jobFunction(j.body)}`).join(",\n");
  return `(${jobWorkerTable.toString()})(${JSON.stringify(config).replace(/</g, "\\u003c")},(${jobKit.toString()})(${JSON.stringify(KIT_LIMITS)}),{${bodies}},${tableKitSource(tables, html, true)},(${mini}))`;
}

/**
 * `mini` for code that runs with no page: the calls the page has (reach.ts, crossApp.ts), over the worker's own context. The
 * host checks the manifest's sites, actions and permissions again on every one. `own` is what the caller adds (`table`,
 * `notify`), `later` what it says after a website could not be reached. Serialised into worker.js.
 */
export function pagelessMini(cfg: { name: string; sites: readonly string[] }, ctx: WorkerCtx, own: Record<string, unknown>, later = "") {
  return Object.freeze({
    ...own,
    ask: async (question: unknown, more?: { system?: unknown; maxTokens?: unknown }) => {
      const prompt = typeof question === "string" ? question.trim() : "";
      if (!prompt) throw new Error("mini.ask needs a question in words.");
      const system = typeof more?.system === "string" ? more.system.trim() : "";
      const res = (await ctx.cap("model", "complete", {
        ...(system ? { system: system.slice(0, 4000) } : {}),
        messages: [{ role: "user", content: prompt.slice(0, 12000) }],
        maxTokens: typeof more?.maxTokens === "number" && more.maxTokens >= 1 ? Math.min(Math.floor(more.maxTokens), 1024) : 1024,
        stream: false,
      })) as { text?: unknown } | null;
      const text = typeof res?.text === "string" ? res.text.trim() : "";
      if (!text) throw new Error("The AI model gave no answer.");
      return text;
    },
    fetch: async (address: unknown, init?: { method?: unknown; headers?: unknown; body?: unknown }) => {
      const url = String(address);
      const site = /^https:\/\/([A-Za-z0-9.-]+)(?=[/?#]|$)/.exec(url)?.[1]?.toLowerCase();
      if (!site || !cfg.sites.includes(site)) throw new Error(`This app may not reach ${site ?? "that address"}.`);
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries((init?.headers ?? {}) as Record<string, unknown>).slice(0, 32)) if (typeof v === "string" || typeof v === "number") headers[k] = String(v);
      let body: string | undefined;
      if (init?.body !== undefined && init.body !== null) {
        body = typeof init.body === "string" ? init.body : JSON.stringify(init.body);
        if (typeof init.body !== "string" && !Object.keys(headers).some((k) => k.toLowerCase() === "content-type")) headers["Content-Type"] = "application/json";
      }
      const res = (await ctx.cap("net.fetch", "request", { method: String(init?.method ?? "GET").toUpperCase(), url, headers, ...(body === undefined ? {} : { body }) }).catch((err: unknown) => {
        // A person reads this (on the panel, in Settings, from the Agent), so not the network library's own words.
        throw /could not reach|timed? ?out|connect/i.test(String(err instanceof Error ? err.message : err)) ? new Error(`Could not reach ${site}.${later}`) : err;
      })) as { status?: unknown; headers?: unknown; body?: unknown } | null;
      const status = typeof res?.status === "number" ? res.status : 0;
      const text = typeof res?.body === "string" ? res.body : "";
      const got: Record<string, string> = {};
      for (const [k, v] of Object.entries((res?.headers ?? {}) as Record<string, unknown>)) if (typeof v === "string") got[k.toLowerCase()] = v;
      return Object.freeze({
        ok: status >= 200 && status < 300,
        status,
        url,
        headers: Object.freeze({ get: (name: unknown) => got[String(name).toLowerCase()] ?? null }),
        text: async () => text,
        json: async () => JSON.parse(text) as unknown,
      });
    },
    use: async (action: unknown, input?: unknown) => ctx.invoke(String(action), input ?? {}),
  });
}

/** Serialised into worker.js: runs in QuickJS with no window, where `ctx` is the only way out. */
export function jobWorkerTable(cfg: JobWorkerConfig, kit: ReturnType<typeof jobKit>, bodies: Record<string, JobFn>, records: TableKit | null, miniFor: typeof pagelessMini) {
  const table: Record<string, (input: unknown, ctx: WorkerCtx) => Promise<unknown>> = {};

  for (const job of cfg.jobs) {
    const key = cfg.prefix + job.id;
    table[job.action] = async (input, ctx) => {
      const why = input && typeof input === "object" ? (input as { why?: unknown }).why : undefined;
      // Mini may start a job up to a second before its time: that run is still the one for its time, so it counts from then.
      const clock = Date.now();
      const get = async (k: string) => ((await ctx.cap("storage.kv", "get", { key: k })) as { value?: unknown } | null)?.value;
      const when = job.when.daily && !job.when.date ? kit.timed(job.when, await get(cfg.atPrefix + job.id)) : job.when;
      const now = why === "time" ? Math.max(clock, kit.lastDue(when, clock + 2_000) ?? 0) : clock;
      let state = kit.readState(await get(key));
      const off = (await get(cfg.offPrefix + job.id)) === true;
      if (why) state = { ...state, since: state.since ?? now, woken: now };
      // Mini has just started, or the work was just turned on: run only what was due while Mini was closed.
      const missed = why === "start" ? kit.dueSince(when, state, now) : null;
      if (why === "start" && missed === null) {
        await ctx.cap("storage.kv", "set", { key, value: state });
        return { ok: true, text: "Nothing was missed." };
      }
      if (why === "time" && when.date && new Date(kit.lastDue(when, now) ?? 0).toDateString() !== new Date(now).toDateString()) {
        await ctx.cap("storage.kv", "set", { key, value: state });
        return { ok: true, text: "Not today." };
      }
      if (why && off) return { ok: true, text: "Switched off in the app." };

      await ctx.cap("storage.kv", "set", { key, value: { ...state, started: now } });
      const res = (await ctx.cap("storage.kv", "getPrefix", { prefix: cfg.ls, limit: 2000 })) as { entries?: Array<{ key?: unknown; value?: unknown }> } | null;
      const saved = new Map<string, string>();
      for (const row of res?.entries ?? []) if (typeof row?.key === "string") saved.set(row.key.slice(cfg.ls.length), typeof row.value === "string" ? row.value : JSON.stringify(row.value));
      const over = kit.storageOver({ getItem: (k) => saved.get(k) ?? null }, () => Array.from(saved.keys()));
      const rows = new Map<string, AppRecord[]>();
      let shared: Awaited<ReturnType<ReturnType<typeof kvRecordStore>["shared"]>> = null;
      if (records) {
        const store = records.store(ctx as unknown as Parameters<typeof kvRecordStore>[0], cfg.records);
        shared = await store.shared();
        for (const t of cfg.tables) rows.set(t.name, ((await (shared ? shared(t.name).then((list) => list.map((r) => records.tools.read(t, r))) : store.load(t.name, (r) => records.tools.read(t, r)))) as Array<AppRecord | null>).filter((r): r is AppRecord => r !== null));
      }
      const tables = records?.over(cfg.tables, records.tools, rows, cfg.rows);
      const asked = why ? {} : { asked: true };
      const box = kit.noteBox();
      // "Run now" in Mini's Settings looks like the clock from here: with no time waiting to be done, the run is for now.
      const due = missed ?? (why && when.daily ? kit.dueSince(when, state, now) : null) ?? now;
      let held = false;
      try {
        const text = kit.clean(await (bodies[job.id] as JobFn)(over.storage, miniFor(cfg, ctx, { ...(tables ? { table: tables.table } : {}), notify: box.notify, due: new Date(due) }, " It tries again at its next time.")));
        // Everyone's Mini runs this at its own time: each would add its own copy, and a worker cannot reach the workspace.
        held = Boolean(shared && tables?.changes().length);
        if (held) throw new Error(kit.sharedText(cfg.name));
        const changes = over.changes();
        const sets = changes.filter((c): c is [string, string] => c[1] !== null);
        const gone = changes.filter((c) => c[1] === null).map(([k]) => cfg.ls + k);
        const own = tables && records?.keep ? await records.keep(ctx, cfg, tables, rows) : null;
        const last: Array<[string, unknown]> = own?.put ?? [];
        gone.push(...(own?.gone ?? []));
        // One write takes 500 keys; more records than that go first, a part at a time.
        while (last.length > 400) await ctx.cap("storage.kv", "setMany", { entries: Object.fromEntries(last.splice(0, 400)) });
        const run = { at: now, ok: true, text, ...asked, keys: changes.map(([k]) => k).slice(0, 20) };
        // What it saved and the note that it ran go in one write.
        await ctx.cap("storage.kv", "setMany", { entries: { ...Object.fromEntries(last), ...Object.fromEntries(sets.map(([k, v]) => [cfg.ls + k, v])), [key]: kit.addRun(state, run) } });
        while (gone.length > 0) await ctx.cap("storage.kv", "deleteMany", { keys: gone.splice(0, 500) });
        // The work is saved: a notification Mini will not show does not undo it.
        for (const said of box.notes) await ctx.cap("notify", "toast", { text: `${cfg.name}: ${said}`, deliver: true }).catch(() => undefined);
        return { ok: true, text };
      } catch (err) {
        const text = kit.errorText(err);
        await ctx.cap("storage.kv", "set", { key, value: kit.addRun(state, { at: now, ok: false, text, ...asked }) });
        // Once for each time it stops working, not at every try until it works again.
        if (cfg.tell && why && state.runs[0]?.ok !== false) await ctx.cap("notify", "toast", { text: `${cfg.name}: "${job.title}" did not work. ${text}`, deliver: true }).catch(() => undefined);
        // Waiting for a person is no fault, and neither is what they chose the app may read (sources.ts, or Mini's own page), nor another
        // app they turned off or removed: five of those in a row would have Mini pause the app's other jobs too.
        const said = err as { chosen?: unknown; detail?: { reason?: unknown } | null } | null;
        const theirs = said?.chosen === true || ["not_let", "said_no", "not_allowed_yet", "app_off", "app_missing"].includes(String(said?.detail?.reason));
        if ((held || theirs) && why) return { ok: false, text };
        throw err instanceof Error ? err : new Error(text);
      }
    };
  }
  return table;
}

// ---- the page --------------------------------------------------------------------------------------------------------

interface JobBootConfig {
  prefix: string;
  offPrefix: string;
  atPrefix: string;
  pollMs: number;
  lateMs: number;
  stuckMs: number;
  jobs: Array<{ id: string; title: string; when: JobWhen; words: string }>;
  tables: TableSpec[];
  rows: number;
}

/** The source the page runs after its runtime (`bootRuntime`) and before the app's script, or "" for an app with no job. */
export function jobBootSource(html: string): string {
  const jobs = jobsOf(html);
  if (jobs.length === 0) return "";
  const tables = tablesFor(jobs, html);
  const config: JobBootConfig = {
    tables,
    rows: RECORD_LIMITS.rows,
    prefix: JOB_PREFIX,
    offPrefix: JOB_OFF_PREFIX,
    atPrefix: JOB_AT_PREFIX,
    pollMs: JOB_LIMITS.pollMs,
    lateMs: JOB_LIMITS.lateMs,
    stuckMs: JOB_LIMITS.slowMs + 30_000,
    jobs: jobs.map((j) => ({ id: j.id, title: j.title, when: j.when, words: jobWords(j.when) })),
  };
  return `\n(${bootJobs.toString()})(window,${JSON.stringify(config).replace(/</g, "\\u003c")},(${jobKit.toString()})(${JSON.stringify(KIT_LIMITS)}),${tableKitSource(tables, html)});`;
}

/**
 * The jobs' own functions, one `<script>` each so that a mistake in one leaves the rest working. They go right after the
 * boot script; `at` says where a body's first line is in the document when `before` is what comes ahead of it.
 */
export function jobPageScripts(html: string, before: string): string {
  let out = "";
  const lines = (text: string) => text.split("\n").length;
  for (const j of jobsOf(html)) {
    const [start, end] = jobFunctionAround(j.body), open = `<script>__mbJob(${JSON.stringify(j.id)},${start}`;
    const map = `{at:${lines(before + out + open)},from:${lines(html.slice(0, j.bodyAt))}}`;
    out += `${open}${ownDays(j.body)}${end},${map})</script>`;
  }
  return out;
}

/**
 * Adds `mini.runJob(id)` and `mini.onJobRun(fn)`, keeps an open app's saved data up to date with what a job saved behind it,
 * and draws the "Runs by itself" panel at the foot of the page: what runs when, how the last run went, Run now and a switch.
 */
function bootJobs(win: Window & { __mb?: unknown; __mbJob?: unknown; __mbRunJobs?: unknown }, cfg: JobBootConfig, kit: ReturnType<typeof jobKit>, records: TableKit | null) {
  type Host = { cap(capability: string, op: string, args: Record<string, unknown>): Promise<unknown>; dump?: unknown; watch?(fn: (keys: string[] | null) => void): void; moveTime?(trigger: string, at: string | null): Promise<unknown> } | null;
  type Local = Store & { length: number; key(i: number): string | null; setItem(k: string, v: string): void; removeItem(k: string): void };
  type Plug = (host: Host, local: Local, fail: (err: unknown) => void, mini: () => Record<string, unknown>) => Record<string, unknown>;
  const mb = win.__mb as { plug?: (plug: Plug) => void; refresh?: (keys: string[]) => Promise<void>; flush?: () => Promise<void>; saving: PageSaving } | undefined;
  if (!mb || typeof mb.plug !== "function") return;
  const doc = win.document;
  const { queue } = mb.saving;
  const bodies = new Map<string, JobFn>();
  Object.defineProperty(win, "__mbJob", { value: (id: string, fn: JobFn) => bodies.set(id, fn) });

  mb.plug((host, local, fail, given) => {
    const preview = typeof host?.dump === "function";
    const states = new Map<string, JobState>();
    const off = new Set<string>();
    const moved = new Map<string, unknown>();
    const whenOf = (job: JobBootConfig["jobs"][number]) => kit.timed(job.when, moved.get(job.id));
    /** Why a new time was not taken, by job. */
    const refused = new Map<string, string>();
    const busy = new Set<string>();
    const listeners: Array<(run: { id: string; ok: boolean; text: string }) => unknown> = [];
    let known: Map<string, number> | null = null;

    const tell = (id: string, run: JobRun) => {
      for (const fn of listeners) {
        try {
          fn({ id, ok: run.ok, text: run.text });
        } catch (err) {
          fail(err);
        }
      }
    };

    /** Reads how every job is doing. A run made while this page was open brings what it saved, then tells the app. */
    const look = async () => {
      if (!host) return;
      try {
        const res = (await host.cap("storage.kv", "getPrefix", { prefix: cfg.prefix.slice(0, -1), limit: 100 })) as { entries?: Array<{ key?: unknown; value?: unknown }> } | null;
        off.clear();
        moved.clear();
        for (const row of res?.entries ?? []) {
          if (typeof row?.key !== "string") continue;
          if (row.key.startsWith(cfg.offPrefix)) {
            if (queue.has(row.key)) continue;
            if (row.value === true) off.add(row.key.slice(cfg.offPrefix.length));
          } else if (row.key.startsWith(cfg.atPrefix)) moved.set(row.key.slice(cfg.atPrefix.length), row.value);
          else if (row.key.startsWith(cfg.prefix)) states.set(row.key.slice(cfg.prefix.length), kit.readState(row.value));
        }
        // Switched off here, and not stored yet.
        for (const [key] of queue.held(cfg.offPrefix)) off.add(key.slice(cfg.offPrefix.length));
      } catch {
        return;
      }
      const seen = new Map(Array.from(states, ([id, s]) => [id, s.runs[0]?.at ?? 0] as const));
      const before = known;
      known = seen;
      if (before) {
        for (const job of cfg.jobs) {
          const run = states.get(job.id)?.runs[0];
          if (!run || busy.has(job.id) || run.at <= (before.get(job.id) ?? 0)) continue;
          if (run.keys?.length) await mb.refresh?.(run.keys);
          tell(job.id, run);
        }
      }
      draw();
      if (!preview) await catchUp();
    };

    /** Does what is due and was not done: the background work is off. */
    const catchUp = async () => {
      const now = Date.now();
      for (const job of cfg.jobs) {
        const state = states.get(job.id) ?? { runs: [] };
        if (state.since === undefined) {
          const next = { ...state, since: now };
          states.set(job.id, next);
          await host?.cap("storage.kv", "setMany", { entries: { [cfg.prefix + job.id]: next } }).catch(() => undefined);
          continue;
        }
        if (off.has(job.id) || busy.has(job.id) || (state.started && now - state.started < cfg.stuckMs)) continue;
        const due = kit.dueSince(whenOf(job), { ...state, started: undefined }, now);
        if (due !== null && now - due > cfg.lateMs && (await mine(job, now))) await runJob(job.id, { due });
      }
    };
    /** Whether this page is the one that makes up a run. The app may be open in another window, and Mini may have begun it: one of them does it. */
    const mine = async (job: JobBootConfig["jobs"][number], now: number): Promise<boolean> => {
      const key = cfg.prefix + job.id;
      try {
        const saved = ((await host?.cap("storage.kv", "get", { key })) as { value?: unknown } | null)?.value ?? null;
        const state = kit.readState(saved);
        if (saved !== null) states.set(job.id, state);
        if ((state.started && now - state.started < cfg.stuckMs) || kit.dueSince(whenOf(job), { ...state, started: undefined }, now) === null) return false;
        const res = (await host?.cap("storage.kv", "compareExchange", { key, expected: saved === null ? { present: false } : { present: true, value: saved }, replacement: { present: true, value: { ...state, started: now } } })) as { swapped?: unknown } | null;
        return res?.swapped !== false;
      } catch {
        // Mini does not answer: it is looked at again in a moment.
        return false;
      }
    };

    const runJob = async (id: unknown, how?: { ask?: (q: unknown) => Promise<string>; due?: number }) => {
      const job = cfg.jobs.find((j) => j.id === String(id));
      const body = job && bodies.get(job.id);
      if (!job || !body) throw new Error(`There is no job called ${String(id)}.`);
      if (busy.has(job.id)) return { ok: false, text: "It is already running." };
      busy.add(job.id);
      draw();
      const now = Date.now();
      const asked = how?.due !== undefined ? {} : { asked: true };
      let run: JobRun;
      const over = kit.storageOver(local, () => Array.from({ length: local.length }, (_, i) => local.key(i) ?? ""));
      const box = kit.noteBox();
      try {
        const mini = given();
        // The records as they are kept, without the examples the page shows until there are real ones.
        const kept = mini.keptRecords as PageRecords;
        const rows = new Map<string, AppRecord[]>();
        if (records) for (const t of cfg.tables) rows.set(t.name, kept.rows(t.name).filter((r) => r.demo !== true));
        const tables = records?.over(cfg.tables, records.tools, rows, cfg.rows);
        const calls = Object.freeze({ ...(tables ? { table: tables.table } : {}), notify: box.notify, due: new Date(how?.due ?? now), fetch: mini.fetch, ask: how?.ask ?? mini.ask, use: mini.use, webRead: mini.webRead, webCall: (mini as { webCall?: unknown }).webCall });
        const text = kit.clean(await body(over.storage, calls));
        // By time, everyone's Mini runs it: each would add its own copy. When a person asks, it is their change.
        if (how?.due !== undefined && records && tables?.changes().length && (await records.store(host as Parameters<typeof kvRecordStore>[0], "").shared())) throw new Error(kit.sharedText(""));
        const changes = over.changes();
        for (const [k, v] of changes) {
          if (v === null) local.removeItem(k);
          else local.setItem(k, v);
        }
        if (tables) kept.save(tables.changes(), tables.onto);
        await mb.flush?.();
        if (queue.state().unsaved > 0) throw new Error("It ran, but what it made isn't saved yet.");
        for (const said of box.notes) await Promise.resolve((mini.notify as ((text: string) => unknown) | undefined)?.(said)).catch(() => undefined);
        run = { at: now, ok: true, text, ...asked, keys: changes.map(([k]) => k).slice(0, 20) };
      } catch (err) {
        run = { at: now, ok: false, text: kit.errorText(err), ...asked };
        // A mistake in the job's code is reported like any error of the app's. Anything else (no answer, not allowed) is a
        // run that did not work, which the panel says.
        if (err instanceof TypeError || err instanceof ReferenceError || err instanceof RangeError || err instanceof SyntaxError) fail(new Error(`The job "${job.id}" stopped: ${run.text}`));
      }
      const state = kit.addRun(states.get(job.id) ?? { runs: [] }, run);
      states.set(job.id, state);
      known?.set(job.id, now);
      try {
        await host?.cap("storage.kv", "setMany", { entries: { [cfg.prefix + job.id]: state } });
      } catch {
        // The run itself is saved; only the note about it is not.
      }
      busy.delete(job.id);
      tell(job.id, run);
      draw();
      return { ok: run.ok, text: run.text };
    };

    // ---- the panel
    const clock = (at: number) => {
      const d = new Date(at);
      const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
      const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
      const ago = Math.round((day(new Date()) - day(d)) / 86_400_000);
      return ago === 0 ? `today at ${time}` : ago === 1 ? `yesterday at ${time}` : `${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })} at ${time}`;
    };
    // "at 08:30" the way this computer writes a time.
    const words = (job: JobBootConfig["jobs"][number]) => job.words.replace(/\d\d:\d\d$/, whenOf(job).daily ?? "$&").replace(/\d\d:\d\d/g, (t) => new Date(2026, 0, 1, Number(t.slice(0, 2)), Number(t.slice(3))).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }));
    const status = (job: JobBootConfig["jobs"][number]): { text: string; bad?: boolean; short?: string } => {
      const s = states.get(job.id) ?? { runs: [] };
      const last = s.runs[0];
      const now = Date.now();
      if (busy.has(job.id)) return { text: "Running now…" };
      if (s.started && s.started > (last?.at ?? 0) && now - s.started > cfg.stuckMs) return { text: `Started ${clock(s.started)} and did not finish.`, bad: true };
      if (last && !last.ok) return { text: `Did not work ${clock(last.at)}: ${last.text}`, bad: true, short: `Did not work ${clock(last.at)}.` };
      return last ? { text: `Ran ${clock(last.at)}${last.text ? `: ${last.text}` : "."}` } : { text: "Has not run yet." };
    };
    /** The person's own time for a daily job: Mini moves its trigger, then the app keeps the same time for what it works out. */
    const move = async (job: JobBootConfig["jobs"][number], at: string) => {
      const own = job.when.daily ?? "";
      if (!/^\d\d:\d\d$/.test(at) || at === whenOf(job).daily) return;
      try {
        await host?.moveTime?.(`job-${job.id}`, at === own ? null : at);
        // From now on: a time that has passed today is not made up.
        const state = { ...(states.get(job.id) ?? { runs: [] }), since: Date.now() };
        const entry = { at, was: own };
        await host?.cap("storage.kv", "setMany", { entries: { [cfg.prefix + job.id]: state, [cfg.atPrefix + job.id]: entry } });
        states.set(job.id, state);
        moved.set(job.id, entry);
        refused.delete(job.id);
      } catch (err) {
        refused.set(job.id, `The time was not changed: ${kit.errorText(err)}`);
      }
      drawn = "";
      draw();
    };
    /** Jobs whose earlier runs are unfolded. */
    const unfolded = new Set<string>();
    let panel: HTMLElement | null = null;
    let drawn = "";
    const make = (tag: string, cls: string, text?: string) => {
      const el = doc.createElement(tag);
      if (cls) el.className = cls;
      if (text !== undefined) el.textContent = text;
      return el;
    };
    function draw() {
      if (!panel) return;
      const open = panel.querySelector("details")?.open ?? false;
      const all = cfg.jobs.map((job) => ({ job, now: status(job) }));
      const bad = all.find((x) => x.now.bad);
      const waiting = !preview && cfg.jobs.some((j) => !off.has(j.id) && kit.asleep(states.get(j.id) ?? { runs: [] }));
      // Drawn again only when something it says changed, so a look every few seconds never takes the focus off a button.
      const sign = JSON.stringify([all.map((x) => [x.now, off.has(x.job.id), busy.has(x.job.id), whenOf(x.job).daily, refused.get(x.job.id)]), waiting]);
      if (sign === drawn) return;
      drawn = sign;
      const box = make("details", "panel") as HTMLDetailsElement;
      box.open = open;
      const head = make("summary", "");
      head.style.cursor = "pointer";
      const lead = bad ?? all[0];
      head.append(make("strong", "", "Runs by itself"), " ");
      if (lead) {
        const line = make("span", "sub", all.length > 1 && !bad ? `${all.length} jobs` : `${lead.job.title}. ${off.has(lead.job.id) ? "Off." : (lead.now.short ?? lead.now.text)}`);
        if (lead.now.bad) line.style.color = "var(--danger)";
        head.append(line);
      }
      box.append(head);
      const list = make("ul", "list");
      list.style.marginTop = "8px";
      for (const { job, now } of all) {
        const row = make("li", "item");
        row.style.flexWrap = "wrap";
        const about = make("div", "grow");
        const state = make("div", "sub", now.text);
        if (now.bad) state.style.color = "var(--danger)";
        about.append(make("div", "", job.title), make("div", "sub", `${words(job)}.${off.has(job.id) ? " Off." : ""}`), state);
        const why = refused.get(job.id);
        if (why) {
          const line = make("div", "sub", why);
          line.style.color = "var(--danger)";
          about.append(line);
        }
        let time: HTMLInputElement | null = null;
        if (job.when.daily && !job.when.date && host?.moveTime) {
          time = make("input", "field") as HTMLInputElement;
          time.type = "time";
          time.value = whenOf(job).daily ?? "";
          time.style.width = "auto";
          time.setAttribute("aria-label", `Time: ${job.title}`);
          // Taken when the person is done with it: a time field says "change" for every part they type.
          const field = time;
          field.addEventListener("blur", () => void move(job, field.value));
          field.addEventListener("keydown", (event) => {
            if (event.key === "Enter") field.blur();
          });
        }
        const go = make("button", "button", "Run now") as HTMLButtonElement;
        go.type = "button";
        go.disabled = busy.has(job.id);
        go.setAttribute("aria-label", `Run now: ${job.title}`);
        go.addEventListener("click", () => void runJob(job.id));
        const label = make("label", "toolbar");
        const box2 = make("input", "") as HTMLInputElement;
        box2.type = "checkbox";
        box2.checked = !off.has(job.id);
        box2.setAttribute("aria-label", `On: ${job.title}`);
        box2.addEventListener("change", () => {
          const key = cfg.offPrefix + job.id;
          if (box2.checked) off.delete(job.id);
          else off.add(job.id);
          if (box2.checked) {
            queue.drop(key);
            // From now on: what its time was while it was off is not made up.
            const state = { ...(states.get(job.id) ?? { runs: [] }), since: Date.now() };
            states.set(job.id, state);
            void host?.cap("storage.kv", "setMany", { entries: { [cfg.prefix + job.id]: state } }).catch(() => undefined);
          } else queue.put(key, true);
          draw();
        });
        label.append(box2, "On");
        const before = (states.get(job.id)?.runs ?? []).slice(1);
        if (before.length > 0) {
          const past = make("details", "sub") as HTMLDetailsElement;
          past.open = unfolded.has(job.id);
          past.addEventListener("toggle", () => {
            if (past.open) unfolded.add(job.id);
            else unfolded.delete(job.id);
          });
          const title = make("summary", "", "Earlier runs");
          title.style.cursor = "pointer";
          past.append(title);
          for (const run of before) {
            const line = make("div", "", `${clock(run.at)}: ${run.ok ? run.text || "Done." : `did not work. ${run.text}`}`);
            if (!run.ok) line.style.color = "var(--danger)";
            past.append(line);
          }
          about.append(past);
        }
        row.append(about, ...(time ? [time] : []), label, go);
        list.append(row);
      }
      box.append(list);
      if (preview || waiting) {
        box.append(make("p", "sub", preview ? "It runs at its times once the app is added to Mini." : "Mini is not running this while the app is closed. Turn on this app's background work, or resume it, in Mini's Settings › Advanced › Background tasks."));
      }
      panel.replaceChildren(box);
    }
    const mount = () => {
      if (panel || !doc.body) return;
      panel = make("section", "page");
      panel.setAttribute("aria-label", "Runs by itself");
      panel.setAttribute("data-mini-jobs", "");
      panel.style.cssText = "width:100%;min-height:0;padding-top:0";
      doc.body.append(panel);
      draw();
      void look();
    };
    if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", mount, { once: true });
    else setTimeout(mount, 0);

    const hidden = () => doc.visibilityState === "hidden" || doc.documentElement.hasAttribute("data-frame-hidden");
    const glance = () => {
      if (!hidden()) void look();
    };
    setInterval(glance, cfg.pollMs);
    // Mini says when this app's storage changes, so a run made behind the open page shows at once.
    host?.watch?.((keys) => {
      if (keys === null || keys.some((k) => k.startsWith(cfg.prefix))) glance();
    });
    doc.addEventListener("visibilitychange", glance);
    win.addEventListener("focus", glance);
    const Observer = (win as unknown as { MutationObserver?: typeof MutationObserver }).MutationObserver;
    if (typeof Observer === "function") new Observer(glance).observe(doc.documentElement, { attributes: true, attributeFilter: ["data-frame-hidden"] });

    // The smoke run (smoke.ts) runs each job once, with an answer in place of the AI model's, so a mistake shows before the app is kept.
    if (preview) {
      Object.defineProperty(win, "__mbRunJobs", {
        value: async () => {
          for (const job of cfg.jobs) if (bodies.has(job.id)) await runJob(job.id, { ask: async () => "A short answer." });
        },
      });
    }

    return {
      runJob: (id: unknown) => runJob(id),
      onJobRun: (fn: unknown) => {
        if (typeof fn === "function") listeners.push(fn as (typeof listeners)[number]);
      },
    };
  });
}
