import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import type { CapabilityGuide } from "@mini/types";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { COMMANDS } from "../src/core";

type Args = Record<string, unknown>;
type Call = { capability: string; op: string; args: Args };
type Coded = Error & { code?: string };
type Handler = (input: unknown, c: WorkerCtx) => unknown;

function ctx(over: Record<string, (args: Args) => unknown> = {}) {
  const calls: Call[] = [];
  const c = {
    actor: { kind: "agent", appId: "dev.mini.agent" }, context: {}, settings: {}, log: () => {},
    async invoke() { throw new Error("unused"); },
    async cap(capability: string, op: string, args: Args = {}) {
      calls.push({ capability, op, args });
      // Nobody else writes in these tests, so a swap is a write.
      if (op === "compareExchange") { over["storage.kv/set"]?.({ key: args.key, value: (args.replacement as Args).value }); return { swapped: true }; }
      const f = over[`${capability}/${op}`];
      return f ? f(args) : {};
    },
  } as unknown as WorkerCtx;
  return { c, calls };
}
const handlers = worker as unknown as Record<string, Handler>;
async function run<T = Args>(id: string, input: unknown, c: WorkerCtx): Promise<T> {
  const handler = handlers[id];
  if (!handler) throw new Error(`no handler ${id}`);
  return (await handler(input, c)) as T;
}
const refused = async (p: Promise<unknown>): Promise<Coded> => {
  const e = await p.then(() => null, (x: Coded) => x);
  expect(e?.code).toBe("invalid_input");
  return e ?? new Error("not refused");
};
/** What was asked of the host, but for looking at what is kept and which timers there are. */
const changes = (calls: Call[]) => calls.filter((x) => x.op !== "get" && !(x.capability === "schedule" && x.op === "list"));
type Guide = { capabilities: CapabilityGuide[] };

afterEach(() => { vi.unstubAllGlobals(); });

