// @vitest-environment happy-dom
// Scheduled jobs of a generated html app (core/app/jobs.ts, docs/design/builder-app-jobs.md): how they are read from the
// page, what the manifest gains, and a run in the worker and in the page, over a stub of Mini's storage.
import { Window } from "happy-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { draftOf } from "../src/core/blueprints";
import { checkApp } from "../src/core/app/check";
import { usedActions } from "../src/core/app/crossApp";
import { JOB_AT_PREFIX, JOB_LIMITS, JOB_OFF_PREFIX, JOB_PREFIX, jobKit, jobNotes, jobWords, jobsOf, readJobs } from "../src/core/app/jobs";
import { deriveCaps } from "../src/core/app/permissions";
import { appBootSource } from "../src/core/app/runtime";
import { sanitize } from "../src/core/app/sanitize";
import { smokeDoc } from "../src/core/app/smoke";
import { appWorkerSource, surfaceManifest, surfaceNotes, surfacesOf } from "../src/core/app/surfaces";
import { draftToManifest } from "../src/core/generate";
import { installPackage } from "../src/core/package";
import { buildAppDoc } from "../src/core/preview";
import type { AppDraft, Draft } from "../src/core/types";
import { manifestProblems } from "../src/core/validate";
import { unzipStored } from "../src/core/zip";

