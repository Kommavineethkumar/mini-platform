// @vitest-environment happy-dom
// First run sees the coding agents Mini already detected (the same list as Settings, Models): Quick start counts a ready
// one before anything else, waits a bounded time for one still being checked, and the model and done screens name it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, type DetectedAgent, type DetectedView, type EnvProvider, type ProviderDiscovery } from "../../api/client";
import { need } from "./need";
import { Done, ModelStep, autoConnectModel } from "../onboarding";
import { agentSummary, foundSummary, groupAgents, groupSummary, hasModel, notReadySummary, pendingAgents, usableAgents, usableEnvKeys } from "../onboarding/logic";

const agent = (o: Partial<DetectedAgent> = {}): DetectedAgent => ({
  id: "claude", name: "Claude Code", binaryPath: "/usr/local/bin/claude", state: "ready", reason: null, command: "claude", args: [],
  registration: { id: "acp_1", name: "Claude Code", allowTurns: true, canSignIn: false, status: { authMethodsOffered: [], models: ["default", "opus"], usage: null, checkedAt: 1 } as never, history: [] },
  ...o,
});
const checking = (o: Partial<DetectedAgent> = {}) => agent({ state: "checking", registration: { id: "acp_1", name: "Claude Code", allowTurns: true, canSignIn: false, status: null, history: [] }, ...o });
const view = (...agents: DetectedAgent[]): DetectedView => ({ locked: false, agents, envProviders: [] });
const envKey = (o: Partial<EnvProvider> = {}): EnvProvider => ({ id: "env:ANTHROPIC_API_KEY", envVar: "ANTHROPIC_API_KEY", provider: "anthropic", name: "Anthropic", models: ["claude-x"], reason: null, coveredByOwn: false, ...o });
const keyView = (...keys: EnvProvider[]): DetectedView => ({ locked: false, agents: [], envProviders: keys });
const nothing: ProviderDiscovery = { runtimes: [] };
const ollama: ProviderDiscovery = { runtimes: [{ kind: "ollama", label: "Ollama", baseUrl: "http://localhost", reachable: true, models: ["m1"] }] };

function host(o: { providers?: unknown[]; detected?: DetectedView | DetectedView[]; discovery?: ProviderDiscovery } = {}) {
  vi.spyOn(api, "providers").mockResolvedValue((o.providers ?? []) as never);
  const seq = Array.isArray(o.detected) ? o.detected : [o.detected ?? view()];
  let i = 0;
  const detected = vi.spyOn(api, "detected").mockImplementation(async () => seq[Math.min(i++, seq.length - 1)] ?? view());
  const discover = vi.spyOn(api, "discoverProviders").mockResolvedValue(o.discovery ?? nothing);
  const auto = vi.spyOn(api, "autoConnectProvider").mockResolvedValue({ id: "p1", kind: "anthropic", models: ["x"] });
  vi.spyOn(api, "catalog").mockResolvedValue([]);
  vi.spyOn(api, "coreSettings").mockResolvedValue({});
  vi.spyOn(api, "dpStatus").mockResolvedValue({ state: "ready", keystore: { backend: "x", level: "Standard", available: true }, recoveryPending: false } as never);
  vi.spyOn(api, "dpRecoveryKey").mockResolvedValue({ pending: false });
  return { detected, discover, auto };
}

