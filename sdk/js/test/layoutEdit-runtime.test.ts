// @vitest-environment happy-dom
// The layout editor's in-app runtime: the overrides stylesheet, ⌘⇧E, region discovery, edit mode and its clean exit.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isRegionId, regionSelector } from "@mini/types/layoutEdit";
import type { LayoutEditFromApp, LayoutEditToApp, Rect, RegionInfo } from "@mini/types/layoutEdit";
import { connectLayoutEdit, createLayoutEditRuntime, discoverRegions, layoutEditKey } from "../src/layoutEdit";
import type { LayoutEditRuntime } from "../src/layoutEdit";
import { readyMini, tick } from "./harness";

/** happy-dom has no layout: every element gets its own box (its `data-box="x,y,w,h"`, else one from its document position). */
const measure = (el: Element): Rect => {
  const b = el.getAttribute("data-box");
  if (b) { const [x, y, w, h] = b.split(",").map(Number); return { x: x!, y: y!, w: w!, h: h! }; }
  const i = Array.from(el.ownerDocument.querySelectorAll("*")).indexOf(el);
  return { x: i, y: i * 3, w: 300 - i, h: 40 };
};

const FIXTURE = `
<style>
  #app { display: block; }
  .row { display: flex; gap: 8px; padding: 6px 10px; }
  .card { padding: 12px; margin: 4px; font-weight: 700; }
</style>
<div id="app">
  <header data-mini-region="header" data-mini-region-label="Top bar"><h1>Title</h1><span>inline only</span></header>
  <main>
    <div class="row" data-box="0,94,300,52"><div class="card" data-box="0,100,90,40">One</div><div class="card" data-box="100,100,90,40">Two</div><div class="card" data-box="200,100,90,40">Three</div></div>
    <section><p>Para <b>bold</b> text</p><img alt="" src="data:,"><ul><li>a</li><li>b</li></ul></section>
    <div data-mini-region="off"><div class="secret"><p>terminal</p></div></div>
    <form><input value="typed"><button type="submit">Go</button></form>
  </main>
</div>`;

let sent: LayoutEditFromApp[];
let rt: LayoutEditRuntime;
const make = (extra: Partial<Parameters<typeof createLayoutEditRuntime>[0]> = {}) =>
  (rt = createLayoutEditRuntime({ doc: document, send: (m) => sent.push(m), owner: "dev.test", mac: false, measure, ...extra }));
const h = (m: LayoutEditToApp) => rt.handle(m);
const last = <T extends LayoutEditFromApp["type"]>(type: T) => [...sent].reverse().find((m) => m.type === type) as Extract<LayoutEditFromApp, { type: T }> | undefined;
const host = () => document.querySelector("mini-layout-edit") as HTMLElement | null;
const shadow = () => host()!.shadowRoot!;
const styleCss = () => document.getElementById("mini-layout-edit")?.textContent ?? null;
const key = (init: KeyboardEventInit, target: EventTarget = document.body) => {
  const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(e);
  return e;
};
const pointer = (type: string, target: Element, init: PointerEventInit = {}) =>
  target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, button: 0, ...init }));
const enter = (mode: "ghost" | "skeleton" = "ghost", scope: any = { kind: "all" }, overrides = {}) => h({ type: "layoutEdit.enter", mode, scope, overrides });
const regionIdOf = (el: Element) => discoverRegions(document, { measure }).byEl.get(el)!.id;

beforeEach(() => {
  document.head.innerHTML = "";
  document.body.innerHTML = FIXTURE;
  sent = [];
});
afterEach(() => { rt?.destroy(); });

