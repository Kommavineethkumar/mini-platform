// @vitest-environment happy-dom
// Settings › Models › "Detected on this computer": the normalizer, the status chip logic, and the group's actions
// (Rescan, Restore, the on/off toggle and Sign in for a detected agent that isn't signed in yet).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, normalizeDetected, type AcpRegistration, type DetectedAgent, type DetectedView } from "../../api/client";
import { detectedActions, detectedChip, detectedSub } from "./modelsLogic";
import { DetectedAgents } from "./Models";
import { watchSignIn } from "../../state/signInWatch";

vi.mock("../../state/signInWatch", () => ({ watchSignIn: vi.fn() }));
vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return {
    ...m,
    api: {
      ...m.api, detected: vi.fn(), rescanDetected: vi.fn(), restoreDetected: vi.fn(),
      setAcpTurns: vi.fn(async () => ({})), removeAcp: vi.fn(async () => ({})), registerAcp: vi.fn(), signInAcp: vi.fn(),
    },
  };
});

const reg = (over: Partial<AcpRegistration> = {}): AcpRegistration => ({
  id: "acp_1", name: "Claude Code · naga", allowTurns: true, canSignIn: true,
  status: { checkedAt: 1, authMethodsOffered: false, models: ["sonnet", "opus"] }, history: [], ...over,
} as AcpRegistration);
const agent = (over: Partial<DetectedAgent> = {}): DetectedAgent => ({
  id: "claude:naga", name: "Claude Code · naga", binaryPath: "/opt/homebrew/bin/claude", state: "ready", reason: null,
  registration: reg(), command: "claude", args: ["--acp"], ...over,
});
const VIEW: DetectedView = {
  locked: false,
  agents: [
    agent(),
    agent({ id: "codex", name: "Codex", state: "needsSignIn", registration: null, command: "codex-acp", args: [] }),
    agent({ id: "gemini", name: "Gemini CLI", state: "removed", registration: null }),
    agent({ id: "opencode", name: "OpenCode", state: "unreachable", reason: "The runtime stopped accepting input.", registration: reg({ id: "acp_2", canSignIn: false }) }),
  ],
  envProviders: [
    { id: "env:GROQ_API_KEY", envVar: "GROQ_API_KEY", provider: "groq", name: "Groq · GROQ_API_KEY", models: ["llama"], reason: null, coveredByOwn: false },
    { id: "env:OPENAI_API_KEY", envVar: "OPENAI_API_KEY", provider: "openai", name: "OpenAI · OPENAI_API_KEY", models: [], reason: null, coveredByOwn: true },
  ],
};

describe("normalizeDetected", () => {
  it("keeps well-formed rows and drops the rest", () => {
    const v = normalizeDetected({
      locked: true,
      agents: [{ id: "codex", state: "bogus", args: ["a", 1], profile: ["CODEX_HOME", "/x"] }, { name: "no id" }, null],
      envProviders: [{ id: "env:X", envVar: "X", models: ["m", 2] }, { id: "no var" }],
    });
    expect(v.locked).toBe(true);
    expect(v.agents).toEqual([{ id: "codex", name: "codex", binaryPath: "", state: "installed", reason: null, registration: null, command: "", args: ["a"], profile: ["CODEX_HOME", "/x"] }]);
    expect(v.envProviders).toEqual([{ id: "env:X", envVar: "X", provider: "", name: "X", models: ["m"], reason: null, coveredByOwn: false }]);
  });
  it("reads nothing from nothing", () => {
    expect(normalizeDetected(undefined)).toEqual({ locked: false, agents: [], envProviders: [] });
  });
});

describe("detected chip logic", () => {
  it("labels every state", () => {
    expect(VIEW.agents.map((a) => detectedChip(a).label)).toEqual(["Ready", "Needs sign-in", "Removed", "Unreachable"]);
    expect(detectedChip({ state: "locked" })).toEqual({ label: "Locked", kind: "neutral" });
  });
  it("says why an agent can't be used", () => {
    expect(VIEW.agents.map(detectedSub)).toEqual(["2 models", "Installed, not signed in.", "You removed it; looking again won't add it back.", "The assistant stopped accepting input."]);
    expect(detectedSub(agent({ registration: reg({ allowTurns: false }) }))).toBe("2 models · off in Agent");
    expect(detectedSub(agent({ state: "locked", registration: null }))).toBe("Unlock Mini to use it.");
  });
  it("offers only the actions that make sense", () => {
    expect(VIEW.agents.map(detectedActions)).toEqual([
      { toggle: true, signIn: false, remove: true, restore: false },
      { toggle: false, signIn: true, remove: false, restore: false },
      { toggle: false, signIn: false, remove: false, restore: true },
      { toggle: true, signIn: false, remove: true, restore: false },
    ]);
    expect(detectedActions(agent({ state: "locked" }))).toEqual({ toggle: false, signIn: false, remove: false, restore: false });
  });
});

