// Settings › Models › Agent harness (flow AGT-57): the pure part. What each runtime speaks, which harness runs new chats
// now, and which default model a choice saves.
import { describe, expect, it } from "vitest";
import type { AcpRegistration, DetectedAgent, DetectedView, ModelProvider } from "../../api/client";
import { BUILTIN, HARNESS_LINES, RUNTIME_PRESETS, builtinModel, currentHarness, harnessKind, harnessReady, modelForHarness, protocolOf, providerOf } from "./harnessLogic";

const need = <T>(v: T | null | undefined): T => {
  if (v === null || v === undefined) throw new Error("missing");
  return v;
};

const reg = (over: Partial<AcpRegistration> = {}): AcpRegistration => ({
  id: "acp_1", name: "Claude Code", allowTurns: true, canSignIn: false,
  status: { checkedAt: 1, authMethodsOffered: false, models: ["sonnet", "opus"], usage: null }, history: [], ...over,
});
const provider = (over: Partial<ModelProvider> = {}): ModelProvider => ({ id: "prov_1", kind: "anthropic", models: ["fast", "smart"], ...over });
const agent = (over: Partial<DetectedAgent> = {}): DetectedAgent => ({
  id: "claude", name: "Claude Code", binaryPath: "/opt/bin/claude", state: "ready", reason: null, registration: reg(), command: "/opt/bin/claude", args: [], ...over,
});
const view = (agents: DetectedAgent[], envProviders: DetectedView["envProviders"] = []): DetectedView => ({ locked: false, agents, envProviders });

describe("protocolOf", () => {
  it("names the protocol the host would pick for each preset", () => {
    expect(RUNTIME_PRESETS.map((p) => [p.label, protocolOf(p.command, p.args)])).toEqual([
      ["Claude", "claude"], ["ChatGPT (Codex)", "codex"], ["Pi", "pi"], ["Antigravity", "acp"], ["OpenCode", "acp"], ["Hermes", "acp"],
    ]);
  });
  it("reads Claude Code only without arguments, from a path too", () => {
    expect(protocolOf("/usr/local/bin/claude", [])).toBe("claude");
    expect(protocolOf("claude", ["--acp"])).toBe("acp");
    expect(protocolOf("my-pi", ["--x", "--mode", "rpc"])).toBe("pi");
    expect(protocolOf("codex", ["exec", "app-server"])).toBe("acp");
  });
});

describe("harnessKind", () => {
  it("knows a registration that came from a detected agent", () => {
    expect(harnessKind(reg(), view([agent()]))).toBe("claude");
    expect(harnessKind(reg({ id: "acp_2", detectedId: "codex" }), view([agent({ id: "codex", registration: null, command: "codex", args: ["app-server"] })]))).toBe("codex");
  });
  it("calls any other registration an external agent", () => {
    expect(harnessKind(reg({ id: "acp_9" }), view([agent()]))).toBe("external");
    expect(harnessKind(reg(), undefined)).toBe("external");
  });
  it("has a line for every kind", () => {
    for (const line of Object.values(HARNESS_LINES)) expect(line.length).toBeGreaterThan(20);
    expect(HARNESS_LINES.pi).toContain("without tools");
  });
});

describe("which harness runs new chats", () => {
  const regs = [reg(), reg({ id: "acp_2", name: "Pi", allowTurns: false })];
  it("is the registration whose model is the Agent's default", () => {
    expect(currentHarness("acp_2::sonnet", regs, true)).toBe("acp_2");
    expect(currentHarness("prov_1::fast", regs, true)).toBe(BUILTIN);
    expect(currentHarness("fast", regs, true)).toBe(BUILTIN);
  });
  it("is the built-in loop with no default when there is a provider, and nothing without one", () => {
    expect(currentHarness("", regs, true)).toBe(BUILTIN);
    expect(currentHarness("", regs, false)).toBeUndefined();
  });
  it("splits a model key", () => {
    expect(providerOf("acp_1::sonnet")).toBe("acp_1");
    expect(providerOf("sonnet")).toBeUndefined();
  });
});

describe("the model a choice saves", () => {
  const regs = [reg(), reg({ id: "acp_2", status: null }), reg({ id: "acp_3", checkError: { reason: "gone", at: 1 } })];
  it("takes your first provider's default, else an environment key's model", () => {
    expect(builtinModel([provider({ default: "smart" })])).toBe("prov_1::smart");
    expect(builtinModel([provider({ models: [] }), provider({ id: "prov_2" })])).toBe("prov_2::fast");
    expect(builtinModel([], view([], [
      { id: "env:A", envVar: "A", provider: "a", name: "A", models: ["m"], reason: "down", coveredByOwn: false },
      { id: "env:B", envVar: "B", provider: "b", name: "B", models: ["n"], reason: null, coveredByOwn: false },
    ]))).toBe("env:B::n");
    expect(builtinModel([])).toBeUndefined();
  });
  it("keeps a built-in default, and replaces an external one", () => {
    expect(modelForHarness(BUILTIN, "prov_1::smart", regs, "prov_1::fast")).toBe("prov_1::smart");
    expect(modelForHarness(BUILTIN, "acp_1::opus", regs, "prov_1::fast")).toBe("prov_1::fast");
    expect(modelForHarness(BUILTIN, "", regs, "prov_1::fast")).toBe("prov_1::fast");
    expect(modelForHarness(BUILTIN, "", regs, undefined)).toBeUndefined();
  });
  it("keeps the agent's own model when it is already chosen, else takes its first", () => {
    expect(modelForHarness("acp_1", "acp_1::opus", regs, undefined)).toBe("acp_1::opus");
    expect(modelForHarness("acp_1", "acp_1::gone", regs, undefined)).toBe("acp_1::sonnet");
    expect(modelForHarness("acp_1", "prov_1::fast", regs, undefined)).toBe("acp_1::sonnet");
  });
  it("saves nothing for an agent with no models yet, an unreachable one, or one that is gone", () => {
    expect(harnessReady(need(regs[1]))).toBe(false);
    expect(harnessReady(need(regs[2]))).toBe(false);
    expect(modelForHarness("acp_2", "", regs, undefined)).toBeUndefined();
    expect(modelForHarness("acp_3", "", regs, undefined)).toBeUndefined();
    expect(modelForHarness("acp_9", "", regs, undefined)).toBeUndefined();
  });
});
