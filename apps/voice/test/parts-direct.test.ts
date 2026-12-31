// @vitest-environment happy-dom
// A recording in parts where this window opens the microphone itself (platform/recorder.ts).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { startPartsDirect } from "../src/platform/recorder";

const track = { readyState: "live", stopped: 0, stop() { this.stopped++; } };
const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
let refuses = false;
class Recorder {
  static isTypeSupported = () => true;
  state = "inactive"; mimeType = "audio/webm"; onstop: (() => void) | null = null; ondataavailable: ((e: { data: Blob }) => void) | null = null;
  start() { if (refuses) throw new DOMException("no", "NotSupportedError"); this.state = "recording"; }
  stop() { if (this.state === "inactive") throw new DOMException("no", "InvalidStateError"); this.state = "inactive"; this.ondataavailable?.({ data: new Blob(["x"]) }); this.onstop?.(); }
}
class Ctx { resume = async () => {}; close = async () => {}; createAnalyser = () => ({ fftSize: 0, getByteTimeDomainData: (b: Uint8Array) => b.fill(150) }); createMediaStreamSource = () => ({ connect() {} }); }
beforeEach(() => {
  track.readyState = "live"; track.stopped = 0; refuses = false;
  vi.stubGlobal("MediaRecorder", Recorder); (window as unknown as { AudioContext: unknown }).AudioContext = Ctx;
  Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: async () => stream }, configurable: true });
});
afterEach(() => { vi.unstubAllGlobals(); });
const options = () => ({ deviceId: "", partMs: 15_000, maxMs: 60_000, onRaw: () => {}, onPart: vi.fn(), onEnd: vi.fn() });

it("lets go of the microphone when recording cannot begin", async () => {
  refuses = true;
  await expect(startPartsDirect(options())).rejects.toThrow("no");
  expect(track.stopped).toBe(1);
});

it("keeps what was recorded and says so when the microphone is unplugged, instead of looking as if it went on", async () => {
  const o = options();
  await startPartsDirect(o);
  await new Promise((r) => setTimeout(r, 100));
  track.readyState = "ended";
  await vi.waitFor(() => expect(o.onEnd).toHaveBeenCalledTimes(1));
  expect(o.onPart).toHaveBeenCalledTimes(1);
  expect(o.onEnd.mock.calls[0]?.[0]).toBe("error");
  expect(o.onEnd.mock.calls[0]?.[1].message).toContain("The microphone was disconnected. What was recorded before is kept.");
  expect(track.stopped).toBe(1);
});