describe("detected agents, as pure logic", () => {
  it("counts only a ready agent that is switched on and has models", () => {
    expect(usableAgents(view(agent())).map((a) => a.id)).toEqual(["claude"]);
    expect(usableAgents(view(checking(), agent({ state: "needsSignIn" }), agent({ state: "unreachable" })))).toEqual([]);
    const registration = agent().registration;
    expect(usableAgents(view(agent({ registration: registration && { ...registration, allowTurns: false } })))).toEqual([]);
    expect(usableAgents(undefined)).toEqual([]);
    expect(pendingAgents(view(checking(), agent({ id: "codex" }))).map((a) => a.id)).toEqual(["claude"]);
  });
  it("has a model when a provider is saved or an agent is ready, and not otherwise", () => {
    expect(hasModel([], view(agent()))).toBe(true);
    expect(hasModel([{ kind: "ollama" }], view())).toBe(true);
    expect(hasModel([], view(checking()))).toBe(false);
    expect(hasModel([], undefined)).toBe(false);
  });
  it("counts a key in the environment exactly when it has models and no reason", () => {
    expect(hasModel([], keyView(envKey()))).toBe(true);
    expect(hasModel([], keyView(envKey({ reason: "The provider rejected this account's credentials." })))).toBe(false);
    expect(hasModel([], keyView(envKey({ models: [], reason: "Fetching this provider's models…" })))).toBe(false);
    expect(hasModel([], keyView(envKey({ models: [] })))).toBe(false);
    expect(hasModel([], keyView(envKey({ coveredByOwn: true })))).toBe(false);
    expect(usableEnvKeys(keyView(envKey(), envKey({ id: "env:OPENAI_API_KEY", envVar: "OPENAI_API_KEY", reason: "x" }))).map((k) => k.envVar)).toEqual(["ANTHROPIC_API_KEY"]);
  });
  it("lists names in a sentence", () => {
    expect(agentSummary([])).toBe("");
    expect(agentSummary([{ name: "Claude Code" }])).toBe("Claude Code");
    expect(agentSummary([{ name: "Claude Code" }, { name: "Codex" }])).toBe("Claude Code and Codex");
    expect(agentSummary([{ name: "A" }, { name: "B" }, { name: "C" }])).toBe("A, B and C");
  });
});

describe("Quick start model setup", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it("counts a ready agent with no saved providers as connected", async () => {
    const m = host({ detected: view(agent()) });
    await expect(autoConnectModel()).resolves.toBe("Claude Code");
    expect(m.auto).not.toHaveBeenCalled();
  });

  it("prefers the agent over an API key in the environment, so no key is copied", async () => {
    const m = host({ detected: { ...view(agent()), envProviders: [envKey()] }, discovery: nothing });
    await expect(autoConnectModel()).resolves.toBe("Claude Code");
    expect(m.discover).not.toHaveBeenCalled();
    expect(m.auto).not.toHaveBeenCalled();
  });

  it("waits for an agent that is still being checked, and says so", async () => {
    const m = host({ detected: [view(checking()), view(checking()), view(agent())] });
    const lines: (string | undefined)[] = [];
    const p = autoConnectModel((l) => lines.push(l));
    await vi.advanceTimersByTimeAsync(1500);
    await expect(p).resolves.toBe("Claude Code");
    expect(lines).toContain("Checking Claude Code…");
    expect(lines.at(-1)).toBeUndefined();
    expect(m.auto).not.toHaveBeenCalled();
  });

  it("stops waiting for a check that never finishes, then falls through to a local runtime", async () => {
    const m = host({ detected: view(checking()), discovery: ollama });
    const p = autoConnectModel();
    await vi.advanceTimersByTimeAsync(9000);
    await expect(p).resolves.toBe("Ollama");
    expect(m.auto).toHaveBeenCalledWith({ kind: "ollama" });
    expect(m.detected.mock.calls.length).toBeLessThan(25);
  });

  it("finishes with the key's provider named and makes no connect request when only an environment key exists", async () => {
    const m = host({ detected: keyView(envKey()), discovery: ollama });
    await expect(autoConnectModel()).resolves.toBe("Anthropic");
    expect(m.auto).not.toHaveBeenCalled();
    expect(m.discover).not.toHaveBeenCalled();
  });

  it("waits for an environment key whose models are still being fetched", async () => {
    const m = host({ detected: [keyView(envKey({ models: [] })), keyView(envKey())] });
    const lines: (string | undefined)[] = [];
    const p = autoConnectModel((l) => lines.push(l));
    await vi.advanceTimersByTimeAsync(1500);
    await expect(p).resolves.toBe("Anthropic");
    expect(lines).toContain("Checking the API keys in your environment…");
    expect(m.auto).not.toHaveBeenCalled();
  });

  it("does not count a key that has a reason, and still never copies it", async () => {
    const m = host({ detected: keyView(envKey({ models: [], reason: "The provider rejected this account's credentials." })) });
    await expect(autoConnectModel()).resolves.toBeUndefined();
    expect(m.auto).not.toHaveBeenCalled();
  });

  it("connects nothing when there are no agents, providers or keys", async () => {
    const m = host();
    await expect(autoConnectModel()).resolves.toBeUndefined();
    expect(m.auto).not.toHaveBeenCalled();
  });

  it("does not wait when a provider is already saved", async () => {
    const m = host({ providers: [{ id: "p", kind: "anthropic", models: ["x"] }], detected: view(checking()) });
    await expect(autoConnectModel()).resolves.toBeUndefined();
    expect(m.detected).toHaveBeenCalledTimes(1);
  });
});

