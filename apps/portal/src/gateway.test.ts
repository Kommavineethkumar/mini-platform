import { describe, expect, it } from "vitest";
import { blankProvider, dollarsToMicros, draftFromConfig, formatTokens, formatUsd, gatewayBody, hasErrors, isDirty, microsToInput, parseList, utilization, validateGateway } from "./gateway";
import { normGateway } from "./portal";
import type { GatewayConfig } from "./types";

const saved: GatewayConfig = {
  enabled: true, defaultModel: "claude-sonnet-5-5", allowedModels: ["claude-sonnet-5-5", "claude-haiku-5-5"],
  monthlyBudgetMicros: 250_000_000, perMemberDailyMicros: 5_500_000, workspaceBudgetsMicros: { ws_1: 40_000_000 },
  providers: [{ id: "gwp_1", kind: "anthropic", keySet: true, keyHint: "…WXYZ", baseUrl: "https://llm.acme.test" }],
};

describe("money", () => {
  it("turns dollars into whole micro-USD without float drift", () => {
    expect(dollarsToMicros("12.5")).toBe(12_500_000);
    expect(dollarsToMicros("$1,250")).toBe(1_250_000_000);
    expect(dollarsToMicros("0.000001")).toBe(1);
    expect(dollarsToMicros("0.1")).toBe(100_000);
    expect(dollarsToMicros("19.99")).toBe(19_990_000);
    expect(dollarsToMicros("  ")).toBe(0);
  });
  it("refuses what the portal would refuse", () => {
    for (const bad of ["abc", "-5", "1.2.3", "1e3", "0.0000001", "2000000"]) expect(dollarsToMicros(bad), bad).toBeNull();
    expect(dollarsToMicros("1000000")).toBe(1_000_000_000_000);
  });
  it("round-trips through the input box", () => {
    for (const m of [0, 1, 100_000, 5_500_000, 250_000_000, 19_990_000]) expect(dollarsToMicros(microsToInput(m))).toBe(m);
    expect(microsToInput(0)).toBe("");
    expect(microsToInput(5_500_000)).toBe("5.5");
  });
  it("formats", () => {
    expect(formatUsd(12_340_000)).toBe("$12.34");
    expect(formatUsd(0)).toBe("$0.00");
    expect(formatUsd(400)).toBe("$0.0004");
    expect(formatTokens(950)).toBe("950");
    expect(formatTokens(1_250)).toBe("1.3K");
    expect(formatTokens(48_000)).toBe("48K");
    expect(formatTokens(3_400_000)).toBe("3.4M");
    // What rounds up to the next unit is said in it.
    expect([9_960, 999_600, 9_960_000].map(formatTokens)).toEqual(["10K", "1.0M", "10M"]);
  });
});

describe("utilization", () => {
  it("has no bar for an unlimited budget", () => expect(utilization(5_000_000, 0)).toEqual({ pct: 0, level: "none" }));
  it("warns at 80% and is danger from 100%", () => {
    expect(utilization(10, 100)).toEqual({ pct: 10, level: "ok" });
    expect(utilization(79, 100).level).toBe("ok");
    expect(utilization(80, 100).level).toBe("warn");
    expect(utilization(100, 100)).toEqual({ pct: 100, level: "danger" });
    expect(utilization(250, 100)).toEqual({ pct: 100, level: "danger" });
  });
});

describe("lists", () => {
  it("parses models one per line or comma separated", () => expect(parseList(" a,b\n\n b , c ")).toEqual(["a", "b", "c"]));
});