// biome-ignore lint/suspicious/noExplicitAny: manifests and stored values are read field by field below
type Json = any;
const ICON = "list";
const SUMMARY = `
const notes = JSON.parse(localStorage.getItem("app:notes") || "[]");
const list = JSON.parse(localStorage.getItem("app:summaries") || "[]");
list.unshift({ day: new Date().toISOString().slice(0, 10), text: notes.length + " notes" });
localStorage.setItem("app:summaries", JSON.stringify(list.slice(0, 30)));
return "Summed up " + notes.length + " notes";
`;
const block = (body = SUMMARY, attrs = 'id="daily-summary" data-title="Write the daily summary" data-daily="08:30"') => `<script type="text/mini-job" ${attrs}>${body}</script>`;
const page = (jobs: string, script = 'document.getElementById("n").textContent = localStorage.getItem("app:notes") || "none";') => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Notes</title></head>
<body><main class="page"><p id="n"></p></main>
${jobs}
<script>
${script}
</script>
</body></html>`;

function draft(html: string): Draft {
  const clean = sanitize(html).html;
  const app: AppDraft = { html: clean, header: { name: "Day notes", description: "Notes.", icon: ICON, permissions: deriveCaps(clean, [], []).caps }, turns: [], head: -1, snapshots: {} };
  return { ...draftOf("focus"), id: "com.acme.daynotes", name: "Day notes", app };
}
const messages = (html: string) => readJobs(html).problems.map((p) => p.message).join("\n");

/** Mini's storage, as the worker's `ctx.cap` and the page's capability route see it. */
function mini(seed: Record<string, unknown> = {}) {
  const kv = new Map<string, unknown>(Object.entries(seed));
  const calls: Array<[string, string, Json]> = [];
  const cap = vi.fn(async (capability: string, op: string, args: Json = {}) => {
    calls.push([capability, op, args]);
    if (capability === "storage.kv") {
      if (op === "get") return { value: kv.has(args.key) ? structuredClone(kv.get(args.key)) : null };
      if (op === "set") kv.set(args.key, structuredClone(args.value));
      if (op === "setMany") for (const [k, v] of Object.entries(args.entries)) kv.set(k, structuredClone(v));
      if (op === "deleteMany") for (const k of args.keys) kv.delete(k);
      if (op === "compareExchange") {
        const swapped = kv.has(args.key) === args.expected.present && (!args.expected.present || JSON.stringify(kv.get(args.key)) === JSON.stringify(args.expected.value));
        if (swapped) kv.set(args.key, structuredClone(args.replacement.value));
        return { swapped };
      }
      if (op === "getPrefix") return { entries: [...kv].filter(([k]) => k.startsWith(args.prefix)).map(([key, value]) => ({ key, value })) };
      if (op === "getMany") return { values: Object.fromEntries(args.keys.map((k: string) => [k, kv.get(k) ?? null])) };
      if (op === "list") return { keys: [...kv.keys()].filter((k) => k.startsWith(args.prefix)) };
      return { ok: true };
    }
    if (capability === "net.fetch") return { status: 200, headers: { "Content-Type": "application/json" }, body: '{"rate":2}' };
    if (capability === "model") return { text: " An answer. " };
    return { ok: true };
  });
  return { kv, calls, cap, invoke: vi.fn(async () => ({ notes: [{ id: "a" }] })) };
}
/** The action table of the package's worker, as the host reads its default export. */
function worker(d: Draft): Record<string, (input: unknown, ctx: unknown) => Promise<Json>> {
  const source = unzipStored(installPackage(d))["worker.js"] ?? "";
  return new Function(`${source.replace(/^export default /m, "return ")}`)();
}
/** The app's one job, as Mini runs it. */
const jobOf = (d: Draft) => {
  const run = worker(d)[RUN];
  if (!run) throw new Error("The worker has no such action.");
  return run;
};
const RUN = "com.acme.daynotes.job-daily-summary.v1";
const at = (h: number, m = 0, day = 24) => new Date(2026, 11, day, h, m).getTime();

afterEach(() => vi.useRealTimers());

describe("reading the jobs of a page", () => {
  it("reads the id, the title, the times and the code", () => {
    const [job] = jobsOf(page(block()));
    expect(job).toMatchObject({ id: "daily-summary", title: "Write the daily summary", when: { daily: "08:30" } });
    expect(job?.body).toBe(SUMMARY);
    expect(jobsOf(page(block("return 1;", 'id="a" data-title="A" data-daily="8:05" data-days="Mon, friday"')))[0]?.when).toEqual({ daily: "08:05", days: [1, 5] });
    expect(jobsOf(page(block("return 1;", 'id="a" data-title="A" data-daily="8:05" data-days="weekdays weekend"')))[0]?.when).toEqual({ daily: "08:05" });
    expect(jobsOf(page(block("return 1;", 'id="a" data-title="A" data-every="2h"')))[0]?.when).toEqual({ every: 120 });
    expect(jobsOf(page(""))).toEqual([]);
  });

  it("says what is wrong in words the model can act on", () => {
    expect(messages(page(block(SUMMARY, 'data-title="A" data-daily="08:30"')))).toContain("needs an id");
    expect(messages(page(block(SUMMARY, 'id="a" data-daily="08:30"')))).toContain("needs data-title");
    expect(messages(page(block(SUMMARY, 'id="a" data-title="A"')))).toContain("exactly one of data-daily");
    expect(messages(page(block(SUMMARY, 'id="a" data-title="A" data-daily="8 am"')))).toContain('not a time like "08:30"');
    expect(messages(page(block(SUMMARY, 'id="a" data-title="A" data-daily="08:30" data-days="soon"')))).toContain("not days");
    expect(messages(page(block(SUMMARY, 'id="a" data-title="A" data-every="5m"')))).toContain('from "15m"');
    expect(messages(page(block('return await mini.ask("x");', 'id="a" data-title="A" data-every="30m"')))).toContain('from "60m"');
    expect(messages(page(block() + block()))).toContain("same id");
    expect(messages(page([1, 2, 3, 4, 5].map((n) => block("return 1;", `id="j${n}" data-title="J" data-every="1h"`)).join("")))).toContain(`more than ${JOB_LIMITS.max}`);
  });

  it("refuses code that needs a page, and not the same words in a sentence", () => {
    for (const code of ['document.title = "x";', "window.x = 1;", 'alert("x");', "setInterval(f, 1);", "await mini.fs.read('a');", 'new Intl.RelativeTimeFormat("en");', 'd.toLocaleString("en", { dateStyle: "medium" });']) {
      expect(messages(page(block(code))), code).toContain('The job "daily-summary" uses');
    }
    const money = (more: string) => messages(page(block(`const f = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", ${more} }); return f.format(1);`)));
    expect(money('notation: "compact"')).toContain("leave it out; style, currency");
    // The worker writes these as the page does (crates/mini-runtime/tests/worker.rs), and not the currency's name.
    for (const word of ["narrowSymbol", "symbol", "code"]) expect(money(`currencyDisplay: "${word}"`), word).toBe("");
    expect(money('currencyDisplay: "name"')).toContain('use "narrowSymbol"');
    expect(money("currencyDisplay: how")).toContain('use "narrowSymbol"');
    expect(messages(page(block('const f = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }); return f.format(1);')))).toBe("");
    expect(messages(page(block('// document.title\nreturn "Read the document. window. alert(now)";')))).toBe("");
  });

  it("is part of the app's checks, with the line", () => {
    const problems = checkApp(sanitize(page(block('\nconst a = 1;\ndocument.title = "x";'))).html, { icon: ICON });
    const found = problems.filter((p) => p.code === "app.job");
    expect(found).toHaveLength(1);
    expect(sanitize(page(block('\nconst a = 1;\ndocument.title = "x";'))).html.split("\n")[(found[0]?.line ?? 0) - 1]).toContain("document.title");
    expect(checkApp(sanitize(page(block('return await fetch("https://a.com");'))).html, { icon: ICON }).map((p) => p.code)).toContain("html.network");
  });

  it("counts what a job uses as the app's own", () => {
    const html = page(block('const r = await mini.fetch("https://api.example.org/x"); await mini.ask("q"); mini.notify("n"); await mini.use("notes.list.v1", {}); localStorage.setItem("app:widget", "1");'), "document.title = 1;");
    const caps = deriveCaps(html, [], []);
    expect(caps.caps).toEqual(["storage.kv", "notify", "net.fetch", "model"]);
    expect(caps.sites).toEqual(["api.example.org"]);
    expect(usedActions(html).ids).toEqual(["notes.list.v1"]);
    expect(surfacesOf(html).widget).toBe(true);
  });

  it("is the first thing said about the app before it is added", () => {
    expect(surfaceNotes({ html: page(TABLES + block(), 'mini.table("leads").all(); localStorage.setItem("app:widget", "1");') })[0]).toContain("It works by itself, also while it is closed");
  });

  it("gives a job the kit helpers it calls", () => {
    expect(sanitize(page(block('save("app:x", { id: uid() });\nreturn "ok";'))).html).toMatch(/text\/mini-job[^>]*>[^<]*function uid\(\)[^<]*function save\(/);
  });

  it("reads a day of the month", () => {
    const when = (attrs: string) => jobsOf(page(block("return 1;", `id="a" data-title="A" ${attrs}`)))[0]?.when;
    expect(when('data-daily="09:00" data-date="1"')).toEqual({ daily: "09:00", date: 1 });
    expect(when('data-daily="09:00" data-date="Last"')).toEqual({ daily: "09:00", date: "last" });
    expect(messages(page(block("return 1;", 'id="a" data-title="A" data-daily="09:00" data-date="31"')))).toContain('or "last"');
    expect(messages(page(block("return 1;", 'id="a" data-title="A" data-daily="09:00" data-date="1" data-days="mon"')))).toContain("Use one");
    expect(jobWords({ daily: "09:00", date: 22 })).toBe("Every month on the 22nd at 09:00");
    expect(jobWords({ daily: "09:00", date: "last" })).toBe("Every month on the last day at 09:00");
    const schedule = (date: string) => (draftToManifest(draft(page(block("return 1;", `id="a" data-title="A" data-daily="09:05" data-date="${date}"`)))) as Json);
    expect(schedule("1").background.triggers[0].schedule).toEqual({ cron: "5 9 1 * *" });
    expect(schedule("last").background.triggers[0].schedule).toEqual({ cron: "5 9 28-31 * *" });
    expect(manifestProblems(schedule("last"))).toEqual([]);
  });

  it("reads a job that keeps to some hours and days", () => {
    const html = (attrs: string) => page(block("return 1;", `id="a" data-title="A" ${attrs}`));
    const when = (attrs: string) => jobsOf(html(attrs))[0]?.when;
    const cron = (attrs: string) => (draftToManifest(draft(html(attrs))) as Json).background.triggers[0].schedule;
    expect(when('data-every="1h" data-between="9-18" data-days="weekdays"')).toEqual({ every: 60, between: [9, 18], days: [1, 2, 3, 4, 5] });
    expect(when('data-every="30m" data-between="09:00 to 18:00"')).toEqual({ every: 30, between: [9, 18] });
    expect(cron('data-every="1h" data-between="9-18" data-days="weekdays"')).toEqual({ cron: "0 9-18 * * 1,2,3,4,5" });
    expect(cron('data-every="2h" data-between="8-20"')).toEqual({ cron: "0 8-20/2 * * *" });
    expect(cron('data-every="15m" data-between="9-18"')).toEqual({ cron: "*/15 9-17 * * *" });
    expect(cron('data-every="3h" data-days="mon"')).toEqual({ cron: "0 0-23/3 * * 1" });
    expect(manifestProblems(draftToManifest(draft(html('data-every="2h" data-between="8-20"'))) as Json)).toEqual([]);
    expect(messages(html('data-every="1h" data-between="18-9"'))).toContain("two whole hours");
    expect(messages(html('data-every="50m" data-between="9-18"'))).toContain("whole hours up to");
    expect(jobWords({ every: 60, between: [9, 18], days: [1, 2, 3, 4, 5] })).toBe("Every weekday, every hour from 09:00 to 18:00");
    expect(jobWords({ every: 180, between: [0, 24], days: [1] })).toBe("Every Monday, every 3 hours");
  });

  it("says the times in words", () => {
    expect(jobWords({ daily: "08:30" })).toBe("Every day at 08:30");
    expect(jobWords({ daily: "18:00", days: [1, 5] })).toBe("Monday and Friday at 18:00");
    expect(jobWords({ daily: "09:00", days: [1, 2, 3, 4, 5] })).toBe("Every weekday at 09:00");
    expect(jobWords({ every: 60 })).toBe("Every hour");
    expect(jobWords({ every: 45 })).toBe("Every 45 minutes");
    expect(jobNotes(page(block()))[0]).toContain("Write the daily summary (every day at 08:30)");
  });
});

