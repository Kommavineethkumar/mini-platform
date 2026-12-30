// @vitest-environment happy-dom
// The focus keeper: when the control that had focus goes away, focus does not stay on the page itself.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { installFocusKeeper } from "./focusKeeper";
import { holdFocus, releaseFocus } from "./focusReturn";
import { must } from "../testSupport";

let stop: () => void;
let shell: HTMLElement;
const settle = () => new Promise((r) => setTimeout(r, 60));
const el = (html: string): HTMLElement => { const d = document.createElement("div"); d.innerHTML = html; return d.firstElementChild as HTMLElement; };

beforeEach(() => {
  shell = el(`<div class="shell">
    <aside class="sidebar"><button id="ws">Workspace</button><button id="search">Search</button><div class="row"><button id="close-tab">Close tab</button></div></aside>
    <header class="topband"><button id="hide">Hide sidebar</button></header>
    <main><section class="pane" id="pane-a"><button id="opts">View options</button></section></main>
  </div>`);
  document.body.appendChild(shell);
  stop = installFocusKeeper(shell);
});
afterEach(() => { stop(); shell.remove(); document.querySelectorAll("[data-test-layer]").forEach((n) => { n.remove(); }); });
const byId = (id: string) => must(document.getElementById(id));

describe("focus keeper", () => {
  it("keeps focus in the sidebar when the sidebar control that had it is removed", async () => {
    byId("close-tab").focus();
    must(shell.querySelector(".row")).remove();
    await settle();
    expect(document.activeElement).toBe(byId("ws"));
  });

  it("goes to the pane in front when the control was elsewhere and is removed", async () => {
    byId("hide").focus();
    byId("hide").remove();
    await settle();
    expect(document.activeElement).toBe(byId("pane-a"));
  });

  it("shows a pane's ring to someone using the keyboard, and not after a click", async () => {
    const lose = async (e: Event) => { shell.querySelector(".topband")?.replaceChildren(el('<button id="gone">Gone</button>')); byId("gone").focus(); document.dispatchEvent(e); byId("gone").remove(); await settle(); };
    await lose(new Event("pointerdown"));
    expect(document.activeElement).toBe(byId("pane-a"));
    expect(byId("pane-a").hasAttribute("data-quiet-focus")).toBe(true);
    byId("ws").focus();
    expect(byId("pane-a").hasAttribute("data-quiet-focus")).toBe(false);
    await lose(new KeyboardEvent("keydown", { key: "w", metaKey: true }));
    expect(document.activeElement).toBe(byId("pane-a"));
    expect(byId("pane-a").hasAttribute("data-quiet-focus")).toBe(false);
  });

  it("a pane is focusable only while it holds focus", async () => {
    expect(byId("pane-a").hasAttribute("tabindex")).toBe(false);
    byId("hide").focus();
    byId("hide").remove();
    await settle();
    expect(document.activeElement).toBe(byId("pane-a"));
    expect(byId("pane-a").getAttribute("tabindex")).toBe("-1");
    byId("search").focus();
    expect(byId("pane-a").hasAttribute("tabindex")).toBe(false);
  });

  it("goes to the top bar when no view is left", async () => {
    byId("opts").focus();
    byId("pane-a").remove();
    await settle();
    expect(document.activeElement).toBe(byId("hide"));
  });

  it("goes to the home page's question when the last view was closed from the keyboard, and not after a press", async () => {
    const home = el('<div class="home"><textarea class="home-ask-input"></textarea><button class="home-app">Notes</button></div>');
    for (const [e, to] of [[new KeyboardEvent("keydown", { key: "w", ctrlKey: true }), ".home-ask-input"], [new Event("pointerdown"), "#hide"]] as const) {
      const pane = byId("pane-a"), at = pane.parentElement;
      byId("opts").focus();
      document.dispatchEvent(e);
      pane.replaceWith(home);
      await settle();
      expect(document.activeElement).toBe(document.querySelector(to));
      home.remove(); at?.append(pane);
    }
  });

  it("goes to the view in front when the whole sidebar goes away", async () => {
    byId("search").focus();
    must(shell.querySelector(".sidebar")).remove();
    await settle();
    expect(document.activeElement).toBe(byId("pane-a"));
  });

  it("leaves focus on the page when the person put it there: the control is still showing", async () => {
    byId("search").focus();
    byId("search").blur();
    must(shell.querySelector(".row")).remove();
    await settle();
    expect(document.activeElement).toBe(document.body);
  });

  it("leaves focus alone while a layer that manages its own focus is open", async () => {
    const layer = el('<div role="dialog" aria-modal="true" data-test-layer></div>');
    document.body.appendChild(layer);
    byId("close-tab").focus();
    must(shell.querySelector(".row")).remove();
    await settle();
    expect(document.activeElement).toBe(document.body);
  });

  it("holds the place the person was working while the shell is covered, and gives it back", () => {
    byId("search").focus();
    // The cover was asked for from a menu: focus is in the menu by the time the shell goes inert.
    const menu = el('<div class="mini-menu" data-test-layer><button id="item">Themes</button></div>');
    document.body.appendChild(menu);
    byId("item").focus();
    holdFocus();
    menu.remove();
    must(shell.querySelector(".sidebar")).setAttribute("inert", "");
    expect(releaseFocus()).toBe(false);
    holdFocus();
    must(shell.querySelector(".sidebar")).removeAttribute("inert");
    expect(releaseFocus()).toBe(true);
    expect(document.activeElement).toBe(byId("search"));
    expect(releaseFocus()).toBe(false);
  });

  it("holds nothing when the place is gone", () => {
    byId("close-tab").focus();
    must(shell.querySelector(".row")).remove();
    holdFocus();
    expect(releaseFocus()).toBe(false);
  });

  describe("in a sidebar list", () => {
    const item = (id: string) => `<div class="sb-item" data-entry="b/${id}"><button class="sb-r" id="r-${id}">${id}</button><button class="sb-x" id="x-${id}">Close</button></div>`;
    const list = () => must(shell.querySelector(".sb-scroll"));
    const entry = (id: string) => must(list().querySelector(`[data-entry="b/${id}"]`));
    beforeEach(() => {
      must(shell.querySelector(".sidebar")).insertAdjacentHTML("beforeend",
        `<nav class="sb-openapps"><div class="sb-item"><button class="sb-r" id="app">Browser</button></div></nav>
         <nav class="sb-scroll"><div class="sb-sechead">Words only</div>${["one", "two", "three"].map(item).join("")}</nav>`);
    });

    it("goes to the row that took the closed one's place, whether its Close or the row itself had focus", async () => {
      byId("x-one").focus();
      entry("one").remove();
      await settle();
      expect(document.activeElement).toBe(byId("r-two"));
      entry("two").remove();
      await settle();
      expect(document.activeElement).toBe(byId("r-three"));
    });

    it("goes to the row before when the last one is closed, and up to the open apps when none is left", async () => {
      byId("r-three").focus();
      entry("three").remove();
      await settle();
      expect(document.activeElement).toBe(byId("r-two"));
      entry("one").remove();
      entry("two").remove();
      await settle();
      expect(document.activeElement).toBe(byId("app"));
    });

    it("stays on the row when opening it draws it again somewhere else", async () => {
      byId("r-three").focus();
      entry("three").remove();
      list().insertAdjacentHTML("afterbegin", item("three"));
      await settle();
      expect(document.activeElement).toBe(byId("r-three"));
      expect(list().querySelector(".sb-item")?.contains(document.activeElement)).toBe(true);
    });

    it("skips neighbours that went away with it", async () => {
      byId("r-one").focus();
      entry("one").remove();
      entry("two").remove();
      await settle();
      expect(document.activeElement).toBe(byId("r-three"));
    });

    it("closing a row from its menu keeps the place too", async () => {
      byId("r-two").focus();
      const menu = el('<div class="mini-menu" data-test-layer><button id="menu-close">Close</button></div>');
      document.body.appendChild(menu);
      byId("menu-close").focus();
      menu.remove();
      entry("two").remove();
      await settle();
      expect(document.activeElement).toBe(byId("r-three"));
    });
  });

  // Chrome gives a press in an app that came into sight a moment ago to the frame itself, in this page.
  it("keeps the keyboard in an app that is pressed the moment it comes into sight", () => {
    const frame = el('<iframe data-item="a" tabindex="0"></iframe>');
    byId("pane-a").append(frame);
    const press = () => { const e = new MouseEvent("mousedown", { bubbles: true, cancelable: true }); frame.dispatchEvent(e); return e.defaultPrevented; };
    frame.focus();
    expect(press()).toBe(true);
    expect(document.activeElement).toBe(frame);
    byId("search").focus();
    expect(press()).toBe(true);
    expect(document.activeElement).toBe(frame);
    expect(byId("search").dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }))).toBe(true);
  });

  it("does nothing after it is stopped", async () => {
    byId("close-tab").focus();
    stop();
    must(shell.querySelector(".row")).remove();
    await settle();
    expect(document.activeElement).toBe(document.body);
  });
});
