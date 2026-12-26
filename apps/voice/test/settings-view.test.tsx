// @vitest-environment happy-dom
// Voice settings: six rows a person meets first, the rest one click away under "More voice options", opened by itself when
// something in there was changed, and no speaking rows while Mini does not speak. "Keep my last 5 transcripts" is one of the five:
// it decides whether Voice keeps what was said, so it is never folded away, and turning it off deletes what was kept (WG-VOICE1).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyVoiceSession } from "@mini/sdk/voice-session";
import { readSettings } from "../src/core/settings";
import type { Host } from "../src/platform/host";
import type { Tts } from "../src/platform/tts";
import { Main } from "../src/ui/Main";

vi.mock("@mini/sdk", () => ({ mini: {
  on: () => () => {}, activities: { onOpen: () => () => {} },
  app: async () => null, cap: async () => [], invoke: async () => ({ status: "denied" }),
  kv: { get: async () => undefined, set: async () => undefined },
  updateSettings: async (patch: Record<string, unknown>) => patch,
  ui: { setTitle: () => {}, toastError: () => {}, openView: async () => undefined },
  activeInterval: () => () => {},
} }));
vi.mock("../src/ui/useVoice", () => ({
  useVoice: () => ({ state: { ...emptyVoiceSession(), engineLabel: "On this device" }, status: { state: "up" }, level: { current: 0 }, call: async () => undefined }),
}));
vi.mock("../src/platform/mic", () => ({ listInputs: async () => [] }));

const flush = async () => { for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve(); }); };

const tts: Tts = {
  speak: (_t, _o, done) => done("end"), cancel: () => {},
  voices: () => [{ name: "Ava", lang: "en-US", default: true }], onVoices: () => () => {},
};
const host: Host = {
  platform: { webSpeech: null, tts } as unknown as Host["platform"],
  agentInstalled: () => true,
  refreshAgent: async () => true,
  speech: async () => ({ listeners: [], speakers: [] }),
  packs: async () => { throw new Error("no packs"); },
  pack: async () => { throw new Error("no packs"); },
  browserVoice: true,
  forgetRecent: async () => { forgot++; }, forgetOne: async () => null, putBackOne: async () => {},
};
let forgot = 0;

let root: HTMLElement | null = null;
async function openSettings(raw: Record<string, unknown> = {}) {
  const el = document.createElement("div");
  root = el;
  document.body.append(el);
  await act(() => render(<Main host={host} settings={{ current: readSettings(raw) }} />, el));
  await flush();
  await act(() => must(el.querySelector<HTMLButtonElement>('[aria-label="Voice settings"]')).click());
  await flush();
  return el;
}
/** The titles of the setting rows, in order; `shown` leaves out the ones inside a closed fold. */
const rows = (el: HTMLElement, shown: boolean) => [...el.querySelectorAll<HTMLElement>('div[style*="fw-medium"]')]
  .filter((t) => !shown || !t.closest("[hidden]"))
  .map((t) => t.textContent?.trim());
const must = <T,>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("missing"); return v; };
const fold = (el: HTMLElement) => must([...el.querySelectorAll<HTMLButtonElement>(".mini-disc-head")].find((b) => b.textContent?.includes("More voice options")));

afterEach(async () => {
  const el = root;
  if (el) { await act(() => render(null, el)); el.remove(); root = null; }
});