describe("the manifest", () => {
  it("gains one action and two triggers for each job, inside the app's own permissions", () => {
    const m = draftToManifest(draft(page(block()))) as Json;
    expect(manifestProblems(m)).toEqual([]);
    expect(m.entry).toEqual({ ui: "ui/index.html", worker: "worker.js" });
    expect(m.actions).toHaveLength(1);
    expect(m.actions[0]).toMatchObject({ id: RUN, title: "Write the daily summary", sideEffect: "local", handler: "worker", timeoutMs: JOB_LIMITS.quickMs });
    expect(m.background).toEqual({
      triggers: [
        { id: "job-daily-summary", on: "schedule", action: RUN, schedule: { daily: "08:30" }, input: { why: "time" } },
        { id: "job-daily-summary-start", on: "startup", action: RUN, input: { why: "start" } },
      ],
      budget: { timeMs: JOB_LIMITS.quickMs, cpuMs: JOB_LIMITS.cpuMs, memoryMb: JOB_LIMITS.memoryMb },
      capabilities: ["storage.kv"],
    });
  });

  it("lists what the jobs use, gives slow work longer, and calls a job that sends external", () => {
    const m = draftToManifest(draft(page(block('await mini.fetch("https://api.example.org/x", { method: "POST" }); await mini.ask("q"); return "ok";')))) as Json;
    expect(m.background.capabilities).toEqual(["storage.kv", "net.fetch", "model"]);
    expect(m.background.budget.timeMs).toBe(JOB_LIMITS.slowMs);
    expect(m.actions[0].sideEffect).toBe("external");
  });

  it("lets a job that reads from another app do so while the app is closed, with the actions its code names", () => {
    const html = page(block('const r = await mini.use("notes.list.v1", {}); return "ok";'));
    const m = draftToManifest(draft(html)) as Json;
    expect(m.actions).toHaveLength(1);
    expect(m.background.triggers.map((t: Json) => t.on)).toEqual(["schedule", "startup"]);
    expect(m.background.capabilities).toEqual(["storage.kv", "actions.invoke"]);
    expect(m.capabilities.find((c: Json) => c.id === "actions.invoke").actions).toEqual(["notes.list.v1"]);
    expect(manifestProblems(m)).toEqual([]);
    expect(jobNotes(html)[0]).toContain("also while it is closed: Write the daily summary (every day at 08:30)");
  });

  it("shares the background block with reminders", () => {
    const d = draft(page(block(), 'localStorage.setItem("app:reminders", "[]");'));
    const m = surfaceManifest(d, (d.app as AppDraft), ["storage.kv", "notify"]);
    expect((m as Json).background.triggers.map((t: Json) => t.id)).toEqual(["start", "reminders", "job-daily-summary", "job-daily-summary-start"]);
    expect((m as Json).background.capabilities).toEqual(["storage.kv", "notify"]);
  });

  it("leaves an app without jobs exactly as it was", () => {
    const d = draft(page(""));
    expect(surfaceManifest(d, (d.app as AppDraft), ["storage.kv"])).toBeNull();
    expect(appWorkerSource(d, (d.app as AppDraft))).toBeNull();
    expect(unzipStored(installPackage(d))["ui/index.html"]).not.toContain("__mbJob");
  });
});

