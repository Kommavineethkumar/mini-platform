// @vitest-environment happy-dom
// Settings › Models: a provider's models are edited without removing it, and before it is removed the kinds of task it answers are named.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, type ModelProvider } from "../../api/client";
import { must } from "../../testSupport";
import { Models } from "./Models";
import { apps } from "../../state/store";
import { clearRoutes, defaultProvider, movesOnRemoval, routesLost, voiceUse } from "./providerUse";
import { VOICE_APP_ID } from "./voiceModel";

const CLOUD = { id: "p1", kind: "anthropic", apiKeyItem: "k1", models: ["fast", "strong"], default: true, name: "Work" } as unknown as ModelProvider;
const LOCAL: ModelProvider = { id: "p2", kind: "ollama", baseUrl: "http://localhost:11434", models: ["small", "fast"] };
const ALL = [CLOUD, LOCAL];

describe("who answers what", () => {
  it("finds the default as the host does", () => {
    expect([defaultProvider(ALL)?.id, defaultProvider([LOCAL, CLOUD])?.id, defaultProvider([LOCAL])?.id, defaultProvider([])]).toEqual(["p1", "p1", "p2", undefined]);
  });
  it("names every task it answers now, by its own route or as the default, and who comes after", () => {
    const routing = { chat: "small", code: "strong", private: "p2/small" };
    expect(movesOnRemoval("p1", ALL, routing)).toEqual([{ key: "agent", title: "Agent tasks", to: "Ollama" }, { key: "code", title: "Code and review", to: "Ollama" }]);
    expect(movesOnRemoval("p2", ALL, routing).map((m) => [m.key, m.to])).toEqual([["chat", "Anthropic"], ["private", "Anthropic"]]);
    expect(movesOnRemoval("p2", ALL, {})).toEqual([]);
    expect(movesOnRemoval("p1", [CLOUD], {}).every((m) => m.to === undefined)).toBe(true);
    // An organisation may have a default of its own, which this page cannot name.
    expect(movesOnRemoval("p1", ALL, routing, true)).toEqual([{ key: "code", title: "Code and review" }]);
  });
  it("gives back only the routes nobody can answer, and never one to an assistant", () => {
    const routing = { chat: "fast", code: "strong", agent: "acp_1/model", private: "p1/anything" };
    expect(routesLost(routing, ALL, [LOCAL])).toEqual(["code", "private"]);
    expect(routesLost(routing, ALL, [{ ...CLOUD, models: ["fast"] }, LOCAL])).toEqual(["code"]);
  });
  it("clears them over the routing as it is now", async () => {
    vi.spyOn(api, "routing").mockResolvedValue({ chat: "new", code: "strong" });
    const save = vi.spyOn(api, "saveRouting").mockResolvedValue({} as never);
    await clearRoutes([]);
    expect(save).not.toHaveBeenCalled();
    await clearRoutes(["code"]);
    expect(save).toHaveBeenCalledWith({ chat: "new" });
    vi.restoreAllMocks();
  });
});

