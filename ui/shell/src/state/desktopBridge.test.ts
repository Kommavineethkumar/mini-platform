// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import {
  applyClipboardKeep, clearClipboardHistory, clipboardHeld, clipboardHistory, clipboardKeep, menubarSession, parseClipboard, shownClipboard, paletteSession, parseMenubarSnapshot,
  receiveAppMenuCommand, receiveClipboardHistory, receiveDownload, receiveMenubarShown,
  receivePaletteDispatch, receivePaletteShown, receiveSystemAppFailed, receiveSystemAppIcons, receiveSystemApps,
  setAppMenuHandler, setPaletteDispatchHandler, systemAppIcons, systemApps,
} from "./desktopBridge";
import { buildNativeAppMenu } from "./nativeAppMenu";
import { buildSystemItems, buildTilingItems, formatRelativeTime } from "../frame/palette/system";
import { MenuBarPopover } from "../pages/menubar/MenuBarPopover";

afterEach(() => {
  clipboardHistory.value = [];
  clipboardKeep.value = null;
  clipboardHeld.value = 0;
  systemApps.value = [];
  systemAppIcons.value = {};
  paletteSession.value = { shown: true, locked: false, seq: 0 };
  menubarSession.value = { shown: true, snapshot: { locked: false, services: 0, routines: 0, pendingApprovals: 0, pausedUntil: null } };
  vi.restoreAllMocks();
});

describe("clipboard history, the safe parts (SRC-10)", () => {
  const push = [
    { id: "c1", text: "dark-mode tokens v2", copiedAt: 3000 },
    { id: "c2", text: "Your verification code is 482913", copiedAt: 2500 },
    { id: "c3", text: "hunter2", copiedAt: 2400, concealed: true },
    { id: "c4", text: "https://harbour.dev/release", copiedAt: 2000 },
    { id: "c5", text: "-----BEGIN OPENSSH PRIVATE KEY-----", copiedAt: 1000 },
  ];

  it("leaves concealed and secret-looking copies out and counts them, never keeping their text", () => {
    applyClipboardKeep({ keep: true, from: 0 });
    expect(receiveClipboardHistory(push)).toBe(true);
    expect(clipboardHistory.value.map((e) => e.id)).toEqual(["c1", "c4"]);
    expect(clipboardHeld.value).toBe(3);
    expect(JSON.stringify(clipboardHistory.value)).not.toMatch(/482913|hunter2|PRIVATE KEY/);
    expect(shownClipboard.value.map((e) => e.id)).toEqual(["c1", "c4"]);
  });

  it("shows nothing until the choice is read, then what was pushed", () => {
    receiveClipboardHistory(push);
    expect(clipboardHistory.value).toHaveLength(2);
    expect(shownClipboard.value).toEqual([]);
    applyClipboardKeep({ keep: true, from: 0 });
    expect(shownClipboard.value).toHaveLength(2);
  });

  it("off: drops what is held and every later push", () => {
    applyClipboardKeep({ keep: true, from: 0 });
    receiveClipboardHistory(push);
    applyClipboardKeep({ keep: false, from: 0 });
    expect(clipboardHistory.value).toEqual([]);
    expect(clipboardHeld.value).toBe(0);
    receiveClipboardHistory(push);
    expect(clipboardHistory.value).toEqual([]);
    expect(clipboardHeld.value).toBe(0);
    expect(shownClipboard.value).toEqual([]);
  });

  it("on again: copies made before it was turned on (the desktop kept them while off) are not shown", () => {
    applyClipboardKeep({ keep: true, from: 0 });
    receiveClipboardHistory(push);
    applyClipboardKeep({ keep: true, from: 2400 });
    expect(clipboardHistory.value.map((e) => e.id)).toEqual(["c1"]);
    receiveClipboardHistory(push);
    expect(clipboardHistory.value.map((e) => e.id)).toEqual(["c1"]);
    expect(clipboardHeld.value).toBe(2); // the code and the concealed copy, both from after 2400
    expect(parseClipboard(push, 2600)).toEqual({ entries: [expect.objectContaining({ id: "c1" })], held: 0 });
  });

  it("Clear and the lock also forget the count", () => {
    applyClipboardKeep({ keep: true, from: 0 });
    receiveClipboardHistory(push);
    clearClipboardHistory();
    expect(clipboardHeld.value).toBe(0);
    receiveClipboardHistory(push);
    receivePaletteShown({ shown: true, locked: true });
    expect(clipboardHeld.value).toBe(0);
  });
});

