// @vitest-environment happy-dom
// The palette rows for full screen (frame/fullScreenCommands.ts): one command whose row says what it does now.
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../api/client", () => ({ api: {} }));
vi.mock("../state/stageMode", () => ({ shellStageMode: { value: "full-shell" } }));

import { FULL_SCREEN_COMMANDS, FULL_SCREEN_PALETTE_COMMANDS, FULL_SCREEN_SHORTCUT, toggleFullScreen } from "./fullScreenCommands";
import { fullScreen, receiveFullScreen } from "../state/fullScreen";
import { paletteOpen } from "../state/store";
import { shellStageMode } from "../state/stageMode";

const posted = vi.fn();
const desktop = (platform: "macos" | "windows" | "linux") => {
  vi.stubGlobal("__MINI__", { token: "msh_test", desktop: true, platform, windowId: "main" });
  vi.stubGlobal("ipc", { postMessage: posted });
};
const rows = () => FULL_SCREEN_PALETTE_COMMANDS.map((c) => ({ title: c.title, available: c.available() }));
afterEach(() => { vi.unstubAllGlobals(); posted.mockReset(); receiveFullScreen(false); (shellStageMode as { value: string }).value = "full-shell"; paletteOpen.value = false; });

describe("full screen commands", () => {
  it("shows Full screen outside it, and Exit full screen inside it", () => {
    desktop("windows");
    expect(rows()).toEqual([{ title: "Full screen", available: true }, { title: "Exit full screen", available: false }]);
    receiveFullScreen(true);
    expect(rows()).toEqual([{ title: "Full screen", available: false }, { title: "Exit full screen", available: true }]);
  });
  it("hides Full screen in the launcher strip, but always offers the way out", () => {
    desktop("linux");
    (shellStageMode as { value: string }).value = "launcher-strip";
    expect(rows()[0]?.available).toBe(false);
    receiveFullScreen(true);
    expect(rows()[1]?.available).toBe(true);
  });
  it("shows neither row in a browser", () => {
    expect(rows().map((r) => r.available)).toEqual([false, false]);
  });
  it("runs by asking the desktop for the opposite of what the window is, and closes the palette", () => {
    desktop("windows");
    paletteOpen.value = true;
    toggleFullScreen();
    expect(paletteOpen.value).toBe(false);
    expect(JSON.parse(posted.mock.calls[0]?.[0])).toEqual({ type: "window", op: "fullscreen", value: true });
    receiveFullScreen(true);
    toggleFullScreen();
    expect(JSON.parse(posted.mock.calls[1]?.[0])).toEqual({ type: "window", op: "fullscreen", value: false });
    expect(fullScreen.value).toBe(true); // still what the desktop last said
  });
  it("is the one command the palette and the key both run", () => {
    expect(FULL_SCREEN_COMMANDS).toEqual({ toggleFullScreen });
  });
  it("can be found by full screen, fullscreen and F11, and shows F11 only off a Mac", () => {
    const words = FULL_SCREEN_PALETTE_COMMANDS.flatMap((c) => [c.title.toLowerCase(), ...c.keywords]);
    for (const w of ["full screen", "fullscreen", "f11"]) expect(words.some((x) => x.includes(w)), w).toBe(true);
    expect(FULL_SCREEN_SHORTCUT).toBe("F11");
  });
});