describe("the found-on-this-computer sentence", () => {
  it("names one tool", () => { expect(foundSummary(["Claude Code"])).toBe("Found Claude Code, ready to use."); });
  it("names two tools", () => { expect(foundSummary(["Claude Code", "Codex"])).toBe("Found Claude Code and Codex, ready to use."); });
  it("names three, and counts the rest from four", () => {
    expect(foundSummary(["Claude Code", "Codex", "Ollama"])).toBe("Found Claude Code, Codex and Ollama, ready to use.");
    expect(foundSummary(["Claude Code", "Codex", "Ollama", "Anthropic", "OpenAI"])).toBe("Found Claude Code, Codex and 3 more, ready to use.");
  });
  it("says each name once and nothing for nothing", () => {
    expect(foundSummary(["Codex", "Codex"])).toBe("Found Codex, ready to use.");
    expect(foundSummary([])).toBe("");
  });
});

describe("detected tools, grouped by tool", () => {
  const acct = (id: string, name: string, state: DetectedAgent["state"] = "ready") => agent({ id, name, state, registration: state === "ready" ? agent().registration : null });
  const seven = [
    acct("claude", "Claude Code"), acct("claude:a", "Claude Code - a"), acct("claude:b", "Claude Code - b"), acct("claude:c", "Claude Code - c"),
    acct("claude:d", "Claude Code - d"), acct("claude:e", "Claude Code - e"), acct("claude:f", "Claude Code - f"),
  ];
  it("makes one group per tool, in first-seen order, naming the tool without the profile", () => {
    const g = groupAgents([...seven, acct("codex", "Codex")]);
    expect(g.map((x) => [x.key, x.tool, x.agents.length])).toEqual([["claude", "Claude Code", 7], ["codex", "Codex", 1]]);
  });
  it("keeps a lone account's full name and says nothing extra about it", () => {
    const [g] = groupAgents([acct("claude:naga", "Claude Code - naga")]);
    expect(g.tool).toBe("Claude Code - naga");
    expect(groupSummary(g)).toBe("");
  });
  it("is ready when any account is ready, and counts only when they agree", () => {
    const [g] = groupAgents(seven);
    expect(g.state).toBe("ready");
    expect(groupSummary(g)).toBe("7 accounts");
  });
  it("lists the mixed states in words, ready outranking the rest", () => {
    const [g] = groupAgents([acct("claude", "Claude Code"), acct("claude:a", "Claude Code - a", "needsSignIn"), acct("claude:b", "Claude Code - b", "needsSignIn"), acct("claude:c", "Claude Code - c", "unreachable")]);
    expect(g.state).toBe("ready");
    expect(groupSummary(g)).toBe("4 accounts \u00b7 1 ready, 2 need sign-in, 1 unreachable");
  });
  it("is checking when none is ready but one is still being checked", () => {
    const [g] = groupAgents([acct("claude", "Claude Code", "checking"), acct("claude:a", "Claude Code - a", "needsSignIn")]);
    expect(g.state).toBe("checking");
  });
  it("shows the worst state when nothing is ready or checking", () => {
    expect(groupAgents([acct("claude", "C", "needsSignIn"), acct("claude:a", "C - a", "unreachable")])[0].state).toBe("unreachable");
    expect(groupAgents([acct("claude", "C", "needsSignIn"), acct("claude:a", "C - a", "needsSignIn")])[0].state).toBe("needsSignIn");
  });
  it("handles no agents", () => { expect(groupAgents([])).toEqual([]); });
});