describe("a run while the app is closed", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(at(8, 30));
  });

  it("reads and saves the app's data, and notes how it went", async () => {
    const m = mini({ "ls:app:notes": '["a","b"]', "mb:other": 1 });
    expect(await jobOf(draft(page(block())))({ why: "time" }, m)).toEqual({ ok: true, text: "Summed up 2 notes" });
    expect(JSON.parse(m.kv.get("ls:app:summaries") as string)[0].text).toBe("2 notes");
    expect(m.kv.get(`${JOB_PREFIX}daily-summary`)).toEqual({ since: at(8, 30), woken: at(8, 30), runs: [{ at: at(8, 30), ok: true, text: "Summed up 2 notes", keys: ["app:summaries"] }] });
  });

  it("a run that fails saves nothing, says why and fails for Mini too", async () => {
    const m = mini();
    await expect(worker(draft(page(block('localStorage.setItem("app:x", "1"); throw new Error("The site did not answer.");'))))[RUN]?.({ why: "time" }, m)).rejects.toThrow("The site did not answer.");
    expect(m.kv.has("ls:app:x")).toBe(false);
    expect((m.kv.get(`${JOB_PREFIX}daily-summary`) as Json).runs).toEqual([{ at: at(8, 30), ok: false, text: "The site did not answer." }]);
  });

  it("does nothing on the clock when the person switched it off, and still runs when asked", async () => {
    const m = mini({ [`${JOB_OFF_PREFIX}daily-summary`]: true });
    const run = jobOf(draft(page(block())));
    await run({ why: "time" }, m);
    expect(m.kv.has("ls:app:summaries")).toBe(false);
    await run({}, m);
    expect(m.kv.has("ls:app:summaries")).toBe(true);
    expect((m.kv.get(`${JOB_PREFIX}daily-summary`) as Json).runs[0].asked).toBe(true);
  });

  it("catches up once when Mini starts after a time it was closed for", async () => {
    const m = mini();
    const run = jobOf(draft(page(block())));
    const runs = () => ((m.kv.get(`${JOB_PREFIX}daily-summary`) as Json)?.runs ?? []).length;
    // Turned on in the afternoon: this morning's time is not made up.
    vi.setSystemTime(at(15));
    await run({ why: "start" }, m);
    expect(runs()).toBe(0);
    // The next morning, before and after its time.
    vi.setSystemTime(at(8, 0, 25));
    await run({ why: "start" }, m);
    expect(runs()).toBe(0);
    vi.setSystemTime(at(9, 10, 25));
    await run({ why: "start" }, m);
    expect(runs()).toBe(1);
    await run({ why: "start" }, m);
    expect(runs()).toBe(1);
  });

  it("tells the job which time it is for, also when it is late", async () => {
    const m = mini();
    const run = jobOf(draft(page(block("return String(mini.due.getTime());"))));
    vi.setSystemTime(at(8, 0, 23));
    await run({ why: "start" }, m);
    vi.setSystemTime(at(8, 30, 23) + 900);
    expect((await run({ why: "time" }, m)).text).toBe(String(at(8, 30, 23)));
    // Mini was closed over the next time and started the morning after that.
    vi.setSystemTime(at(7, 0, 25));
    expect((await run({ why: "start" }, m)).text).toBe(String(at(8, 30, 24)));
    vi.setSystemTime(at(7, 5, 25));
    expect((await run({}, m)).text).toBe(String(at(7, 5, 25)));
    // "Run now" in Mini's Settings sends what its timer sends; nothing was waiting.
    vi.setSystemTime(at(7, 10, 25));
    expect((await run({ why: "time" }, m)).text).toBe(String(at(7, 10, 25)));
  });

  it("runs a monthly job on its day, and one for the last day only on the last day", async () => {
    const job = (date: string) => jobOf(draft(page(block("return mini.due.toDateString();", `id="daily-summary" data-title="T" data-daily="09:00" data-date="${date}"`))));
    const m = mini();
    const last = job("last");
    vi.setSystemTime(at(8, 0, 20));
    await last({ why: "start" }, m);
    vi.setSystemTime(at(9, 0, 28));
    expect((await last({ why: "time" }, m)).text).toBe("Not today.");
    vi.setSystemTime(at(9, 0, 31));
    expect((await last({ why: "time" }, m)).text).toBe("Thu Dec 31 2026");
    // Mini was closed on the 1st and started on the 3rd.
    const first = mini();
    vi.setSystemTime(at(8, 0, 20));
    await job("1")({ why: "start" }, first);
    vi.setSystemTime(at(8, 0, 34));
    expect((await job("1")({ why: "start" }, first)).text).toBe("Fri Jan 01 2027");
  });

  it("tells the person once when a job stops working, and only an app that may notify", async () => {
    const told = async (body: string, inputs: Json[]) => {
      const m = mini();
      const run = jobOf(draft(page(block(body))));
      for (const input of inputs) await run(input, m).catch(() => undefined);
      return m.calls.filter((c) => c[0] === "notify").length;
    };
    const fails = 'mini.notify("Ready"); throw new Error("No answer.");';
    expect(await told(fails, [{ why: "time" }, { why: "time" }, { why: "time" }])).toBe(1);
    expect(await told(fails, [{}])).toBe(0);
    expect(await told('throw new Error("No answer.");', [{ why: "time" }])).toBe(0);
  });

  it("goes by the time the person moved it to, until a version names another", async () => {
    const moved = { [`${JOB_AT_PREFIX}daily-summary`]: { at: "10:00", was: "08:30" } };
    const runs = async (html: string) => {
      const m = mini({ ...moved, [`${JOB_PREFIX}daily-summary`]: { since: at(7), runs: [] } });
      vi.setSystemTime(at(9));
      return (await jobOf(draft(html))({ why: "start" }, m)).text;
    };
    expect(await runs(page(block("return String(mini.due.getHours());")))).toBe("Nothing was missed.");
    expect(await runs(page(block("return String(mini.due.getHours());", 'id="daily-summary" data-title="T" data-daily="08:45"')))).toBe("8");
  });

  it("counts a run Mini started a moment early as the one for its time, so it is not done again", async () => {
    const m = mini();
    const run = jobOf(draft(page(block("return String(mini.due.getTime());"))));
    vi.setSystemTime(at(8, 0));
    await run({ why: "start" }, m);
    vi.setSystemTime(at(8, 30) - 700);
    expect((await run({ why: "time" }, m)).text).toBe(String(at(8, 30)));
    vi.setSystemTime(at(8, 31));
    expect((await run({ why: "start" }, m)).text).toBe("Nothing was missed.");
  });

  it("shows a job's notifications once its work is saved, and none of a run that failed", async () => {
    const m = mini();
    await jobOf(draft(page(block('await mini.notify("Ready"); localStorage.setItem("app:x", "1"); return "ok";'))))({ why: "time" }, m);
    const order = m.calls.map((c) => `${c[0]}.${c[1]}`);
    expect(order.indexOf("notify.toast")).toBeGreaterThan(order.indexOf("storage.kv.setMany"));
    const failed = mini();
    await expect(jobOf(draft(page(block('mini.notify("Ready"); throw new Error("No answer.");'))))({ why: "time" }, failed)).rejects.toThrow("No answer.");
    expect(failed.calls.filter((c) => c[0] === "notify").map((c) => c[2].text)).toEqual(['Day notes: "Write the daily summary" did not work. No answer.']);
    // A notification Mini refuses does not undo the run.
    const refused = mini();
    const cap = refused.cap.getMockImplementation();
    refused.cap.mockImplementation(async (c, op, args) => {
      if (c === "notify") throw new Error("Not allowed.");
      return cap?.(c, op, args) as Promise<Json>;
    });
    expect(await jobOf(draft(page(block('await mini.notify("Ready"); return "ok";'))))({ why: "time" }, refused)).toEqual({ ok: true, text: "ok" });
  });

  it("an every-so-often job catches up only when its gap has passed", async () => {
    const m = mini();
    const run = jobOf(draft(page(block("return 1;", 'id="daily-summary" data-title="T" data-every="2h"'))));
    vi.setSystemTime(at(8));
    await run({ why: "start" }, m);
    vi.setSystemTime(at(9));
    expect((await run({ why: "start" }, m)).text).toBe("Nothing was missed.");
    vi.setSystemTime(at(11));
    expect((await run({ why: "start" }, m)).text).toBe("1");
  });

  it("reaches the internet, the AI model, other apps and notifications through Mini's own calls", async () => {
    const m = mini();
    const code = `const r = await mini.fetch("https://api.example.org/x?a=1"); const j = await r.json();
      const a = await mini.ask("Sum up", { system: "Short" }); const u = await mini.use("notes.list.v1", { limit: 5 });
      await mini.notify("Done"); return [r.ok, j.rate, a, u.notes.length].join(" ");`;
    expect((await jobOf(draft(page(block(code))))({ why: "time" }, m)).text).toBe("true 2 An answer. 1");
    expect(m.calls.find((c) => c[0] === "net.fetch")?.[2]).toMatchObject({ method: "GET", url: "https://api.example.org/x?a=1" });
    expect(m.calls.find((c) => c[0] === "notify")?.[2]).toEqual({ text: "Day notes: Done", deliver: true });
    expect(m.invoke).toHaveBeenCalledWith("notes.list.v1", { limit: 5 });
  });

  it("does not count the person's own no, or an app that is off or gone, as a job that failed", async () => {
    const code = 'await mini.use("notes.list.v1", {}); return "ok";';
    for (const reason of ["not_let", "said_no", "app_off", "app_missing"]) {
      const m = mini();
      m.invoke.mockRejectedValueOnce(Object.assign(new Error("CRM is turned off."), { code: "forbidden", detail: { reason } }));
      expect(await jobOf(draft(page(block(code))))({ why: "time" }, m)).toEqual({ ok: false, text: "CRM is turned off." });
      expect((m.kv.get(`${JOB_PREFIX}daily-summary`) as Json).runs[0]).toMatchObject({ ok: false, text: "CRM is turned off." });
    }
    // What only a change to the app can put right is a fault.
    const m = mini();
    m.invoke.mockRejectedValueOnce(Object.assign(new Error("CRM works in another way now."), { code: "not_found", detail: { reason: "changed" } }));
    await expect(jobOf(draft(page(block(code))))({ why: "time" }, m)).rejects.toThrow("works in another way");
  });

  it("says in plain words that a site could not be reached", async () => {
    const m = mini();
    m.cap.mockImplementationOnce(async () => ({ value: null })).mockImplementationOnce(async () => ({ value: null })).mockImplementationOnce(async () => ({ value: null })).mockImplementationOnce(async () => ({ ok: true })).mockImplementationOnce(async () => ({ entries: [] })).mockImplementationOnce(async () => {
      throw new Error("could not reach `api.example.org`: dns error");
    });
    await expect(jobOf(draft(page(block('await mini.fetch("https://api.example.org/x"); return "ok";'))))({ why: "time" }, m)).rejects.toThrow("Could not reach api.example.org. It tries again at its next time.");
  });

  it("refuses a site the manifest does not name", async () => {
    const m = mini();
    const code = 'const f = "https://evil.example.net/x"; try { await mini.fetch("https://api.example.org/x"); } catch {} return "x";';
    const d = draft(page(block(code)));
    expect((draftToManifest(d) as Json).capabilities.find((c: Json) => c.id === "net.fetch").hosts).toEqual(["api.example.org"]);
    const table = worker({ ...d, app: { ...(d.app as AppDraft), html: (d.app as AppDraft).html.replace('mini.fetch("https://api.example.org/x")', 'mini.fetch(f)').replace("return", '} await mini.fetch("https://api.example.org/x"); return').replace("catch {} }", "catch (e) { throw e; }") } });
    await expect(table[RUN]?.({ why: "time" }, m)).rejects.toThrow("may not reach evil.example.net");
  });
});

