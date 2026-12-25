// @vitest-environment happy-dom
// What Voice says to a screen reader: its state once per change and its answer, never the words the microphone is still
// hearing nor the recording clock; and a page with a heading and a main part to jump to.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Button } from "@mini/kit";
import { emptyVoiceSession, type VoiceSessionState } from "@mini/sdk/voice-session";
import { readSettings } from "../src/core/settings";
import type { Host } from "../src/platform/host";
import { Main } from "../src/ui/Main";
import { SpeakBox } from "../src/ui/SpeakBox";

const voice = vi.hoisted(() => ({ state: null as unknown as VoiceSessionState }));
vi.mock("@mini/sdk", () => ({ mini: {
  on: () => () => {}, activities: { onOpen: () => () => {} }, app: async () => null, cap: async () => [], invoke: async () => ({ status: "denied" }),
  kv: { get: async () => undefined, set: async () => undefined, compareExchange: async () => true },
  ui: { setTitle: () => {}, toastError: () => {}, openView: async () => undefined }, activeInterval: () => () => {},
} }));
vi.mock("../src/ui/useVoice", () => ({ useVoice: () => ({ state: voice.state, status: { state: "up" }, level: { current: 0 }, call: async () => undefined }) }));
vi.mock("../src/platform/mic", () => ({ listInputs: async () => [] }));

const host = {
  platform: { webSpeech: null }, agentInstalled: () => true, refreshAgent: async () => true, speech: async () => ({ listeners: [], speakers: [] }),
  packs: async () => { throw new Error("no packs"); }, pack: async () => { throw new Error("no packs"); }, browserVoice: false, forgetRecent: async () => {},
} as unknown as Host;

const root = document.createElement("div");
document.body.append(root);
afterEach(() => { void act(() => render(null, root)); });
async function show(state: Partial<VoiceSessionState>) {
  voice.state = { ...emptyVoiceSession(), engineLabel: "On this device", ...state };
  await act(async () => { render(<Main host={host} settings={{ current: readSettings({}) }} />, root); await Promise.resolve(); });
}
/** What the live regions of the talk screen hold now. */
const live = () => [...root.querySelectorAll('.vbody [aria-live]:not([aria-live="off"]), .vbody [role="status"]')].map((e) => e.textContent).filter(Boolean);

describe("Voice", () => {
  it("has a heading and a main part, and names what is missing as a heading", async () => {
    await show({ engineLabel: "No voice model" });
    expect(root.querySelector("main h1")?.textContent).toBe("Voice");
    expect(root.querySelector("main h2")?.textContent).toBe("Voice needs a speech model");
    expect(live()).toEqual([]);
  });

  it("leads with typing while nothing can write down speech, and says what speaking needs before it is pressed", async () => {
    const box = async (engineLabel: string, value = "") => {
      const speech = { state: { ...emptyVoiceSession(), engineLabel }, call: async () => undefined };
      await act(async () => { render(<SpeakBox label="Debrief text" value={value} onText={() => {}} speech={speech} onStart={() => {}} onBusy={() => {}} long={{ placeholder: "", speak: "Record a debrief" }} first={(_busy, deaf) => <Button kind={deaf ? "primary" : ""}>Make a draft</Button>} />, root); });
      return [...root.querySelectorAll(".btn.primary")].map((b) => b.textContent);
    };
    expect(await box("No voice model")).toEqual(["Make a draft"]);
    expect(root.textContent).toContain("To say it instead, Voice needs a speech model. Add one in Settings › Agent › Models.");
    expect(await box("On this device")).toEqual(["Record a debrief"]);
    expect(root.textContent).not.toContain("needs a speech model");
  });

  it("says its state, not the words still being heard, and then the answer", async () => {
    await show({ phase: "listening", status: "Listening", interim: "what is" });
    expect(live()).toEqual(["Listening"]);
    await show({ phase: "listening", status: "Listening", interim: "what is the time" });
    expect(live()).toEqual(["Listening"]);
    await show({ phase: "answering", status: "Mini", text: "It is noon." });
    expect(live()).toEqual(["Mini: It is noon."]);
  });

  it("says a missing speech model once when a talk stops at it, and leaves the clocks and set-up card out of what is read", async () => {
    await show({ phase: "error", status: "Needs attention", text: "Set up a voice model.", error: { kind: "setup", message: "Set up a voice model." } });
    expect(live()).toEqual(["Voice needs a speech model"]);
    await show({ phase: "listening", status: "Listening", call: { title: "Scout", kind: "bot", since: Date.now() - 65_000 } });
    expect(live()).toEqual(["Listening"]);
  });
});
