import { describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import { checkManifest } from "@mini/sdk/vite";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { botsWidget, needsYouWidget, runsWidget, type FleetBot } from "../src/core/widgets";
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
      ["open", "Circuit open", "danger"],
      ["dlq", "2 dead letters", "warn"],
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
    expect(botsWidget(Array.from({ length: 9 }, (_, i) => fleet(`b${i}`)), undefined, NOW).items).toHaveLength(5);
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
    expect(l.attachments).toEqual([{ kind: "page", label: "Calm", text: "Title: Calm\nURL: https://a.example/post\n\nBody.", url: "https://a.example/post", excerpt: "Body." }]);
    expect(parseLaunch({ intent: "share.text", data: { text: "some words" } }).attachments).toEqual([{ kind: "text", label: "Shared text", text: "some words" }]);
  });
});
