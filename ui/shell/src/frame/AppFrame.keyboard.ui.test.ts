// @vitest-environment happy-dom
// One app opens another over itself ("Run a recipe on this…"): the keyboard goes to the app in front, never stays in the one put aside.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Fragment, h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp } from "@mini/types";
import { AppFrame } from "./AppFrame";
import { api } from "../api/client";
import * as client from "../api/client";
import type { ShellLayout } from "../state/layout";
import { layout, winW } from "../state/store";
import { must } from "../testSupport";

const appOf = (id: string) => ({ id: `dev.mini.${id}`, version: "1.0.0", enabled: true, manifest: { name: id, entry: { ui: "ui/index.html" }, views: [{ id: "main", slots: ["pane"] }], capabilities: [], actions: [] } }) as unknown as InstalledApp;
const itemOf = (id: string) => ({ id, appId: `dev.mini.${id}`, viewId: "main", slot: "pane" as const });
let root: HTMLElement;
/** Notes and Recipes are both kept; the one named is on screen. */
const show = (front: "notes" | "recipes") => act(async () => {
  layout.value = { mode: 1, items: [itemOf(front)] } as ShellLayout;
  render(h(Fragment, null, h("button", { id: "side" }, "Sidebar"), ...["notes", "recipes"].map((id) => h(AppFrame, { key: id, item: itemOf(id), app: appOf(id) as never, hidden: id !== front }))), root);
});
const frame = (id: string) => must(root.querySelector<HTMLElement>(`iframe[data-item="${id}"]`));
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 80)); });

beforeEach(async () => {
  root = document.createElement("div"); document.body.append(root);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(client, "hostUrl").mockReturnValue("http://localhost");
  vi.spyOn(api, "appToken").mockResolvedValue({ token: "token_0123456789" } as never);
  vi.spyOn(api, "settings").mockResolvedValue({});
  vi.spyOn(api, "started").mockResolvedValue({} as never);
  // Nothing has a size here, so what is on screen is told apart by the layout alone.
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  winW.value = 1600;
  await show("notes");
  for (const f of root.querySelectorAll("iframe")) f.tabIndex = 0;
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("goes with the person to the app that was opened over the one they typed in", async () => {
  frame("notes").focus();
  await show("recipes");
  await settle();
  expect(document.activeElement).toBe(frame("recipes"));
});

it("stays on a control of Mini's own that had it", async () => {
  const side = must(document.getElementById("side"));
  side.focus();
  await show("recipes");
  await settle();
  expect(document.activeElement).toBe(side);
});

it("stays on the control the person went to while the app was opening", async () => {
  frame("notes").focus();
  await show("recipes");
  const side = must(document.getElementById("side"));
  side.focus();
  await settle();
  expect(document.activeElement).toBe(side);
});

// The browser gives the keyboard to the page of a frame, and a page that comes later does not get it by itself.
it("is given again to an app whose page came after its frame had it, and to no other", async () => {
  vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockReturnValue({ postMessage: vi.fn() } as unknown as Window);
  act(() => { render(null, root); });
  await show("notes");
  await settle();
  const calls: string[] = [];
  for (const f of root.querySelectorAll("iframe")) for (const what of ["focus", "blur"] as const) {
    f.tabIndex = 0;
    const real = f[what].bind(f);
    f[what] = (o?: FocusOptions) => { calls.push(`${f.dataset.item} ${what}`); real(o); };
  }
  frame("notes").focus(); calls.length = 0;
  await act(async () => { frame("notes").dispatchEvent(new Event("load")); });
  expect(calls).toEqual(["notes blur", "notes focus"]);
  expect(document.activeElement).toBe(frame("notes"));
  must(document.getElementById("side")).focus(); calls.length = 0;
  await act(async () => { frame("notes").dispatchEvent(new Event("load")); frame("recipes").dispatchEvent(new Event("load")); });
  expect(calls).toEqual([]);
});
