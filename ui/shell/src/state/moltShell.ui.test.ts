// @vitest-environment happy-dom
// Molt on the shell (labs.molt, state/moltShell.ts): which frames an update draws its veil over. The veil is the desk
// colour, so one drawn at the box of a frame nobody sees is a black box over whatever is really there.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerFrame } from "../frame/bridge";
import { ISLAND_ITEM_ID } from "../frame/voice/hostState";
import { labMolt } from "./labSignals";
import { molts, resetMolt } from "./molt";
import { moltForUpdate, moltRelink, notePaneVersion, paneBox } from "./moltShell";

const css = `
.fl-host[data-hidden], .fl-host.fl-covered { visibility: hidden; content-visibility: hidden; }
.vi-host[data-box="probe"] { opacity: 0; }`;
const made: (() => void)[] = [];

/** An app's frame at a place in the window, inside the wrapper the shell gives it. */
function frame(itemId: string, appId: string, wrap: { class: string; attrs?: Record<string, string> }, box = { x: 0, y: 84, w: 344, h: 560 }): HTMLElement {
  const host = document.createElement("div");
  host.className = wrap.class;
  for (const [k, v] of Object.entries(wrap.attrs ?? {})) host.setAttribute(k, v);
  const el = document.createElement("iframe");
  el.dataset.item = itemId;
  el.getBoundingClientRect = () => new DOMRect(box.x, box.y, box.w, box.h);
  host.appendChild(el);
  document.body.appendChild(host);
  made.push(registerFrame({ itemId, appId, win: { postMessage() {} } as unknown as Window, hostOrigin: "x", handler: () => {} }).unregister);
  return host;
}

beforeEach(() => {
  const s = document.createElement("style");
  s.textContent = css;
  document.head.appendChild(s);
  labMolt.value = true;
});
afterEach(() => {
  for (const off of made.splice(0)) off();
  document.head.innerHTML = ""; document.body.innerHTML = "";
  labMolt.value = false;
  resetMolt();
});

describe("where an update draws its veil", () => {
  it("over a pane that is on screen", () => {
    frame("n1", "notes", { class: "fl-host" });
    expect(paneBox("n1")).toEqual({ x: 0, y: 84, w: 344, h: 560 });
    expect(moltForUpdate("notes", { name: "Notes" })).not.toBeNull();
    expect(molts.value[0].panes.map((p) => p.itemId)).toEqual(["n1"]);
  });
  it.each([
    ["kept alive but not shown (Library is open instead)", { class: "fl-host", attrs: { "data-hidden": "" } }],
    ["under a full page", { class: "fl-host fl-covered" }],
  ])("never over an app that is %s", (_what, wrap) => {
    frame("n1", "notes", wrap);
    expect(paneBox("n1")).toBeNull();
    expect(moltForUpdate("notes", { name: "Notes" })).toBeNull();
    expect(molts.value).toEqual([]);
  });
  it("only over the pane that shows, when another one of the app is put away", () => {
    frame("n1", "notes", { class: "fl-host", attrs: { "data-hidden": "" } });
    frame("n2", "notes", { class: "fl-host" }, { x: 400, y: 84, w: 500, h: 560 });
    moltForUpdate("notes", { name: "Notes" });
    expect(molts.value[0].panes.map((p) => p.itemId)).toEqual(["n2"]);
  });
  it("leaves a pane at once when it is put away while the update runs", () => {
    const host = frame("n1", "notes", { class: "fl-host" });
    moltForUpdate("notes", { name: "Notes" });
    host.setAttribute("data-hidden", "");
    expect(paneBox("n1")).toBeNull();
  });
  // The Island is a pill cut out of a bigger frame, and measures itself unseen at the window's top left, over the sidebar.
  it.each(["probe", "dock", "band"])("never over the Island (%s)", (box) => {
    frame(ISLAND_ITEM_ID, "dev.mini.island", { class: "vi-host", attrs: { "data-box": box } }, { x: 0, y: 0, w: 560, h: 440 });
    expect(moltForUpdate("dev.mini.island", { name: "Island" })).toBeNull();
    const reload = vi.fn();
    moltRelink("dev.mini.island", reload);
    expect(reload).toHaveBeenCalledOnce();
    vi.stubGlobal("requestAnimationFrame", (f: () => void) => { f(); return 0; });
    notePaneVersion(ISLAND_ITEM_ID, "dev.mini.island", "1.0.0");
    notePaneVersion(ISLAND_ITEM_ID, "dev.mini.island", "1.1.0");
    vi.unstubAllGlobals();
    expect(molts.value).toEqual([]);
  });
});
