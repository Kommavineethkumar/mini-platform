// @vitest-environment happy-dom
// The Browser's own keys pressed in one of its web pages (frame/pageBrowserKeys.ts): what reaches the Browser, and who has the keyboard after.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BROWSER_KEYS } from "@mini/types/shellKeys";

const h = vi.hoisted(() => ({
  sig: <T,>(get: () => T) => ({ get value() { return get(); }, peek: get }),
  notify: vi.fn(async () => {}), post: vi.fn(), front: vi.fn(),
  s: { focused: { appId: "dev.mini.browser", id: "it_1" } as { appId: string; id: string } | null, palette: false, launcher: false, edit: "off", recording: false, mode: "main", win: "win_2", over: [] as string[] },
}));
vi.mock("../state/store", () => ({ focused: h.sig(() => h.s.focused), paletteOpen: h.sig(() => h.s.palette), get windowMode() { return { kind: h.s.mode }; } }));
vi.mock("../state/launcher", () => ({ launcherOpen: h.sig(() => h.s.launcher) }));
vi.mock("../state/layoutEdit", () => ({ phase: h.sig(() => h.s.edit) }));
vi.mock("../state/shortcuts", () => ({ recordingChord: h.sig(() => h.s.recording) }));
vi.mock("../state/occlusion", () => ({ postDesktop: h.post, occlusionReasons: h.sig(() => h.s.over), desktopHeld: h.sig(() => h.s.over.length > 0) }));
vi.mock("../state/popWindows", () => ({ desktopWindowId: () => h.s.win }));
vi.mock("./appCommand", () => ({ notifyView: h.notify }));
vi.mock("./focusReturn", () => ({ focusFrontView: h.front }));
import { SWAP_MS, runPageBrowserKey } from "./pageBrowserKeys";

const page = { type: "window", op: "pageKeyboard", instance: "it_1" };
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  Object.assign(h.s, { focused: { appId: "dev.mini.browser", id: "it_1" }, palette: false, launcher: false, edit: "off", recording: false, mode: "main", over: [] });
});
afterEach(() => { vi.runAllTimers(); vi.useRealTimers(); });

describe("runPageBrowserKey", () => {
  it("runs each key in the Browser view in front", () => {
    for (const key of BROWSER_KEYS) {
      expect(runPageBrowserKey(key)).toBe(true);
      expect(h.notify).toHaveBeenLastCalledWith("it_1", `browser.${key}`);
    }
    expect(h.notify).toHaveBeenCalledTimes(BROWSER_KEYS.length);
  });

  it("gives the keyboard to the Browser for what is typed in, and leaves it on the page for the rest", () => {
    for (const key of ["find", "focusAddress", "newTab", "findInTabs"]) {
      vi.clearAllMocks();
      runPageBrowserKey(key);
      expect(h.post).toHaveBeenCalledWith({ type: "runtime.focus", windowId: "main" });
      expect(h.front).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(SWAP_MS);
      expect(h.post).toHaveBeenCalledTimes(1);
    }
    vi.clearAllMocks();
    for (const key of ["reload", "zoomIn", "zoomOut", "back", "bookmark"]) runPageBrowserKey(key);
    vi.advanceTimersByTime(SWAP_MS);
    expect(h.post).not.toHaveBeenCalled();
    expect(h.front).not.toHaveBeenCalled();
  });

  it("gives the page that comes to the front the keyboard, once, and not when something was opened to type in since", () => {
    runPageBrowserKey("nextTab"); runPageBrowserKey("nextTab");
    vi.advanceTimersByTime(SWAP_MS);
    expect(h.post.mock.calls.filter(([m]) => m.op === "pageKeyboard")).toEqual([[page]]);
    vi.clearAllMocks();
    runPageBrowserKey("tab2"); runPageBrowserKey("focusAddress");
    vi.advanceTimersByTime(SWAP_MS);
    expect(h.post).not.toHaveBeenCalledWith(page);
    runPageBrowserKey("closeTab");
    h.s.focused = { appId: "dev.mini.notes", id: "it_2" };
    vi.advanceTimersByTime(SWAP_MS);
    expect(h.post).not.toHaveBeenCalledWith(page);
  });

  it("leaves the keyboard with the address field that a key in the Browser's own frame opened right after the switch", () => {
    // Once the page has given the keyboard away, the next key is read in the Browser's frame and does not come through here.
    runPageBrowserKey("tab2");
    h.s.over = ["address-backdrop"];
    vi.advanceTimersByTime(SWAP_MS);
    expect(h.post).not.toHaveBeenCalledWith(page);
    // A notice beside the page is nothing to type in.
    h.s.over = ["toast"];
    runPageBrowserKey("tab2");
    vi.advanceTimersByTime(SWAP_MS);
    expect(h.post).toHaveBeenCalledWith(page);
  });

  it("takes the keyboard for the window the page is in", () => {
    h.s.mode = "pop";
    runPageBrowserKey("find");
    expect(h.post).toHaveBeenCalledWith({ type: "runtime.focus", windowId: "win_2" });
  });

  it("does nothing for another name, another app in front, or while something else has the keys", () => {
    for (const key of ["browser.find", "tab0", "quit", 3, null]) expect(runPageBrowserKey(key)).toBe(false);
    const off = [{ focused: { appId: "dev.mini.notes", id: "it_2" } }, { focused: null }, { palette: true }, { launcher: true }, { edit: "editing" }, { recording: true }];
    for (const s of off) {
      const was = { ...h.s };
      Object.assign(h.s, s);
      expect(runPageBrowserKey("find")).toBe(false);
      Object.assign(h.s, was);
    }
    expect(h.notify).not.toHaveBeenCalled();
  });
});
