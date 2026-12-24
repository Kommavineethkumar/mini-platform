// @vitest-environment happy-dom
// "Connect a model" over an app: one press on what Mini found connects it and closes the sheet; a key is checked with its
// provider before it is kept, and never stays on screen.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, type DetectedView, type ModelProvider, type ProviderDiscovery } from "../api/client";
import { apps, toasts } from "../state/store";
import { watchSignIn } from "../state/signInWatch";
import { ConnectModel } from "./ConnectModel";

vi.mock("../state/signInWatch", () => ({ watchSignIn: vi.fn() }));

const none: DetectedView = { locked: false, agents: [], envProviders: [] };
const ollama = (models: string[]): ProviderDiscovery => ({ runtimes: [{ kind: "ollama", label: "Ollama", baseUrl: "http://127.0.0.1:11434", reachable: true, models }] });
let root: HTMLElement;
let have: ModelProvider[];
let close: ReturnType<typeof vi.fn>;

const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const button = (label: string) => [...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === label);
const click = async (label: string) => { const b = button(label); expect(b, label).toBeTruthy(); await act(() => { b!.click(); }); await settle(); };
const open = async (first: "found" | "key", discovery: ProviderDiscovery) => {
  vi.spyOn(api, "discoverProviders").mockResolvedValue(discovery);
  await act(() => { render(h(ConnectModel, { first, onClose: close as unknown as () => void }), root); });
  await settle();
};

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  have = []; close = vi.fn();
  vi.spyOn(api, "providers").mockImplementation(async () => have);
  vi.spyOn(api, "rescanDetected").mockResolvedValue(none);
  vi.spyOn(api, "detected").mockResolvedValue(none);
});
afterEach(() => { render(null, root); root.remove(); toasts.value = []; vi.restoreAllMocks(); });

it("connects what it found in one press, says so and closes", async () => {
  const connect = vi.spyOn(api, "autoConnectProvider").mockImplementation(async () => { const p = { id: "p1", kind: "ollama", models: ["llama3.2"] } as ModelProvider; have = [p]; return p; });
  await open("found", ollama(["llama3.2"]));
  expect(document.body.textContent).toContain("1 model on this computer");
  expect(document.body.textContent).not.toContain("Get Ollama");
  await click("Connect: Ollama");
  expect(connect).toHaveBeenCalledWith({ kind: "ollama" });
  expect(close).toHaveBeenCalledTimes(1);
  expect(toasts.value.map((t) => t.text)).toEqual(["Ollama is connected. The agent can use it now."]);
});

it("says what to do when Ollama holds no model, and offers the free app when nothing answers", async () => {
  await open("found", ollama([]));
  expect(document.body.textContent).toContain("ollama pull");
  render(null, root);
  await open("found", { runtimes: [] });
  expect(document.body.textContent).toContain("did not find a tool or model");
  expect(button("Get Ollama")).toBeTruthy();
});

it("keeps a key only once its provider took it, and asks before keeping one that could not be checked", async () => {
  const add = vi.spyOn(api, "addProvider").mockImplementation(async (p) => { have = [{ id: "p2", ...p } as ModelProvider]; return have[0]!; });
  const catalog = vi.spyOn(api, "fetchProviderCatalog").mockRejectedValueOnce(new Error("offline"));
  await open("key", { runtimes: [] });
  const field = document.querySelector<HTMLInputElement>('input[type="password"]')!;
  await act(() => { field.value = "sk-test"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await click("Connect");
  expect(add).not.toHaveBeenCalled();
  expect(button("Connect anyway")).toBeTruthy();
  // The key is changed: it is checked again, not kept anyway.
  catalog.mockResolvedValue(["claude-opus-4-1", "claude-sonnet-4-5-20250929"]);
  await act(() => { field.value = "sk-test-2"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await click("Connect");
  expect(add).toHaveBeenCalledWith({ kind: "anthropic", apiKey: "sk-test-2", models: ["claude-sonnet-4-5-20250929", "claude-opus-4-1"], default: "claude-sonnet-4-5-20250929" });
  expect(close).toHaveBeenCalledTimes(1);
});

it("sends the person to the assistant's sign-in, and Mini looks for the end of it", async () => {
  const claude = { id: "claude", name: "Claude Code", binaryPath: "/bin/claude", state: "needsSignIn" as const, reason: null, registration: null, command: "claude", args: [] };
  vi.mocked(api.rescanDetected).mockResolvedValue({ ...none, agents: [claude] });
  vi.spyOn(api, "registerAcp").mockResolvedValue({ id: "acp_1" } as never);
  vi.spyOn(api, "signInAcp").mockResolvedValue({ sessionId: "s1", instruction: null });
  vi.spyOn(api, "setAcpTurns").mockResolvedValue({} as never);
  apps.value = [{ id: "dev.mini.terminal", enabled: true, manifest: { name: "Terminal", views: [{ id: "main", slots: ["pane"] }], capabilities: [], actions: [] } } as never];
  await open("found", { runtimes: [] });
  await click("Sign in: Claude Code");
  expect(close).toHaveBeenCalledTimes(1);
  expect(watchSignIn).toHaveBeenCalledWith({ id: "acp_1", sessionId: "s1", name: "Claude Code", used: true });
  expect(toasts.value.map((t) => t.text)).toEqual(["Sign in to Claude Code in the Terminal. Mini connects it when you are done."]);
  apps.value = [];
});

it("starts the keyboard in its first part, also while it is still looking", async () => {
  vi.spyOn(api, "rescanDetected").mockReturnValue(new Promise(() => {}));
  await open("found", { runtimes: [] });
  expect(document.body.textContent).toContain("Looking for tools and models");
  expect(document.activeElement?.textContent).toBe("Look again");
  await click("Look again");
  expect(api.rescanDetected).toHaveBeenCalledTimes(1);
});
