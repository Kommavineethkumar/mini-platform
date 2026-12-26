// @vitest-environment happy-dom
// One press does one thing in the launcher: a Return held down, pressed twice in a hurry, or pressed to finish a word in an
// input method never runs an action the person did not press for.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InvokeRequest } from "@mini/types";
import { apps, contexts, paletteOpen, toasts, winW } from "../state/store";
import { labBar } from "../state/labs";
import { usageInfo } from "../state/usage";
import { must } from "../testSupport";
import { Palette } from "./Palette";

const MAIL = "dev.mini.mail", NOTES = "dev.mini.notes";
const none = { type: "object", properties: {} };
const HOST_ACTIONS = [
  { id: "notes.archive.v1", title: "Archive old notes", sideEffect: "local", handler: "worker", appId: NOTES, appName: "Notes", input: none },
  { id: "notes.rename.v1", title: "Rename the notebook", sideEffect: "local", handler: "worker", appId: NOTES, appName: "Notes", input: { type: "object", properties: { name: { type: "string", title: "Name" } }, required: ["name"] } },
  { id: "mail.send.v1", title: "Send the digest", sideEffect: "external", handler: "worker", appId: MAIL, appName: "Mail", input: none },
];
const invokes: InvokeRequest[] = [];
let list: Promise<typeof HOST_ACTIONS>;
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: () => list, coreSettings: async () => ({}), iconUrl: () => "", invoke: async (r: InvokeRequest) => { invokes.push(r); return { status: "ok", invocation: "i", output: {} }; }, usage: async () => ({ enabled: false, apps: [] }), usageRecord: async () => ({}) } };
});
const app = (id: string, name: string) => ({
  id, enabled: true, version: "1", scope: { kind: "personal" },
  manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }], actions: HOST_ACTIONS.filter((a) => a.appId === id).map(({ id: aid, title, sideEffect, handler }) => ({ id: aid, title, sideEffect, handler })) },
});

let root: HTMLElement;
const ran = () => invokes.map((r) => r.action).filter((a) => HOST_ACTIONS.some((x) => x.id === a));
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const field = () => must(root.querySelector<HTMLInputElement>('[role="combobox"]'), "the field");
/** A press as a browser makes it: a Return on a button also presses it, a repeated one too. */
async function press(key: string, o: KeyboardEventInit = {}) {
  const t = (document.activeElement ?? document.body) as HTMLElement;
  await act(async () => {
    const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...o });
    t.dispatchEvent(e);
    if (key === "Enter" && !e.defaultPrevented && t instanceof HTMLButtonElement) t.click();
  });
}
async function find(text: string) {
  const el = field();
  act(() => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); });
  await flush();
  expect(root.querySelector('[role="option"][aria-selected="true"] .a')?.textContent).toBe(text);
}
const mount = async () => { act(() => render(h(Palette, {}), root)); await flush(); };

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear(); invokes.length = 0; toasts.value = []; winW.value = 1400; labBar.value = false; paletteOpen.value = true;
  list = Promise.resolve(HOST_ACTIONS); usageInfo.value = null;
  contexts.value = { active: { workspace: "w1" }, local: [], accounts: [], orgs: [] } as never;
  apps.value = [app(NOTES, "Notes"), app(MAIL, "Mail")] as never;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); paletteOpen.value = false; apps.value = []; contexts.value = null; vi.unstubAllGlobals(); });

describe("a Return held down", () => {
  it("on an action that sends data out only asks: the held press never answers the question", async () => {
    await mount(); await find("Send the digest");
    await press("Enter");
    expect(root.querySelector(".pal-confirm")).not.toBeNull();
    for (let i = 0; i < 5; i++) await press("Enter", { repeat: true });
    expect(ran()).toEqual([]);
    expect(root.querySelector(".pal-confirm")).not.toBeNull();
    await press("Enter"); // let go, and pressed again
    expect(ran()).toEqual(["mail.send.v1"]);
  });
  it("still breaks lines in a box of several lines", async () => {
    await mount(); await find("Archive old notes");
    const box = document.createElement("textarea");
    must(root.querySelector(".pal-detail"), "the detail").append(box); box.focus();
    const e = new KeyboardEvent("keydown", { key: "Enter", repeat: true, bubbles: true, cancelable: true });
    box.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(false);
  });
});