describe("normal mode", () => {
  it("keeps one stylesheet of the overrides and removes it when they are empty", () => {
    make();
    h({ type: "layoutEdit.apply", overrides: { header: { padding: { t: 4 } } } });
    expect(styleCss()).toContain(`html [data-mini-region="header"]{padding-top:4px!important}`);
    expect(document.head.querySelectorAll("#mini-layout-edit")).toHaveLength(1);
    h({ type: "layoutEdit.apply", overrides: { header: { padding: { t: 4 } } } });
    h({ type: "layoutEdit.apply", overrides: { header: { padding: { t: 8 } } } });
    expect(document.querySelectorAll("#mini-layout-edit")).toHaveLength(1);
    expect(styleCss()).toContain("padding-top:8px");
    h({ type: "layoutEdit.apply", overrides: {} });
    expect(document.getElementById("mini-layout-edit")).toBeNull();
  });

  it("drops what the model rejects", () => {
    make();
    h({ type: "layoutEdit.apply", overrides: { "a{}": { padding: { t: 4 } }, header: { padding: { t: 9999 } } } as never });
    expect(styleCss()).toBe(`html [data-mini-region="header"]{padding-top:200px!important}`);
  });

  it("waits for <head> when the document has none yet", () => {
    make();
    const head = document.head;
    head.remove();
    h({ type: "layoutEdit.apply", overrides: { header: { radius: 6 } } });
    expect(document.getElementById("mini-layout-edit")).toBeNull();
    document.documentElement.insertBefore(head, document.body);
    document.dispatchEvent(new Event("DOMContentLoaded"));
    expect(styleCss()).toContain("border-radius:6px");
  });

  it("forwards Mod+Shift+E (Ctrl off macOS, ⌘ on it), not while composing or already handled", () => {
    make();
    const e = key({ key: "E", code: "KeyE", ctrlKey: true, shiftKey: true });
    expect(sent).toEqual([{ type: "layoutEdit.key", combo: "Mod+Shift+E" }]);
    expect(e.defaultPrevented).toBe(true);
    key({ key: "E", code: "KeyE", metaKey: true, shiftKey: true });
    key({ key: "E", code: "KeyE", ctrlKey: true, shiftKey: true, isComposing: true });
    const handled = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "E", ctrlKey: true, shiftKey: true });
    handled.preventDefault();
    document.body.dispatchEvent(handled);
    key({ key: "z", ctrlKey: true }); // only while editing
    expect(sent).toHaveLength(1);
    expect(layoutEditKey(new KeyboardEvent("keydown", { key: "E", metaKey: true, shiftKey: true }), true, false)).toBe("Mod+Shift+E");
    expect(layoutEditKey(new KeyboardEvent("keydown", { key: "E", ctrlKey: true, shiftKey: true }), true, false)).toBeNull();
  });
});

describe("Mod+Shift+L (the shell's Look panel)", () => {
  const L = (init: KeyboardEventInit = {}, target?: EventTarget) => key({ key: "L", code: "KeyL", ctrlKey: true, shiftKey: true, ...init }, target);
  it("forwards Ctrl+Shift+L off macOS and ⌘⇧L on it, and swallows the key", () => {
    make();
    const e = L();
    expect(sent).toEqual([{ type: "layoutEdit.key", combo: "Mod+Shift+L" }]);
    expect(e.defaultPrevented).toBe(true);
    rt.destroy();
    sent = [];
    make({ mac: true });
    L({ ctrlKey: false, metaKey: true });
    L(); // Ctrl is not Mod on a Mac
    expect(sent).toEqual([{ type: "layoutEdit.key", combo: "Mod+Shift+L" }]);
  });

  it("finds the key by letter or by physical key, in either case", () => {
    const ev = (init: KeyboardEventInit) => new KeyboardEvent("keydown", init);
    expect(layoutEditKey(ev({ key: "l", ctrlKey: true, shiftKey: true }), false, false)).toBe("Mod+Shift+L");
    expect(layoutEditKey(ev({ key: "¬", code: "KeyL", ctrlKey: true, shiftKey: true }), false, false)).toBe("Mod+Shift+L");
    expect(layoutEditKey(ev({ key: "L", metaKey: true, shiftKey: true }), true, false)).toBe("Mod+Shift+L");
  });

  it("ignores other modifiers: no Shift, Alt, both Mod keys, none, or another letter", () => {
    make();
    L({ shiftKey: false });
    L({ altKey: true });
    L({ metaKey: true }); // Ctrl+Meta
    L({ ctrlKey: false, shiftKey: true }); // Shift+L alone, typing
    L({ ctrlKey: false, metaKey: true }); // ⌘⇧L off macOS
    L({ key: "K", code: "KeyK" });
    L({ key: "l", code: "KeyL", ctrlKey: true, shiftKey: false });
    expect(sent).toEqual([]);
    expect(layoutEditKey(new KeyboardEvent("keydown", { key: "L", ctrlKey: true, shiftKey: true, altKey: true }), false, false)).toBeNull();
  });

  it("behaves like Mod+Shift+E in fields and text: forwarded, but not while composing, already handled, held, or in edit mode", () => {
    make();
    const input = document.querySelector("input")!;
    L({}, input);
    expect(sent).toHaveLength(1); // a field does not keep it: the shell owns the key
    const ce = document.createElement("div"); ce.contentEditable = "true"; document.body.append(ce);
    L({}, ce);
    expect(sent).toHaveLength(2);
    L({ isComposing: true });
    L({ repeat: true }); // a held key is one press: the panel must not flicker
    const handled = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "L", code: "KeyL", ctrlKey: true, shiftKey: true });
    handled.preventDefault();
    document.body.dispatchEvent(handled);
    expect(sent).toHaveLength(2);
    const held = L({ repeat: true });
    expect(held.defaultPrevented).toBe(true); // still swallowed, so the page never sees a stream of them
    enter();
    sent = [];
    L();
    expect(sent.filter((m) => m.type === "layoutEdit.key")).toEqual([]); // the panel cannot open while the editor runs
    expect(layoutEditKey(new KeyboardEvent("keydown", { key: "L", ctrlKey: true, shiftKey: true }), false, true)).toBeNull();
  });

  it("is not sent from a website's page build (trustedOnly leaves the key to the page)", () => {
    make({ trustedOnly: true });
    const e = L();
    expect(sent).toEqual([]);
    expect(e.defaultPrevented).toBe(false);
  });
});

