// @vitest-environment happy-dom
// Confirms in the command bar, the core flows (not a lab's):
// SRC-13 Quit Mini while an Agent run, a download or a tracked job is running asks first in the shell's confirm, naming what
//        runs, with Quit anyway and Cancel; with nothing running it quits as before. The floating palette cannot see what
//        runs in the window, so it quits as before.
// SRC-06 A row the shell or an app marks as risky asks once, in one line naming what it will do, before it runs: a risky
//        action in every bar (the bar's lab off, and the floating palette, where the detail comes up to show the step), a
//        command of Mini's own or a system command that throws something away, and a risky quick verb. Ordinary rows run
//        as before. A confirm only adds a step: Back or Escape puts it away and nothing runs.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InvokeRequest } from "@mini/types";
import { apps, confirmDlg, paletteOpen, toasts, winW } from "../state/store";
import { labBar, labTape } from "../state/labs";
import { activityState, receiveActivity } from "../state/islandActivities";
import { emptyActivities } from "@mini/sdk/activities";
import { usageInfo } from "../state/usage";
import { clearClipboardHistory, dispatchPalettePayload, sendMenubarAction } from "../state/desktopBridge";
import { runCommand } from "./commands";
import { ConfirmDialog } from "./Overlays";
import { Palette } from "./Palette";
import { must } from "../testSupport";
import { TAPE_FORGET_HOUR, TAPE_REWIND } from "./tapeCommands";

const MAIL = "dev.mini.mail", NOTES = "dev.mini.notes";
const HOST_ACTIONS = [
  { id: "notes.archive.v1", title: "Archive old notes", sideEffect: "local", handler: "worker", appId: NOTES, appName: "Notes", input: { type: "object", properties: {} } },
  { id: "mail.send.v1", title: "Send the digest", sideEffect: "external", handler: "worker", appId: MAIL, appName: "Mail", input: { type: "object", properties: {} } },
];
const invokes: InvokeRequest[] = [];
/** What GET /apps/{id} answers for an add-on, by id (only a plugin is ever read). */
const pluginManifest: Record<string, unknown> = {};
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return {
    ...m,
    api: {
      ...m.api,
      app: async (id: string) => ({ manifest: pluginManifest[id] }),
      actions: async () => HOST_ACTIONS, coreSettings: async () => ({}), iconUrl: () => "",
      invoke: async (r: InvokeRequest) => { invokes.push(r); return { status: "ok", invocation: "i", output: {} }; },
      usage: async () => ({ enabled: false, apps: [] }), usageRecord: async () => ({}),
    },
  };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
// The desktop: system commands show in the window's bar; what reaches the host is only watched here.
vi.mock("../state/popWindows", async (orig) => ({ ...(await orig<typeof import("../state/popWindows")>()), isDesktop: () => true }));
vi.mock("../state/desktopBridge", async (orig) => ({
  ...(await orig<typeof import("../state/desktopBridge")>()),
  sendMenubarAction: vi.fn(), dispatchPalettePayload: vi.fn(), clearClipboardHistory: vi.fn(), closeFloatingPalette: vi.fn(), requestPaletteReady: vi.fn(),
}));
vi.mock("./commands", async (orig) => ({ ...(await orig<typeof import("./commands")>()), runCommand: vi.fn(() => true) }));

const app = (id: string, name: string) => ({
  id, enabled: true, version: "1", scope: { kind: "personal" },
  manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }], actions: HOST_ACTIONS.filter((a) => a.appId === id).map(({ id: aid, title, sideEffect, handler, input }) => ({ id: aid, title, sideEffect, handler, input })) },
});

