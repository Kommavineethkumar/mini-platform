import { describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import { checkManifest } from "@mini/sdk/vite";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { needsYouWidget, runsWidget } from "../src/core/widgets";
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
    expect(manifest.widgets.map((w) => [w.id, se[w.action]])).toEqual([["runs", "none"], ["needs-you", "none"]]);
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

  it("ask.agent intent params become a launch (prefill + attachments)", () => {
    const l = parseLaunch({ intent: "ask.agent", data: { prompt: "Explain this error", attachments: [{ kind: "terminal", title: "zsh · mini", text: "error[E0308]" }, { kind: "page", title: "Docs", url: "https://a.example" }] }, from: "dev.mini.terminal" });
    expect(l.prefill).toBe("Explain this error");
    expect(l.send).toBe(false);
    expect(l.attachments).toEqual([{ kind: "terminal", label: "zsh · mini", text: "error[E0308]" }, { kind: "page", label: "Docs", text: "URL: https://a.example" }]);
    expect(l.source).toBe("intent");
  });

  it("a shared page or text becomes context, with no prompt", () => {
    const l = parseLaunch({ intent: "share.url", data: { url: "https://a.example/post", title: "Calm", excerpt: "Body." } });
    expect(l.prefill).toBe("");
    expect(l.attachments).toEqual([{ kind: "page", label: "Calm", text: "Title: Calm\nURL: https://a.example/post\n\nBody." }]);
    expect(parseLaunch({ intent: "share.text", data: { text: "some words" } }).attachments).toEqual([{ kind: "text", label: "Shared text", text: "some words" }]);
  });
});
