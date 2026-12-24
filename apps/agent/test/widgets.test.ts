import { describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import { checkManifest } from "@mini/sdk/vite";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { botsWidget, needsYouWidget, runsWidget, type AgentWidget, type FleetBot } from "../src/core/widgets";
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
  } as any;
}

describe("Agent widgets and intent", () => {
  it("declares its widgets on none actions and ask.agent on the panel", () => {
    expect(checkManifest(manifest)).toEqual([]);
    const se = Object.fromEntries(manifest.actions.map((a) => [a.id, a.sideEffect]));
    expect(manifest.widgets.map((w) => [w.id, se[w.action]])).toEqual([["runs", "none"], ["needs-you", "none"], ["bots", "none"]]);
    expect(manifest.widgets.find((w) => w.id === "bots")).toMatchObject({ title: "Bot fleet", action: "agent.widget.bots.v1", refreshSec: 30 });
    for (const id of ["agent.conversations.search.v1", "agent.bots.list.v1", "agent.widget.bots.v1"]) expect(manifest.actions.find((a) => a.id === id)).toMatchObject({ sideEffect: "none", handler: "worker" });
    expect(manifest.intents.map((i) => [i.intent, i.view])).toEqual([["ask.agent", "panel"], ["share.url", "panel"], ["share.text", "panel"]]);
    for (const a of manifest.actions.filter((x) => x.handler === "worker")) expect(typeof (worker as any)[a.id]).toBe("function");
  });

  it("Agent runs: newest first with status tints, empty when none", () => {
    const w = runsWidget([sum("r1", "done", NOW - 100), sum("r2", "running", NOW - 10), sum("r3", "error", NOW - 50)], { limit: 2 }, NOW);
    expect(checkWidgetData(w)).toBeNull();
    expect(w.items!.map((i) => [i.id, i.badge, i.tint])).toEqual([["r2", "Running", "agent"], ["r3", "Failed", "danger"]]);
    expect(w.items![0]!.open).toEqual({ app: "dev.mini.agent", view: "run", params: { runId: "r2" } });
    expect(w.footer!.text).toBe("1 active · 3 runs");
    const empty = runsWidget([], undefined, NOW);
    expect(checkWidgetData(empty)).toBeNull();
    expect(empty.kind).toBe("empty");
  });

  it("Needs you: waiting steps with live requests open Requests", () => {
    const step = (id: string, status: string, request?: string, exp?: number) => ({ id, kind: "tool", title: `Step ${id}`, status, request, requestExpiresAt: exp, startedAt: NOW - 5 }) as any;
    const w = needsYouWidget([run("r1", [step("s1", "waiting", "req_1"), step("s2", "ok"), step("s3", "waiting", "req_old", NOW - 1)])], undefined, NOW);
    expect(checkWidgetData(w)).toBeNull();
    expect(w.items!.map((i) => i.id)).toEqual(["req_1"]);
    expect(w.items![0]!.open).toEqual({ app: "core", view: "requests", params: { id: "req_1" } });
    expect(checkWidgetData(needsYouWidget([], undefined, NOW))).toBeNull();
  });

  it("the worker actions read the run store", async () => {
    const kv = new Map<string, unknown>();
    const ctx = kvCtx(kv);
    const empty = await (worker as any)["agent.widget.runs.v1"]({}, ctx);
    expect(checkWidgetData(empty)).toBeNull();
    expect((await (worker as any)["agent.widget.needs.v1"]({}, ctx)).kind).toBe("empty");
  });

  const fleet = (id: string, over: Partial<FleetBot> = {}): FleetBot => ({
    id, title: `Bot ${id}`, role: "Helper", mode: "read", enabled: true, paused: false, circuitState: "closed", consecutiveFailures: 0, deadLetterCount: 0, triggerCount: 1, updatedAt: NOW - 100, ...over,
  });

  it("Bot fleet: circuit open first, then dead letters or failing, then active, then paused and archived", () => {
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
      ["open", "Stopped after repeated failures", "danger"],
      ["dlq", "2 failed runs wait for a retry", "warn"],
      ["flaky", "1 failure in a row", "warn"],
      ["calm", "Active", "ok"],
      ["busy", "Running", "agent"],
      ["archived", "Archived", "accent"],
      ["paused", "Paused", "accent"],
    ]);
    expect(w.items!.find((i) => i.id === "open")!.subtitle).toBe("Helper · Asks first · 1 trigger");
    expect(w.items![0]!.open).toEqual({ app: "dev.mini.agent", view: "main", params: { conversationId: "open" } });
    expect(w.footer!.text).toBe("4 active · 3 need attention");
    expect(botsWidget([fleet("a")], undefined, NOW).footer!.text).toBe("1 active bot");
    expect(botsWidget([fleet("a"), fleet("b")], undefined, NOW).footer!.text).toBe("2 active bots");
    expect(botsWidget([fleet("a", { deadLetterCount: 1 })], undefined, NOW).footer!.text).toBe("1 active · 1 needs attention");
    expect(botsWidget([fleet("a", { deadLetterCount: 1 })], undefined, NOW).items?.[0]?.badge).toBe("1 failed run waits for a retry");
    expect((w.items ?? []).map((i) => i.badge).join("|")).not.toMatch(/Circuit open|dead letter/);
    expect(botsWidget(Array.from({ length: 9 }, (_, i) => fleet(`b${i}`)), undefined, NOW).items).toHaveLength(5);
  });

  it("Bot fleet: the badges are the shared bot words", () => {
    const badge = (over: Partial<FleetBot>) => botsWidget([fleet("x", over)], undefined, NOW).items?.[0]?.badge;
    expect(badge({ circuitState: "open" })).toBe(botStateLine({ why: "circuit" }));
    expect(badge({ deadLetterCount: 3 })).toBe(failedRunsWait(3));
    expect(badge({ circuitState: "half_open", consecutiveFailures: 2 })).toBe(failuresInARow(2));
  });

  it("the Bot fleet sample badge in the manifest is the shared circuit wording", () => {
    const widgets = manifest.widgets as unknown as { preview?: { title?: string; items?: { badge?: string }[] } }[];
    const fleetPreview = widgets.find((x) => x.preview?.title === "Bot fleet")?.preview;
    expect(fleetPreview?.items?.[0]?.badge).toBe(botStateLine({ why: "circuit" }));
  });

  it("Bot fleet: an empty state that points to Bot Studio", () => {
    const empty = botsWidget([], undefined, NOW);
    expect(checkWidgetData(empty)).toBeNull();
    expect(empty).toMatchObject({ kind: "empty", title: "Bot fleet", empty: { text: "No bots yet. Open Bot Studio to create one." } });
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
    expect(w.footer.text).toBe("1 active · 2 need attention");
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
      expect(rows(runs)[0]?.avatar).toEqual({ seed: "bw", hue: 120, glyph: "W" });
      const plain = rows(runs)[1];
      expect(plain && "avatar" in plain).toBe(false);
      const bots = await call("agent.widget.bots.v1", ctx);
      expect(rows(bots)[0]?.avatar).toEqual({ seed: "bw", hue: 120, glyph: "W" });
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
