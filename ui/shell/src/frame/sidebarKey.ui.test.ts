// @vitest-environment happy-dom
// One key into the sidebar and back out (frame/sidebarKey.ts): to the selected row, back to where the person was working or into
// what they opened meanwhile, and a hidden sidebar comes up over the page for it.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { focusedId, layout, sidebarSheet } from "../state/store";
import { goToSidebar } from "./sidebarKey";
import { must } from "../testSupport";

const settle = () => new Promise((r) => setTimeout(r, 60));
const byId = (id: string) => must(document.getElementById(id), id);
const at = () => document.activeElement?.id;
const row = (id: string, sel = false) => `<div class="sb-item${sel ? " sel" : ""}"><button class="sb-r" id="${id}"${sel ? ' aria-current="true"' : ""}>${id}</button></div>`;
const LIST = `<button id="ws">Workspace</button><nav class="sb-openapps"><div class="sb-item" data-front=""><button class="sb-r" id="app">Browser</button></div></nav><nav class="sb-scroll">${row("one")}${row("two", true)}</nav>`;

let shell: HTMLElement;
let rects: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  rects = vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  shell = document.createElement("div");
  shell.innerHTML = `<aside class="sidebar">${LIST}</aside><main><section class="pane" id="pane-a"><input id="field"><button id="other">Other</button></section><section class="pane" id="pane-b"></section></main>`;
  document.body.appendChild(shell);
  layout.value = { mode: 2, items: [{ id: "a", appId: "core", viewId: "settings", slot: "pane" }, { id: "b", appId: "core", viewId: "library", slot: "pane" }] };
  focusedId.value = "a";
});
afterEach(async () => { sidebarSheet.value = false; await settle(); shell.remove(); rects.mockRestore(); });

it("goes to the selected row, and back to the field the person was in", async () => {
  byId("field").focus();
  goToSidebar();
  expect(at()).toBe("two");
  goToSidebar();
  expect(at()).toBe("field");
});

it("goes into what was opened from the sidebar meanwhile, not back to the view before", async () => {
  byId("field").focus();
  goToSidebar();
  focusedId.value = "b";
  goToSidebar();
  await settle();
  expect(at()).toBe("pane-b");
});

it("with no selected row it starts on the app in front, then on the first row", () => {
  byId("two").removeAttribute("aria-current");
  goToSidebar();
  expect(at()).toBe("app");
  byId("field").focus();
  must(shell.querySelector(".sb-openapps")).remove();
  goToSidebar();
  expect(at()).toBe("one");
});

it("goes to the view in front when nothing had focus, or what had it is gone", async () => {
  goToSidebar();
  goToSidebar();
  await settle();
  expect(at()).toBe("pane-a");
  byId("other").focus();
  goToSidebar();
  byId("other").remove();
  goToSidebar();
  await settle();
  expect(at()).toBe("pane-a");
});

it("a hidden sidebar, or a rail of icons, comes up over the page and is put away again", async () => {
  const aside = must(shell.querySelector<HTMLElement>(".sidebar"));
  for (const rail of [false, true]) {
    if (rail) { aside.hidden = false; aside.className = "sidebar rail"; } else aside.hidden = true;
    byId("field").focus();
    goToSidebar();
    expect(sidebarSheet.value).toBe(true);
    // It is drawn a frame later.
    aside.id = "docked";
    const sheet = document.createElement("aside");
    sheet.className = "sidebar sheet";
    sheet.setAttribute("aria-modal", "true");
    sheet.innerHTML = `<nav class="sb-scroll">${row("up", true)}</nav>`;
    shell.appendChild(sheet);
    await settle();
    expect(at()).toBe("up");
    goToSidebar();
    expect(sidebarSheet.value).toBe(false);
    sheet.remove();
    await settle();
    expect(at()).toBe("field");
  }
});

it("Escape or a press on the page puts it away too, and focus still goes back", async () => {
  must(shell.querySelector<HTMLElement>(".sidebar")).hidden = true;
  byId("field").focus();
  goToSidebar();
  sidebarSheet.value = false;
  await settle();
  expect(at()).toBe("field");
});

it("waits for the command bar that ran it to close", async () => {
  const bar = document.createElement("div");
  bar.setAttribute("aria-modal", "true");
  bar.innerHTML = '<input id="bar">';
  document.body.appendChild(bar);
  byId("bar").focus();
  goToSidebar();
  await settle();
  expect(at()).toBe("bar");
  bar.remove();
  await settle();
  expect(at()).toBe("two");
});
