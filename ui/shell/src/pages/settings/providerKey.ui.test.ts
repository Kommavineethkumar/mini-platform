// @vitest-environment happy-dom
// Settings › Models › Change key: the new key is checked first, the old one stays until it is taken, and no key is ever shown or said.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { HostError, api, type ModelProvider, type VaultItemMeta } from "../../api/client";
import { must } from "../../testSupport";
import { Models } from "./Models";
import { modelsText } from "./modelsLogic";
import { checkKey, keyPage, keyWhen, saveKey, takesKey } from "./providerKey";

const SECRET = "sk-new-secret";
const DAY = 86_400_000, NOW = new Date(2026, 11, 24, 12).getTime();
const item = (over: Partial<VaultItemMeta> = {}): VaultItemMeta => ({ id: "vit_1", kind: "api_key", title: "anthropic API key", createdAt: NOW - 90 * DAY, updatedAt: NOW - 90 * DAY, ...over });
const ANTHROPIC = { id: "prov_1", kind: "anthropic", apiKeyItem: "vit_1", models: ["fast"], default: true, name: "Work" } as unknown as ModelProvider;
const SERVER: ModelProvider = { id: "prov_2", kind: "openai_compatible", baseUrl: "https://ai.example.com/v1", models: ["m"] };
const OLLAMA: ModelProvider = { id: "prov_3", kind: "ollama", baseUrl: "http://localhost:11434", models: ["llama3.3"] };
const refused = () => new HostError(400, { code: "invalid_input", message: "The provider rejected this account's credentials." });
const offline = () => new HostError(400, { code: "invalid_input", message: "Could not reach the provider's model catalog." });

afterEach(() => vi.restoreAllMocks());

describe("a provider's row", () => {
  it("names a few models and counts the rest", () => {
    expect(modelsText([])).toBe("");
    expect(modelsText(["a", "b", "c", "d"])).toBe("a, b, c, d");
    expect(modelsText(["a", "b", "c", "d", "e"])).toBe("a, b, c and 2 more");
  });
});

describe("when a key was changed", () => {
  it("says the day it was added or last changed, and nothing it does not know", () => {
    expect(keyWhen(ANTHROPIC, [item({ updatedAt: NOW - 60_000 })], NOW)).toBe("Changed today");
    expect(keyWhen(ANTHROPIC, [item()], NOW)).toMatch(/^Added .*25/);
    expect(keyWhen(ANTHROPIC, [item({ createdAt: 1, updatedAt: NOW - 400 * DAY })], NOW)).toMatch(/^Changed .*2025/);
    expect(keyWhen(ANTHROPIC, [], NOW)).toBeUndefined();
    expect(keyWhen(SERVER, [item()], NOW)).toBeUndefined();
    expect([ANTHROPIC, SERVER, OLLAMA].map(takesKey)).toEqual([true, true, false]);
  });
});

describe("checking and saving", () => {
  it("tells a key that is refused from one that could not be checked", async () => {
    const ask = vi.spyOn(api, "fetchProviderCatalog").mockResolvedValueOnce(["m"]).mockRejectedValueOnce(refused()).mockRejectedValueOnce(offline());
    expect(await checkKey(SERVER, SECRET)).toEqual({ kind: "ok" });
    expect(ask).toHaveBeenCalledWith({ kind: "openai_compatible", baseUrl: "https://ai.example.com/v1", apiKey: SECRET });
    expect(await checkKey(ANTHROPIC, SECRET)).toEqual({ kind: "refused", why: "Anthropic did not accept this key." });
    expect(await checkKey(ANTHROPIC, SECRET)).toEqual({ kind: "unknown", why: "Mini could not reach Anthropic to check this key." });
  });
  it("puts it in the vault item the provider reads", async () => {
    const patch = vi.spyOn(api, "vaultUpdate").mockResolvedValue(item()), add = vi.spyOn(api, "addProvider");
    await saveKey(ANTHROPIC, SECRET);
    expect(patch).toHaveBeenCalledWith("vit_1", { kind: "api_key", secret: SECRET });
    expect(add).not.toHaveBeenCalled();
  });
  it("gives a provider whose key is gone a new one, and keeps the rest of it, the default included", async () => {
    vi.spyOn(api, "vaultUpdate").mockRejectedValue(new HostError(404, { code: "not_found", message: "No such vault item." }));
    const add = vi.spyOn(api, "addProvider").mockResolvedValue(ANTHROPIC);
    await saveKey(ANTHROPIC, SECRET);
    expect(add).toHaveBeenCalledWith({ id: "prov_1", kind: "anthropic", models: ["fast"], name: "Work", default: true, apiKey: SECRET });
    await saveKey(SERVER, SECRET);
    expect(add).toHaveBeenLastCalledWith({ ...SERVER, default: false, apiKey: SECRET });
  });
  it("does not make a second item when the vault only refused", async () => {
    vi.spyOn(api, "vaultUpdate").mockRejectedValue(new HostError(403, { code: "forbidden", message: "The vault is locked." }));
    const add = vi.spyOn(api, "addProvider");
    await expect(saveKey(ANTHROPIC, SECRET)).rejects.toThrow("The vault is locked.");
    expect(add).not.toHaveBeenCalled();
  });
});