describe("platform worker", () => {
  it("has a handler for every action in the manifest, and no others", () => {
    expect(Object.keys(worker).sort()).toEqual(manifest.actions.map((a) => a.id).sort());
  });

  it("guide returns every capability, one by id, and names the valid ids for an unknown one", async () => {
    const { c, calls } = ctx();
    const all = await run<Guide>("platform.guide.v1", {}, c);
    expect(all.capabilities.length).toBeGreaterThan(20);
    const one = await run<Guide>("platform.guide.v1", { capability: "net.fetch" }, c);
    expect(one.capabilities).toHaveLength(1);
    expect(one.capabilities[0]?.tools).toContain("platform.web.fetch.v1");
    expect((await refused(run("platform.guide.v1", { capability: "nope" }, c))).message).toMatch(/net\.fetch/);
    expect(calls).toEqual([]);
  });

  it("web fetch asks net.fetch and cuts a long body", async () => {
    const { c, calls } = ctx({ "net.fetch/request": () => ({ status: 200, headers: { a: "b" }, body: "x".repeat(200_010) }) });
    const r = await run<{ body: string }>("platform.web.fetch.v1", { url: "https://example.com/a", method: "post", headers: { "content-type": "application/json" }, body: "{}" }, c);
    expect(calls[0]).toEqual({ capability: "net.fetch", op: "request", args: { method: "POST", url: "https://example.com/a", headers: { "content-type": "application/json" }, body: "{}" } });
    expect(r).toMatchObject({ status: 200, truncated: true, binary: false });
    expect(r.body).toHaveLength(200_000);
  });
  // Found on the real host: its worker runtime (QuickJS) has no `URL`, so `new URL(...)` refused every address.
  it("web fetch needs no URL global, as in the host's worker runtime", async () => {
    vi.stubGlobal("URL", undefined);
    const { c, calls } = ctx({ "net.fetch/request": () => ({ status: 200, headers: {}, body: "pong" }) });
    expect(await run("platform.web.fetch.v1", { url: " https://registry.npmjs.org/-/ping?x=1#y " }, c)).toMatchObject({ status: 200, body: "pong" });
    expect(await run("platform.web.fetch.v1", { url: "http://127.0.0.1:8080/x" }, c)).toMatchObject({ status: 200 });
    expect(calls.map((x) => x.args.url)).toEqual(["https://registry.npmjs.org/-/ping?x=1#y", "http://127.0.0.1:8080/x"]);
    for (const url of ["https://", "https:///path", "https://exa mple.com", "https://user:pw@example.com/", "example.com", "//example.com", "ftp://example.com/a", "javascript:alert(1)", "https://example.com/a\nb", "https://example.com/a\u0000b"]) {
      await refused(run("platform.web.fetch.v1", { url }, c));
    }
    expect(calls).toHaveLength(2);
  });
  it("uses only globals the host's worker runtime has", () => {
    const source = ["worker.ts", "core.ts"].map((f) => readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8")).join("\n");
    for (const missing of ["new URL(", "URLSearchParams", "fetch(", "structuredClone(", "atob(", "btoa(", "process.", "Buffer."]) expect(source, missing).not.toContain(missing);
  });
  it("web fetch refuses other schemes, methods and a body on GET", async () => {
    const { c, calls } = ctx();
    await refused(run("platform.web.fetch.v1", { url: "file:///etc/passwd" }, c));
    await refused(run("platform.web.fetch.v1", { url: "not a url" }, c));
    await refused(run("platform.web.fetch.v1", { url: "https://example.com", method: "TRACE" }, c));
    await refused(run("platform.web.fetch.v1", { url: "https://example.com", body: "x" }, c));
    expect(calls).toEqual([]);
  });

  it("command run passes an allow-listed program and caps the timeout", async () => {
    const { c, calls } = ctx({ "host.process/runClosed": () => ({ code: 0, stdout: "ok", stderr: "", timedOut: false, truncated: { stdout: false, stderr: false } }) });
    const r = await run("platform.command.run.v1", { command: "git", args: ["status"], cwd: "sub", timeoutMs: 9_999_999 }, c);
    expect(calls[0]).toEqual({ capability: "host.process", op: "runClosed", args: { command: "git", args: ["status"], cwd: "sub", timeoutMs: 600_000 } });
    expect(r).toEqual({ code: 0, stdout: "ok", stderr: "", timedOut: false, truncated: false });
  });
  it("each command action has one reach, and says when files were put back", async () => {
    const reach = { "platform.command.run.v1": "runClosed", "platform.command.online.v1": "runOnline", "platform.command.outside.v1": "run" } as const;
    for (const [id, op] of Object.entries(reach)) {
      const { c, calls } = ctx({ [`host.process/${op}`]: () => ({ code: null, stdout: "", stderr: "", putBack: [".mini/hooks.json"], note: "Stopped" }) });
      expect(await run(id as keyof typeof reach, { command: "node" }, c)).toMatchObject({ putBack: [".mini/hooks.json"], note: "Stopped" });
      expect(calls.map((x) => x.op)).toEqual([op]);
    }
  });
  it("command run refuses a program off the list, and every shell", async () => {
    const { c, calls } = ctx();
    for (const command of ["sh", "bash", "rm", "curl", "npx", "find", ""]) await refused(run("platform.command.run.v1", { command, args: [] }, c));
    await refused(run("platform.command.run.v1", { command: "git", args: [1] }, c));
    expect(calls).toEqual([]);
    for (const never of ["sh", "bash", "zsh", "cmd", "powershell", "npx", "find"]) expect(COMMANDS as readonly string[]).not.toContain(never);
  });

  it("git tools call host.git", async () => {
    const { c, calls } = ctx({ "host.git/diff": () => ({ files: [], patch: "p" }) });
    await run("platform.git.status.v1", {}, c);
    expect(await run("platform.git.diff.v1", { staged: true, paths: ["a.ts"] }, c)).toMatchObject({ patch: "p", truncated: false });
    await run("platform.git.log.v1", { limit: 5000 }, c);
    expect(calls).toEqual([
      { capability: "host.git", op: "status", args: {} },
      { capability: "host.git", op: "diff", args: { staged: true, stat: false, paths: ["a.ts"] } },
      { capability: "host.git", op: "log", args: { limit: 100 } },
    ]);
  });
  it("git commit stages the paths first, or commits all", async () => {
    const a = ctx();
    await run("platform.git.commit.v1", { message: "Fix it", paths: ["a.ts"] }, a.c);
    expect(a.calls.map((x) => [x.op, x.args])).toEqual([["stage", { paths: ["a.ts"] }], ["commit", { message: "Fix it" }]]);
    const b = ctx();
    await run("platform.git.commit.v1", { message: "All", all: true }, b.c);
    expect(b.calls.map((x) => [x.op, x.args])).toEqual([["commit", { message: "All", all: true }]]);
    await refused(run("platform.git.commit.v1", { message: " " }, b.c));
    await refused(run("platform.git.commit.v1", { message: "x", paths: ["a"], all: true }, b.c));
  });

  it("notify shows a toast and refuses long text", async () => {
    const { c, calls } = ctx();
    expect(await run("platform.notify.v1", { text: "Done" }, c)).toEqual({ shown: true });
    expect(calls[0]).toEqual({ capability: "notify", op: "toast", args: { text: "Done" } });
    await refused(run("platform.notify.v1", { text: "x".repeat(301) }, c));
  });

  it("store keeps values under agent: and hides the prefix", async () => {
    const { c, calls } = ctx({ "storage.kv/get": () => ({ value: 7 }), "storage.kv/list": () => ({ keys: ["agent:a", "agent:b/c"] }) });
    expect(await run("platform.store.get.v1", { key: "a" }, c)).toEqual({ key: "a", value: 7, found: true });
    expect(await run("platform.store.list.v1", { prefix: "b" }, c)).toEqual({ keys: ["a", "b/c"] });
    await run("platform.store.set.v1", { key: "reminder:x", value: { n: 1 } }, c);
    await run("platform.store.delete.v1", { key: "a" }, c);
    expect(calls).toEqual([
      { capability: "storage.kv", op: "get", args: { key: "agent:a" } },
      { capability: "storage.kv", op: "list", args: { prefix: "agent:b" } },
      { capability: "storage.kv", op: "set", args: { key: "agent:reminder:x", value: { n: 1 } } },
      { capability: "storage.kv", op: "delete", args: { key: "agent:a" } },
    ]);
  });
  it("store refuses a value over 100 KB and an empty key", async () => {
    const { c, calls } = ctx();
    await refused(run("platform.store.set.v1", { key: "big", value: "x".repeat(100_001) }, c));
    await refused(run("platform.store.set.v1", { key: "", value: 1 }, c));
    await refused(run("platform.store.set.v1", { key: "k" }, c));
    expect(calls).toEqual([]);
  });

  it("model ask joins text chunks, bounds maxTokens and throws an error chunk", async () => {
    const { c, calls } = ctx({ "model/complete": () => [{ type: "text", text: "Hel" }, { type: "text", text: "lo" }, { type: "done" }], "model/models": () => ({ models: [{ id: "m" }] }) });
    expect(await run("platform.model.ask.v1", { prompt: "Hi", system: "Be brief", maxTokens: 99_999, model: "m" }, c)).toEqual({ answer: "Hello" });
    expect(calls[0]).toEqual({ capability: "model", op: "complete", args: { messages: [{ role: "user", content: "Hi" }], maxTokens: 4000, system: "Be brief", model: "m" } });
    expect(await run("platform.model.list.v1", {}, c)).toEqual({ models: [{ id: "m" }] });
    const bad = ctx({ "model/complete": () => [{ type: "error", message: "No model is set up." }] });
    await expect(run("platform.model.ask.v1", { prompt: "Hi" }, bad.c)).rejects.toThrow("No model is set up.");
    expect(bad.calls[0]?.args.maxTokens).toBe(800);
  });

  it("shorten asks condense with a level and a kind, and passes the answer on", async () => {
    const { c, calls } = ctx({ "condense/text": () => ({ text: "Short.", level: "line", words: 1, sourceWords: 90, unchanged: false }) });
    expect(await run("platform.text.shorten.v1", { text: "long words", level: "line", kind: "mail" }, c)).toEqual({ text: "Short.", level: "line", words: 1, sourceWords: 90, unchanged: false });
    expect(await run("platform.text.shorten.v1", { text: "long words" }, c)).toMatchObject({ text: "Short." });
    expect(calls).toEqual([
      { capability: "condense", op: "text", args: { text: "long words", level: "line", kind: "mail" } },
      { capability: "condense", op: "text", args: { text: "long words", level: "short", kind: "text" } },
    ]);
  });
  it("shorten refuses no text, text over 100,000 characters, and an unknown level or kind", async () => {
    const { c, calls } = ctx();
    await refused(run("platform.text.shorten.v1", { text: " " }, c));
    await refused(run("platform.text.shorten.v1", { text: "x".repeat(100_001) }, c));
    await refused(run("platform.text.shorten.v1", { text: "x", level: "tiny" }, c));
    await refused(run("platform.text.shorten.v1", { text: "x", kind: "poem" }, c));
    expect(calls).toEqual([]);
  });

  it("activity reads the log with a bounded limit", async () => {
    const { c, calls } = ctx({ "activity.read/list": () => ({ items: [{ id: 1 }] }) });
    expect(await run("platform.activity.recent.v1", { limit: 1000 }, c)).toEqual({ items: [{ id: 1 }] });
    expect(calls[0]).toEqual({ capability: "activity.read", op: "list", args: { limit: 100 } });
  });

  it("the launcher tools pass the request to the host and its answer back", async () => {
    const settings = { aliases: { "app:x": "x" }, hidden: [], shown: [], pins: [], commands: [] };
    const { c, calls } = ctx({ "shell.launcher/get": () => ({ settings, commands: [] }), "shell.launcher/update": () => ({ settings }) });
    expect(await run("platform.launcher.get.v1", {}, c)).toEqual({ settings, commands: [] });
    const changes = [{ do: "alias", row: "app:x", alias: "x" }];
    expect(await run("platform.launcher.update.v1", { changes }, c)).toEqual({ settings });
    expect(await run("platform.launcher.open.v1", { row: "app:x" }, c)).toEqual({ shown: true });
    const items = [{ title: "Plan it", command: { do: "ask", prompt: "Plan" } }];
    expect(await run("platform.launcher.show.v1", { title: "Ways", items }, c)).toEqual({ shown: true });
    expect(calls).toEqual([
      { capability: "shell.launcher", op: "get", args: {} },
      { capability: "shell.launcher", op: "update", args: { changes } },
      { capability: "shell.launcher", op: "open", args: { row: "app:x", query: undefined } },
      { capability: "shell.launcher", op: "show", args: { title: "Ways", note: undefined, items } },
    ]);
  });

  it("a reminder keeps its text and schedules this app's own fire action with its id", async () => {
    const { c, calls } = ctx({ "schedule/set": () => ({ schedule: { id: "reminder-water", describe: "every 30 minutes", nextAt: 5 } }) });
    expect(await run("platform.reminder.set.v1", { id: "water", text: "Drink water", every: "30m" }, c)).toEqual({ id: "water", text: "Drink water", when: "every 30 minutes", nextAt: 5, every: "30m", undo: { action: "platform.reminder.remove.v1", input: { id: "water" }, title: "Take off “Drink water”" } });
    expect(changes(calls)).toEqual([
      { capability: "storage.kv", op: "set", args: { key: "reminder:water", value: { text: "Drink water", every: "30m" } } },
      { capability: "schedule", op: "set", args: { id: "reminder-water", action: "platform.reminder.fire.v1", input: { id: "water" }, label: "Drink water", every: "30m" } },
    ]);
    const d = ctx();
    const made = await run<{ id: string }>("platform.reminder.set.v1", { text: "Stand up", daily: "09:00", tzOffsetMinutes: 330 }, d.c);
    expect(made.id).toMatch(/^r[a-z0-9]+$/);
    // A new one can be taken back.
    expect(made).toMatchObject({ undo: { action: "platform.reminder.remove.v1", input: { id: made.id }, title: "Take off “Stand up”" } });
    expect(changes(d.calls)[1]?.args).toMatchObject({ daily: "09:00", tzOffsetMinutes: 330, input: { id: made.id } });
    const w = ctx();
    expect(await run("platform.reminder.set.v1", { id: "bins", text: "Bins out", daily: "19:00", days: [4, 1, 4] }, w.c)).toMatchObject({ daily: "19:00", days: [1, 4] });
    expect(changes(w.calls).map((x) => x.args)).toMatchObject([{ value: { text: "Bins out", daily: "19:00", days: [1, 4] } }, { daily: "19:00", days: [1, 4] }]);
    expect(await run("platform.reminder.set.v1", { text: "x", daily: "19:00", days: [0, 1, 2, 3, 4, 5, 6] }, w.c)).not.toHaveProperty("days");
    for (const days of [[], [7], ["mon"], 1]) await refused(run("platform.reminder.set.v1", { text: "x", daily: "09:00", days }, w.c));
    await refused(run("platform.reminder.set.v1", { text: "x", every: "2h", days: [1] }, w.c));
    await refused(run("platform.reminder.set.v1", { text: "x" }, d.c));
    await refused(run("platform.reminder.set.v1", { text: "x", every: "30m", daily: "09:00" }, d.c));
    await refused(run("platform.reminder.set.v1", { text: "x", daily: "25:00" }, d.c));
    await refused(run("platform.reminder.set.v1", { id: "a b", text: "x", every: "1h" }, d.c));
  });
  it("the same words for the same time are one reminder, and anything else is another", async () => {
    vi.useFakeTimers({ now: Date.parse("2026-12-24T10:00:00Z") });
    try {
      const kept: Record<string, unknown> = {}, timers = new Map<string, Args>();
      const { c } = ctx({
        "storage.kv/get": (a) => ({ value: kept[a.key as string] ?? null }), "storage.kv/set": (a) => { kept[a.key as string] = JSON.parse(JSON.stringify(a.value)); return {}; },
        "schedule/set": (a) => { timers.set(a.id as string, a); return { schedule: { ...a, describe: "said", nextAt: 5 } }; }, "schedule/list": () => ({ schedules: [...timers.values()].map((t) => ({ ...t, describe: "said", nextAt: 5 })) }),
      });
      const set = (input: Args) => run<Args & { id: string }>("platform.reminder.set.v1", input, c);
      const asks: Args[] = [
        { text: "Pay", at: "2026-12-26T09:00Z" }, { text: "Pay", at: "2026-12-26T10:00Z" }, { text: "Pay", at: "2026-12-26T09:00Z", repeats: "month" }, { text: "Pay", at: "2026-12-26T09:00Z", about: { app: "dev.mini.bills", params: { bill: "b1" } } },
        { text: "Pay", daily: "09:00", tzOffsetMinutes: 0 }, { text: "Pay", daily: "09:00", tzOffsetMinutes: 330 }, { text: "Pay", daily: "09:00", days: [1], tzOffsetMinutes: 0 }, { text: "Pay", every: "2h" }, { text: "Tea", inMinutes: 10 },
      ];
      const first = [];
      for (const a of asks) { const r = await set(a); expect(r).not.toHaveProperty("already"); first.push(r.id); vi.advanceTimersByTime(1); }
      expect(new Set(first).size).toBe(asks.length);
      for (const [i, a] of asks.entries()) expect(await set(a)).toMatchObject({ id: first[i], already: true, undo: null });
      expect(timers.size).toBe(asks.length);
      // A while later "in 10 minutes" is another time, and an id always means that reminder.
      vi.advanceTimersByTime(120_000);
      expect((await set({ text: "Tea", inMinutes: 10 })).id).not.toBe(first[8]);
      expect(await set({ id: "own", text: "Pay", every: "2h" })).toMatchObject({ id: "own", undo: { action: "platform.reminder.remove.v1" } });
    } finally { vi.useRealTimers(); }
  });
  it("a repeating reminder is listed with how it was asked for, so it can be changed; one from before is listed without", async () => {
    const { c } = ctx({
      "schedule/list": () => ({ schedules: ["water", "old"].map((id) => ({ id: `reminder-${id}`, action: "platform.reminder.fire.v1", describe: "Daily at 09:00", nextAt: 9, input: { id } })) }),
      "storage.kv/get": (a) => ({ value: a.key === "reminder:water" ? { text: "Drink water", daily: "09:00" } : { text: "Old" } }),
    });
    expect(await run("platform.reminder.list.v1", {}, c)).toEqual({ reminders: [{ id: "water", text: "Drink water", when: "Daily at 09:00", nextAt: 9, daily: "09:00" }, { id: "old", text: "Old", when: "Daily at 09:00", nextAt: 9 }] });
  });
  describe("skipping the next time of one that repeats", () => {
    const T = (s: string) => Date.parse(s), KEY = "reminder:x";
    const host = (nextAt: number, value: unknown) => {
      const kept: Record<string, unknown> = { [KEY]: value }, times = { nextAt };
      const x = ctx({
        "storage.kv/get": (a) => ({ value: kept[a.key as string] ?? null }), "storage.kv/set": (a) => { kept[a.key as string] = a.value; return {}; },
        "schedule/set": () => ({ schedule: { id: "reminder-x", describe: "said", nextAt: times.nextAt } }),
        "schedule/list": () => ({ schedules: [{ id: "reminder-x", action: "platform.reminder.fire.v1", describe: "said", nextAt: times.nextAt, input: { id: "x" } }] }),
      });
      const listed = async () => (await run<{ reminders: Args[] }>("platform.reminder.list.v1", {}, x.c)).reminders[0];
      const fire = async (now: string, kind = "app") => { vi.setSystemTime(T(now)); (x.c as unknown as { actor: unknown }).actor = { kind, appId: "dev.mini.platform" }; return (await run<{ shown: boolean }>("platform.reminder.fire.v1", { id: "x" }, x.c)).shown; };
      return { ...x, kept, times, listed, fire };
    };
    beforeEach(() => { vi.useFakeTimers({ now: T("2026-12-24T10:00:00Z") }); });
    afterEach(() => { vi.useRealTimers(); });

    it.each([
      ["every day", { daily: "09:00", tzOffsetMinutes: 330 }, "2026-12-25T03:30Z", "2026-12-26T03:30Z"],
      // Friday 25 December and Monday 28 December where the person is, a day earlier in UTC.
      ["on chosen weekdays", { daily: "01:00", days: [1, 5], tzOffsetMinutes: 330 }, "2026-12-24T19:30Z", "2026-12-27T19:30Z"],
      ["once a week", { daily: "19:00", days: [4], tzOffsetMinutes: 0 }, "2026-12-24T19:00Z", "2026-12-31T19:00Z"],
      ["every 2 hours", { every: "2h" }, "2026-12-24T11:15Z", "2026-12-24T13:15Z"],
    ])("%s: the timer does not show the skipped one, and shows the one after", async (_name, when, first, second) => {
      const h = host(T(first), { text: "X", ...when });
      const set = await run("platform.reminder.set.v1", { id: "x", text: "X", ...when, skip: true }, h.c);
      expect(set).toMatchObject({ nextAt: T(second), skipped: true, undo: { action: "platform.reminder.restore.v1", input: { id: "x", kept: { text: "X" } } } });
      expect((set.undo as { input: { kept: object } }).input.kept).not.toHaveProperty("skip");
      const { tzOffsetMinutes, ...how } = when as Args;
      expect(h.kept[KEY]).toEqual({ text: "X", ...how, ...(tzOffsetMinutes === undefined ? {} : { zone: expect.anything() }), at: T(second), from: T(second), skip: T(first) });
      expect(await h.listed()).toMatchObject({ nextAt: T(second), skipped: true });
      expect(await h.fire(first)).toBe(false);
      expect(h.calls.some((c) => c.op === "toast" || c.op === "remove")).toBe(false);
      expect(h.kept[KEY]).toMatchObject({ skip: T(first) });
      expect(await h.listed()).not.toHaveProperty("skipped");
      expect(await h.fire(second)).toBe(true);
    });
    it("one skipped while Mini was closed is not shown late, one after it is", async () => {
      const h = host(0, { text: "X", daily: "09:00", skip: { at: T("2026-12-25T09:00Z"), next: T("2026-12-26T09:00Z") } });
      expect(await h.fire("2026-12-25T22:00Z")).toBe(false);
      expect(await h.fire("2026-12-25T22:00Z", "agent")).toBe(true);
      // Hours late, it is told with the others that were missed, a minute on.
      expect(await h.fire("2026-12-26T15:00Z")).toBe(false);
      expect(await run("platform.reminder.fire.v1", { id: "missed-summary", summary: true }, h.c)).toEqual({ shown: true });
    });
    it("set again without it, the next time is back; taken off, Undo keeps it skipped", async () => {
      const skip = { at: T("2026-12-24T11:15Z"), next: T("2026-12-24T13:15Z") }, h = host(skip.at, { text: "X", every: "2h", skip });
      expect(await run("platform.reminder.set.v1", { id: "x", text: "X", every: "2h" }, h.c)).toMatchObject({ nextAt: skip.at, undo: { input: { kept: { every: "2h", at: skip.next, skip: skip.at } } } });
      expect(h.kept[KEY]).toEqual({ text: "X", every: "2h", at: skip.at, from: skip.at });
      expect(await h.listed()).toMatchObject({ nextAt: skip.at });
    });
    it("new words keep it skipped, and other times start afresh", async () => {
      const at = T("2026-12-24T13:15Z"), skip = T("2026-12-24T11:15Z"), h = host(0, { text: "X", every: "2h", at, from: at, skip });
      expect(await run("platform.reminder.set.v1", { id: "x", text: "Y", every: "2h", skip: true }, h.c)).toMatchObject({ nextAt: at, skipped: true });
      expect(h.kept[KEY]).toEqual({ text: "Y", every: "2h", at, from: at, skip });
      await run("platform.reminder.set.v1", { id: "x", text: "Y", every: "3h" }, h.c);
      expect(h.kept[KEY]).toEqual({ text: "Y", every: "3h" });
    });
    it("every month: it moves to the month after, on its own day, and Undo gives the moment back", async () => {
      const again = { repeats: "month", day: 31, minute: 540, zone: "Europe/Berlin" }, at = T("2027-01-31T08:00Z"), h = host(0, { text: "Rent", at, again });
      const set = await run("platform.reminder.set.v1", { id: "x", text: "Rent", at: "2027-01-31T08:00:00Z", repeats: "month", day: 31, timeZone: "Europe/Berlin", skip: true }, h.c);
      expect(set).toMatchObject({ when: "Every month", nextAt: T("2027-02-28T08:00Z"), day: 31 });
      expect(h.kept[KEY]).toEqual({ text: "Rent", at: T("2027-02-28T08:00Z"), again });
      expect(await h.fire("2027-01-31T08:00:01Z")).toBe(false);
      await run("platform.reminder.restore.v1", (set.undo as { input: unknown }).input, h.c);
      expect(h.kept[KEY]).toEqual({ text: "Rent", at, again });
    });
    it("is refused for one that comes once or once a year", async () => {
      await refused(run("platform.reminder.set.v1", { text: "x", inMinutes: 5, skip: true }, ctx().c));
      await refused(run("platform.reminder.set.v1", { text: "x", at: "2027-01-31T08:00:00Z", repeats: "year", skip: true }, ctx().c));
    });
  });
  describe("a reminder for one moment", () => {
    const NOW = Date.parse("2026-12-24T11:20:30Z"), AT = Date.parse("2026-12-24T17:00:00Z");
    const timer = (o: Record<string, (a: Args) => unknown> = {}) => { const x = ctx(o); (x.c as unknown as { actor: unknown }).actor = { kind: "app", appId: "dev.mini.platform" }; return x; };
    const kept = (at: number) => ({ "storage.kv/get": () => ({ value: { text: "Call mum", at } }) });
    beforeEach(() => { vi.useFakeTimers({ now: NOW }); });
    afterEach(() => { vi.useRealTimers(); });

    it("a timer is asked for in minutes from now, never beside another time", async () => {
      const { c, calls } = ctx();
      expect(await run("platform.reminder.set.v1", { id: "tea", text: "Tea", inMinutes: 10 }, c)).toEqual({ id: "tea", text: "Tea", when: "Once", nextAt: NOW + 600_000, undo: { action: "platform.reminder.remove.v1", input: { id: "tea" }, title: "Take off “Tea”" } });
      expect(changes(calls)[0]).toMatchObject({ op: "set", args: { key: "reminder:tea", value: { text: "Tea", at: NOW + 600_000 } } });
      await refused(run("platform.reminder.set.v1", { text: "x", inMinutes: 5, at: "2026-12-24T22:30+05:30" }, c));
      await refused(run("platform.reminder.set.v1", { text: "x", inMinutes: 5, every: "1h" }, c));
    });
    it("waits as long as it is until then, and says when that is", async () => {
      const { c, calls } = ctx();
      expect(await run("platform.reminder.set.v1", { id: "mum", text: "Call mum", at: "2026-12-24T22:30+05:30" }, c)).toEqual({ id: "mum", text: "Call mum", when: "Once", nextAt: AT, undo: { action: "platform.reminder.remove.v1", input: { id: "mum" }, title: "Take off “Call mum”" } });
      expect(changes(calls)).toEqual([
        { capability: "storage.kv", op: "set", args: { key: "reminder:mum", value: { text: "Call mum", at: AT } } },
        { capability: "schedule", op: "set", args: { id: "reminder-mum", action: "platform.reminder.fire.v1", input: { id: "mum" }, label: "Call mum", every: 340, catchUp: true } },
      ]);
    });
    it("shows once and is gone", async () => {
      vi.setSystemTime(AT + 2_000);
      const { c, calls } = timer(kept(AT));
      expect(await run("platform.reminder.fire.v1", { id: "mum" }, c)).toEqual({ shown: true });
      expect(calls.slice(1)).toEqual([
        { capability: "schedule", op: "remove", args: { id: "reminder-mum" } },
        { capability: "notify", op: "toast", args: { text: "Reminder: Call mum", deliver: true } },
        { capability: "storage.kv", op: "delete", args: { key: "reminder:mum" } },
        // It is no longer set, and waits to be marked as done.
        { capability: "storage.kv", op: "get", args: { key: "reminders-came" } },
        { capability: "storage.kv", op: "compareExchange", args: { key: "reminders-came", expected: { present: true, value: { text: "Call mum", at: AT } }, replacement: { present: true, value: [{ id: "mum", text: "Call mum", at: AT + 2_000 }] } } },
      ]);
    });
    it("one that comes every month is shown, then waits for the next, on its own day", async () => {
      vi.setSystemTime(Date.parse("2026-01-20T09:00:00Z"));
      const set = ctx();
      expect(await run("platform.reminder.set.v1", { id: "rent", text: "Pay rent", at: "2026-01-31T09:00+01:00", repeats: "month", timeZone: "europe/berlin" }, set.c))
        .toMatchObject({ id: "rent", text: "Pay rent", when: "Every month", nextAt: Date.parse("2026-01-31T08:00Z"), repeats: "month", day: 31, timeZone: "Europe/Berlin" });
      const value = (changes(set.calls)[0]?.args as { value: unknown } | undefined)?.value;
      expect(value).toEqual({ text: "Pay rent", at: Date.parse("2026-01-31T08:00Z"), again: { repeats: "month", day: 31, minute: 540, zone: "Europe/Berlin" } });
      vi.setSystemTime(Date.parse("2026-01-31T08:00:01Z"));
      const { c, calls } = timer({ "storage.kv/get": () => ({ value }) });
      expect(await run("platform.reminder.fire.v1", { id: "rent" }, c)).toEqual({ shown: true });
      expect(calls.map((x) => `${x.capability} ${x.op}`)).toEqual(["storage.kv get", "schedule remove", "notify toast", "storage.kv set", "schedule set", "storage.kv get", "storage.kv compareExchange"]);
      expect(calls[3]?.args).toMatchObject({ value: { at: Date.parse("2026-02-28T08:00Z"), again: { day: 31 } } });
    });
    it("one missed for months is shown once; a zone left out is the offset of its time", async () => {
      const again = { repeats: "year", day: 5, minute: 540, zone: 60 }, at = Date.parse("2024-03-05T08:00Z");
      vi.setSystemTime(Date.parse("2026-12-24T11:00Z"));
      const { c, calls } = timer({ "storage.kv/get": () => ({ value: { text: "Renew", at, again } }) });
      // Told with the others that were missed, in one notice a minute on; it moves on once all the same.
      expect(await run("platform.reminder.fire.v1", { id: "mum" }, c)).toEqual({ shown: false });
      expect(calls.filter((x) => x.op === "toast")).toHaveLength(0);
      expect(calls.some((x) => x.capability === "schedule" && x.op === "set" && x.args.id === "reminder-missed")).toBe(true);
      expect(calls.find((x) => x.op === "set")?.args).toMatchObject({ value: { at: Date.parse("2027-03-05T08:00Z") } });
      const set = ctx();
      await run("platform.reminder.set.v1", { text: "Renew", at: "2027-03-05T09:00+01:00", repeats: "year" }, set.c);
      expect(changes(set.calls)[0]?.args).toMatchObject({ value: { again } });
    });
    it("keeps what it is about, gives it to the notice, and takes nothing that cannot be opened", async () => {
      const about = { app: "dev.mini.notes", params: { noteId: "n1" }, workspace: "local:ws_1" }, set = ctx();
      expect(await run("platform.reminder.set.v1", { id: "mum", text: "Budget", at: "2026-12-24T17:00Z", about }, set.c)).toMatchObject({ when: "Once", about });
      const value = (changes(set.calls)[0]?.args as { value: Record<string, unknown> } | undefined)?.value;
      expect(value?.about).toEqual(about);
      vi.setSystemTime(AT + 2_000);
      const { c, calls } = timer({ "storage.kv/get": () => ({ value }), "schedule/list": () => ({ schedules: [{ id: "reminder-mum", action: "platform.reminder.fire.v1", input: { id: "mum" } }] }) });
      expect(await run("platform.reminder.list.v1", {}, c)).toMatchObject({ reminders: [{ id: "mum", about }] });
      await run("platform.reminder.fire.v1", { id: "mum" }, c);
      expect(calls.find((x) => x.op === "toast")?.args).toEqual({ text: "Reminder: Budget", deliver: true, view: { viewId: "reminder", params: { about } } });
      for (const bad of ["x", {}, { app: "dev.mini.notes" }, { app: "dev.mini.browser", url: "javascript:alert(1)" }, { app: "a b", params: {} }, { app: "dev.mini.notes", params: { x: "y".repeat(5_000) } }])
        await refused(run("platform.reminder.set.v1", { text: "x", inMinutes: 5, about: bad }, ctx().c));
    });
    it("refuses a repeat it does not know, or one with no first time", async () => {
      for (const x of [{ at: "2026-12-25T09:00Z", repeats: "decade" }, { inMinutes: 5, repeats: "month" }, { daily: "09:00", repeats: "month" }, { at: "2026-12-25T09:00Z", repeats: "month", timeZone: "Mars/Base" }, { at: "2026-12-25T09:00Z", repeats: "month", day: 32 }])
        await refused(run("platform.reminder.set.v1", { text: "x", ...x }, ctx().c));
    });
    it("a window that counted it down shows it at its moment, and whoever takes it off is the only one to show it", async () => {
      vi.setSystemTime(AT);
      const first = ctx({ ...kept(AT), "schedule/remove": () => ({ removed: true }) }), second = ctx({ ...kept(AT), "schedule/remove": () => ({ removed: false }) });
      expect(await run("platform.reminder.fire.v1", { id: "mum", due: true }, first.c)).toEqual({ shown: true });
      expect(first.calls.map((x) => `${x.capability}/${x.op}`)).toEqual(["storage.kv/get", "schedule/remove", "notify/toast", "storage.kv/delete", "storage.kv/get", "storage.kv/compareExchange"]);
      expect(await run("platform.reminder.fire.v1", { id: "mum", due: true }, second.c)).toEqual({ shown: false });
      expect(second.calls.map((x) => `${x.capability}/${x.op}`)).toEqual(["storage.kv/get", "schedule/remove"]);
    });
    it("a window that asks too early, or for one that repeats, changes nothing", async () => {
      const early = ctx(kept(AT)), repeats = ctx({ "storage.kv/get": () => ({ value: { text: "Drink water" } }) });
      expect(await run("platform.reminder.fire.v1", { id: "mum", due: true }, early.c)).toEqual({ shown: false });
      expect(await run("platform.reminder.fire.v1", { id: "mum", due: true }, repeats.c)).toEqual({ shown: false });
      expect([...early.calls, ...repeats.calls].map((x) => `${x.capability}/${x.op}`)).toEqual(["storage.kv/get", "storage.kv/get"]);
    });
    it("is kept for another try when the message could not be shown", async () => {
      vi.setSystemTime(AT + 2_000);
      const { c, calls } = timer({ ...kept(AT), "schedule/remove": () => ({ removed: true }), "notify/toast": () => { throw new Error("no"); } });
      await expect(run("platform.reminder.fire.v1", { id: "mum" }, c)).rejects.toThrow("no");
      expect(calls.at(-1)).toMatchObject({ capability: "schedule", op: "set", args: { every: 1 } });
      expect(calls.some((x) => x.op === "delete")).toBe(false);
    });
    it("reaches a day further than the timer goes in steps, showing nothing on the way", async () => {
      const far = NOW + 10 * 86_400_000;
      const set = ctx();
      await run("platform.reminder.set.v1", { id: "mum", text: "Call mum", at: new Date(far).toISOString() }, set.c);
      expect(changes(set.calls)[1]?.args.every).toBe(7 * 24 * 60);
      vi.setSystemTime(NOW + 7 * 86_400_000);
      const { c, calls } = timer(kept(far));
      expect(await run("platform.reminder.fire.v1", { id: "mum" }, c)).toEqual({ shown: false });
      expect(calls.at(-1)).toMatchObject({ capability: "schedule", op: "set", args: { every: 3 * 24 * 60 + 1 } });
    });
    it("shown by hand before its time, it still comes at its time", async () => {
      const { c, calls } = ctx(kept(AT));
      expect(await run("platform.reminder.fire.v1", { id: "mum" }, c)).toEqual({ shown: true });
      expect(calls.map((x) => `${x.capability}/${x.op}`)).toEqual(["storage.kv/get", "notify/toast"]);
    });
    it("lists its own moment, not the timer's next look", async () => {
      const { c } = ctx({ ...kept(AT), "schedule/list": () => ({ schedules: [{ id: "reminder-mum", action: "platform.reminder.fire.v1", describe: "Every 340 minutes", nextAt: 9, input: { id: "mum" } }] }) });
      expect(await run("platform.reminder.list.v1", {}, c)).toEqual({ reminders: [{ id: "mum", text: "Call mum", when: "Once", nextAt: AT }] });
    });
    it("refuses a time that has passed, one without its offset, one over a year away and two ways of saying when", async () => {
      const { c, calls } = ctx();
      for (const when of [{ at: "2026-12-24T11:00:00Z" }, { at: "2026-12-24T17:00" }, { at: "2028-01-01T09:00Z" }, { at: "2026-12-24T17:00Z", every: "1h" }]) await refused(run("platform.reminder.set.v1", { text: "x", ...when }, c));
      expect(calls).toEqual([]);
    });
  });
  it("an earlier reminder comes back as it was: one changed, or taken off", async () => {
    // Both ways back count from now, so the clock stands still between them.
    vi.useFakeTimers({ now: Date.now(), toFake: ["Date"] });
    onTestFinished(() => { vi.useRealTimers(); });
    const day = 86_400_000, first = Math.ceil(Date.now() / day) * day + 7 * day + 9 * 3_600_000;
    for (const was of [
      { text: "Pay rent", at: first, again: { repeats: "month", day: new Date(first).getUTCDate(), minute: 9 * 60 + 330, zone: 330 } }, { text: "Call mum", at: first, about: { app: "dev.mini.notes", params: { noteId: "n1" } } },
      { text: "Stand up", daily: "09:00", days: [1, 4], tzOffsetMinutes: 330 }, { text: "Drink water", every: "30m" },
    ]) {
      const { c } = ctx({ "storage.kv/get": () => ({ value: was }), "schedule/remove": () => ({ removed: true }) });
      const { undo } = await run<{ undo: { action: string; input: Args } }>("platform.reminder.remove.v1", { id: "one" }, c);
      // Of one that was changed it also says what the change left (here the stand-in keeps the old one).
      expect((await run<{ undo: unknown }>("platform.reminder.set.v1", { id: "one", text: "Other", every: "1h" }, c)).undo).toEqual({ ...undo, input: { ...undo.input, expected: expect.objectContaining({ text: was.text }) } });
      expect(undo).toMatchObject({ action: "platform.reminder.restore.v1", title: `Bring back “${was.text}”` });
      const back = ctx();
      await run(undo.action, undo.input, back.c);
      // One counted from its last time also keeps when that was to be, and an offset is the zone it is in.
      const { tzOffsetMinutes, ...rest } = was as Args;
      expect(changes(back.calls)[0]?.args.value).toEqual({ ...rest, ...(tzOffsetMinutes === undefined ? {} : { zone: tzOffsetMinutes }), ...(was.every ? { at: expect.any(Number), from: expect.any(Number) } : {}) });
    }
    // The distance from UTC of an older daily one is not known, so nothing is promised.
    const { c } = ctx({ "storage.kv/get": () => ({ value: { text: "Old", daily: "09:00" } }), "schedule/remove": () => ({ removed: true }) });
    expect(await run("platform.reminder.remove.v1", { id: "one" }, c)).toEqual({ removed: true });
  });
  it("reminders list, remove and fire", async () => {
    const { c, calls } = ctx({
      "schedule/list": () => ({ schedules: [{ id: "reminder-water", action: "platform.reminder.fire.v1", describe: "every 30 minutes", nextAt: 9, input: { id: "water" } }, { id: "other", action: "x.v1", input: {} }] }),
      "schedule/remove": () => ({ removed: true }),
      "storage.kv/get": (a) => ({ value: a.key === "reminder:water" ? { text: "Drink water" } : null }),
    });
    expect(await run("platform.reminder.list.v1", {}, c)).toEqual({ reminders: [{ id: "water", text: "Drink water", when: "every 30 minutes", nextAt: 9 }] });
    expect(await run("platform.reminder.fire.v1", { id: "water" }, c)).toEqual({ shown: true });
    expect(calls.at(-1)).toEqual({ capability: "notify", op: "toast", args: { text: "Reminder: Drink water", deliver: true } });
    expect(await run("platform.reminder.fire.v1", { id: "gone" }, c)).toEqual({ shown: false });
    expect(await run("platform.reminder.remove.v1", { id: "water" }, c)).toEqual({ removed: true });
    expect(calls.slice(-2)).toEqual([
      { capability: "schedule", op: "remove", args: { id: "reminder-water" } },
      { capability: "storage.kv", op: "delete", args: { key: "reminder:water" } },
    ]);
  });
});
