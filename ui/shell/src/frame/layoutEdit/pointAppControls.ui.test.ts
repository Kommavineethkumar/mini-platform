// @vitest-environment happy-dom
// "Change it by pointing" inside app frames, changed in place (pointAppControls.ts): when the setting a part maps to is a plain
// choice, the part's panel draws it as a live control. The person's press saves that one key through the app's settings route, Undo
// (button or ⌘Z) saves the value before, and nothing is saved without a press. Numbers and text, a host that refuses, values that
// never arrive and every Agent setting keep the row as a link that only opens the app's settings.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { markReady, registerFrame } from "../bridge";
import { apps, contexts, layout, route, toasts } from "../../state/store";
import { emptyLayout } from "../../state/layout";
import { labPoint, labPointLive, resetLabsForTest } from "../../state/labs";
import { api } from "../../api/client";
import { pointPhase, pointUndo, resetPointForTests, startPointing } from "./point";
import { resetPointFrameForTests } from "./pointFrame";
import { GUARD_WORDS, HELD_SETTINGS, appControlKind, appPartValues, controlValue, heldReason, heldWords, resetPointAppControlsForTests, valueWords } from "./pointAppControls";
import PointOverlay from "./PointOverlay";
import { PointHost } from "./LayoutEditHost";
import { POINT_COMMAND, POINT_COMMANDS } from "./pointCommands";

vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return {
    ...m,
    api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})), settings: vi.fn(), saveSettings: vi.fn() },
  };
});

const NOTES = "dev.mini.notes";
const EDITOR = "dev.mini.editor";
const AGENT = "dev.mini.agent";
const CANVAS = "dev.mini.canvas";
const BROWSER = "dev.mini.browser";
type Posted = { type: string; [k: string]: unknown };
const fakeWin = () => ({ postMessage: vi.fn() }) as unknown as Window & { postMessage: ReturnType<typeof vi.fn> };
const sent = (w: { postMessage: ReturnType<typeof vi.fn> }) => w.postMessage.mock.calls.map(([m]) => m as Posted);
const say = (source: Window, data: Record<string, unknown>) => act(() => { window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, ...data }, source: source as unknown as MessageEventSource, origin: "null" })); });
const box = (el: Element, x: number, y: number, w: number, hh: number) => { el.getBoundingClientRect = () => ({ x, y, left: x, top: y, width: w, height: hh, right: x + w, bottom: y + hh, toJSON() {} }) as DOMRect; };
function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}
const q = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s);
const layer = () => must(q<HTMLElement>(".pt"));
const pointerAt = (type: string, x: number, y: number) => act(() => { layer().dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true, cancelable: true })); });
const key = (k: string, mods: KeyboardEventInit = {}) => act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...mods })); });
const flush = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); });
const settingsMock = vi.mocked(api.settings);
const saveMock = vi.mocked(api.saveSettings);

const MANIFESTS: Record<string, { name: string; settings: unknown[] }> = {
  [NOTES]: { name: "Notes", settings: [{ key: "sort", type: "enum", title: "Sort notes by", options: ["recent", "title", "created"], default: "recent" }] },
  [EDITOR]: { name: "Editor", settings: [{ key: "wrapLines", type: "boolean", title: "Wrap long lines", default: false }] },
  [AGENT]: { name: "Agent", settings: [{ key: "defaultMode", type: "enum", title: "Default mode", options: ["ask", "full", "read"], default: "ask" }] },
  [CANVAS]: { name: "Canvas", settings: [{ key: "labsTagBots", type: "boolean", title: "Labs: Tag a bot on the board", default: false }] },
  [BROWSER]: { name: "Browser", settings: [{ key: "blockThirdPartyCookies", type: "boolean", title: "Block third-party cookies", default: true }] },
};
const PARTS: Record<string, Record<string, unknown>> = {
  [NOTES]: { id: "note-list", label: "Notes list", section: "settings", row: "sort", rect: { x: 0, y: 0, w: 240, h: 500 } },
  [EDITOR]: { id: "editor-area", label: "Editor area", section: "settings", row: "wrapLines", rect: { x: 0, y: 0, w: 600, h: 500 } },
  [AGENT]: { id: "composer/toolbar", label: "Message box toolbar", section: "settings", row: "defaultMode", rect: { x: 0, y: 0, w: 600, h: 40 } },
  [CANVAS]: { id: "feedback", label: "Comments", section: "settings", row: "labsTagBots", rect: { x: 0, y: 0, w: 300, h: 400 } },
  [BROWSER]: { id: "address-bar", label: "Address bar", section: "settings", row: "blockThirdPartyCookies", rect: { x: 0, y: 0, w: 600, h: 40 } },
};

