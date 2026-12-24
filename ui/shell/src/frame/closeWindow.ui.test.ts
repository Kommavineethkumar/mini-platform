// @vitest-environment happy-dom
// Close the main window while work is running (flow SHL-32, shell.html#flow=SHL-32): Mini's own Close (⇧⌘W, Close window,
// the Windows caption) asks "Close Mini?" when the desktop would quit (background Mini off, no pop-out open) and something
// is running; only Close anyway closes. With nothing running, background Mini on, or the host's answer unread, it closes
// at once as before.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { confirmDlg, peerWindows } from "../state/store";
import { activityState, receiveActivity } from "../state/islandActivities";
import { emptyActivities } from "@mini/sdk/activities";
import { api } from "../api/client";
import { ConfirmDialog } from "./Overlays";
import { closeWindowOrAsk } from "./closeWindow";
import { setUnsaved } from "../state/unsaved";
import { must } from "../testSupport";

const posted = vi.hoisted(() => [] as unknown[]);
vi.mock("../state/popWindows", async (orig) => ({
  ...(await orig<typeof import("../state/popWindows")>()),
  isDesktop: () => true,
  closeThisWindow: () => { posted.push("close"); },
}));
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

const background = (keepRunning: boolean) => ({ supported: true, keepRunning, startAtLogin: false, allowed: true, platform: { desktop: true, tray: { available: true, name: "menu bar" } } });
const start = (appId: string, id: string, kind: string, title: string) => receiveActivity({ v: 1, appId, id, op: "start", activity: { kind, title } });
let dlgRoot: HTMLElement;
const dialogButton = (text: string) => [...dlgRoot.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);

beforeEach(() => {
  posted.length = 0;
  activityState.value = emptyActivities();
  confirmDlg.value = null;
  peerWindows.value = [];
  dlgRoot = document.createElement("div"); document.body.appendChild(dlgRoot);
});
afterEach(() => {
  act(() => render(null, dlgRoot)); dlgRoot.remove();
  activityState.value = emptyActivities(); confirmDlg.value = null; peerWindows.value = [];
  vi.restoreAllMocks();
});

it("with nothing running, closes at once without asking the host", async () => {
  const read = vi.spyOn(api, "background");
  expect(await closeWindowOrAsk()).toBe("closed");
  expect(posted).toEqual(["close"]);
  expect(read).not.toHaveBeenCalled();
});

it("with a download running and background Mini off, asks first, naming it; Cancel keeps the window, Close anyway closes", async () => {
  vi.spyOn(api, "background").mockResolvedValue(background(false));
  start("dev.mini.browser", "d1", "download", "harbour-2.4.dmg");
  expect(await closeWindowOrAsk()).toBe("asked");
  expect(posted).toEqual([]);
  expect(confirmDlg.value).toMatchObject({ title: "Close Mini?", body: "Closing this window quits Mini. One thing is still running, and quitting stops it.", confirm: "Close anyway", danger: true });
  expect(confirmDlg.value?.list?.[0]).toContain("harbour-2.4.dmg");
  act(() => render(h(ConfirmDialog, {}), dlgRoot));
  await act(async () => { must(dialogButton("Cancel"), "Cancel").click(); });
  expect(posted).toEqual([]);

  expect(await closeWindowOrAsk()).toBe("asked");
  act(() => render(h(ConfirmDialog, {}), dlgRoot));
  await act(async () => { must(dialogButton("Close anyway"), "Close anyway").click(); });
  expect(posted).toEqual(["close"]);
});

it("closes at once when the window only hides: background Mini on, or a pop-out open", async () => {
  start("dev.mini.browser", "d1", "download", "harbour-2.4.dmg");
  vi.spyOn(api, "background").mockResolvedValue(background(true));
  expect(await closeWindowOrAsk()).toBe("closed");
  vi.spyOn(api, "background").mockResolvedValue(background(false));
  peerWindows.value = [{ windowId: "w2", title: "Notes" }] as never;
  expect(await closeWindowOrAsk()).toBe("closed");
  expect(posted).toEqual(["close", "close"]);
  expect(confirmDlg.value).toBeNull();
});

it("closes without asking when the host cannot say what a close does", async () => {
  start("dev.mini.browser", "d1", "download", "harbour-2.4.dmg");
  vi.spyOn(api, "background").mockRejectedValue(new Error("offline"));
  expect(await closeWindowOrAsk()).toBe("closed");
  expect(posted).toEqual(["close"]);
});

it("with changes that are not saved, asks when the close quits or may quit, also when the host does not answer; hidden, the window keeps them", async () => {
  setUnsaved("v1", true, "com.acme.visits");
  try {
    vi.spyOn(api, "background").mockResolvedValueOnce(background(true) as never);
    expect(await closeWindowOrAsk()).toBe("closed");
    vi.spyOn(api, "background").mockResolvedValueOnce(background(false) as never);
    expect(await closeWindowOrAsk()).toBe("asked");
    expect(confirmDlg.peek()).toMatchObject({ title: "Quit Mini?" });
    vi.spyOn(api, "background").mockRejectedValueOnce(new Error("offline"));
    confirmDlg.value = null;
    expect(await closeWindowOrAsk()).toBe("asked");
    expect(confirmDlg.peek()).toMatchObject({ title: "Close this window?" });
    expect(posted).toEqual(["close"]);
  } finally { setUnsaved("v1", false); }
});