describe("region discovery", () => {
  it("finds named regions with their labels, skips `off` subtrees and inline runs", () => {
    const d = discoverRegions(document, { measure });
    const header = d.byId.get("header")!;
    expect(header.label).toBe("Top bar");
    expect(header.auto).toBe(false);
    expect(d.regions.some((r) => r.el.closest("[data-mini-region=off]"))).toBe(false);
    expect(d.regions.some((r) => r.el.localName === "span" || r.el.localName === "b")).toBe(false);
    expect(d.regions.some((r) => r.el.localName === "li")).toBe(true);
    expect(d.regions.some((r) => r.el.localName === "img")).toBe(true);
  });

  it("gives every auto region a unique, valid id that resolves to exactly its element", () => {
    const d = discoverRegions(document, { measure });
    const autos = d.regions.filter((r) => r.auto);
    expect(autos.length).toBeGreaterThan(8);
    expect(new Set(autos.map((r) => r.id)).size).toBe(autos.length);
    for (const r of autos) {
      expect(isRegionId(r.id)).toBe(true);
      const hits = document.querySelectorAll(regionSelector(r.id));
      expect(hits).toHaveLength(1);
      expect(hits[0]).toBe(r.el);
    }
    // anchored on the nearest unique id
    expect(d.byEl.get(document.querySelector(".row .card:nth-child(2)")!)!.id).toBe("auto:#app>main>div:nth-of-type(1)>div:nth-of-type(2)");
    // ids do not change between two discoveries of the same DOM
    expect(discoverRegions(document, { measure }).regions.map((r) => r.id)).toEqual(d.regions.map((r) => r.id));
  });

  it("does not anchor on a duplicated id", () => {
    document.body.innerHTML = `<div id="x"><p>a</p></div><div id="x"><p>b</p></div>`;
    const d = discoverRegions(document, { measure });
    for (const r of d.regions) expect(document.querySelectorAll(regionSelector(r.id))).toHaveLength(1);
    expect(d.regions.every((r) => !r.id.includes("#x"))).toBe(true);
  });

  it("stays bounded on a big page (the real-browser timing is checked in Chrome)", () => {
    document.body.innerHTML = `<div id="big">${"<div><p>row</p><span>x</span></div>".repeat(400)}</div>`;
    const d = discoverRegions(document, { measure: () => ({ x: 0, y: 0, w: 100, h: 20 }), maxElements: 600, maxAuto: 150 });
    expect(d.truncated).toBe(true);
    expect(d.regions.length).toBeLessThanOrEqual(150);
  });
});

