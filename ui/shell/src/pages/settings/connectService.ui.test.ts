// @vitest-environment happy-dom
// Settings › Models › Connect an AI service: a key or an address is all it asks for, the service is asked before anything is kept, and what is
// said afterwards is what the service answered.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { HostError, api, type ModelProvider } from "../../api/client";
import { must } from "../../testSupport";
import { openUrl } from "../../state/openUrl";
import { ProviderDialog } from "./Models";
import type { ProviderForm } from "./modelsLogic";
import { canCheck, checkConnected, checkService, connectedText, pickModels } from "./serviceCheck";

vi.mock("../../state/openUrl", async (orig) => ({ ...await orig<typeof import("../../state/openUrl")>(), openUrl: vi.fn(() => true) }));

const no = (message: string) => new HostError(400, { code: "invalid_input", message });
const REFUSED = "The provider rejected this account's credentials.", OFFLINE = "Could not reach the provider's model catalog.", EMPTY = "The provider returned no models for this account.";
const form = (over: Partial<ProviderForm>): ProviderForm => ({ kind: "anthropic", baseUrl: "", apiKey: "sk-secret", models: "", ...over });

afterEach(() => vi.restoreAllMocks());

describe("asking the service", () => {
  it.each([
    [form({}), REFUSED, "refused", "Anthropic did not accept this key."],
    [form({ kind: "openai_compatible", baseUrl: "https://ai.example.com/v1", apiKey: "" }), REFUSED, "refused", "This server asks for a key."],
    [form({}), OFFLINE, "unsure", "Check your internet connection"],
    [form({ kind: "ollama", baseUrl: "http://localhost:11434", apiKey: "" }), OFFLINE, "unsure", "Open it on this computer"],
    [form({ kind: "ollama", baseUrl: "http://localhost:11434", apiKey: "" }), EMPTY, "refused", "Download one in Ollama"],
    [form({ kind: "openai_compatible", baseUrl: "https://ai.example.com/v1" }), OFFLINE, "unsure", "Nothing answers at this address."],
    [form({ kind: "openai" }), "The provider returned HTTP 500.", "unsure", "OpenAI did not say whether this works."],
  ] as const)("says what to do: %#", async (f, message, kind, why) => {
    vi.spyOn(api, "fetchProviderCatalog").mockRejectedValue(no(message));
    const said = await checkService(f);
    expect(said).toMatchObject({ kind, why: expect.stringContaining(why) });
    expect(JSON.stringify(said)).not.toContain("sk-secret");
  });

  it("uses the models the person named, else the ones the service listed that suit it", () => {
    expect(pickModels(form({ models: "mine, other" }), ["listed"])).toEqual(["mine", "other"]);
    expect(pickModels(form({ kind: "openai" }), ["whisper-1", "gpt-5"])).toEqual(["gpt-5"]);
    expect(pickModels(form({ kind: "ollama", apiKey: "" }), ["llama3.3", "qwen3"])).toEqual(["llama3.3", "qwen3"]);
    expect(pickModels(form({ kind: "openai_compatible", transcribe: "ggml" }), ["ggml"])).toEqual([]);
  });

  it("says that it works only when it was asked", () => {
    expect(connectedText("anthropic", ["a", "b"], true)).toBe("Anthropic works. You can use 2 models from it.");
    expect(connectedText("anthropic", ["a"], false)).toBe("Anthropic is connected, and not checked yet.");
  });
});