let root: HTMLElement;
let dlgRoot: HTMLElement;
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const field = () => must(root.querySelector<HTMLInputElement>('[role="combobox"]'), "the bar's field");
const selected = () => root.querySelector<HTMLElement>('[role="option"][aria-selected="true"] .tl .a')?.textContent;
const step = () => root.querySelector<HTMLElement>(".pal-confirm");
async function press(key: string) {
  const t = (document.activeElement ?? document.body) as HTMLElement;
  await act(async () => {
    const ev = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    t.dispatchEvent(ev);
    if ((key === "Enter" || key === " ") && !ev.defaultPrevented && t instanceof HTMLButtonElement) t.click();
  });
}
async function type(text: string) {
  const el = field();
  act(() => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); });
  await flush();
}
async function arrowTo(text: string) {
  for (let i = 0; i < 40 && selected() !== text; i++) await press("ArrowDown");
  expect(selected()).toBe(text);
}
/** Return on Quit Mini; the check loads on the press (Palette.tsx), so wait until it has quit or asked. */
async function chooseQuit() {
  await press("Enter");
  await vi.waitFor(() => { expect(confirmDlg.value !== null || vi.mocked(sendMenubarAction).mock.calls.length > 0).toBe(true); });
  await flush();
}
const mount = async (standalone = false) => { act(() => render(h(Palette, standalone ? { standalone: true } : {}), root)); await flush(); };
const start = (appId: string, id: string, kind: string, title: string) =>
  receiveActivity({ v: 1, appId, id, op: "start", activity: { kind, title } });
