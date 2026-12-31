import { describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import { checkManifest } from "@mini/sdk/vite";
import manifest from "../manifest.json";
import worker from "../src/worker";
import widgetWorker from "../src/widget-worker";
import { botsWidget, doingNow, needsYouWidget, runsWidget, type AgentWidget, type FleetBot, type LiveRun } from "../src/core/widgets";
import { botStateLine, failedRunsWait, failuresInARow } from "../src/core/bot-standing-words";
import { parseLaunch } from "../src/core/launch";
import type { Run, RunSummary } from "../src/core/types";

const NOW = 1_800_000_000_000;
const sum = (id: string, status: RunSummary["status"], at: number): RunSummary => ({ id, conversationId: "c1", title: `Run ${id}`, status, startedAt: at, steps: 2, tokens: { inputTokens: 1, outputTokens: 1 }, origin: "ui" });
const run = (id: string, steps: Run["steps"]): Run => ({ ...sum(id, "waiting", NOW - 10), prompt: "p", mode: "ask", research: false, maxSteps: 25, steps, segments: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [] } as unknown as Run);

function kvCtx(kv: Map<string, unknown>) {
  return {
    actor: { kind: "user" as const }, context: { workspace: "local:ws_1" }, settings: {}, log() {}, async invoke() { throw new Error("no"); },
    async cap(cap: string, op: string, args: any) {
      if (cap === "storage.kv" && op === "get") return { value: kv.get(args.key) };
      if (cap === "storage.kv" && op === "set") { kv.set(args.key, args.value); return {}; }
      throw new Error(`unexpected ${cap}/${op}`);
    },
  } as unknown;
}

describe("Agent widgets and intent", () => {
  it("answers its widgets from a small worker of their own, with the very handlers the large one has", () => {
    expect(manifest.entry.widgetWorker).toBe("widget-worker.js");
    expect(Object.keys(widgetWorker).sort()).toEqual(manifest.widgets.map((w) => w.action).sort());
    expect(worker).toMatchObject(widgetWorker);
  });

  it("declares its widgets on none actions and ask.agent on the panel", () => {
    expect(checkManifest(manifest)).toEqual([]);
    const se = Object.fromEntries(manifest.actions.map((a) => [a.id, a.sideEffect]));
    expect(manifest.widgets.map((w) => [w.id, se[w.action]])).toEqual([["runs", "none"], ["needs-you", "none"], ["bots", "none"]]);
    expect(manifest.widgets.find((w) => w.id === "bots")).toMatchObject({ title: "Bots", action: "agent.widget.bots.v1", refreshSec: 30 });
    for (const id of ["agent.conversations.search.v1", "agent.bots.list.v1", "agent.widget.bots.v1"]) expect(manifest.actions.find((a) => a.id === id)).toMatchObject({ sideEffect: "none", handler: "worker" });
    expect(manifest.intents.map((i) => [i.intent, i.view])).toEqual([["ask.agent", "panel"], ["share.url", "panel"], ["share.text", "panel"]]);
    for (const a of manifest.actions.filter((x) => x.handler === "worker")) expect(typeof (worker as never)[a.id]).toBe("function");
  });

  const actionIds = new Set(manifest.actions.map((a) => a.id));
  const offered = (w: AgentWidget) => [...(w.actions ?? []), ...(w.items ?? []).flatMap((i) => (i.action ? [i.action] : [])), ...(w.add ? [w.add] : [])];
  const going = (steps: Partial<Run["steps"][number]>[], over: Partial<Run> = {}) => ({ run: { steps, ...over } as LiveRun["run"] });

  it("Agent runs: what is going first, in words and for how long, then the latest that ended", () => {
    const w = runsWidget(
      [{ ...sum("r1", "done", NOW - 600_000), endedAt: NOW - 420_000 }, sum("r2", "running", NOW - 240_000), { ...sum("r3", "error", NOW - 50), error: "No model is set up." }, sum("r4", "waiting", NOW - 9_000_000)], { limit: 3 }, NOW, undefined,
      new Map([["r2", going([{ status: "ok", title: "Read a note" }, { status: "running", title: "Search notes" }])]]));
    expect(checkWidgetData(w)).toBeNull();
    expect(w.items?.map((i) => [i.id, i.subtitle, i.badge, i.tint])).toEqual([
      ["r4", "2 h 30 min · Waiting for you", "Needs you", "warn"], ["r2", "4 min · Search notes", undefined, "agent"], ["r3", "No model is set up.", "Failed", "danger"],
    ]);
    expect(w.items?.[1]?.open).toEqual({ app: "dev.mini.agent", view: "main", params: { conversationId: "c1" } });
    expect([w.value, w.subtitle]).toEqual([2, "going now"]);
    expect(w.glance).toEqual({ text: "1 needs you", icon: "hand", tint: "warn" });
    expect(runsWidget([{ ...sum("r1", "done", NOW - 600_000), endedAt: NOW - 420_000 }], undefined, NOW).items?.[0]).toMatchObject({ subtitle: "Ran for 3 min", badge: "Done", time: NOW - 420_000 });
    expect(runsWidget([{ ...sum("r1", "error", NOW), error: "<html><head><title>403 Forbidden</title></head></html>" }], undefined, NOW).items?.[0]?.subtitle).toMatch(/^The AI service did not send an answer that Mini can read\./);
    const empty = runsWidget([], undefined, NOW);
    expect(checkWidgetData(empty)).toBeNull();
    expect(empty).toMatchObject({ kind: "empty", add: { id: "agent.ask.v1", field: "prompt" } });
  });

  it("Agent runs: a run with a plan or a list says which part it is on", () => {
    const todo = [{ id: "a", text: "Read", status: "done" }, { id: "b", text: "Group them", status: "in_progress" }] as Run["todo"];
    expect(doingNow({ steps: [], todo })).toBe("Step 2 of 2: Group them");
    expect(doingNow({ steps: [], plan: { status: "executing", steps: [{ id: "1", text: "Draft", status: "in_progress" }] } as Run["plan"], todo })).toBe("Step 1 of 1: Draft");
    expect(doingNow({ steps: [] })).toBe("Thinking");
    expect(doingNow(undefined)).toBe("Thinking");
  });

  it("Agent runs: one run going has Pause on the widget, several have it on their rows, and it turns into Resume", () => {
    const one = runsWidget([sum("r1", "running", NOW - 5), sum("r2", "done", NOW - 50)], undefined, NOW);
    expect(one.actions).toEqual([{ id: "agent.run.pause.v1", label: "Pause run", icon: "pause", input: { task: "r1" }, done: "Pauses at its next step", undo: { id: "agent.run.pause.v1", input: { task: "r1", resume: true } } }]);
    expect(one.items?.some((i) => i.action)).toBe(false);
    const two = runsWidget([sum("r1", "running", NOW - 5), { ...sum("r2", "running", NOW - 50), origin: "worker" }], undefined, NOW, undefined, new Map([["r1", { asked: "pause" }]]));
    expect(two.actions).toBeUndefined();
    expect(two.items?.map((i) => i.action?.label)).toEqual(["Resume", "Pause"]);
    expect(two.items?.[0]?.subtitle).toBe("under a minute · Pausing at its next step");
    expect(two.items?.[1]?.action?.done).toContain("it stops");
    const held = runsWidget([sum("r1", "running", NOW - 5)], undefined, NOW, undefined, new Map([["r1", going([], { paused: true })]]));
    expect(held.actions?.[0]).toMatchObject({ label: "Resume run", input: { task: "r1", resume: true } });
    expect(held.items?.[0]?.subtitle).toContain("Paused");
    // A sub-task waits with the run that started it, and a run that ended has nothing to pause.
    const sub = runsWidget([sum("p", "running", NOW - 50), { ...sum("c", "running", NOW - 5), parentRunId: "p" }], undefined, NOW);
    expect(sub.actions?.[0]?.input).toEqual({ task: "p" });
    for (const w of [one, two, held, sub]) {
      expect(checkWidgetData(w)).toBeNull();
      for (const a of offered(w)) { expect(actionIds.has(a.id)).toBe(true); expect((a.done ?? "").length).toBeLessThanOrEqual(80); }
      expect(w.glance?.text.length).toBeLessThanOrEqual(24);
    }
    expect(JSON.stringify([one, two, held, sub])).not.toContain("run.cancel");
  });

  it("Needs you: what runs out first on top, questions and budgets too, each leading to where it is decided", () => {
    const step = (id: string, status: string, request?: string, exp?: number, over: object = {}) => ({ id, kind: "tool", title: `Step ${id}`, status, request, requestExpiresAt: exp, startedAt: NOW - 5, ...over }) as unknown as Run["steps"][number];
    const w = needsYouWidget([
      run("r1", [step("s1", "waiting", "req_1"), step("s2", "ok"), step("s3", "waiting", "req_old", NOW - 1), step("s4", "waiting", "req_soon", NOW + 480_000)]),
      { ...run("r2", [step("q", "waiting", undefined, undefined, { ask: { prompt: "Which folder?" }, startedAt: NOW - 90 })]), conversationId: "c2" },
      { ...run("r3", [step("s5", "ok")]), conversationId: "c3", startedAt: NOW - 1 },
    ], undefined, NOW);
    expect(checkWidgetData(w)).toBeNull();
    expect(w.items?.map((i) => [i.title, i.subtitle, i.badge])).toEqual([
      ["Step s4", "Runs out in 8 min · Run r1", "Decide"], ["Which folder?", "Run r2", "Answer"], ["Step s1", "Run r1", "Decide"], ["Run r3", "Waits for you in its chat", "Open"],
    ]);
    expect(w.items?.map((i) => i.open)).toEqual([
      { app: "core", view: "requests", params: { id: "req_soon" } }, { app: "dev.mini.agent", view: "main", params: { conversationId: "c2" } },
      { app: "core", view: "requests", params: { id: "req_1" } }, { app: "dev.mini.agent", view: "main", params: { conversationId: "c3" } },
    ]);
    expect(offered(w)).toEqual([]);
    expect(w.glance).toEqual({ text: "4 waiting for you", icon: "hand", tint: "warn" });
    expect(checkWidgetData(needsYouWidget([], undefined, NOW))).toBeNull();
    // what a bot found by itself is here too, and opens that bot
    const found = needsYouWidget([], undefined, NOW, () => undefined, [{ botId: "bot1", bot: "Juno", id: "upd_1", title: "The photos come a day too late", at: NOW }]);
    expect(checkWidgetData(found)).toBeNull();
    expect(found).toMatchObject({ kind: "list", value: 1, items: [{ title: "The photos come a day too late", subtitle: "Juno found this", badge: "Read", open: { params: { conversationId: "bot1" } } }] });
  });

  it("the worker actions read the run store", async () => {
    const kv = new Map<string, unknown>();
    const ctx = kvCtx(kv);
    const empty = await (worker as any)["agent.widget.runs.v1"]({}, ctx);
    expect(checkWidgetData(empty)).toBeNull();
    expect((await (worker as any)["agent.widget.needs.v1"]({}, ctx)).kind).toBe("empty");
  });

  it("the runs widget reads what a going run is on, and a pause it was asked for", async () => {
    const kv = new Map<string, unknown>([["runs", [sum("r1", "running", NOW)]], ["run:r1", { ...run("r1", [{ id: "s", kind: "tool", title: "Search notes", status: "running", startedAt: NOW } as Run["steps"][number]]), status: "running" }]]);
    const ctx = kvCtx(kv);
    const read = (): Promise<AgentWidget> => (worker as unknown as Record<string, (i: unknown, c: unknown) => Promise<AgentWidget>>)["agent.widget.runs.v1"]?.({}, ctx) ?? Promise.reject(new Error("no action"));
    expect((await read()).items?.[0]?.subtitle).toContain("Search notes");
    kv.set("ctl:r1", { cmd: "pause", at: NOW });
    expect((await read()).actions?.[0]?.label).toBe("Resume run");
  });

  const fleet = (id: string, over: Partial<FleetBot> = {}): FleetBot => ({
    id, title: `Bot ${id}`, role: "Helper", mode: "read", enabled: true, paused: false, circuitState: "closed", consecutiveFailures: 0, deadLetterCount: 0, triggerCount: 1, updatedAt: NOW - 100, ...over,
  });

  it("Bots: stopped first, then failed or failing, then at work, ready, paused and archived", () => {
    const w = botsWidget([
      fleet("calm", { updatedAt: NOW - 1 }),
      fleet("archived", { enabled: false, updatedAt: NOW }),
      fleet("dlq", { deadLetterCount: 2, updatedAt: NOW - 50 }),
      fleet("busy", { lastStatus: "running", updatedAt: NOW - 20 }),
      fleet("open", { circuitState: "open", paused: true, consecutiveFailures: 3, mode: "ask", updatedAt: NOW - 90 }),
      fleet("paused", { paused: true, triggerCount: 0, updatedAt: NOW - 5 }),
      fleet("flaky", { circuitState: "half_open", consecutiveFailures: 1, updatedAt: NOW - 60 }),
    ], { limit: 20 }, NOW);
    expect(checkWidgetData(w)).toBeNull();
    expect(w.items!.map((i) => [i.id, i.badge, i.tint])).toEqual([
      ["open", "Stopped", "danger"],
      ["dlq", "Failed", "warn"],
      ["flaky", "Failing", "warn"],
      ["busy", "Working", "agent"],
      ["calm", "Ready", "ok"],
      ["paused", "Paused", "accent"],
      ["archived", "Archived", "accent"],
    ]);
    expect(w.items!.find((i) => i.id === "open")!.subtitle).toBe("Stopped after repeated failures");
    expect(w.items![0].open).toEqual({ app: "dev.mini.agent", view: "main", params: { conversationId: "open" } });
    expect(w.items!.find((i) => i.id === "calm")!.subtitle).toBe("Helper · Runs by itself");
    expect([w.value, w.subtitle]).toEqual([3, "need a look"]);
    expect(w.glance).toEqual({ text: "3 need a look", icon: "agent", tint: "danger" });
    expect(botsWidget([fleet("a")], undefined, NOW).glance?.text).toBe("1 bot on");
    expect(botsWidget([fleet("a"), fleet("b")], undefined, NOW).glance?.text).toBe("2 bots on");
    expect(botsWidget([fleet("a", { deadLetterCount: 1 })], undefined, NOW).glance?.text).toBe("1 needs a look");
    expect(botsWidget([fleet("a", { deadLetterCount: 1 })], undefined, NOW).items?.[0]?.subtitle).toBe("1 failed run waits for a retry");
    expect(JSON.stringify(w)).not.toMatch(/circuit open|dead letter|triggers? ·/i);
    expect(botsWidget(Array.from({ length: 9 }, (_, i) => fleet(`b${i}`)), undefined, NOW).items).toHaveLength(5);
  });

  it("Bots: a bot's trouble is told in the shared bot words", () => {
    const said = (over: Partial<FleetBot>) => botsWidget([fleet("x", over)], undefined, NOW).items?.[0]?.subtitle;
    expect(said({ circuitState: "open" })).toBe(botStateLine({ why: "circuit" }));
    expect(said({ deadLetterCount: 3 })).toBe(failedRunsWait(3));
    expect(said({ circuitState: "half_open", consecutiveFailures: 2 })).toBe(failuresInARow(2));
  });

  it("the Bots sample in the manifest uses the shared wording", () => {
    const widgets = manifest.widgets as unknown as { preview?: { title?: string; items?: { subtitle?: string }[] } }[];
    const fleetPreview = widgets.find((x) => x.preview?.title === "Bots")?.preview;
    expect(fleetPreview?.items?.[0]?.subtitle).toBe(botStateLine({ why: "circuit" }));
  });

  it("Bots: an empty state that points to Bots", () => {
    const empty = botsWidget([], undefined, NOW);
    expect(checkWidgetData(empty)).toBeNull();
    expect(empty).toMatchObject({ kind: "empty", title: "Bots", empty: { text: "No bots yet. A bot does a job for you by itself. Make one in Bots." } });
  });

  it("agent.widget.bots.v1 reads bots, their health and dead letters from the store", async () => {
    const kv = new Map<string, unknown>();
    const ctx = kvCtx(kv);
    const empty = await (worker as any)["agent.widget.bots.v1"]({}, ctx);
    expect(checkWidgetData(empty)).toBeNull();
    expect(empty.kind).toBe("empty");
    const bot = (id: string, over: Record<string, unknown>): Record<string, unknown> & { id: string; title: string; updatedAt: number; archived?: boolean } => ({ id, title: `Bot ${id}`, bot: true, createdAt: 1, updatedAt: NOW - 10, items: [], history: [], ...over });
    const bots = [bot("ok", { botRole: "Scout", updatedAt: NOW }), bot("broken", { botMode: "ask", botHealth: { consecutiveFailures: 3, circuitOpen: true, totalRuns: 3, successRuns: 0, failedRuns: 3 } }), bot("gone", { archived: true })];
    for (const b of bots) kv.set(`conv:${b.id}`, b);
    kv.set("conversations", [...bots.map((b) => ({ id: b.id, title: b.title, updatedAt: b.updatedAt, bot: true, ...(b.archived ? { archived: true } : {}) })), { id: "chat", title: "A chat", updatedAt: NOW }]);
    kv.set("bot-dlq", [{ id: "d1", conversationId: "ok", source: "webhook", prompt: "p", error: "e", failedAt: 1, attempts: 1, status: "pending" }]);
    const w = await (worker as any)["agent.widget.bots.v1"]({ limit: 10 }, ctx);
    expect(checkWidgetData(w)).toBeNull();
    expect(w.items.map((i: any) => [i.id, i.tint])).toEqual([["broken", "danger"], ["ok", "warn"], ["gone", "accent"]]);
    expect(w.glance.text).toBe("2 need a look");
  });

  describe("a bot's face on a row", () => {
    const rows = (w: AgentWidget) => w.items ?? [];
    /** A widget action as the host calls it. The worker's own type has no index by action id. */
    const call = (id: string, ctx: unknown): Promise<AgentWidget> => (worker as unknown as Record<string, (input: unknown, ctx: unknown) => Promise<AgentWidget>>)[id]?.({}, ctx) ?? Promise.reject(new Error(`no action ${id}`));
    const fleet = (id: string, look?: FleetBot["look"]): FleetBot => ({ id, title: `Bot ${id}`, role: "r", mode: "read", enabled: true, paused: false, circuitState: "closed", consecutiveFailures: 0, deadLetterCount: 0, triggerCount: 0, updatedAt: NOW, ...(look ? { look } : {}) });
    const faces = (m: Record<string, { seed: string; hue?: number; glyph?: string }>) => (id: string) => m[id];

    it("fleet rows carry the bot's avatar: the seed, a hue and a glyph only when set, never a picture", () => {
      const w = botsWidget([fleet("a", { seed: "s1", hue: 0, glyph: "R", picture: true }), fleet("b", { seed: "b" }), fleet("c")], { limit: 10 }, NOW);
      const byId = Object.fromEntries(rows(w).map((i) => [i.id, i]));
      expect(byId.a?.avatar).toEqual({ seed: "s1", hue: 0, glyph: "R" });
      expect(byId.b?.avatar).toEqual({ seed: "b" });
      expect(Object.keys(byId.b?.avatar ?? {})).toEqual(["seed"]);
      expect(byId.c?.avatar).toEqual({ seed: "c" });
      expect(rows(w).every((i) => i.icon === "agent")).toBe(true);
      expect(checkWidgetData(w)).toBeNull();
    });

    it("a run from a bot carries its avatar; one from an ordinary chat has no avatar key", () => {
      const a = { ...sum("r1", "done", NOW - 5), conversationId: "bot1" };
      const b = { ...sum("r2", "done", NOW - 9), conversationId: "chat" };
      const w = runsWidget([a, b], undefined, NOW, faces({ bot1: { seed: "bot1", hue: 40 } }));
      expect(rows(w)[0]?.avatar).toEqual({ seed: "bot1", hue: 40 });
      const second = rows(w)[1];
      expect(second && "avatar" in second).toBe(false);
      expect(rows(w).every((i) => i.icon === "agent")).toBe(true);
    });

    it("a sub-task's run takes the bot of the run it came from", () => {
      const parent = { ...sum("p", "running", NOW - 20), conversationId: "bot1" };
      const child = { ...sum("c", "running", NOW - 5), conversationId: "sub_chat", parentRunId: "p" };
      const w = runsWidget([parent, child], undefined, NOW, faces({ bot1: { seed: "bot1" } }));
      expect(rows(w).map((i) => i.avatar)).toEqual([{ seed: "bot1" }, { seed: "bot1" }]);
    });

    it("a needs-you row carries the avatar of the bot whose run is waiting (the root chat of a sub-task)", () => {
      const step = { id: "s1", kind: "tool", status: "waiting", title: "Send mail", request: "req_1", startedAt: NOW - 1 };
      const direct = { ...run("r1", [step] as never), conversationId: "bot1" };
      const sub = { ...run("r2", [{ ...step, request: "req_2" }] as never), conversationId: "sub", rootConversationId: "bot2" };
      const plain = { ...run("r3", [{ ...step, request: "req_3" }] as never), conversationId: "chat" };
      const w = needsYouWidget([direct, sub, plain], { limit: 10 }, NOW, faces({ bot1: { seed: "bot1" }, bot2: { seed: "bot2", glyph: "Q" } }));
      const byId = Object.fromEntries(rows(w).map((i) => [i.id, i]));
      expect(byId.req_1?.avatar).toEqual({ seed: "bot1" });
      expect(byId.req_2?.avatar).toEqual({ seed: "bot2", glyph: "Q" });
      expect(byId.req_3 && "avatar" in byId.req_3).toBe(false);
      expect(byId.req_1?.icon).toBe("hand");
    });

    it("without a lookup no row has an avatar, so the output is what it was", () => {
      const r = { ...sum("r1", "done", NOW - 5), conversationId: "bot1" };
      expect(JSON.stringify(runsWidget([r], undefined, NOW))).not.toContain("avatar");
      expect(JSON.stringify(needsYouWidget([run("r1", [{ id: "s", kind: "tool", status: "waiting", title: "T", request: "q", startedAt: NOW } as never])], undefined, NOW))).not.toContain("avatar");
    });

    it("through the worker, the runs and fleet widgets show a bot created in the test", async () => {
      const kv = new Map<string, unknown>();
      const ctx = kvCtx(kv);
      const bot = { id: "bw", title: "Watcher", bot: true, createdAt: 1, updatedAt: NOW, items: [], history: [], botIdentity: { look: { hue: 120, glyph: "W" } } };
      kv.set("conv:bw", bot);
      kv.set("conversations", [{ id: "bw", title: "Watcher", updatedAt: NOW, bot: true }, { id: "chat", title: "Chat", updatedAt: NOW }]);
      kv.set("runs", [{ ...sum("r1", "done", NOW - 5), conversationId: "bw" }, { ...sum("r2", "done", NOW - 9), conversationId: "chat" }]);
      const runs = await call("agent.widget.runs.v1", ctx);
      expect(rows(runs)[0]?.avatar).toEqual({ seed: "bw", hue: 120, glyph: "W", icon: "watcher" });
      const plain = rows(runs)[1];
      expect(plain && "avatar" in plain).toBe(false);
      const bots = await call("agent.widget.bots.v1", ctx);
      expect(rows(bots)[0]?.avatar).toEqual({ seed: "bw", hue: 120, glyph: "W", icon: "watcher" });
      expect(checkWidgetData(runs)).toBeNull();
      expect(checkWidgetData(bots)).toBeNull();
    });
  });

  it("ask.agent intent params become a launch (prefill + attachments)", () => {
    const l = parseLaunch({ intent: "ask.agent", data: { prompt: "Explain this error", attachments: [{ kind: "terminal", title: "zsh · mini", text: "error[E0308]" }, { kind: "page", title: "Docs", url: "https://a.example" }] }, from: "dev.mini.terminal" });
    expect(l.prefill).toBe("Explain this error");
    expect(l.send).toBe(false);
    expect(l.attachments).toEqual([{ kind: "terminal", label: "zsh · mini", text: "error[E0308]" }, { kind: "page", label: "Docs", text: "URL: https://a.example", url: "https://a.example/" }]);
    expect(l.source).toBe("intent");
  });

  it("a shared page or text becomes context, with no prompt", () => {
    const l = parseLaunch({ intent: "share.url", data: { url: "https://a.example/post", title: "Calm", excerpt: "Body." } });
    expect(l.prefill).toBe("");
    expect(l.attachments).toEqual([{ kind: "page", label: "Calm", text: "Title: Calm\nURL: https://a.example/post\n\nBody.", url: "https://a.example/post", excerpt: "Body.", from: { kind: "page", url: "https://a.example/post", title: "Calm" } }]);
    expect(parseLaunch({ intent: "share.text", data: { text: "some words" } }).attachments).toEqual([{ kind: "text", label: "Shared text", text: "some words" }]);
  });
});

describe("shared bot words", () => {
  it("count the failed runs that wait and the failures in a row", () => {
    expect(failedRunsWait(1)).toBe("1 failed run waits for a retry");
    expect(failedRunsWait(2)).toBe("2 failed runs wait for a retry");
    expect(failuresInARow(1)).toBe("1 failure in a row");
    expect(failuresInARow(3)).toBe("3 failures in a row");
  });

  it("say a bot's state in words", () => {
    expect(botStateLine({ why: "circuit" })).toBe("Stopped after repeated failures");
    expect(botStateLine({ why: "retry", count: 2 })).toBe(failedRunsWait(2));
    expect(botStateLine({ why: "ready" })).toBe("Ready");
    expect(botStateLine({ why: "step", activity: "x" })).toBe("Working: x");
  });
});