describe("checking a connected service", () => {
  const ollama = { kind: "ollama" as const, baseUrl: "http://localhost:11434", models: ["llama3.3", "qwen3"] };
  it("answers in the words that connecting uses", async () => {
    const list = vi.spyOn(api, "fetchProviderCatalog").mockResolvedValue(["llama3.3:latest", "qwen3", "new"]);
    expect(await checkConnected(ollama)).toEqual({ ok: true, say: "Ollama works. You can use 2 models from it." });
    expect(list).toHaveBeenCalledWith({ kind: "ollama", baseUrl: "http://localhost:11434" });
    list.mockResolvedValue(["qwen3"]);
    expect(await checkConnected(ollama)).toEqual({ ok: false, say: "Ollama works, and no longer has llama3.3. Choose others with Edit models in its menu." });
    list.mockRejectedValue(no(OFFLINE));
    expect(await checkConnected(ollama)).toEqual({ ok: false, say: "Ollama is not answering. Open it on this computer, then try again." });
    list.mockRejectedValue(no(REFUSED));
    expect(await checkConnected({ ...ollama, kind: "openai_compatible" })).toEqual({ ok: false, say: "This server asks for a key. Press Add key beside it." });
  });
  it("asks only a service that needs no stored key", () => {
    expect(canCheck({ kind: "ollama" })).toBe(true);
    expect(canCheck({ kind: "openai_compatible" })).toBe(true);
    expect(canCheck({ kind: "openai_compatible", apiKeyItem: "vit" })).toBe(false);
    expect(canCheck({ kind: "anthropic" })).toBe(false);
  });
});