const regs: { unregister(): void }[] = [];
let shell: HTMLElement;
let root: HTMLElement;
let win: ReturnType<typeof fakeWin>;
/** What the host holds for the app in the frame. */
let stored: Record<string, unknown>;

function setup(appId: string) {
  const m = MANIFESTS[appId];
  if (!m) throw new Error(`no manifest for ${appId}`);
  apps.value = [{ id: appId, enabled: true, manifest: { name: m.name, views: [], settings: m.settings } } as never];
  const r = registerFrame({ itemId: "p1", appId, win, hostOrigin: "http://127.0.0.1:7410", handler: vi.fn() });
  markReady(r.ctx);
  regs.push(r);
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  layout.value = emptyLayout();
  contexts.value = { local: [{ id: "w1", name: "Personal" }], accounts: [], active: { workspace: "w1" } } as never;
  const quiet = console.error;
  vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => { if (!String(a[0]).includes("Iframe page loading is disabled")) quiet(...a); });
  shell = document.createElement("div"); shell.className = "shell";
  shell.innerHTML = '<div class="pane" data-pane="p1"><div class="pbody" data-mini-region="shell.pane-body" data-mini-region-label="Pane body"></div></div><iframe data-item="p1"></iframe>';
  document.body.appendChild(shell);
  box(must(q('[data-mini-region="shell.pane-body"]')), 300, 100, 800, 600);
  box(must(q("iframe")), 300, 100, 800, 600);
  win = fakeWin();
  stored = { sort: "recent", wrapLines: false, defaultMode: "ask", labsTagBots: false, blockThirdPartyCookies: true };
  settingsMock.mockReset().mockImplementation(async () => ({ ...stored }));
  saveMock.mockReset().mockImplementation(async (_id: string, patch: Record<string, unknown>) => { Object.assign(stored, patch); return { ...stored }; });
  labPoint.value = true;
  labPointLive.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => { resetPointForTests(); resetPointFrameForTests(); resetPointAppControlsForTests(); resetLabsForTest(); render(null, root); });
  for (const r of regs.splice(0)) r.unregister();
  root.remove(); shell.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks();
});

/** Point at the app's part and open its panel (the app answers `point.at` with its part). */
async function openAppPart(appId: string) {
  setup(appId);
  act(() => { expect(startPointing()).toBe(true); render(h(PointOverlay, {}), root); });
  await flush();
  return pickAppPart(appId);
}

async function pickAppPart(appId: string) {
  pointerAt("pointermove", 340, 120);
  const ask = must(sent(win).filter((m) => m.type === "point.at").at(-1));
  say(win, { type: "point.part", seq: ask.seq, part: PARTS[appId] });
  pointerAt("pointerdown", 340, 120);
  expect(pointPhase.value).toBe("open");
  await flush();
  return must(q<HTMLElement>('.pt-panel[role="dialog"]'));
}