describe("⌘K held a moment too long as the launcher opens", () => {
  it("does not open the row's actions too", async () => {
    await mount();
    await press("k", { ctrlKey: true, repeat: true });
    expect(root.querySelector(".lp-actions")).toBeNull();
    await press("k", { ctrlKey: true });
    expect(root.querySelector(".lp-actions")).not.toBeNull();
  });
});

describe("Return pressed twice before Mini has read the actions", () => {
  it("runs the action once", async () => {
    let arrive = (_: typeof HOST_ACTIONS) => {};
    list = new Promise((r) => { arrive = r; });
    await mount(); await find("Archive old notes");
    await press("Enter"); await press("Enter");
    expect(ran()).toEqual([]);
    await act(async () => { arrive(HOST_ACTIONS); }); await flush();
    expect(ran()).toEqual(["notes.archive.v1"]);
  });
});

describe("a Return that ends a word in an input method", () => {
  it("in a field of an action's form does not run it", async () => {
    await mount(); await find("Rename the notebook");
    const name = must(root.querySelector<HTMLInputElement>("#pf_name"), "the form's field");
    name.focus();
    act(() => { name.value = "日記"; name.dispatchEvent(new Event("input", { bubbles: true })); });
    await press("Enter", { isComposing: true });
    await press("Enter", { keyCode: 229 } as KeyboardEventInit); // how WebKit ends a word
    expect(ran()).toEqual([]);
    await press("Enter");
    expect(ran()).toEqual(["notes.rename.v1"]);
  });
});

describe("a field of an action's form that is left empty", () => {
  it("is said to be needed, and says what is wrong with it", async () => {
    await mount(); await find("Rename the notebook");
    const name = must(root.querySelector<HTMLInputElement>("#pf_name"), "the form's field");
    expect(name.getAttribute("aria-required")).toBe("true");
    expect(name.getAttribute("aria-describedby")).toBeNull();
    name.focus();
    await press("Enter");
    const why = document.getElementById(name.getAttribute("aria-describedby") ?? "");
    expect(why?.getAttribute("role")).toBe("alert");
    expect(why?.textContent).not.toBe("");
    expect(ran()).toEqual([]);
  });
});

describe("a word being written in an input method", () => {
  it("keeps every key: Tab, Page Down and Enter choose the word, not a row", async () => {
    await mount(); await find("Rename the notebook");
    const on = () => root.querySelector('[role="option"][aria-selected="true"] .a')?.textContent;
    for (const key of ["Tab", "PageDown", "ArrowDown", "Enter"]) {
      await press(key, { isComposing: true });
      expect([key, on(), document.activeElement === field()]).toEqual([key, "Rename the notebook", true]);
    }
    expect(ran()).toEqual([]);
  });
});

describe("a question that is up when another workspace comes to the front", () => {
  it("goes: the yes was for the workspace it was asked in", async () => {
    await mount(); await find("Send the digest");
    await press("Enter");
    expect(root.querySelector(".pal-confirm")).not.toBeNull();
    await act(async () => { contexts.value = { active: { workspace: "w2" }, local: [], accounts: [], orgs: [] } as never; });
    await flush();
    expect(root.querySelector(".pal-confirm")).toBeNull();
    expect(ran()).toEqual([]);
    expect(document.activeElement).toBe(field());
  });
});

describe("a row the person moved to", () => {
  it("stays selected when the list is put in another order under it", async () => {
    await mount();
    const on = () => root.querySelector('[role="option"][aria-selected="true"] .a')?.textContent, all = () => [...root.querySelectorAll('[role="option"] .a')].map((e) => e.textContent);
    for (let i = 0; i < 12 && on() !== "Rename the notebook"; i++) await press("ArrowDown");
    expect(on()).toBe("Rename the notebook");
    const before = all();
    // How often each was used is read a moment after the launcher opens.
    await act(async () => { usageInfo.value = { enabled: true, apps: [{ app: MAIL, opens: 7, actions: [{ action: "mail.send.v1", count: 9 }] }] } as never; });
    await flush();
    expect(all()).not.toEqual(before);
    expect(on()).toBe("Rename the notebook");
  });
});