describe("Change key on the page", () => {
  let root: HTMLElement;
  const toast = vi.fn();
  const button = (name: string, scope: ParentNode = document) => must([...scope.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name), name);
  const dialog = () => document.querySelector<HTMLElement>(".mini-dialog");
  const field = () => must(dialog()?.querySelector<HTMLInputElement>('input[type="password"]'), "the field");
  const type = (v: string) => act(() => { field().value = v; field().dispatchEvent(new Event("input", { bubbles: true })); });
  const press = (name: string) => act(() => button(name).click());
  beforeEach(async () => {
    toast.mockClear();
    vi.spyOn(api, "providers").mockResolvedValue([ANTHROPIC, SERVER, OLLAMA]);
    vi.spyOn(api, "acpRegistrations").mockResolvedValue([]);
    vi.spyOn(api, "routing").mockResolvedValue({});
    vi.spyOn(api, "settings").mockResolvedValue({});
    vi.spyOn(api, "detected").mockResolvedValue({ locked: false, agents: [], envProviders: [] });
    vi.spyOn(api, "vaultItems").mockResolvedValue([item({ updatedAt: Date.now() })]);
    root = document.createElement("div"); document.body.appendChild(root);
    await act(async () => { render(h(Models, { navigate: vi.fn(), openApp: vi.fn(), toast }), root); });
    await vi.waitFor(() => button("Change key for Anthropic"));
  });
  afterEach(() => { act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; });

  it("offers Add key where there is none, nothing for a provider without keys, and says when one was changed", async () => {
    button("Add key for OpenAI-compatible");
    expect([...root.querySelectorAll(".tbl tbody tr")].map((r) => r.querySelector("td")?.textContent)).toEqual(["AnthropicDefault", "OpenAI-compatible", "Ollama"]);
    expect([...root.querySelectorAll("button")].some((b) => /key for Ollama/.test(b.getAttribute("aria-label") ?? ""))).toBe(false);
    await vi.waitFor(() => expect(root.querySelector("[data-key-when]")?.textContent).toBe("Changed today"));
  });

  it("checks the key, then replaces the old one and says so without the key", async () => {
    let answer = (_: string[]) => {};
    vi.spyOn(api, "fetchProviderCatalog").mockImplementation(() => new Promise((r) => { answer = r; }));
    const patch = vi.spyOn(api, "vaultUpdate").mockResolvedValue(item());
    press("Change key for Anthropic");
    expect(dialog()?.querySelectorAll("input").length).toBe(1);
    press("Change key");
    expect(dialog()?.textContent).toContain("Paste the new key.");
    type(` ${SECRET} `);
    press("Change key");
    await vi.waitFor(() => button("Checking…"));
    expect(patch).not.toHaveBeenCalled();
    await act(async () => answer(["fast"]));
    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(patch).toHaveBeenCalledExactlyOnceWith("vit_1", { kind: "api_key", secret: SECRET });
    expect(toast).toHaveBeenCalledWith("The Anthropic key was changed.");
    expect(document.body.innerHTML).not.toContain(SECRET);
  });

  it("checks a service that needs no key, and says what it answered under the list", async () => {
    const list = vi.spyOn(api, "fetchProviderCatalog").mockRejectedValueOnce(offline()).mockResolvedValue(["llama3.3"]);
    const status = () => root.querySelector("[data-setting=providers] .pm-said")?.textContent;
    press("Check Ollama");
    await vi.waitFor(() => expect(status()).toBe("Ollama is not answering. Open it on this computer, then try again."));
    press("Check Ollama");
    await vi.waitFor(() => expect(status()).toBe("Ollama works. You can use 1 model from it."));
    press("More for OpenAI-compatible");
    list.mockResolvedValue(["m"]);
    act(() => must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent === "Check")).click());
    await vi.waitFor(() => expect(status()).toBe("Your server works. You can use 1 model from it."));
    // The key of this one is in the vault, and is not read to check it.
    expect([...root.querySelectorAll("button")].some((b) => /^Check Anthropic/.test(b.getAttribute("aria-label") ?? ""))).toBe(false);
  });

  it("says where to get a new key, and nothing where nobody knows the page", () => {
    press("Change key for Anthropic");
    button("Get a key from Anthropic");
    expect(keyPage("openai")).toBe("https://platform.openai.com/api-keys");
    expect(keyPage("openai_compatible")).toBeUndefined();
  });

  it("keeps the old key when the provider refuses the new one", async () => {
    vi.spyOn(api, "fetchProviderCatalog").mockRejectedValue(refused());
    const patch = vi.spyOn(api, "vaultUpdate");
    press("Change key for Anthropic");
    type(SECRET);
    press("Change key");
    await vi.waitFor(() => expect(dialog()?.querySelector('[role="alert"]')?.textContent).toBe("Anthropic did not accept this key. The old key is still in use."));
    expect([...(dialog()?.querySelectorAll("button") ?? [])].some((b) => b.textContent === "Use it anyway")).toBe(false);
    expect(patch).not.toHaveBeenCalled();
  });

  it("lets the person use a key that could not be checked, and asks anew once it is edited", async () => {
    vi.spyOn(api, "fetchProviderCatalog").mockRejectedValue(offline());
    const patch = vi.spyOn(api, "vaultUpdate").mockResolvedValue(item());
    press("Change key for Anthropic");
    type("first");
    press("Change key");
    await vi.waitFor(() => button("Use it anyway"));
    type(SECRET);
    expect([...(dialog()?.querySelectorAll("button") ?? [])].some((b) => b.textContent === "Use it anyway")).toBe(false);
    press("Change key");
    await vi.waitFor(() => button("Use it anyway"));
    press("Use it anyway");
    await vi.waitFor(() => expect(patch).toHaveBeenCalledWith("vit_1", { kind: "api_key", secret: SECRET }));
    await vi.waitFor(() => expect(dialog()).toBeNull());
  });

  it("says that removing a provider takes its key along, as the host does", async () => {
    press("More for Anthropic");
    act(() => must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent === "Remove")).click());
    await vi.waitFor(() => expect(dialog()?.textContent).toContain("Its key is deleted from the vault too."));
  });
});