describe("desktopBridge lock redaction & receivers", () => {
  it("clears clipboard history immediately when locked and refuses incoming clipboard updates", () => {
    expect(receiveClipboardHistory([{ id: "c1", text: "secret token", copiedAt: 1000 }])).toBe(true);
    expect(clipboardHistory.value).toHaveLength(1);

    expect(receivePaletteShown({ shown: true, locked: true })).toBe(true);
    expect(paletteSession.value.locked).toBe(true);
    expect(clipboardHistory.value).toEqual([]);

    expect(receiveClipboardHistory([{ id: "c2", text: "another secret", copiedAt: 2000 }])).toBe(true);
    expect(clipboardHistory.value).toEqual([]);
  });

  it("strictly zeroes menubar counts when locked", () => {
    expect(parseMenubarSnapshot({
      locked: true,
      services: 5,
      routines: 3,
      pendingApprovals: 2,
      pausedUntil: 9999999999,
      keepRunning: true,
    })).toEqual({
      locked: true,
      services: 0,
      routines: 0,
      pendingApprovals: 0,
      pausedUntil: null,
      keepRunning: true,
    });

    receiveMenubarShown({
      shown: true,
      snapshot: { locked: false, services: 2, routines: 4, pendingApprovals: 1, pausedUntil: null },
    });
    expect(menubarSession.value.snapshot).toMatchObject({
      locked: false,
      services: 2,
      routines: 4,
      pendingApprovals: 1,
    });
  });

  it("tells the person in plain words when an OS app did not open, and ignores bad input", () => {
    const say = vi.fn();
    expect(receiveSystemAppFailed(null, say)).toBe(false);
    expect(receiveSystemAppFailed("Calculator", say)).toBe(false);
    expect(receiveSystemAppFailed(["Calculator"], say)).toBe(false);
    expect(say).not.toHaveBeenCalled();

    expect(receiveSystemAppFailed({ name: "Calculator" }, say)).toBe(true);
    expect(say).toHaveBeenLastCalledWith("Mini could not open Calculator.");

    expect(receiveSystemAppFailed({ name: 7 }, say)).toBe(true);
    expect(say).toHaveBeenLastCalledWith("Mini could not open that app.");

    expect(receiveSystemAppFailed({ name: "x".repeat(200) }, say)).toBe(true);
    const long = say.mock.lastCall?.[0] as string;
    expect(long.length).toBeLessThanOrEqual("Mini could not open .".length + 60);
    expect(long.endsWith("….")).toBe(true);

    receiveSystemAppFailed({ name: "😀".repeat(80) }, say);
    expect(say).toHaveBeenLastCalledWith(`Mini could not open ${"😀".repeat(59)}….`);
  });

  it("tells the person where a file an app saved went, or that it was not saved, and ignores bad input", () => {
    const say = vi.fn();
    expect(receiveDownload(null, say)).toBe(false);
    expect(receiveDownload({ state: "started", filename: "a.pdf" }, say)).toBe(false);
    expect(receiveDownload({ filename: "a.pdf" }, say)).toBe(false);
    expect(say).not.toHaveBeenCalled();

    expect(receiveDownload({ state: "completed", filename: "notes.md" }, say)).toBe(true);
    expect(say).toHaveBeenLastCalledWith("Saved notes.md to Downloads.");
    expect(receiveDownload({ state: "completed" }, say)).toBe(true);
    expect(say).toHaveBeenLastCalledWith("Saved to Downloads.");

    expect(receiveDownload({ state: "failed", filename: "notes.md" }, say)).toBe(true);
    expect(say).toHaveBeenLastCalledWith("Could not save notes.md.");
    expect(receiveDownload({ state: "failed", filename: 7 }, say)).toBe(true);
    expect(say).toHaveBeenLastCalledWith("Could not save the file.");

    receiveDownload({ state: "failed", filename: "x".repeat(200) }, say);
    expect(say).toHaveBeenLastCalledWith(`Could not save ${"x".repeat(59)}….`);
  });

  it("asks for the pictures of installed apps once, after the list, and takes only pictures that are in the message", () => {
    const sent = vi.fn();
    const w = window as unknown as { __MINI__?: unknown; ipc?: { postMessage: (m: string) => void } };
    const before = { mini: w.__MINI__, ipc: w.ipc };
    w.__MINI__ = { desktop: true };
    w.ipc = { postMessage: (m) => sent(JSON.parse(m).type) };
    try {
      const maps = { name: "Maps", path: "/Applications/Maps.app" }, plain = { name: "Plain", path: "/Applications/Plain.app" };
      const png = "data:image/png;base64,eA==";
      receiveSystemApps([maps, plain]);
      expect(sent.mock.calls).toEqual([["system.appIcons"]]);
      expect(systemApps.value).toHaveLength(2);
      expect(receiveSystemAppIcons({ [maps.path]: png })).toBe(true);
      expect(receiveSystemAppIcons({ [plain.path]: null })).toBe(true);
      expect(systemAppIcons.value).toEqual({ [maps.path]: png, [plain.path]: null });
      // The list comes again each time the bar opens: nothing is asked again, not even for the app without a picture.
      receiveSystemApps([maps, plain]);
      expect(sent).toHaveBeenCalledTimes(1);
      receiveSystemApps([maps, plain, { name: "New", path: "/Applications/New.app" }]);
      expect(sent).toHaveBeenCalledTimes(2);
      receiveSystemAppIcons({ "/Applications/New.app": "https://a.example/x.png" });
      expect(systemAppIcons.value["/Applications/New.app"]).toBeNull();
      expect(receiveSystemAppIcons([png])).toBe(false);
    } finally { w.ipc = before.ipc; w.__MINI__ = before.mini; }
  });

  it("receives system apps, palette dispatch, and app menu commands", () => {
    expect(receiveSystemApps([{ name: "Safari", path: "/Applications/Safari.app", bundleId: "com.apple.Safari" }, { bad: 1 }])).toBe(true);
    expect(systemApps.value).toEqual([{ name: "Safari", path: "/Applications/Safari.app", bundleId: "com.apple.Safari" }]);
    // Linux says what an app is, and gives more words to find it by.
    expect(receiveSystemApps([{ name: "Calc", path: "/usr/share/applications/calc.desktop", about: "Spreadsheet", keywords: ["Accounting", 3] }])).toBe(true);
    expect(systemApps.value).toEqual([{ name: "Calc", path: "/usr/share/applications/calc.desktop", about: "Spreadsheet", keywords: ["Accounting"] }]);

    const onDispatch = vi.fn();
    setPaletteDispatchHandler(onDispatch);
    expect(receivePaletteDispatch({ kind: "route", route: "settings" })).toBe(true);
    expect(onDispatch).toHaveBeenCalledWith({ kind: "route", route: "settings" });

    const onMenu = vi.fn();
    setAppMenuHandler(onMenu);
    expect(receiveAppMenuCommand("view.reload")).toBe(true);
    expect(onMenu).toHaveBeenCalledWith("view.reload");
  });
});