describe("edit mode", () => {
  it("enters, freezes the page, and leaves the DOM exactly as it was", () => {
    make();
    h({ type: "layoutEdit.apply", overrides: { header: { padding: { t: 3 } } } });
    const input = document.querySelector("input")!;
    input.focus();
    const before = document.documentElement.outerHTML;
    const clicks = vi.fn();
    document.body.addEventListener("click", clicks);
    document.addEventListener("keydown", clicks);

    enter("skeleton", { kind: "all" }, { header: { padding: { t: 12 } } });
    expect(rt.editing).toBe(true);
    expect(document.documentElement.getAttribute("data-mini-le")).toBe("skeleton");
    expect(host()).not.toBeNull();
    expect(styleCss()).toContain("padding-top:12px");
    expect(document.querySelector("p")!.hasAttribute("data-mini-le-t")).toBe(true);
    expect(document.querySelector("img")!.hasAttribute("data-mini-le-m")).toBe(true);
    expect(document.querySelector(".secret p")!.hasAttribute("data-mini-le-t")).toBe(false);
    expect(document.activeElement).not.toBe(input);

    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    document.querySelector("button")!.dispatchEvent(click);
    key({ key: "a" });
    expect(clicks).not.toHaveBeenCalled();
    expect(click.defaultPrevented).toBe(true);

    h({ type: "layoutEdit.mode", mode: "ghost" });
    expect(document.documentElement.getAttribute("data-mini-le")).toBe("ghost");
    pointer("pointerdown", document.querySelector(".card")!);
    h({ type: "layoutEdit.exit" });

    expect(rt.editing).toBe(false);
    expect(document.documentElement.outerHTML).toBe(before);
    expect(document.activeElement).toBe(input);
    document.querySelector("button")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(clicks).toHaveBeenCalledTimes(1);
  });

  it("reports regions, selects on click (Shift adds) and describes the selection", () => {
    make();
    enter();
    expect(last("layoutEdit.regions")!.count).toBeGreaterThan(8);
    const card = document.querySelectorAll(".card")[1]!;
    pointer("pointerdown", card.firstChild!.parentElement!);
    const info = last("layoutEdit.selected")!.region as RegionInfo;
    expect(info.id).toBe(regionIdOf(card));
    expect(info).toMatchObject({ owner: "dev.test", auto: true, padding: { t: 12, r: 12, b: 12, l: 12 }, margin: { t: 4, r: 4, b: 4, l: 4 }, bold: true, reorderable: true, gapable: false, hideable: true });
    expect(info.path[info.path.length - 1]).toBe(info.label);
    expect(shadow().querySelector(".sel")).not.toBeNull();
    expect(shadow().querySelectorAll(".pad").length).toBe(4);
    expect(shadow().querySelector(".tag .grab")).not.toBeNull();

    const row = card.parentElement!;
    pointer("pointerdown", document.querySelector(".card")!, { shiftKey: true });
    expect(shadow().querySelectorAll(".sel").length).toBe(2);
    h({ type: "layoutEdit.select", id: regionIdOf(row) });
    const rowInfo = last("layoutEdit.selected")!.region!;
    expect(rowInfo.gap).toBe(8);
    expect(rowInfo.reorderable).toBe(false);
    expect(rowInfo.gapable).toBe(true);
    expect(shadow().querySelectorAll(".gap").length).toBe(2);
    expect(shadow().querySelector(".tag .grab")).toBeNull();
    h({ type: "layoutEdit.select" });
    expect(last("layoutEdit.selected")!.region).toBeNull();
  });

  it("only edits regions inside the frame's scope", () => {
    document.querySelector("header")!.setAttribute("data-box", "0,0,400,40");
    document.querySelector("main")!.setAttribute("data-box", "0,50,400,400");
    make();
    enter("ghost", { kind: "rect", rect: { x: 0, y: 0, w: 400, h: 45 } });
    const count = last("layoutEdit.regions")!.count;
    h({ type: "layoutEdit.select", id: regionIdOf(document.querySelector("main")!) });
    expect(last("layoutEdit.selected")!.region).toBeNull();
    h({ type: "layoutEdit.select", id: "header" });
    expect(last("layoutEdit.selected")!.region!.id).toBe("header");
    // A press outside the area is inert: it does not select the touching parent of what is under it.
    pointer("pointerdown", document.querySelector("main")!, { clientX: 100, clientY: 200 });
    expect(last("layoutEdit.selected")!.region).toBeNull();
    pointer("pointerdown", document.querySelector("header")!, { clientX: 100, clientY: 20 });
    expect(last("layoutEdit.selected")!.region!.id).toBe("header");
    h({ type: "layoutEdit.scope", scope: { kind: "none" } });
    expect(last("layoutEdit.regions")!.count).toBe(0);
    expect(last("layoutEdit.selected")!.region).toBeNull();
    expect(document.querySelector("[data-mini-le-t]")).toBeNull();
    h({ type: "layoutEdit.scope", scope: { kind: "all" } });
    expect(last("layoutEdit.regions")!.count).toBeGreaterThan(count);
  });

  it("applies the inspector's patches and the shell's overrides to the draft", () => {
    make();
    enter();
    h({ type: "layoutEdit.select", id: "header" });
    sent = [];
    h({ type: "layoutEdit.patch", id: "header", patch: { padding: { l: 20 }, radius: 6 } });
    expect(styleCss()).toContain("padding-left:20px!important");
    expect(styleCss()).toContain("border-radius:6px!important");
    expect(sent.map((m) => m.type)).toEqual(["layoutEdit.selected"]);
    h({ type: "layoutEdit.overrides", overrides: { header: { bold: true } } });
    expect(styleCss()).not.toContain("padding-left");
    expect(styleCss()).toContain("font-weight:700");
    h({ type: "layoutEdit.exit" });
    expect(document.getElementById("mini-layout-edit")).toBeNull(); // back to the applied (empty) overrides
  });

  it("drags padding live and reports one change with the absolute value", () => {
    make();
    enter();
    const card = document.querySelector(".card")!;
    const id = regionIdOf(card);
    h({ type: "layoutEdit.select", id });
    const top = shadow().querySelector(".pad.t")!;
    expect(top.textContent).toBe("12");
    sent = [];
    pointer("pointerdown", top, { clientX: 10, clientY: 10 });
    pointer("pointermove", document.body, { clientX: 10, clientY: 18, buttons: 1 });
    expect(styleCss()).toContain("padding-top:20px!important");
    pointer("pointermove", document.body, { clientX: 10, clientY: 22, buttons: 1 });
    expect(sent.filter((m) => m.type === "layoutEdit.change")).toHaveLength(0);
    pointer("pointerup", document.body, { clientX: 10, clientY: 22 });
    expect(sent.filter((m) => m.type === "layoutEdit.change")).toEqual([{ type: "layoutEdit.change", id, patch: { padding: { t: 24 } } }]);
  });

  it("reorders only among flex/grid siblings, reporting an order for each", async () => {
    make();
    enter();
    const cards = Array.from(document.querySelectorAll(".card"));
    const ids = cards.map(regionIdOf);
    h({ type: "layoutEdit.select", id: ids[0]! });
    const grab = shadow().querySelector(".tag .grab")!;
    sent = [];
    pointer("pointerdown", grab, { clientX: 45, clientY: 100 });
    pointer("pointermove", document.body, { clientX: 260, clientY: 100, buttons: 1 });
    await new Promise((r) => requestAnimationFrame(r));
    expect(shadow().querySelector(".ins.x")).not.toBeNull();
    pointer("pointerup", document.body, { clientX: 260, clientY: 100 });
    expect(sent.filter((m) => m.type === "layoutEdit.change")).toEqual([]);
    const batches = sent.filter((m): m is Extract<LayoutEditFromApp, { type: "layoutEdit.changes" }> => m.type === "layoutEdit.changes");
    expect(batches).toHaveLength(1); // one undo step
    expect(batches[0]!.changes.map((c) => [c.id, c.patch.order])).toEqual([[ids[1], 0], [ids[2], 1], [ids[0], 2]]);
    expect(styleCss()).toContain("order:2!important");

    // a block-flow parent: no grip, no order
    h({ type: "layoutEdit.select", id: regionIdOf(document.querySelector("section")!) });
    expect(last("layoutEdit.selected")!.region!.reorderable).toBe(false);
    expect(shadow().querySelector(".tag .grab")).toBeNull();
  });

  it("hides with a restorable placeholder, never the app's root", () => {
    make();
    enter();
    const appId = regionIdOf(document.getElementById("app")!);
    h({ type: "layoutEdit.select", id: appId });
    expect(shadow().querySelector(".tag .hide")).toBeNull();
    expect(last("layoutEdit.selected")!.region!.hideable).toBe(false);
    // not even when the shell asks (a forwarded Delete)
    h({ type: "layoutEdit.patch", id: appId, patch: { hidden: true } });
    expect(styleCss() ?? "").not.toContain("26px");
    // a click on the tag's label is a click on the editor, not on the page: the selection stays
    pointer("pointerdown", shadow().querySelector(".tag .nm")!);
    expect(last("layoutEdit.selected")!.region!.id).toBe(appId);
    const sec = document.querySelector("section")!;
    const id = regionIdOf(sec);
    h({ type: "layoutEdit.select", id });
    pointer("pointerdown", shadow().querySelector(".tag .hide")!);
    expect(last("layoutEdit.change")).toEqual({ type: "layoutEdit.change", id, patch: { hidden: true } });
    expect(styleCss()).toContain("height:26px!important");
    expect(styleCss()).not.toContain("display:none");
    const show = shadow().querySelector(".restore button") as HTMLElement;
    expect(show).not.toBeNull();
    pointer("pointerdown", show);
    expect(last("layoutEdit.change")).toEqual({ type: "layoutEdit.change", id, patch: { hidden: null } });
    expect(styleCss() ?? "").not.toContain("26px");
  });

  it("forwards the shell's keys while editing; Esc first walks up the selection", () => {
    make();
    enter();
    const li = document.querySelector("li")!;
    h({ type: "layoutEdit.select", id: regionIdOf(li) });
    sent = [];
    const esc = key({ key: "Escape" });
    expect(esc.defaultPrevented).toBe(true);
    expect(last("layoutEdit.selected")!.region!.id).toBe(regionIdOf(li.parentElement!));
    expect(last("layoutEdit.key")).toBeUndefined();
    h({ type: "layoutEdit.select" });
    key({ key: "Escape" });
    key({ key: "z", code: "KeyZ", ctrlKey: true });
    key({ key: "Z", code: "KeyZ", ctrlKey: true, shiftKey: true });
    key({ key: "Delete" });
    key({ key: "Backspace" });
    key({ key: "Enter" });
    key({ key: "E", code: "KeyE", ctrlKey: true, shiftKey: true });
    const typed = key({ key: "x" });
    expect(typed.defaultPrevented).toBe(true);
    expect(sent.filter((m) => m.type === "layoutEdit.key").map((m) => (m as any).combo)).toEqual(["Escape", "Mod+Z", "Mod+Shift+Z", "Delete", "Delete", "Enter", "Mod+Shift+E"]);
  });

  it("re-discovers after the app changes its DOM", async () => {
    make();
    enter();
    const n = last("layoutEdit.regions")!.count;
    document.querySelector("ul")!.insertAdjacentHTML("beforeend", "<li>c</li><li>d</li>");
    await tick(300);
    expect(last("layoutEdit.regions")!.count).toBe(n + 2);
  });

  it("trustedOnly: synthetic events never drive the editor (a website cannot click or type for the person)", () => {
    make({ trustedOnly: true });
    key({ key: "E", code: "KeyE", ctrlKey: true, shiftKey: true }); // dispatchEvent = not trusted
    expect(sent).toEqual([]);
    enter();
    sent = [];
    const appClicks = vi.fn();
    document.body.addEventListener("pointerdown", appClicks);
    pointer("pointerdown", document.querySelector(".card")!);
    key({ key: "Escape" });
    expect(sent).toEqual([]); // nothing selected, nothing forwarded
    expect(appClicks).not.toHaveBeenCalled(); // and the page still does not see its own synthetic input
    h({ type: "layoutEdit.select", id: "header" }); // the shell still can
    expect(last("layoutEdit.selected")!.region!.id).toBe("header");
    pointer("pointerdown", shadow().querySelector(".tag .nm")!);
    expect(sent.filter((m) => m.type !== "layoutEdit.selected")).toEqual([]);
  });

  it("destroy removes the stylesheet, the overlay and the key listener", () => {
    make();
    h({ type: "layoutEdit.apply", overrides: { header: { padding: { t: 3 } } } });
    enter();
    rt.destroy();
    expect(host()).toBeNull();
    expect(document.getElementById("mini-layout-edit")).toBeNull();
    expect(document.documentElement.hasAttribute("data-mini-le")).toBe(false);
    sent = [];
    key({ key: "E", code: "KeyE", ctrlKey: true, shiftKey: true });
    h({ type: "layoutEdit.apply", overrides: { header: { padding: { t: 3 } } } });
    expect(sent).toEqual([]);
    expect(document.getElementById("mini-layout-edit")).toBeNull();
  });
});

