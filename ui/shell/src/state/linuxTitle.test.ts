// @vitest-environment happy-dom
import { afterEach, expect, it } from "vitest";
import { onLinuxDesktop, setNativeTitle } from "./popWindows";

type W = Window & { __MINI__?: unknown; ipc?: { postMessage(m: string): void } };
const w = window as W;
afterEach(() => { delete w.__MINI__; delete w.ipc; });

it("only Mini's own window on Linux has a title bar that shows what is open", () => {
  const posted: unknown[] = [];
  w.ipc = { postMessage: (m) => posted.push(JSON.parse(m)) };
  for (const [desktop, platform, want] of [[true, "linux", true], [true, "macos", false], [true, "windows", false], [false, "linux", false]] as const) {
    w.__MINI__ = { desktop, platform };
    expect(onLinuxDesktop(), `${platform} ${desktop}`).toBe(want);
  }
  w.__MINI__ = { desktop: true, platform: "linux" };
  setNativeTitle("Notes");
  expect(posted).toEqual([{ type: "window", op: "title", value: "Notes" }]);
});