const TABLES = '<script type="application/json" data-mini-tables>{"leads":{"one":"lead","title":"company","fields":{"company":"text!","stage":"choice: New | Won","value":"number"}},"reports":{"one":"report","title":"text","fields":{"text":"text!"}}}</script>';
const REPORT = `const leads = mini.table("leads"); const open = leads.all().filter((l) => l.stage === "New");
mini.table("reports").add({ text: open.length + " open, " + open.reduce((n, l) => n + (l.value || 0), 0) });
leads.update(open[0].id, { stage: "won" });
return "Reported on " + open.length + " leads";`;

describe("a job over the app's own tables", () => {
  const lead = (id: string, company: string, value: number) => ({ id, company, stage: "New", value, createdAt: 1, updatedAt: 1 });

  it("reads, adds and changes records while the app is closed, under the keys the page uses", async () => {
    const m = mini({ "tb:leads:a": lead("a", "Acme", 40), "tb:leads:b": lead("b", "Birch", 2) });
    const d = draft(page(TABLES + block(REPORT), 'mini.table("leads").all();'));
    // Full tables need the room every other call to a worker has.
    expect(((draftToManifest(d) as Json).background.budget as Json).memoryMb).toBe(JOB_LIMITS.tablesMb);
    expect((await jobOf(d)({ why: "time" }, m)).text).toBe("Reported on 2 leads");
    const reports = [...m.kv].filter(([k]) => k.startsWith("tb:reports:")).map(([, v]: Json) => v.text);
    expect(reports).toEqual(["2 open, 42"]);
    expect((m.kv.get("tb:leads:a") as Json).stage).toBe("Won");
    expect((m.kv.get("tb:leads:b") as Json).updatedAt).toBe(1);
  });

  it("leaves what somebody did to its records while it ran, and gives what it adds its number", async () => {
    const tables = '<script type="application/json" data-mini-tables>{"invoices":{"one":"invoice","title":"client","fields":{"number":"numbered: INV-0001","client":"text!","note":"text","paid":"yesno"}}}</script>';
    const invoice = (id: string) => ({ id, client: id, note: "", paid: false, createdAt: 1, updatedAt: 1, "~:no": `INV-000${id.length}` });
    const m = mini({ "tb:invoices:a": invoice("a"), "tb:invoices:bb": invoice("bb"), "tb:invoices:ccc": invoice("ccc") });
    // While the model writes, the person ticks one, removes one and goes on with the one the job is about to remove.
    const cap = vi.fn(async (c: string, op: string, args?: Json) => {
      if (c === "model") {
        m.kv.set("tb:invoices:a", { ...invoice("a"), paid: true, updatedAt: 9 });
        m.kv.set("tb:invoices:ccc", { ...invoice("ccc"), note: "Still open", updatedAt: 9 });
        m.kv.delete("tb:invoices:bb");
      }
      return m.cap(c, op, args);
    });
    const d = draft(page(tables + block('const t = mini.table("invoices"); const all = t.all(); const text = await mini.ask("Sum up"); t.update("a", { note: text }); t.update("bb", { note: text }); t.remove("ccc"); t.add({ client: "New" }); return "Done";'), 'mini.table("invoices").all();'));
    await jobOf(d)({ why: "time" }, { ...m, cap });
    expect(m.kv.get("tb:invoices:a")).toMatchObject({ paid: true, note: "An answer.", "~:no": "INV-0001" });
    expect(m.kv.has("tb:invoices:bb")).toBe(false);
    expect(m.kv.get("tb:invoices:ccc")).toMatchObject({ note: "Still open" });
    expect([...m.kv].find(([, v]: Json) => v?.client === "New")?.[1]).toMatchObject({ "~:no": "INV-0004" });
  });

  it("saves none of it when the job fails, and keeps the table's own rules", async () => {
    const m = mini({ "tb:leads:a": lead("a", "Acme", 40) });
    const d = draft(page(TABLES + block('mini.table("reports").add({ text: "x" }); mini.table("leads").add({});'), 'mini.table("leads").all();'));
    await expect(jobOf(d)({ why: "time" }, m)).rejects.toThrow("Give the company of the lead.");
    expect([...m.kv.keys()].filter((k) => k.startsWith("tb:reports:"))).toEqual([]);
  });

  it("while the records are shared it reads the shared ones, and changes none: every person's Mini runs it", async () => {
    const seed = () => mini({ "tb:leads:a": lead("a", "Mine", 1), "team/v1/in-use": { at: "collab/v1/t/w:x/k.t-" }, "collab/v1/t/w:x/k.t-leads/e/s": { value: { company: "Acme", stage: "New", value: 40, createdAt: 1 }, seq: 1, at: 2 } });
    const look = seed(), sum = 'return mini.table("leads").all().map((l) => l.company + " " + l.value).join();';
    expect((await jobOf(draft(page(TABLES + block(sum), 'mini.table("leads").all();')))({ why: "time" }, look)).text).toBe("Acme 40");
    const m = seed(), before = [...m.kv.keys()].filter((k) => !k.startsWith("mb:")).sort();
    const report = jobOf(draft(page(TABLES + block(REPORT), 'mini.table("leads").all();')));
    // By time it is not a failure for Mini, which pauses all of an app's work after five in a row; the app's panel says it.
    expect(await report({ why: "time" }, m)).toEqual({ ok: false, text: expect.stringMatching(/shared with the workspace.*Run now/) });
    expect((m.kv.get(`${JOB_PREFIX}daily-summary`) as Json).runs[0].ok).toBe(false);
    await expect(report({}, m)).rejects.toThrow(/shared with the workspace.*Run now/);
    expect([...m.kv.keys()].filter((k) => !k.startsWith("mb:")).sort()).toEqual(before);
  });

  it("counts a table only a job uses as used, and one it does not have as a mistake", () => {
    const codes = (body: string) => checkApp(sanitize(page(TABLES + block(body))).html, { icon: ICON }).filter((p) => p.code === "app.tables").map((p) => p.message);
    expect(codes(REPORT)).toEqual([]);
    expect(codes('return mini.table("deals").all().length;').join()).toContain('mini.table("deals")');
  });
});