describe("model and done screens", () => {
  let root: HTMLDivElement;
  const text = () => document.body.textContent ?? "";
  const settle = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
  const ctx = () => ({ start: "me" as const, next: vi.fn(), back: vi.fn(), toast: vi.fn(), navigate: vi.fn(), info: { index: 2, total: 5 } });
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); vi.stubGlobal("WebSocket", class { close() {} }); vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new TypeError("Failed to fetch")))); });
  afterEach(() => { render(null, root); root.remove(); document.body.innerHTML = ""; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it("shows eight detected accounts as two rows, with the accounts one click away", async () => {
    const claudes = ["claude", ...["a", "b", "c", "d", "e", "f"].map((x) => `claude:${x}`)].map((id, i) => agent({ id, name: i ? `Claude Code - ${id.slice(7)}` : "Claude Code" }));
    host({ detected: view(...claudes, agent({ id: "codex", name: "Codex" })) });
    await act(() => { render(h(ModelStep, ctx()), root); });
    await settle();
    expect(document.querySelectorAll(".onb-found > .onb-group")).toHaveLength(2);
    const row = need(document.querySelector('[data-detect="tool:claude"]'), "the Claude Code row");
    expect(row.textContent).toContain("Claude Code");
    expect(row.textContent).toContain("7 accounts");
    expect(row.textContent).toContain("Ready");
    expect(document.querySelectorAll(".onb-account")).toHaveLength(0);
    const toggle = need(row.querySelector("button"), "the row's toggle");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await act(async () => { toggle.click(); });
    expect(document.querySelectorAll(".onb-account")).toHaveLength(7);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(document.querySelector('[data-detect="agent:codex"] button')).toBeNull();
  });

  it("lists detected tools with their state in words; a ready one needs no click", async () => {
    host({ detected: view(agent(), agent({ id: "codex", name: "Codex", state: "needsSignIn", registration: null }), agent({ id: "gem", name: "Gemini", state: "unreachable", reason: "The runtime stopped answering." })) });
    await act(() => { render(h(ModelStep, ctx()), root); });
    await settle();
    expect(text()).toContain("Found on this computer");
    const row = (id: string) => need(document.querySelector(`[data-detect="agent:${id}"]`), `the ${id} row`).textContent ?? "";
    expect(row("claude")).toContain("Ready");
    expect(row("claude")).toContain("2 models");
    expect(row("codex")).toContain("Needs sign-in");
    expect(row("gem")).toContain("Unreachable");
    expect(document.querySelector('[data-detect="agent:claude"] button')).toBeNull();
    expect(text()).toContain("Found Claude Code, ready to use.");
    expect(text()).toContain("Or set one up yourself");
    // With a model found, setting one up by hand waits, folded, under More options.
    const more = need(document.querySelector<HTMLDetailsElement>('details[data-onb-more="model"]'), "the More options fold");
    expect(more.querySelector("summary")?.textContent).toBe("More options");
    expect(more.open).toBe(false);
    expect(more.textContent).toContain("How much room it gets");
  });

  it("shows an environment key as ready where it was found, with its source, and no Connect button", async () => {
    const m = host({ detected: keyView(envKey(), envKey({ id: "env:OPENAI_API_KEY", envVar: "OPENAI_API_KEY", provider: "openai", name: "OpenAI", models: [], reason: "The provider rejected this account's credentials." })) });
    await act(() => { render(h(ModelStep, ctx()), root); });
    await settle();
    const ok = need(document.querySelector('.onb-found [data-detect="env:ANTHROPIC_API_KEY"]'), "the Anthropic key row");
    expect(ok.textContent).toContain("Anthropic");
    expect(ok.textContent).toContain("Read from $ANTHROPIC_API_KEY each time. Nothing is stored.");
    expect(ok.textContent).toContain("Ready");
    expect(ok.querySelector("button")).toBeNull();
    const bad = need(document.querySelector('[data-detect="env:OPENAI_API_KEY"]'), "the OpenAI key row");
    expect(bad.textContent).toContain("Unreachable");
    expect(bad.textContent).toContain("The provider rejected this account's credentials.");
    expect(text()).toContain("Found Anthropic, ready to use.");
    expect(m.auto).not.toHaveBeenCalled();
    expect(text()).not.toContain("The key is in the vault");
  });

  it("hides an environment key that the person's own provider already covers", async () => {
    host({ detected: keyView(envKey({ coveredByOwn: true })) });
    await act(() => { render(h(ModelStep, ctx()), root); });
    await settle();
    expect(document.querySelector('[data-detect^="env:"]')).toBeNull();
  });

  it("never says nothing was found above a tool that only needs a sign-in", () => {
    const tool = (name: string, state: "needsSignIn" | "unreachable") => ({ id: name, name, state });
    expect(notReadySummary([tool("Claude Code", "needsSignIn")])).toBe("Sign in to Claude Code, add a key below, or skip for now.");
    expect(notReadySummary([tool("Codex", "unreachable")])).toBe("None of these is ready yet. Add a key below, or skip for now.");
  });

  it("shows the existing empty state when nothing is detected", async () => {
    host();
    await act(() => { render(h(ModelStep, ctx()), root); });
    await settle();
    expect(document.querySelector('[data-detect^="agent:"]')).toBeNull();
    expect(text()).toContain("Nothing found on this computer. Add a key below, or skip for now.");
    // Nothing found: the keys the line points at are open, not folded.
    expect(need(document.querySelector<HTMLDetailsElement>('details[data-onb-more="model"]'), "the More options fold").open).toBe(true);
  });

  it.each([
    ["discovery", "Mini couldn’t finish checking for models. Add one below, or skip for now."],
    ["detection", "Mini couldn’t finish checking for models. Add one below, or skip for now."],
    ["partial", "Some checks couldn’t finish. Showing what Mini found so far."],
  ])("distinguishes failed %s from a completed empty model check", async (kind, message) => {
    const m = host({ discovery: kind === "partial" ? ollama : nothing });
    if (kind === "discovery") m.discover.mockRejectedValue(new Error("Hidden fixture error"));
    else m.detected.mockRejectedValue(new Error("Hidden fixture error"));
    await act(() => { render(h(ModelStep, ctx()), root); });
    await settle();
    expect(root.querySelector('[role="status"]')?.textContent).toContain(message);
    expect(text()).not.toContain("Nothing found on this computer");
    expect(text()).not.toContain("Hidden fixture error");
    expect(Boolean(root.querySelector('[data-detect="rt:ollama"]'))).toBe(kind === "partial");
    expect(m.auto).not.toHaveBeenCalled();
  });

  it("the done screen names the connected tool instead of saying no model is connected", async () => {
    host({ detected: view(agent()) });
    await act(() => { render(h(Done, { ...ctx(), express: true }), root); });
    await settle();
    expect(text()).toContain("Models: Claude Code");
    expect(text()).not.toContain("No model connected yet");
  });

  it("the done screen names a usable environment key", async () => {
    host({ detected: keyView(envKey()) });
    await act(() => { render(h(Done, { ...ctx(), express: true }), root); });
    await settle();
    expect(text()).toContain("Models: Anthropic");
  });

  it("the done screen keeps its honest line when no model is connected", async () => {
    host();
    await act(() => { render(h(Done, { ...ctx(), express: true }), root); });
    await settle();
    expect(text()).toContain("No model connected yet");
  });
});