describe("DetectedAgents", () => {
  let root: HTMLDivElement;
  const openApp = vi.fn();
  const toast = vi.fn();
  const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  const mount = async () => { act(() => render(h(DetectedAgents, { openApp, toast } as never), root)); await flush(); };
  const row = (id: string) => root.querySelector<HTMLElement>(`[data-setting="${id}"]`)!;
  const button = (scope: Element, text: string) => [...scope.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === text);

  beforeEach(() => {
    root = document.createElement("div"); document.body.appendChild(root);
    vi.mocked(api.detected).mockReset().mockResolvedValue(VIEW);
    vi.mocked(api.rescanDetected).mockReset().mockResolvedValue(VIEW);
    vi.mocked(api.restoreDetected).mockReset().mockResolvedValue(VIEW);
    vi.mocked(api.setAcpTurns).mockClear();
    vi.mocked(api.registerAcp).mockReset().mockResolvedValue(reg({ id: "acp_new" }));
    vi.mocked(api.signInAcp).mockReset().mockResolvedValue({ sessionId: "s1", instruction: null });
    openApp.mockClear(); toast.mockClear();
  });
  afterEach(() => { act(() => render(null, root)); root.remove(); });

  it("lists agents with a chip, and env providers not already covered by your own", async () => {
    await mount();
    expect(row("detected-claude:naga").textContent).toContain("Ready");
    expect(row("detected-codex").textContent).toContain("Needs sign-in");
    expect(row("env-env:GROQ_API_KEY").textContent).toContain("1 model · from $GROQ_API_KEY");
    expect(row("env-env:OPENAI_API_KEY")).toBeNull();
  });

  it("rescans, and restores a removed agent", async () => {
    await mount();
    await act(async () => { button(row("detected-rescan"), "Rescan")!.click(); });
    expect(api.rescanDetected).toHaveBeenCalledOnce();
    await act(async () => { button(row("detected-gemini"), "Restore")!.click(); });
    expect(api.restoreDetected).toHaveBeenCalledWith("gemini");
  });

  it("turns a detected agent off in Agent", async () => {
    await mount();
    const toggle = row("detected-claude:naga").querySelector<HTMLElement>('[role="switch"]')!;
    await act(async () => { toggle.click(); });
    expect(api.setAcpTurns).toHaveBeenCalledWith("acp_1", false);
  });

  it("registers an agent that isn't signed in, then opens its sign-in", async () => {
    await mount();
    await act(async () => { button(row("detected-codex"), "Sign in")!.click(); });
    await flush();
    expect(api.registerAcp).toHaveBeenCalledWith({ name: "Codex", command: "codex-acp", args: [], profile: undefined });
    expect(api.signInAcp).toHaveBeenCalledWith("acp_new");
    expect(openApp).toHaveBeenCalledWith("dev.mini.terminal", undefined, { sessionId: "s1" });
    // On for the agent like one found signed in, and Mini looks for the end of the sign-in by itself.
    expect(api.setAcpTurns).toHaveBeenCalledWith("acp_new", true);
    expect(watchSignIn).toHaveBeenCalledWith({ id: "acp_new", sessionId: "s1", name: "Codex", used: true });
  });

  it("disables Rescan while Mini is locked", async () => {
    vi.mocked(api.detected).mockResolvedValue({ ...VIEW, locked: true, agents: [agent({ state: "locked", registration: null })] });
    await mount();
    expect(button(row("detected-rescan"), "Rescan")!.disabled).toBe(true);
    expect(row("detected-claude:naga").textContent).toContain("Locked");
    expect(row("detected-claude:naga").querySelector('[role="switch"]')).toBeNull();
  });
});