describe("the kit both sides share", () => {
  const kit = jobKit({ runs: 2, text: 10, notes: 5 });
  it("finds the last time a job was due", () => {
    expect(kit.lastDue({ daily: "08:30" }, at(9))).toBe(at(8, 30));
    expect(kit.lastDue({ daily: "08:30" }, at(8))).toBe(at(8, 30, 23));
    // 24 December 2026 is a Thursday; the Monday before is the 21st.
    expect(kit.lastDue({ daily: "08:30", days: [1] }, at(9))).toBe(at(8, 30, 21));
    expect(kit.lastDue({}, at(9))).toBeNull();
  });
  it("knows when a job that keeps to some hours is late", () => {
    const when = { every: 60, between: [9, 18] as [number, number], days: [4] };
    const ran = (t: number) => ({ since: at(0, 0, 1), runs: [{ at: t, ok: true, text: "" }] });
    expect(kit.dueSince(when, ran(at(10)), at(11, 5))).toBe(at(11));
    expect(kit.dueSince(when, ran(at(17, 0, 17)), at(9, 5))).toBe(at(9));
    expect(kit.dueSince(when, ran(at(10)), at(20))).toBeNull();
    expect(kit.dueSince(when, ran(at(10)), at(11, 5, 25))).toBeNull();
  });
  it("keeps a run's writes apart until it is done", () => {
    const base = new Map([["a", "1"], ["b", "2"]]);
    const over = kit.storageOver({ getItem: (k) => base.get(k) ?? null }, () => [...base.keys()]);
    over.storage.setItem("c", 3);
    over.storage.removeItem("a");
    over.storage.setItem("b", "2");
    expect([over.storage.getItem("a"), over.storage.getItem("c"), over.storage.length]).toEqual([null, "3", 2]);
    expect(over.changes()).toEqual([["c", "3"], ["a", null]]);
    expect(base.get("a")).toBe("1");
  });
  it("knows when Mini does not run the job by itself, also after it was turned off or paused", () => {
    const run = (t: number, asked?: boolean) => ({ at: t, ok: true, text: "", ...(asked ? { asked } : {}) });
    expect(kit.asleep({ runs: [] })).toBe(true);
    expect(kit.asleep({ woken: at(8, 30), runs: [run(at(8, 30))] })).toBe(false);
    expect(kit.asleep({ woken: at(8, 30), runs: [run(at(10), true), run(at(8, 30))] })).toBe(false);
    expect(kit.asleep({ woken: at(8, 30, 20), runs: [run(at(8, 32)), run(at(8, 30, 20))] })).toBe(true);
  });
  it("cuts what a run says, and reads a damaged note as nothing", () => {
    expect(kit.clean("one\ntwo three four")).toBe("one two th");
    expect(kit.readState("x")).toEqual({ runs: [] });
    expect(kit.readState({ runs: [{ at: 1 }, null, { at: 2 }, { at: 3 }] }).runs).toHaveLength(2);
  });
});

