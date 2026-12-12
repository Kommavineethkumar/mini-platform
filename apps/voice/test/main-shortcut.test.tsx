// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { emptyVoiceSession } from "@mini/sdk/voice-session";
import { readSettings } from "../src/core/settings";
import { createHost } from "../src/platform/host";
import { mini } from "@mini/sdk";
import { Main } from "../src/ui/Main";

const call = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@mini/sdk", () => ({ mini: {
  on: () => () => {}, activities: { onOpen: () => () => {} },
  app: async () => null, cap: async () => [], kv: { get: async () => undefined },
} }));
vi.mock("../src/ui/useVoice", () => ({
  useVoice: () => ({ state: { ...emptyVoiceSession(), phase: "listening" }, status: { state: "down" }, level: { current: 0 }, call }),
}));

it("leaves composition and held keys alone, without blocking deliberate Voice shortcuts", async () => {
  const current = readSettings({ shortcut: "F9" });
  const host = createHost(mini, () => current);
  vi.spyOn(host, "refreshAgent").mockResolvedValue(true);
  const root = document.createElement("div");
  document.body.append(root);
  try {
    await act(() => render(<Main host={host} settings={{ current }} />, root));
    const key = (name: string, init: KeyboardEventInit = {}, type = "keydown") => {
      const event = new KeyboardEvent(type, { key: name, code: name, cancelable: true, ...init });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(key("Escape", { isComposing: true })).toBe(false);
    expect(key("F9", { isComposing: true })).toBe(false);
    expect(key("Escape", { keyCode: 229 })).toBe(false);
    expect(key("Escape", { repeat: true })).toBe(false);
    expect(call).not.toHaveBeenCalled();

    expect(key("F9")).toBe(true);
    expect(key("F9", { repeat: true })).toBe(false);
    expect(key("F9", { isComposing: true }, "keyup")).toBe(true);
    expect(key("Escape")).toBe(true);
    expect(call.mock.calls).toEqual([["press", { source: "view" }], ["release"], ["end"]]);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
