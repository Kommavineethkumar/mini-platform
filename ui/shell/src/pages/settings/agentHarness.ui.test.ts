// @vitest-environment happy-dom
// Settings › Models › Agent harness (flow AGT-57) in a real DOM: the built-in loop and each registered agent as one choice,
// choosing one turns it on in Agent with the same question as "Enable in Agent" and makes its model the Agent's default
// model, and Set up another opens the Add an assistant dialog with the preset.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { HostError, api, type AcpRegistration, type DetectedView, type ModelProvider } from "../../api/client";
import { AgentHarness } from "./AgentHarness";
import { AGENT_APP, RUNTIME_PRESETS } from "./harnessLogic";
import { AcpRegistrations } from "./Models";

const need = <T>(v: T | null | undefined): T => {
  if (v === null || v === undefined) throw new Error("missing");
  return v;
};

vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: { ...m.api, settings: vi.fn(), saveSettings: vi.fn(async () => ({})), detected: vi.fn(), setAcpTurns: vi.fn(async () => ({})) } };
});

const reg = (over: Partial<AcpRegistration> = {}): AcpRegistration => ({
  id: "acp_1", name: "Claude Code", allowTurns: true, canSignIn: false,
  status: { checkedAt: 1, authMethodsOffered: false, models: ["sonnet", "opus"], usage: null }, history: [], ...over,
});
const REGS = [
  reg(),
  reg({ id: "acp_2", name: "Pi", allowTurns: false, status: { checkedAt: 1, authMethodsOffered: false, models: ["pi-small"], usage: null } }),
  reg({ id: "acp_3", name: "Hermes", status: null }),
];
const PROVIDERS: ModelProvider[] = [{ id: "prov_1", kind: "anthropic", models: ["fast", "smart"], default: "fast", apiKeyItem: "v1" }];
const VIEW: DetectedView = {
  locked: false, envProviders: [],
  agents: [
    { id: "claude", name: "Claude Code", binaryPath: "/b/claude", state: "ready", reason: null, registration: need(REGS[0]), command: "claude", args: [] },
    { id: "pi", name: "Pi", binaryPath: "/b/pi", state: "ready", reason: null, registration: need(REGS[1]), command: "pi", args: ["--mode", "rpc"] },
  ],
};