describe("the model", () => {
  it("only a switch or a list is live, and never an Agent setting", () => {
    expect(appControlKind(EDITOR, { type: "boolean" })).toBe("switch");
    expect(appControlKind(NOTES, { type: "enum", options: ["recent", "title"] })).toBe("select");
    expect(appControlKind(NOTES, { type: "enum", options: ["only"] })).toBeUndefined();
    expect(appControlKind("dev.mini.terminal", { type: "number" })).toBeUndefined();
    expect(appControlKind(NOTES, { type: "string" })).toBeUndefined();
    // Its own switch, off by default: without it every app part only opens the app's settings page.
    labPointLive.value = false;
    expect(appControlKind(EDITOR, { type: "boolean" })).toBeUndefined();
    labPointLive.value = true;
    expect(appControlKind(NOTES, { type: "secret" })).toBeUndefined();
    expect(appControlKind(AGENT, { type: "enum", options: ["ask", "full", "read"] })).toBeUndefined();
    expect(appControlKind(AGENT, { type: "boolean" })).toBeUndefined();
  });

  it("holds back any setting that decides what is asked, sent, kept or shared, and every Labs switch", () => {
    // Mini's own, by name: a reworded description cannot make one live.
    for (const [app, keys] of Object.entries(HELD_SETTINGS)) for (const k of keys) expect(heldReason(app, { key: k, title: "Plain words" })).toBe("guard");
    expect(appControlKind(BROWSER, { key: "blockThirdPartyCookies", title: "Block third-party cookies", type: "boolean" })).toBeUndefined();
    expect(appControlKind("dev.mini.dashboard", { key: "inlineApprovals", title: "Approve and deny on the dashboard", type: "boolean" })).toBeUndefined();
    // Any app, by its words.
    expect(heldReason("com.example.mail", { key: "autoReply", title: "Send replies by itself" })).toBe("guard");
    expect(heldReason("com.example.board", { key: "share", title: "Show my board", description: "Everyone on the board sees it." })).toBe("guard");
    expect(heldReason("com.example.chat", { key: "log", title: "Remember what I typed" })).toBe("guard");
    expect(GUARD_WORDS.test("Wrap long lines")).toBe(false);
    // A Labs switch turns on something still being tried: it changes where Labs says what it does.
    expect(heldReason(CANVAS, { key: "labsTagBots", title: "Labs: Tag a bot on the board" })).toBe("labs");
    expect(heldReason(CANVAS, { key: "labsReviewRound", title: "Labs: Inspect and comment on shapes" })).toBe("labs");
    expect(heldReason(AGENT, { key: "autoCompact", title: "Summarise long chats automatically" })).toBe("agent");
    // Still live: plain looks and orderings.
    expect(appControlKind(NOTES, { key: "sort", title: "Sort notes by", type: "enum", options: ["recent", "title"] })).toBe("select");
    expect(appControlKind(EDITOR, { key: "wrapLines", title: "Wrap long lines", description: "Long lines wrap at the edge of the editor instead of scrolling sideways.", type: "boolean" })).toBe("switch");
    expect(appControlKind(BROWSER, { key: "tabStrip", title: "Tab strip inside the Browser", description: "Auto shows a compact strip only while Mini's sidebar is hidden.", type: "enum", options: ["auto", "always", "never"] })).toBe("select");
    // Plainly worded, and still guards: where searches go, what reaches the clipboard or a paired phone, when the microphone hears.
    expect(appControlKind(BROWSER, { key: "searchEngine", title: "Search engine", type: "enum", options: ["duckduckgo", "google"] })).toBeUndefined();
    expect(heldReason("dev.mini.terminal", { key: "copyOnSelect", title: "Copy on select" })).toBe("guard");
    expect(heldReason("dev.mini.remote", { key: "showTopbarActivities", title: "Show top-bar alerts & activities" })).toBe("guard");
    expect(heldReason("dev.mini.voice", { key: "noiseGate", title: "Ignore noise and echo" })).toBe("guard");
    // An app that is not Mini's own words its own settings: none change in place, however plain they read.
    expect(heldReason("com.example.board", { key: "tidy", title: "Tidy mode" })).toBe("theirs");
    expect(appControlKind("com.example.board", { key: "tidy", title: "Tidy mode", type: "boolean" })).toBeUndefined();
    expect(heldWords("theirs", "Board")).toBe("Changes only in Board settings, because Mini cannot tell from its name alone what it decides.");
  });

  it("reads a value as the control holds it, falling back to the default", () => {
    const sort = { type: "enum" as const, options: ["recent", "title"], default: "recent" };
    expect(controlValue(sort, "title")).toBe("title");
    expect(controlValue(sort, undefined)).toBe("recent");
    expect(controlValue(sort, "gone")).toBe("recent");
    expect(controlValue({ type: "boolean", default: true }, null)).toBe(true);
    expect(controlValue({ type: "boolean" }, "yes")).toBe(false);
    expect(valueWords(true)).toBe("On");
    expect(valueWords("title")).toBe("title");
  });
});