describe("transport", () => {
  it("connectLayoutEdit routes by type, announces once, and reads a select without an id as nothing", () => {
    const handlers = new Map<string, (m: any) => void>();
    const posts: [string, unknown][] = [];
    const c = connectLayoutEdit({ on: (t, cb) => { handlers.set(t, cb); return () => handlers.delete(t); }, post: (t, p) => posts.push([t, p]) }, { doc: document, measure, mac: false });
    c.announce(); c.announce();
    expect(posts).toEqual([["layoutEdit.ready", { supported: true }]]);
    handlers.get("layoutEdit.apply")!({ mini: 1, type: "layoutEdit.apply", overrides: { header: { gap: 4 } } });
    expect(styleCss()).toContain("gap:4px");
    handlers.get("layoutEdit.enter")!({ mini: 1, type: "layoutEdit.enter", mode: "ghost", scope: { kind: "all" }, overrides: {} });
    handlers.get("layoutEdit.select")!({ mini: 1, type: "layoutEdit.select", id: "header" });
    expect(posts.at(-1)).toMatchObject(["layoutEdit.selected", { region: { id: "header" } }]);
    handlers.get("layoutEdit.select")!({ mini: 1, type: "layoutEdit.select" });
    expect(posts.at(-1)).toEqual(["layoutEdit.selected", { region: null }]);
    c.dispose();
    expect(handlers.size).toBe(0);
    expect(host()).toBeNull();
  });

  it("every SDK app announces support after init and applies what the shell sends", async () => {
    const { mini, shell } = await readyMini(undefined, { document });
    await tick();
    expect(shell.fromApp.some((m) => m.type === "layoutEdit.ready" && m.supported === true)).toBe(true);
    shell.send({ type: "layoutEdit.apply", overrides: { header: { margin: { b: 2 } } } });
    await tick();
    expect(styleCss()).toContain("margin-bottom:2px");
    shell.send({ type: "layoutEdit.enter", mode: "skeleton", scope: { kind: "all" }, overrides: {} });
    shell.send({ type: "layoutEdit.select", id: "header" });
    await tick();
    expect(shell.fromApp.filter((m) => m.type === "layoutEdit.selected").at(-1)).toMatchObject({ region: { id: "header", owner: "dev.test.app" } });
    shell.send({ type: "layoutEdit.select" }); // no id = select nothing
    await tick();
    expect(shell.fromApp.filter((m) => m.type === "layoutEdit.selected").at(-1)).toMatchObject({ region: null });
    shell.send({ type: "layoutEdit.exit" });
    await tick();
    expect(host()).toBeNull();
    shell.close();
    void mini;
  });
});

describe("auto region anchors", () => {
  it("skips generated ids (f1, :r3:, radix-42, hashes) for the next stable anchor", async () => {
    const { isStableId, makeSelectorFor } = await import("../src/layoutEditDiscover");
    for (const id of ["f1", "r12", "id-3", "el_9", "input-7", "radix-42", "a3f9c2e1", "1234567"]) expect(isStableId(id), id).toBe(false);
    for (const id of ["app", "note-list", "f1x", "facade", "section2"]) expect(isStableId(id), id).toBe(true);
    document.body.innerHTML = `<div id="app"><div id="f1"><ul><li>a</li></ul></div></div>`;
    const sel = makeSelectorFor(document);
    expect(sel(document.querySelector("ul")!)).toBe("#app>div>ul");
    document.body.innerHTML = `<div id="app"><div id="list"><ul><li>a</li></ul></div></div>`;
    expect(makeSelectorFor(document)(document.querySelector("ul")!)).toBe("#list>ul");
  });
});
