// @vitest-environment happy-dom
// The Live screen at rest: one mode switch and one way to Settings, one banner at a time, and cards that send the person to
// the exact setting they need (inside "More voice options" when that is where it lives).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyVoiceSession, type VoiceSessionState } from "@mini/sdk/voice-session";
import { readSettings } from "../src/core/settings";
import type { Host } from "../src/platform/host";
import { Main } from "../src/ui/Main";

const voice = vi.hoisted(() => ({ state: null as unknown as VoiceSessionState, call: (async () => undefined) as (...a: unknown[]) => Promise<unknown>, kv: new Map<string, unknown>() }));
vi.mock("@mini/sdk", () => ({ mini: {
  on: () => () => {}, activities: { onOpen: () => () => {} },
  app: async () => null, cap: async () => [], invoke: async () => ({ status: "denied" }),
  kv: { get: async (k: string) => voice.kv.get(k), set: async () => undefined, compareExchange: async (k: string, _was: unknown, v: unknown) => { voice.kv.set(k, v); return true; } },
  ui: { setTitle: () => {}, toastError: () => {}, openView: async () => undefined },
  activeInterval: () => () => {},
} }));
vi.mock("../src/ui/useVoice", () => ({
  useVoice: () => ({ state: voice.state, status: { state: "up" }, level: { current: 0 }, call: voice.call }),
}));
vi.mock("../src/platform/mic", () => ({ listInputs: async () => [] }));

const flush = async () => { for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve(); }); };

function fakeHost(agent: boolean | null = true): Host {
  return {
    platform: { webSpeech: null } as unknown as Host["platform"],
    agentInstalled: () => agent,
    refreshAgent: async () => agent !== false,
    speech: async () => ({ listeners: [], speakers: [] }),
    packs: async () => { throw new Error("no packs"); },
    pack: async () => { throw new Error("no packs"); },
    browserVoice: false,
    forgetRecent: async () => {},
  };
}

let root: HTMLElement | null = null;
async function mount(state: Partial<VoiceSessionState>, raw: Record<string, unknown> = {}, agent: boolean | null = true) {
  voice.state = { ...emptyVoiceSession(), engineLabel: "On this device", ...state };
  const el = document.createElement("div");
  root = el;
  document.body.append(el);
  const current = readSettings(raw);
  await act(() => render(<Main host={fakeHost(agent)} settings={{ current }} />, el));
  await flush();
  return el;
}
const buttonByText = (el: HTMLElement, text: string) => [...el.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const tabs = (el: HTMLElement) => [...el.querySelectorAll('[role="tab"]')];
const must = <T,>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("missing"); return v; };

afterEach(async () => {
  voice.kv.clear();
  const el = root;
  if (el) { await act(() => render(null, el)); el.remove(); root = null; }
});

describe("a call", () => {
  it("can be started from the talk card, and shows who it is with, how long and one way to hang up", async () => {
    const calls: unknown[][] = [];
    voice.call = async (...a: unknown[]) => { calls.push(a); return undefined; };
    const rest = await mount({});
    await act(async () => { must(rest.querySelector<HTMLButtonElement>('button[aria-label="Call Mini"]')).click(); });
    expect(calls).toEqual([["start", { source: "home", call: { id: "", title: "Mini", kind: "agent" } }]]);
    await act(() => render(null, rest)); rest.remove();
    const el = await mount({ phase: "listening", face: "listening", status: "Listening", call: { title: "Scout", kind: "bot", since: Date.now() - 65_000 } });
    expect(el.textContent).toContain("On a call with Scout 1:05");
    expect(buttonByText(el, "Send")).toBeUndefined();
    await act(async () => { must(buttonByText(el, "Hang up")).click(); });
    expect(calls.at(-1)).toEqual(["end"]);
  });
});