describe("Voice settings", () => {
  it("shows six rows at rest and keeps the rest folded", async () => {
    const el = await openSettings();
    expect(rows(el, true)).toEqual(["Talk shortcut", "Speech recognition", "Language", "Words and snippets", "Speak replies", "Keep my last 5 transcripts"]);
    expect(fold(el).getAttribute("aria-expanded")).toBe("false");
  });

  it("reaches every folded setting through More voice options", async () => {
    const el = await openSettings({ labsNarrateSteps: true });
    await act(() => fold(el).click());
    expect(fold(el).getAttribute("aria-expanded")).toBe("true");
    const shown = rows(el, true);
    for (const title of ["When a session starts", "After Mini answers", "Send after I stop talking", "Ignore noise and echo",
      "Speak with", "Voice", "Speaking rate", "Say what it is doing", "How much to say"]) expect(shown).toContain(title);
    // One input (or none) is not a choice.
    expect(shown).not.toContain("Input device");
  });

  it("plays a sample of the voice, and the same button stops it", async () => {
    const [speak, cancel] = [tts.speak, tts.cancel];
    let stopped = 0;
    try {
      tts.speak = () => {}; tts.cancel = () => { stopped++; };
      const el = await openSettings();
      await act(() => fold(el).click());
      const button = () => must(el.querySelector<HTMLButtonElement>(".rate button"));
      expect(button().textContent).toBe("Hear it");
      await act(() => button().click());
      expect(button().textContent).toBe("Stop");
      await act(() => button().click());
      expect([button().textContent, stopped]).toEqual(["Hear it", 1]);
    } finally { tts.speak = speak; tts.cancel = cancel; }
  });

  it("starts open when something inside was changed", async () => {
    const el = await openSettings({ wake: "tap" });
    expect(fold(el).getAttribute("aria-expanded")).toBe("true");
    expect(rows(el, true)).toContain("When a session starts");
  });

  it("has no speaking rows while Mini does not speak", async () => {
    const el = await openSettings({ speakReplies: false, speakProvider: "" });
    await act(() => fold(el).click());
    expect(rows(el, false)).not.toContain("Speak with");
    expect(el.textContent).not.toContain("Speak with");
    expect(rows(el, true)).toContain("Speak replies");
  });

  it("has no speaking rows on a device with nothing to speak with, and says what to add instead", async () => {
    host.browserVoice = false;
    try {
      const el = await openSettings();
      await act(() => fold(el).click());
      expect(rows(el, false)).not.toContain("Speaking rate");
      expect(rows(el, true)).toContain("When a session starts");
      expect(el.textContent).toContain("Add one in Settings › Agent › Models");
    } finally { host.browserVoice = true; }
  });

  it("keeps transcripts by default, says what is kept, and deletes them at once when turned off", async () => {
    forgot = 0;
    const el = await openSettings();
    const toggle = must(el.querySelector<HTMLButtonElement>('[aria-label="Keep my last 5 transcripts"]'));
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(el.textContent).toContain("no recording is kept");
    expect(el.textContent).toContain("Turning this off deletes them");
    await act(() => toggle.click());
    await flush();
    expect(forgot).toBe(1);
    expect(must(el.querySelector('[aria-label="Keep my last 5 transcripts"]')).getAttribute("aria-checked")).toBe("false");
  });

  it("asks before a speech model is removed, since getting it back is a long download", async () => {
    const was = { packs: host.packs, pack: host.pack }, pack = vi.fn(async () => ({ supported: true, items: [] }));
    host.packs = async () => ({ supported: true, items: [{ id: "small", role: "transcribe", name: "Whisper small", detail: "", bytes: 1, licence: "", state: "installed" }] });
    host.pack = pack;
    try {
      const el = await openSettings();
      const button = (name: string, from: ParentNode) => must([...from.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name));
      const dialog = () => document.querySelector('[role="alertdialog"], [role="dialog"]');
      await act(() => button("Remove", must(el.querySelector(".packlist"))).click());
      expect(dialog()?.textContent).toContain("Remove Whisper small?");
      expect(pack).not.toHaveBeenCalled();
      await act(() => button("Cancel", must(dialog())).click());
      expect(pack).not.toHaveBeenCalled();
      await act(() => button("Remove", must(el.querySelector(".packlist"))).click());
      await act(() => button("Remove", must([...document.querySelectorAll('[role="alertdialog"], [role="dialog"]')].at(-1))).click());
      await flush();
      expect(pack).toHaveBeenCalledExactlyOnceWith("remove", "small");
    } finally { Object.assign(host, was); }
  });

  it("says a download began once, not every megabyte of it", async () => {
    const was = { packs: host.packs, pack: host.pack };
    const at = (over: Record<string, unknown>) => ({ supported: true, items: [{ id: "small", role: "transcribe", name: "Whisper small", detail: "", bytes: 5e6, licence: "", ...over }] }) as never;
    host.packs = async () => at({ state: "available" });
    host.pack = async () => at({ state: "installing", received: 1e6, total: 5e6 });
    try {
      const el = await openSettings();
      const list = () => must(el.querySelector(".packlist"));
      const said = () => [...list().querySelectorAll('[role="status"]')].map((x) => x.textContent);
      expect(said()).toEqual([""]);
      await act(() => must(list().querySelector("button")).click());
      await flush();
      expect(list().textContent).toContain("(20%)");
      expect(said()).toEqual(["Downloading Whisper small."]);
    } finally { Object.assign(host, was); }
  });

  it("turning it on deletes nothing", async () => {
    forgot = 0;
    const el = await openSettings({ keepRecent: false });
    await act(() => must(el.querySelector<HTMLButtonElement>('[aria-label="Keep my last 5 transcripts"]')).click());
    await flush();
    expect(forgot).toBe(0);
  });
});
