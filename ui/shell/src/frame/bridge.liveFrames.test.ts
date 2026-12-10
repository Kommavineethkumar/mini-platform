// @vitest-environment happy-dom
// The bridge's registry, mirrored into state/liveFrames (item id → app id): the count the Add-on performance warning reads.
import { afterEach, expect, it, vi } from "vitest";
import { registerFrame } from "./bridge";
import { liveFrames, setLiveFrames } from "../state/liveFrames";

const HOST = "http://127.0.0.1:7410";
const fakeWin = () => ({ postMessage: vi.fn() }) as unknown as Window;
const regs: { unregister(): void }[] = [];
const register = (itemId: string, appId: string, win = fakeWin()) => {
  const r = registerFrame({ itemId, appId, win, hostOrigin: HOST, handler: vi.fn() });
  regs.push(r);
  return r;
};
afterEach(() => { for (const r of regs.splice(0)) r.unregister(); });

it("follows each frame as it registers and goes", () => {
  const a = register("p1", "dev.x.blame");
  register("p2", "dev.x.outline");
  expect([...liveFrames.value]).toEqual([["p1", "dev.x.blame"], ["p2", "dev.x.outline"]]);
  a.unregister();
  expect([...liveFrames.value]).toEqual([["p2", "dev.x.outline"]]);
  a.unregister(); // twice is harmless
  expect(liveFrames.value.size).toBe(1);
});

it("a new document in the same window replaces its entry, and an unchanged set keeps the same map", () => {
  const win = fakeWin();
  register("p1", "dev.x.blame", win);
  const before = liveFrames.value;
  setLiveFrames([["p1", "dev.x.blame"]]);
  expect(liveFrames.value).toBe(before);
  register("p1b", "dev.x.blame", win);
  expect([...liveFrames.value]).toEqual([["p1b", "dev.x.blame"]]);
});