describe("the dialog", () => {
  const runtime = (kind: string, label: string, port: number, models: string[], reachable = true) => ({ kind, label, baseUrl: `http://127.0.0.1:${port}/v1`, reachable, models });
  let root: HTMLElement;
  const saved = vi.fn(), closed = vi.fn();
  const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent === name);
  const press = (name: string) => act(async () => { must(button(name), name).click(); });
  const type = (el: HTMLInputElement, v: string) => act(() => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });
  const open = (have?: ModelProvider[]) => { root = document.createElement("div"); document.body.appendChild(root); act(() => render(h(ProviderDialog, { onClose: closed, onSaved: saved, have }), root)); };
  const key = () => must(document.querySelector<HTMLInputElement>('input[type="password"]'), "the key");
  const more = () => must(document.querySelector<HTMLDetailsElement>('details[data-more="provider-more"]'), "More details");
  beforeEach(() => {
    saved.mockClear(); closed.mockClear(); vi.mocked(openUrl).mockClear();
    vi.spyOn(api, "discoverProviders").mockResolvedValue({ runtimes: [] });
    open();
  });
  afterEach(() => { act(() => render(null, root)); root.remove(); });

  it("needs only a key, fills the models from the service, and says that it works", async () => {
    vi.spyOn(api, "fetchProviderCatalog").mockResolvedValue(["claude-sonnet-4-5", "claude-opus-4-1"]);
    const add = vi.spyOn(api, "addProvider").mockResolvedValue({ id: "p" } as ModelProvider);
    expect(more().open).toBe(false);
    type(key(), "sk-secret");
    await press("Connect");
    await vi.waitFor(() => expect(saved).toHaveBeenCalledWith("Anthropic works. You can use 2 models from it."));
    expect(add).toHaveBeenCalledWith({ kind: "anthropic", apiKey: "sk-secret", models: ["claude-sonnet-4-5", "claude-opus-4-1"], default: "claude-sonnet-4-5" });
  });

  it("keeps nothing for a key that is refused, says so at the field, and offers no way round it", async () => {
    vi.spyOn(api, "fetchProviderCatalog").mockRejectedValue(no(REFUSED));
    const add = vi.spyOn(api, "addProvider");
    type(key(), "sk-wrong");
    await press("Connect");
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Anthropic did not accept this key."));
    await vi.waitFor(() => expect(document.activeElement).toBe(key()));
    expect(add).not.toHaveBeenCalled();
    expect(button("Connect anyway")).toBeUndefined();
  });

  it("lets a service that could not be asked be connected anyway, until the form changes", async () => {
    vi.spyOn(api, "fetchProviderCatalog").mockRejectedValue(no(OFFLINE));
    const add = vi.spyOn(api, "addProvider").mockResolvedValue({ id: "p" } as ModelProvider);
    type(key(), "sk-secret");
    await press("Connect");
    await vi.waitFor(() => expect(button("Connect anyway")).toBeDefined());
    type(key(), "sk-other");
    expect(button("Connect anyway")).toBeUndefined();
    await press("Connect");
    await vi.waitFor(() => expect(button("Connect anyway")).toBeDefined());
    await press("Connect anyway");
    await vi.waitFor(() => expect(saved).toHaveBeenCalledWith("Anthropic is connected, and not checked yet."));
    expect(add).toHaveBeenCalledTimes(1);
  });

  it("opens More details when a model has to be named", async () => {
    vi.spyOn(api, "fetchProviderCatalog").mockRejectedValue(no(OFFLINE));
    await act(async () => { must([...document.querySelectorAll<HTMLElement>('[role="radio"]')].find((r) => r.textContent?.includes("Ollama"))).click(); });
    await press("Connect");
    await vi.waitFor(() => expect(button("Connect anyway")).toBeDefined());
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Ollama is not answering.");
    await press("Connect anyway");
    await vi.waitFor(() => expect(more().open).toBe(true));
    expect(more().textContent).toContain("Name at least one model.");
  });

  it("takes the person to the page where the service makes keys, for each service that has one", async () => {
    const pick = (name: string) => act(() => { must([...document.querySelectorAll<HTMLElement>('[role="radio"]')].find((r) => r.textContent?.includes(name))).click(); });
    await press("Get a key from Anthropic");
    expect(openUrl).toHaveBeenLastCalledWith("https://console.anthropic.com/settings/keys");
    expect(closed).toHaveBeenCalledTimes(1);
    pick("OpenAI");
    await press("Get a key from OpenAI");
    expect(openUrl).toHaveBeenLastCalledWith("https://platform.openai.com/api-keys");
    for (const none of ["Ollama", "OpenAI-compatible"]) { pick(none); expect(document.body.textContent).not.toContain("Get a key"); }
  });

  it("puts what already runs on this computer first, and connects it with one press", async () => {
    act(() => render(null, root)); root.remove();
    vi.mocked(api.discoverProviders).mockResolvedValue({ runtimes: [
      runtime("ollama", "Ollama", 11434, ["llama3.3"]), runtime("lm_studio", "LM Studio", 1234, ["qwen3", "gemma3"]), runtime("other", "Other", 1, ["m"], false),
    ] });
    open([{ id: "o", kind: "ollama", models: ["llama3.3"] }]);
    await vi.waitFor(() => expect(document.querySelector(".pm-found")).not.toBeNull());
    // Ollama is connected already and the last one does not answer, so neither is offered.
    expect([...document.querySelectorAll(".pm-found li b")].map((b) => b.textContent)).toEqual(["LM Studio"]);
    const list = must(document.querySelector(".pm-found")), services = must(document.querySelector('[role="radiogroup"]'));
    expect(list.compareDocumentPosition(services) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const join = vi.spyOn(api, "autoConnectProvider").mockRejectedValueOnce(no("Local runtime is not reachable")).mockResolvedValue({ id: "l", kind: "openai_compatible", models: ["qwen3", "gemma3"] });
    const connect = () => act(async () => { must(document.querySelector<HTMLButtonElement>('button[aria-label="Connect LM Studio"]')).click(); });
    await connect();
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')?.textContent).toContain("LM Studio stopped answering. Open it, then try again."));
    expect(saved).not.toHaveBeenCalled();
    await connect();
    expect(join).toHaveBeenCalledWith({ kind: "lm_studio" });
    await vi.waitFor(() => expect(saved).toHaveBeenCalledWith("LM Studio works. You can use 2 models from it."));
  });

  it("shows no empty list when nothing runs on this computer", () => { expect(document.querySelector(".pm-found")).toBeNull(); });
});