describe("AgentHarness", () => {
  let root: HTMLDivElement;
  const toast = vi.fn();
  const onChanged = vi.fn();
  const onSetUp = vi.fn();
  const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  const mount = async (providers: ModelProvider[] = PROVIDERS) => {
    act(() => render(h(AgentHarness, { providers, registrations: REGS, toast, onChanged, onSetUp } as never), root));
    await flush();
  };
  const radio = (name: string) => need(root.querySelector<HTMLButtonElement>(`[role="radio"][data-name="${name}"]`));
  const dialogButton = (text: string) => [...document.querySelectorAll<HTMLButtonElement>(".mini-dialog button")].find((b) => b.textContent === text);

  beforeEach(() => {
    root = document.createElement("div"); document.body.appendChild(root);
    vi.mocked(api.settings).mockReset().mockResolvedValue({ defaultModel: "" });
    vi.mocked(api.saveSettings).mockClear();
    vi.mocked(api.detected).mockReset().mockResolvedValue(VIEW);
    vi.mocked(api.setAcpTurns).mockClear();
    toast.mockClear(); onChanged.mockClear(); onSetUp.mockClear();
  });
  afterEach(() => { act(() => render(null, root)); root.remove(); });

  it("without Agent, says where to get it instead of showing an error", async () => {
    vi.mocked(api.settings).mockRejectedValue(new HostError(404, { code: "not_found", message: "That app is not installed." }));
    const navigate = vi.fn();
    act(() => render(h(AgentHarness, { providers: PROVIDERS, registrations: REGS, toast, onChanged, onSetUp, navigate } as never), root));
    await flush();
    expect(root.textContent).toContain("Agent is not installed");
    expect(root.querySelector('[role="radiogroup"]')).toBeNull();
    expect(root.textContent).not.toContain("That app is not installed.");
    need([...root.querySelectorAll("button")].find((b) => b.textContent === "Open Library")).click();
    expect(navigate).toHaveBeenCalledWith("library", { tab: "apps", sub: "" });
  });

  it("lists the built-in loop and each registered agent, with what each is", async () => {
    await mount();
    const group = need(root.querySelector('[role="radiogroup"][aria-label="Which assistant runs your chats"]'));
    expect([...group.querySelectorAll('[role="radio"]')].map((r) => r.getAttribute("data-name"))).toEqual(["builtin", "acp_1", "acp_2", "acp_3"]);
    expect(radio("builtin").getAttribute("aria-checked")).toBe("true");
    expect(radio("acp_1").textContent).toContain("asks before each of its tool calls");
    expect(radio("acp_2").textContent).toContain("runs without tools");
    expect(radio("acp_2").textContent).toContain("choosing it turns it on");
    expect(radio("acp_3").disabled).toBe(true);
    expect(radio("acp_3").textContent).toContain("Press Refresh");
  });

  it("shows the agent whose model is the default as chosen", async () => {
    vi.mocked(api.settings).mockResolvedValue({ defaultModel: "acp_1::opus" });
    await mount();
    expect(radio("acp_1").getAttribute("aria-checked")).toBe("true");
    expect(radio("builtin").getAttribute("aria-checked")).toBe("false");
  });

  it("makes an agent that is on the default for new chats without asking again", async () => {
    await mount();
    await act(async () => { radio("acp_1").click(); });
    await flush();
    expect(api.setAcpTurns).not.toHaveBeenCalled();
    expect(api.saveSettings).toHaveBeenCalledWith(AGENT_APP, { defaultModel: "acp_1::sonnet" });
    expect(radio("acp_1").getAttribute("aria-checked")).toBe("true");
    expect(toast).toHaveBeenCalledWith("New chats in Agent run through Claude Code.");
  });

  it("asks before turning an agent on, as Enable in Agent does, and changes nothing on Cancel", async () => {
    await mount();
    await act(async () => { radio("acp_2").click(); });
    expect(document.body.textContent).toContain("Mini will send the conversation to this runtime.");
    await act(async () => { need(dialogButton("Cancel")).click(); });
    expect(api.setAcpTurns).not.toHaveBeenCalled();
    expect(api.saveSettings).not.toHaveBeenCalled();
    await act(async () => { radio("acp_2").click(); });
    await act(async () => { need(dialogButton("Enable and use")).click(); });
    await flush();
    expect(api.setAcpTurns).toHaveBeenCalledWith("acp_2", true);
    expect(api.saveSettings).toHaveBeenCalledWith(AGENT_APP, { defaultModel: "acp_2::pi-small" });
    expect(onChanged).toHaveBeenCalled();
    expect(document.querySelector(".mini-dialog")).toBeNull();
  });

  it("goes back to the built-in loop with a model of your providers", async () => {
    vi.mocked(api.settings).mockResolvedValue({ defaultModel: "acp_1::opus" });
    await mount();
    await act(async () => { radio("builtin").click(); });
    await flush();
    expect(api.saveSettings).toHaveBeenCalledWith(AGENT_APP, { defaultModel: "prov_1::fast" });
    expect(radio("builtin").getAttribute("aria-checked")).toBe("true");
  });

  it("can't pick the built-in loop with no provider, and says what to do", async () => {
    vi.mocked(api.settings).mockResolvedValue({ defaultModel: "acp_1::opus" });
    await mount([]);
    expect(radio("builtin").disabled).toBe(true);
    expect(radio("builtin").textContent).toContain("Add a provider above first.");
  });

  it("opens the Add an assistant dialog with a preset from Set up another", async () => {
    await mount();
    const select = need(root.querySelector<HTMLSelectElement>('select[aria-label="Set up another assistant"]'));
    expect([...select.options].map((o) => o.textContent)).toEqual(["Choose an assistant…", "Claude", "ChatGPT (Codex)", "Pi", "Antigravity", "OpenCode", "Hermes"]);
    await act(async () => { select.value = "Pi"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(onSetUp).toHaveBeenCalledWith(expect.objectContaining({ label: "Pi", command: "pi" }));
  });

  it("says when saving fails, and leaves the choice as it was", async () => {
    vi.mocked(api.saveSettings).mockRejectedValueOnce(new Error("Settings are read-only right now."));
    await mount();
    await act(async () => { radio("acp_1").click(); });
    await flush();
    expect(root.textContent).toContain("Settings are read-only right now.");
    expect(radio("builtin").getAttribute("aria-checked")).toBe("true");
    expect(toast).not.toHaveBeenCalled();
  });
});

describe("the Add an assistant dialog opened from Set up another", () => {
  let root: HTMLDivElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { act(() => render(null, root)); root.remove(); });

  it("comes up with the preset filled in and says what it runs as", async () => {
    const pi = need(RUNTIME_PRESETS.find((p) => p.label === "Pi"));
    const opened = vi.fn();
    const registrations = { data: [], loading: false, error: undefined, reload: vi.fn(async () => {}), set: vi.fn() };
    act(() => render(h(AcpRegistrations, { registrations, preset: pi, onPresetOpened: opened, openApp: vi.fn(), toast: vi.fn() } as never), root));
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(opened).toHaveBeenCalledOnce();
    const dialog = need(document.querySelector(".mini-dialog"));
    expect(dialog.textContent).toContain("Add an assistant");
    expect([...dialog.querySelectorAll("button")].some((b) => b.textContent === "Add")).toBe(true);
    expect(document.body.textContent).not.toContain("Register");
    const inputs = [...dialog.querySelectorAll<HTMLInputElement>("input")].map((i) => i.value);
    expect(inputs).toEqual(expect.arrayContaining(["Pi", "pi", "--mode", "rpc"]));
    expect(dialog.textContent).toContain("Pi runs without tools");
  });
});
