// @vitest-environment happy-dom
// Pre-mended, round thirteen, on the real Models page: a fix that ran keeps its Undo after the page is left and opened again
// (or the window reloads), within its horizon, in the same context only; Undo then puts it back. A failure that is back
// exactly as it was shows its plan again. With no model connected and Ollama answering on this computer, connecting it is
// staged, runs only on Fix it, and its Undo removes that provider.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, type ModelProvider } from "../../api/client";
import { contexts } from "../../state";
import { Models } from "../settings/Models";
import { KEPT_KEY } from "../common/fixKeep";
import { labPremended, resetLabsForTest } from "../../state/labs";

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  labPremended.value = true;
  localStorage.clear();
  contexts.value = { local: [], accounts: [], active: { workspace: "ws-1" } };
});
afterEach(() => {
  act(() => { render(null, root); }); root.remove(); resetLabsForTest(); vi.restoreAllMocks();
  localStorage.clear(); contexts.value = null;
});

const one = <T extends Element = HTMLElement>(sel: string, from: ParentNode = root): T => { const el = from.querySelector<T>(sel); if (!el) throw new Error(`missing ${sel}`); return el; };
const button = (label: string) => { const b = [...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim() === label); if (!b) throw new Error(`missing button ${label}`); return b; };
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const open = async () => { await act(() => { render(h(Models as never, { navigate: () => {}, openApp: () => {}, toast: () => {} } as never), root); }); await settle(); };
const leave = () => act(() => { render(null, root); });

function keyFailure() {
  const providers: ModelProvider[] = [
    { id: "anthropic", kind: "anthropic", models: ["claude-sonnet-4-5"] },
    { id: "openai", kind: "openai", models: ["gpt-5"], apiKeyItem: "vault-item-7" },
  ];
  const state = { saved: { agent: "claude-sonnet-4-5" } as Record<string, string> };
  vi.spyOn(api, "providers").mockResolvedValue(providers);
  vi.spyOn(api, "acpRegistrations").mockResolvedValue([]);
  vi.spyOn(api, "detected").mockResolvedValue({ locked: false, agents: [], envProviders: [] });
  vi.spyOn(api, "routing").mockImplementation(async () => ({ ...state.saved }));
  const save = vi.spyOn(api, "saveRouting").mockImplementation(async (r: Record<string, string>) => { state.saved = { ...r }; });
  return { state, save };
}

describe("Undo kept past leaving the page", () => {
  it("keeps Undo after leaving and coming back, and Undo then puts the route back", async () => {
    const { state, save } = keyFailure();
    await open();
    expect(one(".mini-fix-horizon").textContent).toBe("Once it runs, Undo stays on this card for 10 minutes, even if you leave this page.");
    await act(async () => { button("Fix it").click(); });
    await settle();
    expect(state.saved).toEqual({ agent: "gpt-5" });
    expect(one(".mini-fix-horizon").textContent).toBe("Undo stays on this card for 10 minutes, even if you leave this page.");
    expect(localStorage.getItem(KEPT_KEY)).not.toContain("vault-item-7");

    leave();
    await open();
    const card = one('[data-fix^="models.key:"]');
    expect(card.getAttribute("data-fix-phase")).toBe("applied");
    expect(card.getAttribute("data-kept")).toBe("true");
    expect(one(".mini-fail-title", card).textContent).toBe("Fixed");
    expect([...card.querySelectorAll(".mini-fail-diff li")].map((li) => li.textContent))
      .toEqual(["− Agent tasks: claude-sonnet-4-5 (Anthropic)", "+ Agent tasks: gpt-5 (OpenAI)"]);
    expect(one(".mini-fix-horizon", card).textContent).toMatch(/^You ran this fix earlier\. Mini kept its Undo on this device until \d{1,2}:\d\d(?:\s[AP]M)?\.$/);

    await act(async () => { button("Undo").click(); });
    await settle();
    expect(save).toHaveBeenLastCalledWith({ agent: "claude-sonnet-4-5" });
    // The failure is back, so its plan is staged again; nothing is kept any more.
    expect(one('[data-fix^="models.key:"]').getAttribute("data-fix-phase")).toBe("staged");
    expect(localStorage.getItem(KEPT_KEY)).toBeNull();
  });

  it("is gone once the horizon has passed, and is not shown in another context", async () => {
    keyFailure();
    await open();
    await act(async () => { button("Fix it").click(); });
    await settle();
    leave();
    contexts.value = { local: [], accounts: [], active: { workspace: "ws-2" } };
    await open();
    expect(root.querySelector("[data-fix]")).toBeNull();
    leave();
    contexts.value = { local: [], accounts: [], active: { workspace: "ws-1" } };
    const later = Date.now() + 10 * 60_000 + 1;
    vi.spyOn(Date, "now").mockReturnValue(later);
    await open();
    expect(root.querySelector("[data-fix]")).toBeNull();
    expect(localStorage.getItem(KEPT_KEY)).toBeNull();
  });

  it("shows the plan again, not Undo, when the failure is back exactly as it was", async () => {
    const { state } = keyFailure();
    await open();
    await act(async () => { button("Fix it").click(); });
    await settle();
    leave();
    state.saved = { agent: "claude-sonnet-4-5" }; // put back elsewhere (another window, the CLI)
    await open();
    expect(one('[data-fix^="models.key:"]').getAttribute("data-fix-phase")).toBe("staged");
    expect(button("Fix it")).toBeTruthy();
    expect(localStorage.getItem(KEPT_KEY)).toBeNull();
  });
});

