import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createMicBridge, type MicFrame } from "../state/mic";
import { openCapture } from "./micCapture";

vi.mock("./ownRecorder", () => ({ needsOwnRecorder: () => false, fileOf: vi.fn(), tap: vi.fn(), RATE: 48_000 }));

/** A microphone that can be unplugged, with a MediaRecorder that does then what the browsers' do: it stops, and no other one starts. */
function fakeBrowser() {
  const track = Object.assign(new EventTarget(), { readyState: "live", enabled: true, stop() { track.readyState = "ended"; } });
  const recorders: Recorder[] = [];
  class Recorder {
    static isTypeSupported = () => true;
    state = "inactive"; mimeType = "audio/webm"; ondataavailable: ((e: { data: Blob }) => void) | null = null; onstop: (() => void) | null = null;
    start() { if (track.readyState !== "live") throw new Error("The MediaStream is inactive"); this.state = "recording"; recorders.push(this); }
    stop() { this.state = "inactive"; this.ondataavailable?.({ data: new Blob(["sound"]) }); this.onstop?.(); }
  }
  const node = { connect: () => {}, fftSize: 0, getByteTimeDomainData: (b: Uint8Array) => b.fill(track.readyState === "live" ? 160 : 128) };
  vi.stubGlobal("MediaRecorder", Recorder);
  vi.stubGlobal("AudioContext", class { resume = async () => {}; close = async () => {}; createAnalyser = () => node; createMediaStreamSource = () => node; });
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [track], getAudioTracks: () => [track] }) } });
  return { unplug() { track.readyState = "ended"; for (const r of recorders) if (r.state !== "inactive") r.stop(); track.dispatchEvent(new Event("ended")); } };
}
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it("a microphone that is unplugged ends the recording at once, with what was heard until then", async () => {
  const mic = fakeBrowser(), sent: { type: string; [k: string]: unknown }[] = [], frame: MicFrame = { appId: "dev.mini.voice", post: (m) => void sent.push(m) };
  const bridge = createMicBridge({ gate: async () => ({ ok: true }), open: openCapture, devices: async () => [] });
  await bridge.handle(frame, { type: "mic.start", id: "m1", partMs: 15_000, maxMs: 7_200_000 });
  await vi.advanceTimersByTimeAsync(6000);
  mic.unplug();
  await vi.advanceTimersByTimeAsync(10);
  expect(sent.at(-1)).toMatchObject({ type: "mic.clip", re: "m1", audio: btoa("sound"), durationMs: 6000, reason: "lost" });
  expect([bridge.active.value, bridge.holder()]).toEqual([null, null]);
});
