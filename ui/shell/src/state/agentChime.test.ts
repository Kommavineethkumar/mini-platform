// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { playChime } from "./agentChime";

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it("plays two notes and gives the audio device back", () => {
  vi.useFakeTimers();
  const started = vi.fn();
  const close = vi.fn(async () => {});
  const node = () => ({ connect: (n: unknown) => n, start: started, stop: vi.fn(), type: "", frequency: { value: 0 }, gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() } });
  vi.stubGlobal("AudioContext", class { currentTime = 0; destination = {}; resume = vi.fn(async () => {}); close = close; createOscillator = node; createGain = node; });
  playChime();
  expect(started).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(1000);
  expect(close).toHaveBeenCalledTimes(1);
});

it("is silent where there is no audio", () => {
  vi.stubGlobal("AudioContext", undefined);
  expect(() => playChime()).not.toThrow();
});
