// @vitest-environment happy-dom
// The Live screen at rest: one mode switch and one way to Settings, one banner at a time, and cards that send the person to
// the exact setting they need (inside "More voice options" when that is where it lives).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyVoiceSession, type VoiceSessionState } from "@mini/sdk/voice-session";
import { explainTranscribe, stillHeard } from "../src/core/errors";
import { readSettings } from "../src/core/settings";
import type { Host } from "../src/platform/host";
import { fakeVoice } from "./fakeVoice";
import { Main, meterScale } from "../src/ui/Main";

const voice = vi.hoisted(() => ({ state: null as unknown as VoiceSessionState, call: (async () => undefined) as (...a: unknown[]) => Promise<unknown>, kv: new Map<string, unknown>() }));
const opened = vi.hoisted((): unknown[] => []);
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "local:mine" }, on: () => () => {}, activities: { onOpen: () => () => {} },
  app: async () => null, cap: async () => [], invoke: async () => ({ status: "denied" }),
  kv: { get: async (k: string) => voice.kv.get(k), set: async () => undefined, compareExchange: async (k: string, _was: unknown, v: unknown) => { voice.kv.set(k, v); return true; } },
  ui: { setTitle: () => {}, toastError: () => {}, openView: async (v: unknown) => { opened.push(v); } },
  activeInterval: () => () => {},
} }));
vi.mock("../src/ui/useVoice", () => ({
  useVoice: () => ({ state: voice.state, status: { state: "up" }, level: { current: 0 }, call: voice.call }),
}));
vi.mock("../src/platform/mic", () => ({ listInputs: async () => [] }));

const flush = async () => { for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve(); }); };