describe("voice messages", () => {
  it("shows what came, plays it, and lets the person leave one", async () => {
    const calls: unknown[][] = [];
    voice.call = async (...a: unknown[]) => { calls.push(a); return { spoken: true }; };
    voice.kv.set("voice.messages", [
      { id: "m2", botId: "b1", who: "Scout", text: "The build is green.", at: Date.now(), state: "left" },
      { id: "m1", botId: "b1", who: "Scout", text: "Check the build", at: Date.now() - 1000, state: "failed", why: "Scout could not take it." },
    ]);
    const el = await mount({});
    expect(el.textContent).toContain("Messages · 1 new");
    expect(el.textContent).toContain("To Scout: Check the build");
    await act(async () => { must(el.querySelector<HTMLButtonElement>('button[aria-label="Play message from Scout"]')).click(); });
    await flush();
    expect(calls).toEqual([["say", { text: "The build is green." }]]);
    expect((voice.kv.get("voice.messages") as { heard?: boolean }[])[0]?.heard).toBe(true);
    await act(async () => { must(buttonByText(el, "Send again")).click(); });
    await flush();
    const sent = (voice.kv.get("voice.messages") as { id: string; state: string; why?: string }[]).find((m) => m.id === "m1");
    expect(sent).toMatchObject({ state: "waiting" });
    expect(sent).not.toHaveProperty("why");
    await act(async () => { must(el.querySelector<HTMLButtonElement>('button[aria-label="Leave a message for Mini"]')).click(); });
    expect(calls.at(-1)).toEqual(["start", { source: "home", message: { id: "", title: "Mini", kind: "agent" } }]);
  });
});

describe("Live screen at rest", () => {
  it("has one mode switch and one way to Settings, and nothing else in the header", async () => {
    const el = await mount({});
    const lists = el.querySelectorAll('[role="tablist"]');
    expect(lists).toHaveLength(1);
    expect(must(lists[0]).getAttribute("aria-label")).toBe("Voice mode");
    expect(tabs(el).map((t) => t.textContent?.trim())).toEqual(["Talk to Mini", "Team debrief"]);
    expect(el.querySelectorAll('[aria-label="Voice settings"]')).toHaveLength(1);
    expect(el.querySelector('[aria-label="Voice status"]')).toBeNull();
    expect(el.textContent).not.toMatch(/Change provider|Change shortcut/);
    // No bots to choose from: no "Talk to" picker.
    expect([...el.querySelectorAll("label.lbl")].some((l) => l.textContent === "Talk to")).toBe(false);
  });

  it("shows one banner when the Agent is missing and says plainly where the shortcut works", async () => {
    const el = await mount({ shortcut: { accelerator: "F9", supported: false, registered: false, reason: "Wayland does not allow it." } }, {}, false);
    expect(el.querySelectorAll(".mini-banner")).toHaveLength(1);
    expect(el.querySelector(".mini-banner")?.textContent).toContain("Agent app is not installed");
    const talk = el.querySelector('[data-mini-region="talk"]');
    expect(talk?.textContent).toContain("Works while Mini is the active window.");
    expect(talk?.querySelector("[title]")?.getAttribute("title")).toContain("Wayland does not allow it.");
  });
});

describe("cards that point at one setting", () => {
  for (const inputDevice of ["usb-1", ""]) {
    it(`"Choose input device" opens More voice options on the device row (saved device: "${inputDevice}")`, async () => {
      const el = await mount({ phase: "error", face: "error", status: "No microphone", error: { kind: "mic_missing", message: "No microphone was found." } }, { inputDevice });
      await act(() => must(buttonByText(el, "Choose input device")).click());
      await flush();
      const fold = [...el.querySelectorAll<HTMLButtonElement>(".mini-disc-head")].find((b) => b.textContent?.includes("More voice options"));
      expect(fold?.getAttribute("aria-expanded")).toBe("true");
      const row = el.querySelector('[data-voice-row="device"]');
      expect(row).not.toBeNull();
      expect(must(row).closest("[hidden]")).toBeNull();
      expect(must(row).contains(document.activeElement)).toBe(true);
    });
  }
});

describe("Settings' Done", () => {
  it("goes back to the mode Settings was opened from", async () => {
    const el = await mount({});
    await act(() => (tabs(el)[1] as HTMLElement).click());
    await flush();
    expect(must(tabs(el)[1]).getAttribute("aria-selected")).toBe("true");
    await act(() => must(el.querySelector<HTMLButtonElement>('[aria-label="Voice settings"]')).click());
    await flush();
    expect(tabs(el)).toHaveLength(0);
    await act(() => must(buttonByText(el, "Done")).click());
    await flush();
    expect(must(tabs(el)[1]).getAttribute("aria-selected")).toBe("true");
  });
});
