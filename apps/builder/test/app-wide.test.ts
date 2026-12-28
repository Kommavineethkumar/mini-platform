// @vitest-environment happy-dom
// What a made app does with a wide window (core/app/wideRoom.ts): the part of the kit, and a dialog that shows one record standing
// beside the page. The layout itself was looked at in a real browser; here is which of the two ways it opens, and how it goes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EVERYDAY_BLOCKS } from "../src/core/app/everyday";
import { appKitCss } from "../src/core/app/kit";
import { ROOM_CSS } from "../src/core/app/kitRoom";
import { openRecordBootSource } from "../src/core/app/openRecord";
import { readTables } from "../src/core/app/records";
import { type Beside, bootBeside, WIDE_CSS } from "../src/core/app/wideRoom";

const root = document.documentElement;
const wide = (px: number) => { Object.defineProperty(window, "innerWidth", { configurable: true, value: px }); };
const resized = (px: number) => { wide(px); window.dispatchEvent(new Event("resize")); };
const settle = () => new Promise((r) => setTimeout(r, 20));
const el = <T extends Element>(q: string) => document.querySelector(q) as T;
let beside: Beside;

/** A dialog as the block `editor` makes one: it goes when it is asked to. */
function dialog(name: string, stays = false) {
  const d = document.createElement("dialog");
  d.innerHTML = `<h2>${name}</h2><input>`;
  d.addEventListener("cancel", (e) => { e.preventDefault(); if (!stays) d.close(); });
  document.body.append(d);
  return d;
}
beforeEach(() => {
  document.body.innerHTML = '<ul><li data-id="a"><button>Alder</button></li><li data-id="b"><button>Birch</button></li></ul><input id="find">';
  root.removeAttribute("style");
  const matches = Document.prototype.querySelector;
  // happy-dom doesn't know which dialog is over the page.
  vi.spyOn(document, "querySelector").mockImplementation(((q: string) => (q === "dialog:modal" ? matches.call(document, "dialog[data-over]") : matches.call(document, q))) as never);
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); this.setAttribute("data-over", ""); };
  wide(1400);
  beside = bootBeside(window as never);
});
afterEach(() => { for (const d of Array.from(document.querySelectorAll("dialog"))) d.close(); vi.restoreAllMocks(); wide(1024); });