describe("no model connected, on the Models page", () => {
  it("stages connecting Ollama on this computer; Fix it connects it, and Undo after leaving removes exactly that provider", async () => {
    let list: ModelProvider[] = [];
    vi.spyOn(api, "providers").mockImplementation(async () => list);
    vi.spyOn(api, "acpRegistrations").mockResolvedValue([]);
    vi.spyOn(api, "detected").mockResolvedValue({ locked: false, agents: [], envProviders: [] });
    vi.spyOn(api, "routing").mockResolvedValue({});
    vi.spyOn(api, "discoverProviders").mockResolvedValue({ runtimes: [{ kind: "ollama", label: "Ollama", baseUrl: "http://127.0.0.1:11434", reachable: true, models: ["llama3.3"] }] });
    const connect = vi.spyOn(api, "autoConnectProvider").mockImplementation(async () => {
      const p: ModelProvider = { id: "prov_7", kind: "ollama", baseUrl: "http://127.0.0.1:11434", models: ["llama3.3"] };
      list = [p]; return p;
    });
    const remove = vi.spyOn(api, "deleteProvider").mockImplementation(async (id: string) => { list = list.filter((p) => p.id !== id); });
    await open();

    const card = one('[data-fix^="models.connect:"]');
    expect(one(".mini-fail-title", card).textContent).toContain("No model is connected");
    expect(one('.mini-fail-fact[data-step="3"] dd', card).textContent)
      .toBe("Connect Ollama on this computer, with its model, so the agent can think. Nothing leaves this computer, and no key is stored.");
    expect([...card.querySelectorAll(".mini-fail-diff li")].map((li) => li.textContent))
      .toEqual(["− AI services: none", "+ AI services: Ollama at 127.0.0.1:11434 (llama3.3)"]);
    expect(connect).not.toHaveBeenCalled();

    await act(async () => { button("Fix it").click(); });
    await settle();
    expect(connect).toHaveBeenCalledWith({ kind: "ollama" });
    expect(one('[data-fix^="models.connect:"]').getAttribute("data-fix-phase")).toBe("applied");

    leave();
    await open();
    expect(one('[data-fix^="models.connect:"]').getAttribute("data-kept")).toBe("true");
    await act(async () => { button("Undo").click(); });
    await settle();
    expect(remove).toHaveBeenCalledWith("prov_7");
    expect(list).toEqual([]);
  });

  it("stages nothing when a key in the environment already lets the agent think", async () => {
    vi.spyOn(api, "providers").mockResolvedValue([]);
    vi.spyOn(api, "acpRegistrations").mockResolvedValue([]);
    vi.spyOn(api, "detected").mockResolvedValue({ locked: false, agents: [], envProviders: [{ id: "env-a", envVar: "ANTHROPIC_API_KEY", provider: "anthropic", name: "Anthropic", models: ["claude-sonnet-4-5"], reason: null, coveredByOwn: false }] });
    vi.spyOn(api, "routing").mockResolvedValue({});
    vi.spyOn(api, "discoverProviders").mockResolvedValue({ runtimes: [{ kind: "ollama", label: "Ollama", baseUrl: "http://127.0.0.1:11434", reachable: true, models: ["llama3.3"] }] });
    await open();
    expect(root.querySelector('[data-fix^="models.connect:"]')).toBeNull();
  });
});
