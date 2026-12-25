// @vitest-environment happy-dom
// What a screen reader is told while Voice is up: the words on screen grow word by word, and are not read out that way.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { emptyVoiceSession, type VoiceSessionState } from "@mini/sdk/voice-session";
import { ModeClient } from "../src/core/modes";
import { VoiceFeed } from "../src/model/voiceFeed";
import { SAY_AFTER_MS, VoiceSurface } from "../src/ui/Voice";

vi.mock("@mini/sdk", () => ({ mini: { on: () => () => {} } }));
vi.mock("../src/ui/scene", () => ({ Scene: class { inputs = () => ({}); setDark() {} setStill() {} setSafeLeft() {} startFold() {} settleFold() {} resize() {} setVisible() {} wake() {} dispose() {} } }));

const root = document.createElement("div");
const feed = new VoiceFeed();
beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} }); document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); vi.useRealTimers(); vi.unstubAllGlobals(); });

const said = () => root.querySelector('[role="status"]')?.textContent;
const tell = async (o: Partial<VoiceSessionState>, wait = 50) => {
  await act(() => feed.set({ ...emptyVoiceSession(), ...o }));
  await act(() => { vi.advanceTimersByTime(wait); });
};

it("says Listening once while the person talks, and the answer once when it stands still", async () => {
  const modes = new ModeClient({ on: () => () => {}, request: vi.fn() } as never);
  await act(() => render(<VoiceSurface feed={feed} modes={modes} call={() => {}} openSettings={() => {}} />, root));
  const heard = new Set<string | null | undefined>();
  for (const text of ["Go ahead, I'm listening.", "What", "What is", "What is due"]) {
    await tell({ phase: "listening", face: "listening", status: "Listening", text });
    heard.add(said());
  }
  expect([...heard]).toEqual(["Listening."]);
  heard.clear();
  for (const text of ["Two", "Two tasks", "Two tasks are due."]) {
    await tell({ phase: "speaking" as never, face: "answering", status: "Mini", text });
    heard.add(said());
  }
  expect([...heard]).toEqual(["Listening."]);
  await act(() => { vi.advanceTimersByTime(SAY_AFTER_MS); });
  expect(said()).toBe("Mini. Two tasks are due.");
});

it("shows what went wrong from its first word, and the newest words of what is being said", async () => {
  const modes = new ModeClient({ on: () => () => {}, request: vi.fn() } as never);
  await act(() => render(<VoiceSurface feed={feed} modes={modes} call={() => {}} openSettings={() => {}} />, root));
  const long = `First ${"word ".repeat(80)}last`, bar = () => root.querySelector(".vi-text")?.textContent ?? "";
  await tell({ phase: "listening", face: "listening", status: "Listening", text: long });
  expect([bar().includes("First"), bar().includes("last")]).toEqual([false, true]);
  await tell({ phase: "error" as never, face: "error", status: "Needs attention", text: long });
  expect(bar().trimStart().startsWith("First")).toBe(true);
});