describe("the kit", () => {
  const app = '<html><head><style data-mini-style="list-detail #c2410c regular sans soft"></style></head><body><main class="page"></main></body></html>';
  it("has the part for a wide window before the one for a small window", () => {
    expect(appKitCss(app).endsWith([...WIDE_CSS, ...ROOM_CSS].join("\n"))).toBe(true);
    expect(appKitCss().endsWith([...WIDE_CSS, ...ROOM_CSS].join("\n"))).toBe(true);
  });
  it("changes nothing in a window up to 760 px, and no page in one up to 1199", () => {
    for (const rule of WIDE_CSS) expect(rule).toMatch(/^@media \(min-width:(1200|761)px\)/);
    expect(WIDE_CSS.filter((rule) => rule.includes("--page-max")).every((rule) => rule.startsWith("@media (min-width:1200px)"))).toBe(true);
  });
  it("leaves the page's own measure to the app", () => {
    expect(WIDE_CSS.join("\n")).not.toMatch(/\.page[^{]*\{max-width/);
  });
});

describe("a record beside the page", () => {
  it("stands there in a wide window, with its row marked and the page less wide", () => {
    const d = dialog("Birch");
    expect(beside(d, "b")).toBe(true);
    expect(d.open).toBe(true);
    expect(d.hasAttribute("data-over")).toBe(false);
    expect(root.style.getPropertyValue("padding-inline-end")).toBe("456px");
    expect(el('[data-id="b"]').getAttribute("aria-current")).toBe("true");
    expect(el('[data-id="a"]').hasAttribute("aria-current")).toBe(false);
    d.close();
    expect(root.style.getPropertyValue("padding-inline-end")).toBe("");
    expect(d.style.length).toBe(0);
    expect(el('[data-id="b"]').hasAttribute("aria-current")).toBe(false);
  });
  it("is left to the caller without the room, with larger text, and while something is over the page", () => {
    wide(1100);
    expect(beside(dialog("x"), "a")).toBe(false);
    wide(1300);
    root.style.setProperty("--text-scale", "1.4");
    expect(beside(dialog("x"), "a")).toBe(false);
    root.style.removeProperty("--text-scale");
    const over = dialog("over");
    over.showModal();
    expect(beside(dialog("x"), "a")).toBe(false);
    over.removeAttribute("data-over");
    expect(beside(dialog("x"), "a")).toBe(true);
  });
  it("gives its place to the next one, which asks it to go as Escape does", () => {
    const one = dialog("Alder"), two = dialog("Birch"), asked = vi.fn();
    one.addEventListener("cancel", asked);
    beside(one, "a");
    beside(two, "b");
    expect(asked).toHaveBeenCalledTimes(1);
    expect([one.open, two.open]).toEqual([false, true]);
    expect(el('[data-id="b"]').getAttribute("aria-current")).toBe("true");
    expect(el('[data-id="a"]').hasAttribute("aria-current")).toBe(false);
    expect(root.style.getPropertyValue("padding-inline-end")).toBe("456px");
    two.close();
    expect((document.activeElement as HTMLElement).textContent).toBe("Birch");
  });
  it("closes on Escape from the page, not from a box beside it, and the keyboard goes back to its row", () => {
    const button = el<HTMLElement>('[data-id="a"] button'), d = dialog("Alder");
    button.focus();
    beside(d, "a");
    const esc = (at: Element) => at.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    esc(el("#find"));
    expect(d.open).toBe(true);
    (document.activeElement as HTMLElement).blur();
    esc(d.querySelector("input") as Element);
    expect(d.open).toBe(false);
    expect(document.activeElement).toBe(button);
  });
  it("marks its row again when the list is drawn again, and leaves a mark of the app's own", async () => {
    beside(dialog("Birch"), "b");
    el("ul").innerHTML = '<li data-id="b"><button>Birch</button></li><li data-id="c" aria-current="true"><button>Cedar</button></li>';
    await settle();
    expect(el('[data-id="b"]').getAttribute("aria-current")).toBe("true");
    el<HTMLDialogElement>("dialog").close();
    expect(el('[data-id="b"]').hasAttribute("aria-current")).toBe(false);
    expect(el('[data-id="c"]').getAttribute("aria-current")).toBe("true");
  });
  it("goes over the page when the window becomes smaller, as the same dialog", () => {
    const d = dialog("Alder");
    beside(d, "a");
    (d.querySelector("input") as HTMLInputElement).value = "half typed";
    resized(900);
    expect(d.hasAttribute("data-over")).toBe(true);
    expect(d.style.length).toBe(0);
    expect(root.style.getPropertyValue("padding-inline-end")).toBe("");
    expect(d.querySelector("input")?.value).toBe("half typed");
  });
  it("gives the room back when the dialog is taken out of the page", async () => {
    const d = dialog("Alder");
    beside(d, "a");
    d.remove();
    await settle();
    expect(root.style.getPropertyValue("padding-inline-end")).toBe("");
  });
  it("needs nothing from outside itself, and is in the page of an app that keeps records", () => {
    const again = new Function(`return (${bootBeside.toString()})`)() as typeof bootBeside;
    expect(again(window as never)(dialog("Alder"), "a")).toBe(true);
    const html = `<script type="application/json" data-mini-tables>${JSON.stringify({ leads: { one: "lead", title: "name", fields: { name: "text!" } } })}</script>`;
    expect(openRecordBootSource(readTables(html).tables, html)).toContain("data-mini-beside");
  });
});

describe("the block editor", () => {
  type Row = { id: string; name: string };
  const setup = () => {
    const rows: Row[] = [{ id: "a", name: "Alder" }, { id: "b", name: "Birch" }], told = new Set<() => void>();
    const api = { all: () => rows, get: (id: string) => { const r = rows.find((x) => x.id === id); return r ? { ...r } : null; }, update: (id: string, v: object) => { Object.assign(rows.find((r) => r.id === id) as Row, v); for (const f of told) f(); }, add: () => null, remove: (id: string) => { rows.splice(rows.findIndex((r) => r.id === id), 1); for (const f of told) f(); }, onChange: (f: () => void) => { told.add(f); return () => told.delete(f); } };
    // `fields` is another block: here it is one box.
    const fields = (box: Element, _t: string, r: { name?: string }) => {
      box.innerHTML = '<input name="name">';
      const input = box.querySelector("input") as HTMLInputElement, was = r.name ?? "";
      input.value = was;
      return { dirty: () => input.value !== was, read: () => ({ name: input.value }), focus: () => input.focus(), error: () => undefined };
    };
    const miniEl = (tag: string, cls = "", text: unknown = null, attrs: Record<string, string> = {}) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== null) e.textContent = String(text); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
    const toasts: string[] = [];
    const editor = new Function("mini", "fields", "miniEl", "miniCss", "miniSpec", "miniPlain", "undoToast", "miniPin", `${EVERYDAY_BLOCKS.editor};return editor`)(
      { table: () => api, beside }, fields, miniEl, () => undefined, () => ({ key: "leads", one: "lead", title: "name", all: {} }), (x: unknown) => x, (t: string) => void toasts.push(t), () => null,
    ) as (t: string, r?: unknown) => HTMLDialogElement | null;
    return { api, editor, toasts, value: () => el<HTMLInputElement>("dialog[open] input")?.value };
  };
  it("opens a record there and a new one over the page", () => {
    const { editor } = setup();
    editor("leads", { id: "a" });
    expect(el("dialog[open]").hasAttribute("data-mini-beside")).toBe(true);
    editor("leads");
    expect(document.querySelectorAll("dialog[open]")).toHaveLength(1);
    expect(el("dialog[open]").hasAttribute("data-over")).toBe(true);
    expect(root.style.getPropertyValue("padding-inline-end")).toBe("");
  });
  it("follows its record until something is typed, and goes when the record does", () => {
    const { api, editor, value } = setup();
    editor("leads", { id: "a" });
    api.update("a", { name: "Alder and Co" });
    expect(value()).toBe("Alder and Co");
    el<HTMLInputElement>("dialog[open] input").value = "Mine";
    api.update("a", { name: "Theirs" });
    expect(value()).toBe("Mine");
    editor("leads", { id: "b" });
    api.remove("b");
    expect(document.querySelector("dialog[open]")).toBeNull();
  });
  it("says what became of typed words when another record or a new one takes its place", () => {
    const { editor, toasts, value } = setup();
    editor("leads", { id: "a" });
    el<HTMLInputElement>("dialog[open] input").value = "Mine";
    // The same record again: the form stays as it is.
    editor("leads", { id: "a" });
    expect(value()).toBe("Mine");
    editor("leads", { id: "b" });
    expect(toasts).toEqual(["Closed without saving"]);
    el<HTMLInputElement>("dialog[open] input").value = "Mine too";
    editor("leads");
    expect(toasts).toHaveLength(2);
    // Only the last one is left in the page.
    expect(document.querySelectorAll("dialog")).toHaveLength(1);
  });
});