describe("a part's setting in place", () => {
  it("Notes list: the list changes Sort notes by at once, one key saved, and Undo puts it back", async () => {
    const panel = await openAppPart(NOTES);
    expect(panel.textContent).toContain("Changes apply at once");
    // Opening read the values and saved nothing.
    expect(settingsMock).toHaveBeenCalledWith(NOTES);
    expect(saveMock).not.toHaveBeenCalled();
    const sel = must(panel.querySelector<HTMLSelectElement>('[data-point-setting="sort"] select'));
    expect(sel.value).toBe("recent");
    sel.value = "title";
    act(() => { sel.dispatchEvent(new Event("change", { bubbles: true })); });
    await flush();
    expect(saveMock).toHaveBeenCalledTimes(1);
    expect(saveMock).toHaveBeenLastCalledWith(NOTES, { sort: "title" });
    expect(appPartValues.value?.values.sort).toBe("title");
    expect(pointUndo.value.map((c) => [c.title, c.was])).toEqual([["Sort notes by", "recent"]]);
    // Nothing was opened.
    expect(route.value).not.toBe(`library/app/${NOTES}`);

    const undo = must([...panel.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Undo"));
    act(() => { undo.click(); });
    await flush();
    expect(saveMock).toHaveBeenLastCalledWith(NOTES, { sort: "recent" });
    expect(stored.sort).toBe("recent");
    expect(pointUndo.value).toEqual([]);
    expect(must(panel.querySelector<HTMLSelectElement>('[data-point-setting="sort"] select')).value).toBe("recent");
    // The Undo button is gone; focus stayed inside the panel (on the page it would go to the app's frame and end pointing).
    expect(pointPhase.value).toBe("open");
    expect(panel.contains(document.activeElement)).toBe(true);
  });

  it("Editor area: a switch for Wrap long lines; two presses are one Undo step, and ⌘Z takes it back", async () => {
    const panel = await openAppPart(EDITOR);
    const sw = () => must(panel.querySelector<HTMLButtonElement>('[data-point-setting="wrapLines"] [role="switch"]'));
    expect(sw().getAttribute("aria-checked")).toBe("false");
    act(() => { sw().click(); });
    await flush();
    expect(saveMock).toHaveBeenLastCalledWith(EDITOR, { wrapLines: true });
    expect(sw().getAttribute("aria-checked")).toBe("true");
    act(() => { sw().click(); });
    await flush();
    act(() => { sw().click(); });
    await flush();
    expect(saveMock).toHaveBeenCalledTimes(3);
    expect(pointUndo.value.length).toBe(1);
    expect(pointUndo.value[0]?.was).toBe("Off");
    key("z", { metaKey: true });
    await flush();
    expect(saveMock).toHaveBeenLastCalledWith(EDITOR, { wrapLines: false });
    expect(sw().getAttribute("aria-checked")).toBe("false");
    // Escape goes back to pointing and keeps what changed; the panel's Undo is gone with it.
    key("Escape");
    expect(pointPhase.value).toBe("pointing");
    expect(pointUndo.value).toEqual([]);
    expect(appPartValues.value).toBeNull();
  });

  it("a host that refuses changes nothing and leaves no Undo", async () => {
    const panel = await openAppPart(EDITOR);
    saveMock.mockImplementationOnce(async () => { throw new Error("nope"); });
    act(() => { must(panel.querySelector<HTMLButtonElement>('[role="switch"]')).click(); });
    await flush();
    expect(stored.wrapLines).toBe(false);
    expect(pointUndo.value).toEqual([]);
    expect(must(panel.querySelector('[role="switch"]')).getAttribute("aria-checked")).toBe("false");
  });

  it("values that never arrive keep the row a link to the app's settings", async () => {
    settingsMock.mockImplementation(() => new Promise(() => {}));
    const panel = await openAppPart(NOTES);
    expect(panel.querySelector("select")).toBeNull();
    act(() => { must(panel.querySelector<HTMLButtonElement>('button[data-point-setting="sort"]')).click(); });
    expect(route.value).toBe(`library/app/${NOTES}`);
    expect(saveMock).not.toHaveBeenCalled();
  });

  it("the Agent's settings are never changed from the panel: Default mode only opens its settings", async () => {
    const panel = await openAppPart(AGENT);
    expect(panel.querySelector("select, [role='switch']")).toBeNull();
    expect(settingsMock).not.toHaveBeenCalled();
    expect(panel.textContent).toContain("Agent keeps them in its own settings");
    expect(must(panel.querySelector('[data-point-held="agent"]')).textContent).toBe("Changes only in Agent settings, because it decides what the Agent may do.");
    act(() => { must(panel.querySelector<HTMLButtonElement>('button[data-point-setting="defaultMode"]')).click(); });
    expect(route.value).toBe(`library/app/${AGENT}`);
    expect(saveMock).not.toHaveBeenCalled();
  });
});

describe("Undo checks what is saved now", () => {
  const sortSel = (panel: HTMLElement) => must(panel.querySelector<HTMLSelectElement>('[data-point-setting="sort"] select'));
  const pickSort = async (panel: HTMLElement, v: string) => {
    const sel = sortSel(panel);
    sel.value = v;
    act(() => { sel.dispatchEvent(new Event("change", { bubbles: true })); });
    await flush();
  };

  it.each(["saved", "refused"])("a delayed save (%s) cannot take over a reopened Notes panel", async (result) => {
    const first = await openAppPart(NOTES);
    let finish = () => {};
    saveMock.mockImplementationOnce(async () => {
      const receipt = { ...stored, sort: "title" };
      if (result === "saved") stored.sort = "title";
      await new Promise<void>((resolve) => { finish = resolve; });
      if (result === "refused") throw new Error("offline");
      return receipt;
    });
    await pickSort(first, "title");
    expect(sortSel(first).disabled).toBe(true);
    key("Escape");
    await flush();
    expect(pointPhase.value).toBe("pointing");
    const next = await pickAppPart(NOTES);
    const start = result === "saved" ? "title" : "recent";
    expect(sortSel(next).value).toBe(start);
    let finishNext = () => {};
    saveMock.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => { finishNext = resolve; });
      stored.sort = "created";
      return { ...stored };
    });
    await pickSort(next, "created");
    expect(sortSel(next).disabled).toBe(true);
    finish();
    await flush();
    expect(pointUndo.value).toEqual([]);
    expect(sortSel(next).disabled).toBe(true);
    expect(appPartValues.value?.values.sort).toBe(start);
    finishNext();
    await flush();
    expect(sortSel(next).disabled).toBe(false);
    expect(sortSel(next).value).toBe("created");
    expect(pointUndo.value.map((c) => c.was)).toEqual([start]);
    key("z", { metaKey: true });
    await flush();
    expect(stored.sort).toBe(start);
    expect(saveMock).toHaveBeenCalledTimes(3);
  });

  it("leaves the new Notes value and its Undo alone when an earlier receipt arrives last", async () => {
    const first = await openAppPart(NOTES);
    let finish = () => {};
    saveMock.mockImplementationOnce(async () => {
      stored.sort = "title";
      const receipt = { ...stored };
      await new Promise<void>((resolve) => { finish = resolve; });
      return receipt;
    });
    await pickSort(first, "title");
    key("Escape");
    await flush();
    const next = await pickAppPart(NOTES);
    expect(sortSel(next).value).toBe("title");
    await pickSort(next, "created");
    finish();
    await flush();
    expect(sortSel(next).value).toBe("created");
    expect(pointUndo.value.map((c) => c.was)).toEqual(["title"]);
    key("z", { metaKey: true });
    await flush();
    expect(stored.sort).toBe("title");
  });

  it.each(["saved", "refused"])("a delayed Undo check (%s) retires when Notes is reopened", async (result) => {
    const first = await openAppPart(NOTES);
    await pickSort(first, "title");
    let finish = () => {};
    settingsMock.mockImplementationOnce(async () => {
      const snapshot = { ...stored };
      await new Promise<void>((resolve) => { finish = resolve; });
      if (result === "refused") throw new Error("offline");
      return snapshot;
    });
    key("z", { metaKey: true });
    await flush();
    expect(sortSel(first).disabled).toBe(true);
    key("Escape");
    await flush();
    const next = await pickAppPart(NOTES);
    await pickSort(next, "created");
    finish();
    await flush();
    expect(saveMock).toHaveBeenCalledTimes(2);
    expect(stored.sort).toBe("created");
    expect(sortSel(next).value).toBe("created");
    expect(next.querySelector("[data-point-note]")).toBeNull();
    expect(pointUndo.value.map((c) => c.was)).toEqual(["title"]);
    key("z", { metaKey: true });
    await flush();
    expect(stored.sort).toBe("title");
  });

  it("a value changed somewhere else since is left as it is, and the panel says so", async () => {
    const panel = await openAppPart(NOTES);
    await pickSort(panel, "title");
    expect(saveMock).toHaveBeenCalledTimes(1);
    // Notes' own settings page (or another device) changes it while the panel is open.
    stored.sort = "created";
    key("z", { metaKey: true });
    await flush();
    expect(saveMock).toHaveBeenCalledTimes(1);
    expect(stored.sort).toBe("created");
    expect(pointUndo.value).toEqual([]);
    expect(sortSel(panel).value).toBe("created");
    expect(must(panel.querySelector("[data-point-note]")).textContent).toBe("Sort notes by was changed somewhere else since, so Undo left it at created.");
    // The next change clears the line and is its own Undo step.
    await pickSort(panel, "recent");
    expect(panel.querySelector("[data-point-note]")).toBeNull();
    expect(pointUndo.value.map((c) => c.was)).toEqual(["created"]);
  });

  it("a value already back needs no save", async () => {
    const panel = await openAppPart(NOTES);
    await pickSort(panel, "title");
    stored.sort = "recent";
    const undo = must([...panel.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Undo"));
    act(() => { undo.click(); });
    await flush();
    expect(saveMock).toHaveBeenCalledTimes(1);
    expect(sortSel(panel).value).toBe("recent");
    expect(panel.querySelector("[data-point-note]")).toBeNull();
  });

  it("the last of several presses on one row is what Undo checks against", async () => {
    const panel = await openAppPart(NOTES);
    await pickSort(panel, "title");
    await pickSort(panel, "created");
    expect(pointUndo.value.length).toBe(1);
    key("z", { metaKey: true });
    await flush();
    expect(saveMock).toHaveBeenLastCalledWith(NOTES, { sort: "recent" });
    expect(stored.sort).toBe("recent");
  });

  it("a read that fails changes nothing", async () => {
    const panel = await openAppPart(NOTES);
    await pickSort(panel, "title");
    settingsMock.mockImplementationOnce(async () => { throw new Error("offline"); });
    key("z", { metaKey: true });
    await flush();
    expect(saveMock).toHaveBeenCalledTimes(1);
    expect(stored.sort).toBe("title");
    expect(must(panel.querySelector("[data-point-note]")).textContent).toBe("Could not undo Sort notes by in Notes. Nothing changed.");
  });
});

describe("Undo after the panel closes", () => {
  const pickSort = async (panel: HTMLElement, v: string) => {
    const sel = must(panel.querySelector<HTMLSelectElement>('[data-point-setting="sort"] select'));
    sel.value = v;
    act(() => { sel.dispatchEvent(new Event("change", { bubbles: true })); });
    await flush();
  };
  const notice = () => toasts.value.filter((t) => t.text.startsWith("Changed from pointing")).at(-1);

  it("Escape keeps the change and leaves a notice whose Undo saves the value before, only on the press", async () => {
    toasts.value = [];
    const panel = await openAppPart(NOTES);
    await pickSort(panel, "title");
    key("Escape");
    expect(pointPhase.value).toBe("pointing");
    expect(stored.sort).toBe("title");
    const t = must(notice());
    expect(t.text).toBe("Changed from pointing: Sort notes by.");
    expect(t.action).toBe("Undo");
    await flush();
    expect(saveMock).toHaveBeenCalledTimes(1);
    act(() => { must(t.onAction)(); });
    await flush();
    expect(saveMock).toHaveBeenCalledTimes(2);
    expect(saveMock).toHaveBeenLastCalledWith(NOTES, { sort: "recent" });
    expect(stored.sort).toBe("recent");
  });

  it("a value changed in the app's settings since is left as it is, and the notice says so", async () => {
    toasts.value = [];
    const panel = await openAppPart(NOTES);
    await pickSort(panel, "title");
    key("Escape");
    stored.sort = "created";
    act(() => { must(must(notice()).onAction)(); });
    await flush();
    expect(saveMock).toHaveBeenCalledTimes(1);
    expect(stored.sort).toBe("created");
    expect(toasts.value.at(-1)?.text).toBe("Left Sort notes by as it is now.");
  });
});

describe("held settings in the panel", () => {
  it("a Labs switch stays a link and says where it changes; nothing is read or saved", async () => {
    const panel = await openAppPart(CANVAS);
    expect(panel.querySelector("[role='switch']")).toBeNull();
    expect(settingsMock).not.toHaveBeenCalled();
    expect(must(panel.querySelector('[data-point-held="labs"]')).textContent).toBe("A Labs switch changes only in Canvas settings or Settings › Advanced › Labs, where it says what it does.");
    act(() => { must(panel.querySelector<HTMLButtonElement>('button[data-point-setting="labsTagBots"]')).click(); });
    expect(route.value).toBe(`library/app/${CANVAS}`);
    expect(saveMock).not.toHaveBeenCalled();
  });

  it("a guard like Block third-party cookies stays a link and says why", async () => {
    const panel = await openAppPart(BROWSER);
    expect(panel.querySelector("[role='switch']")).toBeNull();
    expect(must(panel.querySelector('[data-point-held="guard"]')).textContent).toBe("Changes only in Browser settings, because it decides what is asked, sent, kept or shared.");
    expect(saveMock).not.toHaveBeenCalled();
  });

  it("with changes in place off, a held setting says nothing extra", async () => {
    labPointLive.value = false;
    const panel = await openAppPart(BROWSER);
    expect(panel.querySelector("[data-point-held]")).toBeNull();
  });
});

describe("the Agent's pointing visit needs the Point Lab", () => {
  const posted = (type: string) => sent(win).filter((m) => m.type === type);
  const begin = () => act(() => { must(POINT_COMMANDS[POINT_COMMAND])(); });
  const ready = async () => {
    await vi.waitFor(() => expect(q(".pt")).not.toBeNull());
    await flush();
  };

  it.each(["pointer", "keyboard"] as const)("does not accept a previous Agent %s reply after the Point Lab is restored", async (via) => {
    setup(AGENT);
    act(() => { route.value = ""; render(h(PointHost, {}), root); });
    const previousRoute = route.value;
    const current = must(PARTS[AGENT]);
    const old = { ...current, id: "previous-tools", label: "Previous message tools" };
    const askType = via === "pointer" ? "point.at" : "point.list";
    const lastAsk = () => must(posted(askType).at(-1));
    const take = (seq: unknown, part: unknown) => say(win, via === "pointer"
      ? { type: "point.part", seq, part }
      : { type: "point.parts", seq, parts: [part] });

    begin();
    await ready();
    if (via === "pointer") pointerAt("pointermove", 340, 120);
    const before = lastAsk();
    const count = posted(askType).length;

    act(() => { labPoint.value = false; });
    await vi.waitFor(() => expect(pointPhase.value).toBe("off"));
    begin();
    await flush();
    expect(q(".pt")).toBeNull();
    expect(posted(askType)).toHaveLength(count);
    expect(route.value).toBe(previousRoute);
    expect(labPointLive.value).toBe(true);

    act(() => { labPoint.value = true; });
    await flush();
    expect(q(".pt")).toBeNull(); // restoring a preference does not itself start Pointing
    begin();
    await ready();
    if (via === "pointer") pointerAt("pointermove", 340, 120);
    const fresh = lastAsk();
    expect(fresh.seq).not.toBe(before.seq);

    take(before.seq, old);
    await flush();
    if (via === "pointer") expect(q(".pt-tag")?.textContent).not.toContain("Previous message tools");
    else expect(q(".pt-map")?.getAttribute("data-parts")).toBe("1");
    expect(route.value).toBe(previousRoute);

    // A reply to an earlier ask from this visit still counts while a newer ask is pending.
    if (via === "pointer") pointerAt("pointermove", 341, 121);
    else key("Tab");
    expect(lastAsk().seq).not.toBe(fresh.seq);
    take(fresh.seq, current);
    await flush();
    if (via === "pointer") pointerAt("pointerdown", 341, 121);
    else { key("Tab"); key("Enter"); }
    await flush();
    const panel = must(q<HTMLElement>('.pt-panel[data-point-app="dev.mini.agent"]'));
    expect(panel.textContent).toContain("Message box toolbar settings");
    expect(panel.querySelector("select, [role='switch']")).toBeNull();
    expect(panel.querySelector('[data-point-held="agent"]')).not.toBeNull();
    expect(route.value).toBe(previousRoute);
    act(() => { must(panel.querySelector<HTMLButtonElement>('button[data-point-setting="defaultMode"]')).click(); });
    expect(route.value).toBe(`library/app/${AGENT}`);
    expect(settingsMock).not.toHaveBeenCalled();
    expect(saveMock).not.toHaveBeenCalled();
    expect(stored.defaultMode).toBe("ask");
    expect(labPointLive.value).toBe(true);
  });
});
