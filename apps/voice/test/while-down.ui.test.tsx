// @vitest-environment happy-dom
// The part of Voice that listens is not there: after a moment the page says so once, and offers what works without it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { emptyVoiceSession } from "@mini/sdk/voice-session";
import { readSettings } from "../src/core/settings";
import type { Host } from "../src/platform/host";
import { Main } from "../src/ui/Main";

const send = vi.hoisted(() => vi.fn(async () => ({ ok: true })));
vi.mock("@mini/sdk", () => ({ mini: {
  on: () => () => {}, activities: { onOpen: () => () => {} }, app: async () => null, cap: async () => [], invoke: async () => ({ status: "denied" }),
  kv: { get: async () => undefined, set: async () => undefined, compareExchange: async () => true }, intents: { send },
  ui: { setTitle: () => {}, toastError: () => {}, openView: async () => undefined }, activeInterval: () => () => {},
} }));
vi.mock("../src/ui/useVoice", () => ({ useVoice: () => ({ state: emptyVoiceSession(), status: { state: "down", reason: "stopped" }, level: { current: 0 }, call: async () => undefined }) }));
vi.mock("../src/platform/mic", () => ({ listInputs: async () => [] }));

const host = {
  platform: { webSpeech: null }, agentInstalled: () => true, refreshAgent: async () => true, speech: async () => ({ listeners: [], speakers: [] }),
  packs: async () => { throw new Error("no packs"); }, pack: async () => { throw new Error("no packs"); }, browserVoice: false, forgetRecent: async () => {},
} as unknown as Host;
const root = document.createElement("div");
beforeEach(() => { vi.useFakeTimers(); document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); vi.useRealTimers(); });

it("waits a moment, then takes a typed note without the session", async () => {
  await act(async () => { render(<Main host={host} settings={{ current: readSettings({}) }} />, root); });
  expect(root.textContent).toContain("Voice stopped. Trying again.");
  expect(root.querySelector('textarea[aria-label="Type it"]')).toBeNull();
  await act(async () => { vi.advanceTimersByTime(3100); });
  const box = root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Type it"]');
  expect(box?.placeholder).toBe("Type a note, a task or an event");
  expect(root.textContent).toContain("Write a debrief");
  if (!box) return;
  await act(() => { box.value = "Spare keys are in the blue box"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  await act(async () => { await Promise.resolve(); });
  expect(send).toHaveBeenCalledOnce();
  expect(root.textContent).toContain("Kept as a note.");
});
