// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, type ModelProvider } from "../../api/client";
import { listInputs, openLevelMeter } from "../../frame/micCapture";
import { VoiceSettings } from "./Voice";
import { VOICE_APP_ID } from "./voiceModel";

vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: { ...m.api, settings: vi.fn(), saveSettings: vi.fn(), providers: vi.fn() } };
});
vi.mock("../../state/store", async (orig) => {
  const m = await orig<typeof import("../../state/store")>();
  return { ...m, launchable: { value: [{ id: "dev.mini.voice" }] } };
});
vi.mock("../../frame/micCapture", async (orig) => {
  const m = await orig<typeof import("../../frame/micCapture")>();
  return { ...m, listInputs: vi.fn(async () => []), openLevelMeter: vi.fn() };
});

const saved = "saved-speech-provider";
const provider: ModelProvider = { id: saved, kind: "openai_compatible", models: ["fixture-speech"] };
const other: ModelProvider = { ...provider, id: "other-provider" };

describe("Voice Settings speech recognition", () => {
  let host: HTMLDivElement;
  const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  const mount = async () => {
    await act(async () => render(h(VoiceSettings, { openApp: vi.fn(), navigate: vi.fn(), toast: vi.fn() }), host));
    await flush();
  };
  const recognition = () => {
    const el = host.querySelector<HTMLSelectElement>('select[aria-label="Speech recognition"]');
    if (!el) throw new Error("Speech recognition was not rendered");
    return el;
  };
  const current = () => {
    const select = recognition();
    expect(select.value).toBe(saved);
    expect(select.disabled).toBe(false);
    return select.selectedOptions[0]?.textContent;
  };
  const values = () => [...recognition().options].map((o) => o.value);

  beforeEach(() => {
    vi.mocked(api.settings).mockReset().mockResolvedValue({ provider: saved });
    vi.mocked(api.providers).mockReset().mockResolvedValue([]);
    vi.mocked(api.saveSettings).mockClear();
    vi.mocked(listInputs).mockClear();
    vi.mocked(openLevelMeter).mockClear();
    host = document.createElement("div");
    document.body.append(host);
  });
  afterEach(() => {
    act(() => render(null, host));
    host.remove();
    expect(api.providers).toHaveBeenCalledOnce();
    expect(api.settings).toHaveBeenCalledExactlyOnceWith(VOICE_APP_ID);
    expect(listInputs).toHaveBeenCalledOnce();
    expect(api.saveSettings).not.toHaveBeenCalled();
    expect(openLevelMeter).not.toHaveBeenCalled();
  });

  it("shows that the exact saved speech provider is being checked, then keeps it selected when found", async () => {
    let finish: (result: ModelProvider[]) => void = () => {};
    vi.mocked(api.providers).mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    await mount();
    const waiting = current();
    expect(values()).toEqual(["", "browser", saved]);
    await act(async () => finish([other, provider]));
    await flush();
    expect(current()).toBe(saved);
    expect(values()).toEqual(["", "browser", other.id, saved]);
    expect(waiting).toBe(`${saved} (checking…)`);
  });

  it("doesn't treat a failed list read as a missing provider or retry without asking", async () => {
    vi.mocked(api.providers).mockRejectedValue(new Error("fixture service unavailable"));
    await mount();
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      window.dispatchEvent(new Event("online"));
    });
    expect(values()).toEqual(["", "browser", saved]);
    expect(current()).toBe(`${saved} (couldn’t check)`);
    expect(host.textContent).not.toContain("fixture service unavailable");
  });

  it("shows the saved provider is not listed only after a successful read omits it", async () => {
    vi.mocked(api.providers).mockResolvedValue([other]);
    await mount();
    expect(values()).toEqual(["", "browser", other.id, saved]);
    expect(current()).toBe(`${saved} (not listed)`);
  });

  it("keeps Automatic and browser speech options unchanged when no provider is saved", async () => {
    vi.mocked(api.settings).mockResolvedValue({ provider: "" });
    vi.mocked(api.providers).mockRejectedValue(new Error("fixture service unavailable"));
    await mount();
    expect(recognition().value).toBe("");
    expect(values()).toEqual(["", "browser"]);
    expect([...recognition().options].map((o) => o.textContent)).toEqual(["Automatic", "Browser speech recognition"]);
  });
});