const extra: { host: Partial<Host> } = { host: {} };
function fakeHost(agent: boolean | null = true): Host {
  return {
    platform: { webSpeech: null } as unknown as Host["platform"],
    agentInstalled: () => agent,
    refreshAgent: async () => agent !== false,
    speech: async () => ({ listeners: [], speakers: [] }),
    packs: async () => { throw new Error("no packs"); },
    pack: async () => { throw new Error("no packs"); },
    browserVoice: false,
    forgetRecent: async () => {}, forgetOne: async () => null, putBackOne: async () => {},
    ...extra.host,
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
  extra.host = {};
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

describe("deleting a message", () => {
  it("can be undone", async () => {
    voice.call = async () => undefined;
    const kept = [{ id: "m2", botId: "b1", who: "Scout", text: "The build is green.", at: Date.now(), state: "left" }];
    voice.kv.set("voice.messages", kept);
    const el = await mount({});
    await act(async () => { must(el.querySelector<HTMLButtonElement>('button[aria-label^="Delete message"]')).click(); });
    await flush();
    expect(voice.kv.get("voice.messages")).toEqual([]);
    expect(el.textContent).toContain("Message deleted.");
    await act(async () => { must(buttonByText(el, "Undo")).click(); });
    await flush();
    expect(voice.kv.get("voice.messages")).toEqual(kept);
  });
});

describe("an error", () => {
  const error = async (e: { kind: string; message: string; steps?: string[] }, heard = "") => mount({ phase: "error", face: "error", status: "Needs attention", error: e, heard });

  it("that is only a slip is not painted as a fault, and leads to the microphone picker", async () => {
    const el = await error({ kind: "no_speech", message: "I didn't catch anything. Check that the right microphone is selected, then try again." });
    expect(el.querySelector(".vcard.err")).toBeNull();
    expect(el.querySelector(".vcard .title")?.textContent).toBe("I didn't catch that");
    expect(buttonByText(el, "Choose input device")).toBeDefined();
  });

  it("names what happened, and does not say its steps twice", async () => {
    const el = await error({ kind: "mic_missing", message: "No microphone found. Plug one in, or pick another input device in Voice's settings.", steps: ["Plug in a microphone or headset."] });
    expect(el.querySelector(".vcard.err .title")?.textContent).toBe("No microphone found");
    expect(el.querySelector(".vcard.err .sub")?.textContent).not.toContain("Plug one in");
  });

  it("on the way to the Agent keeps what was said on the card, to copy", async () => {
    const el = await error({ kind: "send", message: "Could not hand that to the Agent: it is not running." }, "Book the room for Thursday");
    expect(el.textContent).toContain("You said “Book the room for Thursday”");
    expect(buttonByText(el, "Copy words")).toBeDefined();
    expect(buttonByText(el, "Say it again")).toBeDefined();
  });

  it("without a model for the Agent leads to one, offers the words as something else, and the box to type in stays while words go out", async () => {
    const el = await error({ kind: "send", message: "The Agent has no AI model to answer with yet. Add one in Settings › Agent › Models, or keep your words as something else." }, "Is the lift booked?");
    expect([...el.querySelectorAll("button.primary")].map((b) => b.textContent)).toEqual(["Add a model"]);
    opened.length = 0;
    buttonByText(el, "Add a model")?.click();
    expect(opened).toEqual([{ app: "core", view: "settings", params: { section: "models", row: "add-provider", connect: "found" } }]);
    expect(buttonByText(el, "Say it again")).toBeUndefined();
    expect([...el.querySelectorAll(".wd-keep button")].map((b) => b.textContent)).toEqual(["Note", "Task", "Event"]);
    // The box is the same one through the whole of a send, so the keyboard stays in it for the next line.
    const box = must(el.querySelector<HTMLElement>('[aria-label="Type it"]')), host = fakeHost(true), current = readSettings({}); box.focus();
    for (const phase of ["starting", "thinking", "answering", "off"] as const) {
      voice.state = { ...emptyVoiceSession(), engineLabel: "On this device", phase, face: phase, heard: "Is the lift booked?" };
      await act(() => render(<Main host={host} settings={{ current }} />, el)); await flush();
      expect(document.activeElement).toBe(box);
    }
  });
});

describe("the talk card", () => {
  it("shows what was said once while it is sent, and offers Open in Agent only for an answer to it", async () => {
    const said = "What is on my list?";
    const el = await mount({ phase: "thinking", face: "thinking", status: "Sending", text: said, heard: said });
    expect(el.textContent?.split(said)).toHaveLength(2);
    await act(() => render(null, el)); el.remove();
    const greeting = await mount({ phase: "answering", face: "answering", speaking: true, status: "Mini", text: "I'm listening. Go ahead.", heard: "", call: { title: "Mini", kind: "agent", since: Date.now() } });
    expect(buttonByText(greeting, "Open in Agent")).toBeUndefined();
    expect(greeting.querySelector(".state-line")?.textContent).toBe("Speaking");
    expect(greeting.querySelector(".hints")?.textContent).toContain("hold to interrupt");
    await act(() => render(null, greeting)); greeting.remove();
    const answered = await mount({ phase: "answering", face: "answering", status: "Mini", text: "Two things.", heard: said });
    expect(buttonByText(answered, "Open in Agent")).toBeDefined();
    expect(answered.querySelector(".state-line")?.textContent).toBe("Answered");
    expect(answered.textContent).toContain(`You said “${said}”`);
  });

  it("keeps the keyboard on the round button when a press swaps the card", async () => {
    const el = await mount({});
    must(el.querySelector<HTMLButtonElement>('button[aria-label="Start talking"]')).focus();
    voice.state = { ...voice.state, phase: "listening", face: "listening", status: "Listening" };
    await act(() => render(<Main host={fakeHost()} settings={{ current: readSettings({}) }} />, el));
    await flush();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Stop listening and send");
  });

  it("draws loud speech inside the meter and silence as a dot", () => {
    expect(meterScale(0)).toBe("0.100");
    expect(meterScale(0.5)).toBe("0.600");
    expect(meterScale(1)).toBe("1.000");
  });

  it("offers Stop on the message that is being read aloud", async () => {
    const calls: unknown[][] = [];
    voice.call = async (...a: unknown[]) => { calls.push(a); return { spoken: true }; };
    voice.kv.set("voice.messages", [{ id: "m2", botId: "b1", who: "Scout", text: "The build is green.", at: Date.now(), state: "left" }]);
    const el = await mount({ phase: "answering", face: "answering", speaking: true, status: "Mini", text: "The build is green." });
    expect(el.querySelector('button[aria-label="Play message from Scout"]')).toBeNull();
    await act(async () => { must(el.querySelector<HTMLButtonElement>('button[aria-label="Stop playing the message from Scout"]')).click(); });
    expect(calls).toEqual([["end"]]);
  });
});

describe("no speech model yet", () => {
  const listener = { id: "local", kind: "openai_compatible" as const, model: "whisper-1", auto: true };
  const pack = { id: "w", role: "transcribe" as const, name: "Whisper base", detail: "", bytes: 1e8, licence: "MIT" };

  it("lets the person talk once a model has been added, without starting Voice again", async () => {
    const el = await mount({ engineLabel: "No voice model" });
    expect(el.textContent).toContain("Voice needs a speech model");
    extra.host.speech = async () => ({ listeners: [listener], speakers: [] });
    await act(() => render(null, el)); el.remove();
    const again = await mount({ engineLabel: "No voice model" });
    expect(again.textContent).not.toContain("Voice needs a speech model");
    expect(again.querySelector('button[aria-label="Start talking"]')).not.toBeNull();
  });

  it("offers a download first where one can be had, and opens Settings on it", async () => {
    extra.host.packs = async () => ({ supported: true, items: [{ ...pack, state: "available" }] });
    const el = await mount({ engineLabel: "No voice model" });
    await act(() => must(buttonByText(el, "Download a speech model")).click());
    await flush();
    const row = must(el.querySelector('[data-voice-row="packs"]'));
    expect(row.closest("[hidden]")).toBeNull();
    expect(row.contains(document.activeElement)).toBe(true);
  });

  it("does not point at a download on a computer that has none", async () => {
    extra.host.packs = async () => ({ supported: false, items: [{ ...pack, state: "unsupported" }] });
    const el = await mount({ engineLabel: "No voice model" });
    expect(buttonByText(el, "Download a speech model")).toBeUndefined();
    await act(() => must(el.querySelector<HTMLButtonElement>('[aria-label="Voice settings"]')).click());
    await flush();
    expect(el.textContent).not.toContain("download one under More voice options");
    expect(el.textContent).not.toContain("your voice never leaves this computer");
    expect(el.querySelector('[role="switch"][aria-label="Speak replies"]')?.getAttribute("aria-checked")).toBe("false");
  });
});

describe("a first look", () => {
  beforeEach(() => { extra.host = { browserVoice: true, platform: { webSpeech: null, tts: fakeVoice().tts } as unknown as Host["platform"] }; });
  it("without a speech model says what Voice is for, with one thing to do and two that work already", async () => {
    const el = await mount({ engineLabel: "No voice model" }, {}, false);
    expect(el.textContent).toContain("A speech model turns what you say into words for the Agent.");
    // The missing Agent waits its turn: one thing at a time.
    expect(el.querySelectorAll(".mini-banner")).toHaveLength(0);
    expect([...el.querySelectorAll("button.primary")].map((b) => b.textContent?.trim())).toEqual(["Open Models"]);
    expect([...el.querySelectorAll(".starter-t")].map((b) => b.textContent)).toEqual(["Read something aloud", "Write a debrief"]);
  });
  it("offers the same once it can listen, and steps back when something was said", async () => {
    const el = await mount({});
    expect(el.querySelector(".lead")?.textContent).toContain("It goes to the Agent");
    expect(el.querySelectorAll(".starter")).toHaveLength(2);
    await act(() => render(null, el)); el.remove();
    const later = await mount({ history: [{ id: "h1", text: "Hello", at: Date.now(), agent: "done", reply: "" }] });
    expect(later.querySelectorAll(".starter, .lead")).toHaveLength(0);
  });
  it("is not for somebody who keeps requests of their own: those come next instead, also with nothing recent", async () => {
    voice.kv.set("voice.often", ["What is on today"]);
    const el = await mount({});
    voice.kv.delete("voice.often");
    expect(el.querySelectorAll(".starter, .lead")).toHaveLength(0);
    expect([...el.querySelectorAll("h2")].map((h) => h.textContent)).toEqual(["Ask often"]);
  });
});

describe("Live screen at rest", () => {
  it("has one mode switch and one way to Settings, and nothing else in the header", async () => {
    const el = await mount({});
    const lists = el.querySelectorAll('[role="tablist"]');
    expect(lists).toHaveLength(1);
    expect(must(lists[0]).getAttribute("aria-label")).toBe("Voice mode");
    expect(tabs(el).map((t) => t.textContent?.trim())).toEqual(["Talk", "Recordings", "Read aloud", "Debrief"]);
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
    expect(talk?.querySelector("[title]:not(.orb)")?.getAttribute("title")).toContain("Wayland does not allow it.");
  });
});

describe("a card for something that can be tried again", () => {
  const press = async (el: HTMLElement, text: string) => { await act(async () => { must(buttonByText(el, text)).click(); }); };
  const heardCalls = () => { const calls: unknown[][] = []; voice.call = async (...a: unknown[]) => { calls.push(a); return { ok: true }; }; return calls; };
  it("sends words that did not go out again as they are, or lets the person say them again", async () => {
    const calls = heardCalls();
    const el = await mount({ phase: "error", face: "error", heard: "Book the small room at 3", error: { kind: "send", message: "Could not hand that to the Agent." } });
    expect(el.textContent).toContain("Book the small room at 3");
    calls.length = 0; // it asked for all of the words, for Copy words
    await press(el, "Send again");
    await press(el, "Say it again");
    expect(calls).toEqual([["retry"], ["orb"]]);
  });
  it("says what went wrong once: the title has the part the provider's words come after", async () => {
    const el = await mount({ phase: "error", face: "error", error: explainTranscribe(Object.assign(new Error("The service is busy."), { code: "upstream_error" })) });
    const card = must(el.querySelector('[role="alert"]'));
    expect(card.querySelector(".title")?.textContent).toBe("Your words were not turned into text");
    expect(card.querySelector(".sub")?.textContent).toBe("The service is busy.");
  });
  it("offers Say it again beside Try again only while the recording is still there", async () => {
    const calls = heardCalls();
    const error = { kind: "transcribe" as const, message: "The speech service took too long." };
    const el = await mount({ phase: "error", face: "error", error: stillHeard(error) });
    expect(el.querySelector('[role="alert"]')?.textContent).toContain("Voice still has what you said, for 5 minutes");
    await press(el, "Try again");
    await press(el, "Say it again");
    expect(calls).toEqual([["retry"], ["orb"]]);
    await act(() => render(null, el)); el.remove();
    const gone = await mount({ phase: "error", face: "error", error });
    expect(buttonByText(gone, "Try again")).toBeDefined();
    expect(buttonByText(gone, "Say it again")).toBeUndefined();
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