describe("the form", () => {
  it("starts clean from the saved config and notices edits", () => {
    const d = draftFromConfig(saved);
    expect(d.monthlyUsd).toBe("250");
    expect(d.dailyUsd).toBe("5.5");
    expect(d.workspaceUsd).toEqual({ ws_1: "40" });
    expect(isDirty(d, saved)).toBe(false);
    expect(isDirty({ ...d, monthlyUsd: "300" }, saved)).toBe(true);
    expect(isDirty({ ...d, enabled: false }, saved)).toBe(true);
    expect(isDirty({ ...d, providers: [{ ...d.providers[0], secret: "sk-new-key-12345" }] }, saved)).toBe(true);
    expect(isDirty({ ...d, providers: [{ ...d.providers[0], removeKey: true }] }, saved)).toBe(true);
  });
  it("sends a key only when one was typed or removed", () => {
    const d = draftFromConfig(saved);
    const keep = gatewayBody(d).providers as any[];
    expect(keep[0]).toEqual({ id: "gwp_1", kind: "anthropic", baseUrl: "https://llm.acme.test" });
    expect("secret" in keep[0]).toBe(false);
    expect((gatewayBody({ ...d, providers: [{ ...d.providers[0], secret: " sk-new-key-12345 " }] }).providers as any[])[0].secret).toBe("sk-new-key-12345");
    expect((gatewayBody({ ...d, providers: [{ ...d.providers[0], removeKey: true }] }).providers as any[])[0].secret).toBeNull();
  });
  it("builds the PUT body in micro-USD and drops zero workspace budgets", () => {
    const b = gatewayBody({ ...draftFromConfig(saved), monthlyUsd: "", dailyUsd: "0.25", workspaceUsd: { ws_1: "", ws_2: "10" }, defaultModel: " ", allowedModels: "" });
    expect(b).toMatchObject({ monthlyBudgetMicros: 0, perMemberDailyMicros: 250_000, workspaceBudgetsMicros: { ws_2: 10_000_000 }, defaultModel: null, allowedModels: [] });
  });
  it("validates like the portal", () => {
    const d = draftFromConfig(saved);
    expect(hasErrors(validateGateway(d))).toBe(false);
    expect(validateGateway({ ...d, monthlyUsd: "lots" }).monthly).toBeTruthy();
    expect(validateGateway({ ...d, dailyUsd: "-1" }).daily).toBeTruthy();
    expect(validateGateway({ ...d, defaultModel: "gpt-x" }).defaultModel).toMatch(/allowed/);
    expect(validateGateway({ ...d, defaultModel: "a b" }).defaultModel).toBeTruthy();
    expect(validateGateway({ ...d, defaultModel: "anything", allowedModels: "" }).defaultModel).toBeUndefined();
    expect(validateGateway({ ...d, workspaceUsd: { ws_1: "x" } }).workspaces).toEqual({ ws_1: expect.any(String) });
    expect(validateGateway({ ...d, providers: [] }).providers).toMatch(/provider/);
    expect(validateGateway({ ...d, enabled: false, providers: [] }).providers).toBeUndefined();
    expect(validateGateway({ ...d, providers: [{ ...d.providers[0], baseUrl: "http://evil.example" }] }).provider?.[0]).toBeTruthy();
    expect(validateGateway({ ...d, providers: [{ ...d.providers[0], baseUrl: "http://localhost:8080" }] }).provider).toBeUndefined();
    expect(validateGateway({ ...d, providers: [{ ...d.providers[0], secret: "short" }] }).provider?.[0]).toMatch(/8 characters/);
    expect(validateGateway({ ...d, providers: [blankProvider("openai")] }).provider).toBeUndefined();
  });
});

describe("the portal's answer", () => {
  it("fills in what is missing and never invents a key", () => {
    const v = normGateway({ gateway: { enabled: true, providers: [{ id: "p", kind: "openai", keySet: true, keyHint: "…1234" }] }, usage: { month: "2026-11", spentMicros: 5, remainingMicros: null } });
    expect(v.canManage).toBe(false);
    expect(v.gateway).toMatchObject({ enabled: true, monthlyBudgetMicros: 0, allowedModels: [], workspaceBudgetsMicros: {} });
    expect(v.gateway.providers[0]).toEqual({ id: "p", kind: "openai", keySet: true, keyHint: "…1234" });
    expect(v.usage).toMatchObject({ month: "2026-11", spentMicros: 5, remainingMicros: null, byWorkspace: [], requests: 0 });
    expect(normGateway(undefined).gateway.enabled).toBe(false);
  });
});