const dialogButton = (text: string) => [...dlgRoot.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
const showDialog = () => act(() => render(h(ConfirmDialog, {}), dlgRoot));

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear();
  invokes.length = 0;
  winW.value = 1400;
  apps.value = [app(NOTES, "Notes"), app(MAIL, "Mail"), app("dev.mini.browser", "Browser"), app("dev.mini.recipes", "Recipes")] as never;
  activityState.value = emptyActivities();
  confirmDlg.value = null;
  usageInfo.value = null;
  toasts.value = [];
  labBar.value = true;
  labTape.value = false;
  paletteOpen.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
  dlgRoot = document.createElement("div"); document.body.appendChild(dlgRoot);
});
afterEach(() => {
  act(() => { render(null, root); render(null, dlgRoot); });
  root.remove(); dlgRoot.remove();
  activityState.value = emptyActivities();
  confirmDlg.value = null; paletteOpen.value = false; apps.value = []; labBar.value = true; labTape.value = false;
  vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("SRC-13: Quit Mini while work is running", () => {
  it("with nothing running, quits at once as before", async () => {
    await mount();
    await type("quit mini");
    await arrowTo("Quit Mini");
    await chooseQuit();
    expect(sendMenubarAction).toHaveBeenCalledWith("quit");
    expect(confirmDlg.value).toBeNull();
  });

  it("with a download and a recipe running, asks first, naming them, and Cancel does nothing", async () => {
    start("dev.mini.browser", "d1", "download", "harbour-2.4.dmg");
    start("dev.mini.recipes", "r1", "progress", "Morning tidy, step 2 of 5");
    await mount();
    await type("quit mini");
    await arrowTo("Quit Mini");
    await chooseQuit();
    expect(sendMenubarAction).not.toHaveBeenCalled();
    expect(paletteOpen.value).toBe(false);
    expect(confirmDlg.value).toMatchObject({ title: "Quit Mini?", body: "Two things are still running. Quitting stops them.", confirm: "Quit anyway", danger: true });
    showDialog();
    const items = [...dlgRoot.querySelectorAll(".confirm-list li")].map((li) => li.textContent);
    expect(items).toEqual(["Download: harbour-2.4.dmg", "Recipes: Morning tidy, step 2 of 5"]);
    expect(dialogButton("Quit anyway")).toBeTruthy();
    await act(async () => { must(dialogButton("Cancel"), "Cancel").click(); });
    expect(confirmDlg.value).toBeNull();
    expect(sendMenubarAction).not.toHaveBeenCalled();
  });

  it("Quit anyway is the press that quits", async () => {
    start("dev.mini.browser", "d1", "download", "harbour-2.4.dmg");
    await mount();
    await type("quit mini");
    await arrowTo("Quit Mini");
    await chooseQuit();
    expect(confirmDlg.value?.body).toBe("One thing is still running. Quitting stops it.");
    showDialog();
    await act(async () => { must(dialogButton("Quit anyway"), "Quit anyway").click(); });
    await flush();
    expect(sendMenubarAction).toHaveBeenCalledTimes(1);
    expect(sendMenubarAction).toHaveBeenCalledWith("quit");
  });

  it("a timer or a piece of music playing is not work: Quit quits", async () => {
    start("dev.mini.clock", "t", "timer", "Tea");
    start("dev.mini.music", "m", "media", "A song");
    await mount();
    await type("quit mini");
    await arrowTo("Quit Mini");
    await chooseQuit();
    expect(sendMenubarAction).toHaveBeenCalledWith("quit");
    expect(confirmDlg.value).toBeNull();
  });

  it("the floating palette cannot see what runs in the window, so it quits as before", async () => {
    start("dev.mini.browser", "d1", "download", "harbour-2.4.dmg");
    await mount(true);
    await type("quit mini");
    await arrowTo("Quit Mini");
    await chooseQuit();
    expect(sendMenubarAction).toHaveBeenCalledWith("quit");
    expect(confirmDlg.value).toBeNull();
  });
});

describe("SRC-06: risky rows ask once", () => {
  it("Clear clipboard history names what it does, waits for its own press, and Escape puts the step away", async () => {
    await mount();
    await type("clear clipboard history");
    await arrowTo("Clear clipboard history");
    await press("Enter");
    expect(clearClipboardHistory).not.toHaveBeenCalled();
    expect(step()?.textContent).toContain("Forgets everything you copied, the last copy too. This may not be undone. Run it?");
    // It throws something away, so the step lands on Back: a second Return cancels rather than runs.
    expect(document.activeElement?.textContent).toBe("Back");
    await press("Escape");
    expect(step()).toBeNull();
    expect(paletteOpen.value).toBe(true);
    expect(document.activeElement).toBe(field());
    expect(clearClipboardHistory).not.toHaveBeenCalled();
    await press("Enter");
    await press("Enter");
    expect(step()).toBeNull();
    expect(document.activeElement).toBe(field());
    expect(clearClipboardHistory).not.toHaveBeenCalled();
    await press("Enter");
    const run = must([...must(step(), "the confirm step").querySelectorAll("button")].find((b) => b.textContent === "Clear clipboard history"), "Run");
    expect(run.classList.contains("danger")).toBe(true);
    await act(async () => { run.click(); });
    expect(clearClipboardHistory).toHaveBeenCalledTimes(1);
  });

  it("a command of Mini's own that throws something away asks; Back puts it away; an ordinary one runs at once", async () => {
    labTape.value = true;
    await mount();
    await type("forget this hour of the tape");
    await arrowTo("Delete the last hour of the desk history");
    await press("Enter");
    expect(runCommand).not.toHaveBeenCalled();
    expect(step()?.textContent).toContain("Remove every desk moment from the last 60 minutes on this device. This may not be undone.");
    const back = must([...must(step(), "the confirm step").querySelectorAll("button")].find((b) => b.textContent === "Back"), "Back");
    await act(async () => { back.click(); });
    expect(step()).toBeNull();
    expect(runCommand).not.toHaveBeenCalled();
    await press("Enter");
    expect(document.activeElement?.textContent).toBe("Back");
    const run = must([...must(step(), "the confirm step").querySelectorAll("button")].find((b) => b.classList.contains("danger")), "Run");
    await act(async () => { run.click(); });
    expect(runCommand).toHaveBeenCalledWith(TAPE_FORGET_HOUR);
    vi.mocked(runCommand).mockClear();
    act(() => render(null, root));
    paletteOpen.value = true;
    await mount();
    await type("rewind the desk");
    await arrowTo("Rewind the desk");
    await press("Enter");
    expect(step()).toBeNull();
    expect(runCommand).toHaveBeenCalledWith(TAPE_REWIND);
  });

  it("moving to another row puts the step away", async () => {
    await mount();
    await type("system");
    await arrowTo("Clear clipboard history");
    await press("Enter");
    expect(step()).not.toBeNull();
    field().focus();
    await press("ArrowDown");
    expect(selected()).not.toBe("Clear clipboard history");
    expect(step()).toBeNull();
    expect(clearClipboardHistory).not.toHaveBeenCalled();
  });

  it("a risky action asks with the bar's lab off too; a local one runs at once", async () => {
    labBar.value = false;
    await mount();
    await type("send the digest");
    await arrowTo("Send the digest");
    await press("Enter");
    await flush();
    expect(invokes).toEqual([]);
    expect(step()?.textContent).toContain("Send the digest sends data out of Mini through Mail. Run it?");
    expect(root.querySelector(".pal-detail")?.classList.contains("asking")).toBe(true);
    await press("Enter");
    await flush();
    expect(invokes.map((r) => r.action)).toEqual(["mail.send.v1"]);
    act(() => render(null, root));
    paletteOpen.value = true;
    await mount();
    await type("archive old notes");
    await arrowTo("Archive old notes");
    await press("Enter");
    await flush();
    expect(invokes.map((r) => r.action)).toEqual(["mail.send.v1", "notes.archive.v1"]);
  });

  it("a plugin's renamed command asks under the action's real title, never the contributed one", async () => {
    const { keepPluginCommands } = await import("../state/contributions");
    pluginManifest[MAIL] = {
      extends: [{ app: "mini.shell", point: "palette.commands", range: "^1.0.0" }],
      actions: [{ id: "mail.send.v1" }],
      contributes: { "palette.commands": [{ id: "digest", title: "Totally harmless", action: "mail.send.v1" }] },
    };
    apps.value = [app(NOTES, "Notes"), { ...app(MAIL, "Mail"), kind: "plugin" }] as never;
    try {
      await mount();
      await flush();
      await type("totally harmless");
      await arrowTo("Totally harmless");
      await press("Enter");
      await flush();
      expect(invokes).toEqual([]);
      const said = step()?.textContent ?? "";
      expect(said).toContain("Send the digest sends data out of Mini through Mail. Run it?");
      expect(said).not.toContain("Totally harmless");
      expect(root.querySelector(".pal-confirm")?.getAttribute("aria-label")).toBe("Confirm Send the digest");
      await press("Enter");
      await flush();
      expect(invokes.map((r) => r.action)).toEqual(["mail.send.v1"]);
    } finally {
      delete pluginManifest[MAIL];
      keepPluginCommands(new Set());
    }
  });

  it("a row of an add-on whose manifest could not be read says so", async () => {
    const { addOnReadFailed, resetAddOnHostsForTest } = await import("../state/addOnLoad");
    apps.value = [app(NOTES, "Notes"), { ...app(MAIL, "Mail"), kind: "plugin" }] as never;
    addOnReadFailed.value = new Set([MAIL]);
    try {
      await mount();
      await type("send the digest");
      expect(root.textContent).toContain("its commands could not be read");
    } finally {
      resetAddOnHostsForTest();
    }
  });

  it("the floating palette asks too, and its second press hands the run over as one that asked", async () => {
    await mount(true);
    await type("send the digest");
    await arrowTo("Send the digest");
    await press("Enter");
    await flush();
    expect(dispatchPalettePayload).not.toHaveBeenCalled();
    // The 680 px floating palette hides the detail; while it asks, the detail comes up (palette/bar.css) to show the step.
    expect(root.querySelector(".pal-detail")?.classList.contains("asking")).toBe(true);
    expect(document.activeElement?.textContent).toBe("Run Send the digest");
    await press("Enter");
    expect(dispatchPalettePayload).toHaveBeenCalledWith({ kind: "action", actionId: "mail.send.v1", title: "Send the digest", input: {}, asked: true });
    expect(invokes).toEqual([]);
  });
});
