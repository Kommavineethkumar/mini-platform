// @vitest-environment happy-dom
// Voice with the keyboard alone: opening and closing Settings, starting and ending a session and deleting a message all take
// the pressed button away. Focus goes to what took its place, never to the page.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type VoiceSessionState, emptyVoiceSession } from "@mini/sdk/voice-session";
import { MESSAGES_KEY } from "../src/core/messages";
import { readSettings } from "../src/core/settings";
import type { Host } from "../src/platform/host";
import { Main } from "../src/ui/Main";
import { ShortcutRecorder } from "../src/ui/Recorder";

const voice = vi.hoisted(() => ({ state: null as unknown as VoiceSessionState, kv: new Map<string, unknown>(), changed: new Set<(e: { key: string }) => void>() }));
vi.mock("@mini/sdk", () => ({ mini: {
  on: (ev: string, cb: (e: { key: string }) => void) => { if (ev === "storage.changed") voice.changed.add(cb); return () => { voice.changed.delete(cb); }; },
  activities: { onOpen: () => () => {} }, app: async () => null, cap: async () => [], invoke: async () => ({ status: "denied" }),
  kv: {
    get: async (k: string) => voice.kv.get(k), set: async () => undefined,
    compareExchange: async (k: string, _was: unknown, v: unknown) => { voice.kv.set(k, v); for (const cb of voice.changed) cb({ key: k }); return true; },
  },
  ui: { setTitle: () => {}, toastError: () => {}, openView: async () => undefined }, activeInterval: () => () => {},
} }));
vi.mock("../src/ui/useVoice", () => ({ useVoice: () => ({ state: voice.state, status: { state: "up" }, level: { current: 0 }, call: async () => undefined }) }));
vi.mock("../src/platform/mic", () => ({ listInputs: async () => [] }));

const host = {
  platform: { webSpeech: null }, agentInstalled: () => true, refreshAgent: async () => true, speech: async () => ({ listeners: [], speakers: [] }),
  packs: async () => { throw new Error("no packs"); }, pack: async () => { throw new Error("no packs"); }, browserVoice: false, forgetRecent: async () => {},
} as unknown as Host;

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); voice.kv.clear(); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const settings = { current: readSettings({}) };
const show = async (state: Partial<VoiceSessionState> = {}) => {
  voice.state = { ...emptyVoiceSession(), engineLabel: "On this device", ...state };
  await act(() => render(<Main host={host} settings={settings} />, root));
  await settle();
};
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const byLabel = (l: string) => must(root.querySelector<HTMLElement>(`[aria-label^="${l}"]`));
const press = async (el: HTMLElement) => { await act(async () => { el.focus(); el.click(); }); await settle(); };
const at = () => document.activeElement as HTMLElement;

it("Settings takes the keyboard, and Done gives it back to the Settings button", async () => {
  await show();
  await press(byLabel("Voice settings"));
  expect(at().textContent).toContain("Done");
  await press(at());
  expect(at()).toBe(byLabel("Voice settings"));
});

it("the keyboard stays on the mic when a session starts and when it ends, and goes to Try again when it fails", async () => {
  await show();
  byLabel("Start talking").focus();
  await show({ phase: "listening", face: "listening", status: "Listening" });
  expect(at()).toBe(byLabel("Stop listening and send"));
  await show();
  expect(at()).toBe(byLabel("Start talking"));
  await show({ phase: "error", status: "That did not work", error: { kind: "transcribe", message: "No answer." } } as never);
  expect(at().textContent).toContain("Try again");
});

it("a deleted message passes the keyboard to the next one, and the last to the mic", async () => {
  const message = (id: string) => ({ id, at: Date.now(), to: "", who: "Mini", text: `Note ${id}`, state: "failed" });
  voice.kv.set(MESSAGES_KEY, [message("a"), message("b")]);
  await show();
  expect(root.querySelectorAll(".messages li")).toHaveLength(2);
  await press(must(root.querySelector<HTMLElement>('.messages li [aria-label^="Delete message"]')));
  expect(root.querySelectorAll(".messages li")).toHaveLength(1);
  expect(at().closest(".messages li")).toBe(root.querySelector(".messages li"));
  await press(must(root.querySelector<HTMLElement>('.messages li [aria-label^="Delete message"]')));
  expect(root.querySelector(".messages")).toBeNull();
  expect(at()).toBe(byLabel("Start talking"));
});

it("Reset on the talk shortcut leaves the keyboard on Change", async () => {
  await act(() => render(<ShortcutRecorder value="Ctrl+Shift+KeyJ" onChange={async () => true} />, root));
  const button = (t: string) => must([...root.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.trim() === t));
  await press(button("Reset"));
  expect(at()).toBe(button("Change"));
});