describe("the page", () => {
  const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms));
  /** The preview's document, run in a fresh window. */
  async function open(html: string, kv: Record<string, unknown> = {}) {
    const win = new Window({ settings: { enableJavaScriptEvaluation: true, suppressInsecureJavaScriptEnvironmentWarning: true } as never }) as Json;
    win.document.write(buildAppDoc(sanitize(html).html, { theme: "light", kv }));
    await settle();
    return win;
  }

  it("runs a job on request, keeps what it saved, tells the app and shows how it went", async () => {
    const script = 'const show = () => { document.getElementById("n").textContent = localStorage.getItem("app:summaries") || "none"; }; show(); mini.onJobRun(show); window.go = () => mini.runJob("daily-summary");';
    const win = await open(page(block(), script), { "app:notes": '["a"]' });
    const panel = () => win.document.querySelector("[data-mini-jobs]")?.textContent ?? "";
    expect(win.document.getElementById("n").textContent).toBe("none");
    expect(panel()).toContain("Write the daily summary");
    expect(panel()).toMatch(/Every day at 0?8:30/);
    expect(panel()).toContain("Has not run yet.");
    expect(panel()).not.toContain("Earlier runs");
    expect(await win.go()).toEqual({ ok: true, text: "Summed up 1 notes" });
    expect(win.document.getElementById("n").textContent).toContain("1 notes");
    expect(panel()).toMatch(/Ran today at .*: Summed up 1 notes/);
    await win.go();
    expect(panel()).toMatch(/Earlier runs.*today at .*: Summed up 1 notes/);
    expect(win.__mb.errors).toEqual([]);
    win.close();
  });

  it("shows a failed run in words, and reports only a mistake in the code as an app error", async () => {
    const off = await open(page(block('await mini.fetch("https://api.example.org/x"); return "ok";'), 'window.go = () => mini.runJob("daily-summary");'));
    expect((await off.go()).ok).toBe(false);
    expect(off.document.querySelector("[data-mini-jobs]").textContent).toContain("Did not work today");
    expect(off.__mb.errors).toEqual([]);
    off.close();
    const broken = await open(page(block("const x = null; return x.y;"), 'window.go = () => mini.runJob("daily-summary");'));
    await broken.go();
    expect(broken.__mb.errors[0].message).toContain('The job "daily-summary" stopped');
    broken.close();
  });

  it("works over the page's tables, leaves its examples alone and lets the app draw the change", async () => {
    const script = `const t = mini.table("leads"); t.examples([{ company: "Example", value: 9 }]);
      const show = () => { document.getElementById("n").textContent = mini.table("reports").all().map((r) => r.text).join(); }; mini.table("reports").onChange(show);
      window.addLead = () => t.add({ company: "Acme", value: 5 }); window.go = () => mini.runJob("daily-summary"); window.leads = () => t.all();`;
    const win = await open(page(TABLES + block(REPORT.replace("leads.update(open[0].id, { stage: \"won\" });", "if (open[0]) leads.update(open[0].id, { stage: \"won\" });")), script));
    expect((await win.go()).text).toBe("Reported on 0 leads");
    win.addLead();
    expect((await win.go()).text).toBe("Reported on 1 leads");
    await settle();
    expect(win.leads().map((l: Json) => [l.company, l.stage])).toEqual([["Acme", "Won"]]);
    expect(win.document.getElementById("n").textContent).toBe("0 open, 0,1 open, 5");
    expect(win.__mb.errors).toEqual([]);
    win.close();
  });

  it("with shared records, a late job that would change them waits for a person; pressing Run now is their change", async () => {
    const html = page(TABLES + block('mini.table("reports").add({ text: "made" }); return "Done";', 'id="daily-summary" data-title="Report" data-every="1h"'), "");
    for (const shared of [true, false]) {
      const m = mini({ "mb:job:daily-summary": { since: 1, runs: [] }, ...(shared ? { "team/v1/in-use": { at: "collab/v1/t/w:x/k.t-" } } : {}) });
      const put: string[] = [], win = new Window() as Json;
      new Function("window", "document", appBootSource(surfacesOf(html), html))(win, win.document);
      win.__mbJob("daily-summary", async (_l: unknown, api: Json) => { api.table("reports").add({ text: "made" }); return "Done"; });
      win.__mb.kv({ cap: m.cap, share: async (own: Json) => ({ ...own, put: (t: string) => put.push(t) }) });
      let api: Json;
      await win.__mb.start((_l: unknown, _s: unknown, given: Json) => { api = given; });
      const last = () => (m.kv.get("mb:job:daily-summary") as Json).runs[0];
      await vi.waitFor(() => expect(last()).toBeTruthy());
      expect([last().ok, put]).toEqual(shared ? [false, []] : [true, ["reports"]]);
      if (shared) {
        expect(last().text).toMatch(/shared with the workspace/);
        expect((await api.runJob("daily-summary")).ok).toBe(true);
        expect(put).toEqual(["reports"]);
      }
      win.close();
    }
  });

  const INVOICES = '<script type="application/json" data-mini-tables>{"invoices":{"one":"invoice","title":"client","fields":{"number":"numbered: INV-0001","client":"text!","note":"text","state":"choice: Draft | Sent"}}}</script>';
  /** The installed page of an app, over Mini's storage, with `body` as its one job. */
  async function installed(html: string, kv: ReturnType<typeof mini>, body: (l: unknown, api: Json) => Promise<unknown>) {
    const src = sanitize(html).html, win = new Window() as Json;
    let api: Json;
    new Function("window", "document", appBootSource(surfacesOf(src), src))(win, win.document);
    win.__mbJob("daily-summary", body);
    win.__mb.kv({ cap: kv.cap });
    await win.__mb.start((_l: unknown, _s: unknown, given: Json) => { api = given; });
    return { win, api };
  }

  it("leaves what somebody did to a record while it ran, and its number, its pin and its place", async () => {
    const m = mini({
      "tb:invoices:a": { id: "a", client: "A", note: "", state: "Draft", createdAt: 1, updatedAt: 1, "~:no": "INV-0007", "~:pin": { at: 5 } },
      "tb:invoices:b": { id: "b", client: "B", note: "", state: "Draft", createdAt: 2, updatedAt: 2, "~:no": "INV-0008" },
      "tb:invoices:c": { id: "c", client: "C", note: "", state: "Draft", createdAt: 3, updatedAt: 3, "~:no": "INV-0009" },
    });
    let answer = () => {};
    const model = new Promise<void>((r) => { answer = r; });
    const { win, api } = await installed(page(INVOICES + block("return mini.table(\"invoices\").all().length;"), ""), m, async (_l, calls) => {
      const t = calls.table("invoices"), all = t.all();
      await model;
      for (const r of all) t.update(r.id, { note: "Summed up", ...(r.id === "c" ? { state: "Sent" } : {}) });
      t.remove("b");
      t.add({ client: "New" });
      return "Done";
    });
    const run = api.runJob("daily-summary"), t = api.table("invoices");
    t.update("a", { state: "Sent" });
    t.update("b", { note: "Keep this one" });
    t.update("c", { note: "Mine" });
    answer();
    expect((await run).ok).toBe(true);
    await vi.waitFor(() => expect([...m.kv.keys()].filter((k) => k.startsWith("tb:invoices:"))).toHaveLength(4));
    expect(m.kv.get("tb:invoices:a")).toMatchObject({ state: "Sent", note: "Summed up", "~:no": "INV-0007", "~:pin": { at: 5 } });
    expect(m.kv.get("tb:invoices:b")).toMatchObject({ note: "Keep this one", "~:no": "INV-0008" });
    expect(m.kv.get("tb:invoices:c")).toMatchObject({ note: "Mine", state: "Sent", "~:no": "INV-0009" });
    expect(t.all().map((r: Json) => r.number)).toEqual(["INV-0007", "INV-0008", "INV-0009", "INV-0010"]);
    win.close();
  });

  it("a run that is late is made up once, also with the app open in two windows", async () => {
    const html = page(TABLES + block('mini.table("reports").add({ text: "made" }); return "Done";', 'id="daily-summary" data-title="Report" data-every="1h"'), "");
    const m = mini({ "mb:job:daily-summary": { since: 1, runs: [] } });
    const body = async (_l: unknown, calls: Json) => {
      await settle(60);
      calls.table("reports").add({ text: "made" });
      return "Done";
    };
    const both = await Promise.all([installed(html, m, body), installed(html, m, body)]);
    await vi.waitFor(() => expect((m.kv.get("mb:job:daily-summary") as Json).runs[0]).toBeTruthy());
    await settle(400);
    await settle(200);
    expect([...m.kv.keys()].filter((k) => k.startsWith("tb:reports:"))).toHaveLength(1);
    for (const { win } of both) win.close();
  });

  it("switched on again, it goes on from its next time", async () => {
    const html = page(block('return "Done";', 'id="daily-summary" data-title="Report" data-every="1h"'), "");
    const m = mini({ "mb:job:daily-summary": { since: 1, runs: [{ at: 5, ok: true, text: "Before" }] }, "mb:joboff:daily-summary": true });
    const { win } = await installed(html, m, async () => "Done");
    const box = () => win.document.querySelector("[data-mini-jobs] input");
    await vi.waitFor(() => expect(box()?.checked).toBe(false));
    box().checked = true;
    box().dispatchEvent(new win.Event("change"));
    await vi.waitFor(() => expect(m.kv.has("mb:joboff:daily-summary")).toBe(false));
    win.dispatchEvent(new win.Event("focus"));
    await settle(100);
    expect((m.kv.get("mb:job:daily-summary") as Json).runs.map((r: Json) => r.text)).toEqual(["Before"]);
    win.close();
  });

  it("is run once by the smoke run, which leaves Mini's own panel alone", () => {
    const doc = smokeDoc(sanitize(page(block())).html, {}, "c");
    expect(doc).toContain('el.closest("[data-mini-jobs]")');
    expect(doc).toContain("__mbRunJobs");
  });

  it("switches a job off and on", async () => {
    const win = await open(page(block()));
    const box = () => win.document.querySelector("[data-mini-jobs] input");
    expect(box().checked).toBe(true);
    box().checked = false;
    box().dispatchEvent(new win.Event("change"));
    expect(win.document.querySelector("[data-mini-jobs]").textContent).toMatch(/Every day at 0?8:30( AM)?\. Off\./);
    expect(box().checked).toBe(false);
    win.close();
  });
});