describe("nativeAppMenu builder & palette system presets", () => {
  it("hides the app menu when no app pane is focused, and lists app actions + lifecycle when an app is focused", () => {
    // File and the Mini menu already hold the palette, All Apps and Settings: no items hides the app menu.
    expect(buildNativeAppMenu(null, undefined, []).items).toEqual([]);

    const app = { id: "dev.mini.notes", manifest: { name: "Notes" } } as never;
    const actions = [
      { id: "browser.tabs.list.v1", appId: "dev.mini.browser", title: "List Tabs", sideEffect: "none", input: {} },
      { id: "notes.create.v1", appId: "dev.mini.notes", title: "Create Note", sideEffect: "local", input: {} },
    ] as never;
    const menu = buildNativeAppMenu({ id: "v1", appId: "dev.mini.notes", viewId: "main", slot: "pane" }, app, actions);
    expect(menu.title).toBe("Notes");
    expect(menu.items.map((i) => i.id)).toEqual(["action:notes.create.v1", undefined, "view.detach", "view.reload", "view.close"]);

    const browserApp = { id: "dev.mini.browser", manifest: { name: "Browser" } } as never;
    const browserMenu = buildNativeAppMenu({ id: "v2", appId: "dev.mini.browser", viewId: "main", slot: "pane" }, browserApp, actions);
    expect(browserMenu.title).toBe("Browser");
    expect(browserMenu.items.some((i) => i.id === "browser.newTab" && i.shortcut === "t")).toBe(true);
    expect(browserMenu.items.some((i) => i.id === "browser.inspect" && i.shortcut === "Shift+i")).toBe(true);
  });

  it("produces tiling and system palette items and formats relative timestamps", () => {
    expect(buildTilingItems().map((t) => t.id)).toContain("tile:nextScreen");
    expect(buildSystemItems(true).map((s) => s.id)).toContain("system:clipboardClear");
    expect(buildSystemItems(false).map((s) => s.id)).not.toContain("system:clipboardClear");
    expect(formatRelativeTime(1000, 15_000)).toBe("Just now");
    expect(formatRelativeTime(1000, 125_000)).toBe("2m ago");
    // 45 to 59 seconds is past "Just now" but not yet a whole minute: it reads as one minute, never "0m ago".
    expect(formatRelativeTime(1000, 51_000)).toBe("1m ago");
    expect(formatRelativeTime(1000, 61_000)).toBe("1m ago");
  });
});

describe("MenuBarPopover lock UI", () => {
  it("hides counts when locked and shows metrics when unlocked", () => {
    const root = document.createElement("div");
    document.body.appendChild(root);

    receiveMenubarShown({
      shown: true,
      snapshot: { locked: true, services: 7, routines: 9, pendingApprovals: 3, pausedUntil: null },
    });
    act(() => render(h(MenuBarPopover, {}), root));
    expect(root.textContent).toContain("Mini is locked");
    expect(root.textContent).not.toContain("Approvals");
    expect(root.textContent).toContain("Unlock Mini");

    act(() => {
      receiveMenubarShown({
        shown: true,
        snapshot: { locked: false, services: 2, routines: 5, pendingApprovals: 1, pausedUntil: null },
      });
    });
    expect(root.textContent).toContain("Approvals");
    expect(root.textContent).toContain("Services");
    expect(root.textContent).toContain("Routines");
    expect(root.textContent).toContain("Find anything in Mini");

    act(() => render(null, root));
    root.remove();
  });
});