describe("on the page", () => {
  let root: HTMLElement, list: ModelProvider[], routes: Record<string, string>;
  const toast = vi.fn();
  const dialog = () => document.querySelector<HTMLElement>(".mini-dialog");
  const named = (name: string) => [...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name);
  const press = (name: string) => act(async () => { must(named(name), name).click(); });
  const field = () => must(dialog()?.querySelector<HTMLInputElement>('input[aria-label="Add a model"]'));
  const type = (v: string) => act(() => { field().value = v; field().dispatchEvent(new Event("input", { bubbles: true })); });
  const rows = () => [...document.querySelectorAll(".pm-n")].map((e) => e.textContent);
  const menu = async (kind: string, item: string) => { await press(`More for ${kind}`); await press(item); await vi.waitFor(() => expect(dialog()).not.toBeNull()); };
  beforeEach(async () => {
    toast.mockClear(); list = structuredClone(ALL); routes = { code: "strong", chat: "small" };
    vi.spyOn(api, "providers").mockImplementation(async () => structuredClone(list));
    vi.spyOn(api, "acpRegistrations").mockResolvedValue([]);
    vi.spyOn(api, "routing").mockImplementation(async () => ({ ...routes }));
    vi.spyOn(api, "saveRouting").mockImplementation(async (r) => { routes = r; return {} as never; });
    vi.spyOn(api, "settings").mockResolvedValue({});
    vi.spyOn(api, "detected").mockResolvedValue({ locked: false, agents: [], envProviders: [] });
    vi.spyOn(api, "vaultItems").mockResolvedValue([]);
    vi.spyOn(api, "addProvider").mockImplementation(async (p) => { const q = p as unknown as ModelProvider; list = list.some((x) => x.id === q.id) ? list.map((x) => (x.id === q.id ? { ...x, ...q } : x)) : [...list, q]; return q; });
    vi.spyOn(api, "deleteProvider").mockImplementation(async (id) => { list = list.filter((x) => x.id !== id); return {} as never; });
    root = document.createElement("div"); document.body.appendChild(root);
    await act(async () => { render(h(Models, { navigate: vi.fn(), openApp: vi.fn(), toast }), root); });
    await vi.waitFor(() => must(named("More for Anthropic")));
  });
  afterEach(() => { act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; apps.value = []; vi.restoreAllMocks(); });
  const confirmRemove = async () => {
    await act(async () => { must([...must(dialog()).querySelectorAll<HTMLButtonElement>(".df button")].find((b) => b.textContent === "Remove")).click(); });
    await vi.waitFor(() => expect(dialog()).toBeNull());
  };

  it("adds, removes and orders models, and keeps the rest of the provider", async () => {
    await menu("Anthropic", "Edit models");
    expect(rows()).toEqual(["fast", "strong"]);
    expect(named("See what it has")).toBeUndefined();
    await type("newest");
    await press("Add");
    await press("Make newest the first choice");
    expect(rows()).toEqual(["newest", "fast", "strong"]);
    await press("Remove fast");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Remove strong");
    // A name still in the field counts too.
    await type("last");
    await press("Save models");
    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(api.addProvider).toHaveBeenCalledWith({ id: "p1", kind: "anthropic", name: "Work", default: true, models: ["newest", "strong", "last"] });
    expect(api.saveRouting).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith("The models from Anthropic are saved.");
  });
  it("says which task loses its model, and gives it back to the default when saved", async () => {
    await menu("Anthropic", "Edit models");
    expect(dialog()?.textContent).not.toContain("you took out");
    await press("Remove strong");
    expect(dialog()?.textContent).toContain("Code and review uses a model you took out. It goes back to the default model.");
    await press("Save models");
    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(routes).toEqual({ chat: "small" });
  });
  it("does not save an empty list or a name with spaces, and keeps the dialog when saving fails", async () => {
    await menu("Anthropic", "Edit models");
    await type("two words");
    await press("Save models");
    expect(dialog()?.textContent).toContain("Model names have no spaces.");
    await type("");
    await press("Remove strong"); await press("Remove fast");
    expect(document.activeElement).toBe(field());
    await press("Save models");
    expect(dialog()?.textContent).toContain("Name at least one model.");
    expect(api.addProvider).not.toHaveBeenCalled();
    vi.mocked(api.addProvider).mockRejectedValue(new Error("The disk is full."));
    await type("fast");
    await press("Save models");
    await vi.waitFor(() => expect(dialog()?.textContent).toContain("The disk is full."));
  });
  it("offers what a local server has", async () => {
    const ask = vi.spyOn(api, "fetchProviderCatalog").mockResolvedValue(["small", "big", "bigger"]);
    await menu("Ollama", "Edit models");
    await press("See what it has");
    expect(ask).toHaveBeenCalledWith({ kind: "ollama", baseUrl: "http://localhost:11434" });
    await vi.waitFor(() => must(named("Add bigger")));
    expect(named("Add small")).toBeUndefined();
    await press("Add big");
    expect(rows()).toEqual(["small", "fast", "big"]);
    await press("Add bigger");
    expect(dialog()?.textContent).toContain("Every model Ollama has is in the list.");
  });
  it("names what a provider answers before it is removed, and moves it", async () => {
    await menu("Anthropic", "Remove");
    expect([...document.querySelectorAll(".pm-moves li")].map((li) => [...li.children].map((c) => c.textContent))).toEqual([
      ["Agent tasks", "Ollama"], ["Code and review", "Ollama"], ["Private tabs and vault", "Ollama"],
    ]);
    await act(async () => { must([...must(dialog()).querySelectorAll<HTMLButtonElement>(".df button")].find((b) => b.textContent === "Remove")).click(); });
    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(api.deleteProvider).toHaveBeenCalledWith("p1");
    expect(routes).toEqual({ chat: "small" });
    // The last one: nothing is left to answer.
    await menu("Ollama", "Remove");
    expect(dialog()?.textContent).toContain("No other AI service is set up, so they stop working until you connect one:");
  });
  it("says so when no task uses it", async () => {
    routes = {}; await act(async () => { render(null, root); render(h(Models, { navigate: vi.fn(), openApp: vi.fn(), toast }), root); });
    await vi.waitFor(() => must(named("More for Ollama")));
    await menu("Ollama", "Remove");
    expect(dialog()?.textContent).toContain("No kind of task uses it now.");
  });
  it("says what Voice uses it for, before it is removed", async () => {
    apps.value = [{ id: VOICE_APP_ID, enabled: true, manifest: { id: VOICE_APP_ID, name: "Voice", views: [{ id: "main" }] } }] as never;
    vi.mocked(api.settings).mockResolvedValue({ provider: "p2" });
    routes = {};
    await menu("Ollama", "Remove");
    await vi.waitFor(() => expect(dialog()?.textContent).toContain("Voice uses it to understand what you say. Afterwards Voice picks another way by itself"));
    await press("Cancel");
    await menu("Anthropic", "Remove");
    expect(dialog()?.textContent).not.toContain("Voice");
    expect(voiceUse("p1", { provider: "p1", speakProvider: "p1" })).toBe("understand what you say and to speak");
    expect(voiceUse("p1", { provider: "browser" })).toBeUndefined();
    expect(voiceUse("p1", undefined)).toBeUndefined();
  });
  it("can be undone when it had no key, with the tasks that went to it", async () => {
    await menu("Ollama", "Remove");
    await confirmRemove();
    expect(routes).toEqual({ code: "strong" });
    expect(toast).toHaveBeenLastCalledWith("Ollama was removed.", expect.objectContaining({ label: "Undo" }));
    routes = { code: "fast" }; // changed meanwhile: stays
    await act(async () => { toast.mock.calls.at(-1)?.[1].run(); });
    await vi.waitFor(() => expect(toast).toHaveBeenLastCalledWith("Ollama is back."));
    expect(list.find((p) => p.id === "p2")).toEqual({ ...LOCAL, default: false });
    expect(routes).toEqual({ code: "fast", chat: "small" });
    await vi.waitFor(() => must(named("More for Ollama")));
  });
  it("has no Undo when its key was deleted with it", async () => {
    await menu("Anthropic", "Remove");
    expect(dialog()?.textContent).toContain("Its key is deleted from the vault too.");
    await confirmRemove();
    expect(toast).toHaveBeenLastCalledWith("Anthropic was removed.");
  });
});
