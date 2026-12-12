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

  it("does nothing after it is stopped", async () => {
    byId("close-tab").focus();
    stop();
    must(shell.querySelector(".row")).remove();
    await settle();
    expect(document.activeElement).toBe(document.body);
  });
});
