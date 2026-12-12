// @vitest-environment happy-dom
// An app button opens beside the focused pane on Alt- or Shift-click, and its context menu says the same in words
// ("Open beside"), so the one-step split does not need the launcher's arrange bar.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { useAppButton } from "./appButton";
import { politeText, resetAnnouncements } from "../../state/announce";
import { AppSurfaceMenu } from "../AppSurfaceMenu";
import { columns, type ShellLayout, type ViewItem } from "../../state/layout";
import { apps, closeView, focusedId, layout, winW } from "../../state/store";
import type { ShellApp } from "../../api/client";

const app = (id: string) => ({ id, enabled: true, scope: { kind: "user" }, manifest: { name: id.toUpperCase(), capabilities: [], entry: { ui: "ui/index.html" }, views: [{ id: "main", title: id, slots: ["pane"] }] } }) as unknown as ShellApp;
const item = (appId: string): ViewItem => ({ id: `${appId}1`, appId, viewId: "main", slot: "pane" }) as ViewItem;
const ids = () => columns(layout.value).map((c) => c.appId);
let root: HTMLElement;

function Button({ a }: { a: ShellApp }) {
  const b = useAppButton(a);
  return h("span", {}, h("button", { type: "button", ...b.props }, a.manifest.name), b.menu);
}
const mount = (a: ShellApp) => { act(() => render(h(Button, { a }), root)); return root.querySelector("button") as HTMLButtonElement; };
const click = (el: Element, o: MouseEventInit = {}) => act(() => { el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...o })); });

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  winW.value = 1600;
  apps.value = [app("a"), app("b")];
  layout.value = { mode: 1, items: [item("b")] } as ShellLayout; focusedId.value = "b1";
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  for (const i of [...layout.value.items]) closeView(i.id);
  apps.value = []; layout.value = { mode: 1, items: [] }; focusedId.value = null; vi.unstubAllGlobals();
});

it("a plain click opens the app where it always did", () => {
  click(mount(app("a")));
  expect(ids()).toContain("a");
  expect(layout.value.mode).toBe(1);
});

it.each([["altKey"], ["shiftKey"]])("%s-click opens the app beside the focused pane", (mod) => {
  click(mount(app("a")), { [mod]: true });
  expect(layout.value.mode).toBe(2);
  expect(ids()).toEqual(["b", "a"]);
});

it("the context menu offers Open beside, and it does the same", () => {
  const a = app("a");
  const btn = mount(a);
  act(() => { btn.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 })); });
  const row = [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((r) => r.textContent?.includes("Open beside"));
  expect(row).toBeTruthy();
  act(() => { row?.click(); });
  expect(ids()).toEqual(["b", "a"]);
});

it("with nothing open the menu has no Open beside (it would be Open)", () => {
  layout.value = { mode: 1, items: [] } as ShellLayout; focusedId.value = null;
  act(() => render(h(AppSurfaceMenu, { a: app("a"), x: 1, y: 1, onClose: vi.fn() }), root));
  expect(document.body.textContent).not.toContain("Open beside");
});

it("Alt-click on an app that is already open focuses its pane, adds none, and says so", async () => {
  layout.value = { mode: 2, items: [item("a"), item("b")] } as ShellLayout; focusedId.value = "b1";
  resetAnnouncements();
  click(mount(app("a")), { altKey: true });
  await Promise.resolve();
  expect(politeText.value).toContain("already open");
  expect(politeText.value).not.toContain("opened to the right");
  expect(ids()).toEqual(["a", "b"]);
  expect(layout.value.mode).toBe(2);
  expect(focusedId.value).toBe("a1");
});

it("an app already in a pane has no Open beside in its menu", () => {
  layout.value = { mode: 2, items: [item("a"), item("b")] } as ShellLayout; focusedId.value = "b1";
  act(() => render(h(AppSurfaceMenu, { a: app("a"), x: 1, y: 1, onClose: vi.fn() }), root));
  expect(document.body.textContent).not.toContain("Open beside");
});
