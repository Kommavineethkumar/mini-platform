// @vitest-environment happy-dom
// Hide parts of a site, in the page: what is found again on the next visit, what never goes, and that the page is itself after.
// The pages are the ones in test-pages/hide-parts. Nothing here has a layout, so each test says where a part stands.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PATH_FN } from "../elementView";
import { type HiddenPart, readPage, readTaken, SAY_SCRIPT, setScript, showScript, stepScript, STOP_SCRIPT, takeScript } from "./hideParts";

/** The value, or a test that says it is not there. */
const must = <T,>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("missing"); return v; };
const run = (s: string): unknown => new Function(`return ${s}`)();
const HOST = () => location.host.toLowerCase();
const $ = (s: string) => document.querySelector(s) as HTMLElement;
/** Where parts stand: by selector, in a window of 1000 by 800. Everything else has 600 by 60 in the flow. */
let places: Record<string, [number, number, number, number]> = {};
const page = (name: string, hash = "aB3dE77") => {
  const html = readFileSync(resolve(import.meta.dirname, `../../test-pages/hide-parts/${name}.html`), "utf8");
  let n = 0;
  const css = must(/<style>([\s\S]*?)<\/style>/.exec(html)?.[1]);
  document.head.innerHTML = `<style>${css}</style>`;
  document.body.innerHTML = must(/<body>([\s\S]*?)<\/body>/.exec(html)?.[1]).replace(/<script>[\s\S]*?<\/script>/g, "").replace(/%HASH%/g, () => `${hash}${n++}`);
};
/** Where an element is, as the picker says it. */
const pathOf = (sel: string) => { const el = $(sel); if (!el) throw new Error(`no ${sel}`); return (run(`(function(el){${PATH_FN};return path(el)})`) as (e: Element) => string)(el); };
const part = (id: string, sel: string): HiddenPart => {
  const got = readTaken(run(takeScript(HOST(), id, pathOf(sel))));
  if (!got || "no" in got) throw new Error(`stays: ${got ? got.no : "no answer"}`);
  return { id, ...got.part, at: 1 };
};
const no = (sel: string) => { const got = readTaken(run(takeScript(HOST(), "p000000000000", pathOf(sel)))); return got && "no" in got ? got.no : "hidden"; };
const set = (list: HiddenPart[], on = true) => readPage(run(setScript(HOST(), list, on)));
const say = () => readPage(run(SAY_SCRIPT));
const hidden = (el: Element) => el.hasAttribute("data-mini-hidden");
const A = "p00000000000a", B = "p00000000000b";

beforeEach(() => {
  places = {};
  Object.assign(window, { innerWidth: 1000, innerHeight: 800, matchMedia: () => ({ matches: true }) }); // Reduce Motion: parts go at once.
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    for (const [sel, [x, y, w, h]] of Object.entries(places)) if (this.matches(sel)) return new DOMRect(x, y, w, h);
    return new DOMRect(0, 100, 600, 60);
  });
  (document as unknown as { elementsFromPoint: unknown }).elementsFromPoint = () => [...document.body.children].filter((e) => !hidden(e)).reverse();
});
afterEach(() => { run(STOP_SCRIPT); vi.restoreAllMocks(); document.body.innerHTML = ""; document.documentElement.removeAttribute("style"); });

describe("hiding and finding again", () => {
  it("hides what was pointed at, and again on the next visit, also when its numbers changed", () => {
    page("news");
    const bar = part(A, ".sticky-bar"), chat = part(B, ".chat-bubble");
    expect(hidden($(".sticky-bar"))).toBe(true); expect(hidden($(".chat-bubble"))).toBe(true);
    expect(bar.d).toMatchObject({ cls: ["sticky-bar"], head: "Winter sale", lay: "sticky" });
    run(STOP_SCRIPT); page("news");
    $(".sticky-bar").innerHTML = "<strong>Winter sale</strong> ends in 2 hours. See all offers.";
    expect(set([bar, chat])?.parts).toEqual({ [A]: { state: "hidden" }, [B]: { state: "hidden" } });
    expect(document.querySelectorAll("[data-mini-hidden]")).toHaveLength(2);
  });
  it("goes by what a build tool leaves alone, never by the class names it makes up", () => {
    page("built", "xK3dE77");
    const promo = part(A, "[class^=Promo_bar]"), chat = part(B, "[aria-label='Open chat']");
    expect(promo.d).toMatchObject({ cls: [], stems: ["Promo_bar__"], head: "Members save today" });
    expect(chat.d).toMatchObject({ cls: [], stems: [], name: "Open chat" });
    expect(JSON.stringify([promo, chat])).not.toMatch(/xK3dE77/);
    run(STOP_SCRIPT); page("built", "qQ9zW12");
    set([promo, chat]);
    expect(hidden($("[class^=Promo_bar]"))).toBe(true); expect(hidden($("[aria-label='Open chat']"))).toBe(true);
  });
  it("hides a part the page draws late, also one that insists on being shown", async () => {
    page("late");
    document.body.insertAdjacentHTML("beforeend", '<div class="chat-bubble" style="display:block !important">Chat with us</div>');
    const chat = part(A, ".chat-bubble");
    run(STOP_SCRIPT); page("late");
    expect(set([chat])?.parts[A]).toEqual({ state: "missing" });
    document.body.insertAdjacentHTML("beforeend", '<div class="chat-bubble" style="display:block !important">Chat with us</div>');
    await vi.waitFor(() => expect(hidden($(".chat-bubble"))).toBe(true));
    expect($(".chat-bubble").style.display).toBe("none"); expect(say()?.parts[A]).toEqual({ state: "hidden" });
    run(STOP_SCRIPT);
    expect($(".chat-bubble").getAttribute("style")).toBe("display:block !important");
  });
  it("hides nothing in place of a part that is gone", () => {
    page("gone");
    const tip = part(A, "#spot");
    run(STOP_SCRIPT); page("gone");
    const s = $("#spot"); s.removeAttribute("id"); s.className = "correction"; s.innerHTML = "<strong>Correction</strong><br>An earlier version named the wrong harbour.";
    expect(set([tip])?.parts[A]).toEqual({ state: "missing" });
    expect(document.querySelector("[data-mini-hidden]")).toBeNull();
  });
  it("hides nothing when two parts fit, and refuses one that can't be told apart to begin with", () => {
    page("news");
    const offer = part(A, ".offer");
    run(STOP_SCRIPT); page("news");
    $(".offer").insertAdjacentElement("afterend", $(".offer").cloneNode(true) as Element);
    expect(set([offer])?.parts[A]).toEqual({ state: "many" });
    expect(no("p:nth-of-type(7)")).toBe("unsure"); // The same words stand in the article three times.
    document.body.insertAdjacentHTML("beforeend", '<div class="twins"><i></i><i></i><i></i></div>');
    expect(no(".twins i:nth-of-type(2)")).toBe("unsure");
  });
  it("one card of a list goes by its words, and its neighbours stay", () => {
    page("news");
    const card = part(A, "li:nth-of-type(2)");
    run(STOP_SCRIPT); page("news"); set([card]);
    expect([...document.querySelectorAll("li")].map(hidden)).toEqual([false, true, false, false]);
    run(STOP_SCRIPT); page("news"); must(document.querySelectorAll("li")[1]).textContent = "Snow on the pass";
    expect(set([card])?.parts[A]?.state).not.toBe("hidden");
  });
  it("wider takes the part around, narrower goes back", () => {
    page("news"); part(A, "ul");
    expect(readTaken(run(stepScript(A, 1)))).toMatchObject({ part: { d: { cls: ["recommended"] } } });
    expect([hidden($("section")), hidden($("ul"))]).toEqual([true, false]);
    expect(readTaken(run(stepScript(A, 1)))).toEqual({ no: "main" });
    expect(hidden($("section"))).toBe(true);
    run(stepScript(A, -1));
    expect([hidden($("section")), hidden($("ul"))]).toEqual([false, true]);
    expect(readTaken(run(stepScript(A, -1)))).toEqual({ no: "gone" });
  });
});

describe("what never goes", () => {
  it("the page itself", () => {
    page("news");
    for (const sel of ["main", "article"]) expect(no(sel)).toBe("main");
    document.body.innerHTML = `<div class="shell">${document.body.innerHTML}</div>`;
    expect(no(".shell")).toBe("main");
  });
  it("a password box, a payment and a cookie notice that has a no", () => {
    page("forms");
    expect(no(".account")).toBe("password"); expect(no(".checkout")).toBe("pay"); expect(no(".cookies")).toBe("notice");
    expect(document.querySelector("[data-mini-hidden]")).toBeNull();
    // One with nothing but yes has no choice to lose.
    must($(".cookies").querySelectorAll("button")[1]).remove();
    expect(no(".cookies")).toBe("hidden");
  });
  it("a header with a search field may go", () => { page("news"); expect(no("header")).toBe("hidden"); });
  it("a wall that asks to subscribe, and the ground behind it", () => {
    page("wall"); places = { ".wall-ground": [0, 0, 1000, 800], ".wall-box": [240, 250, 520, 300] };
    expect(no(".wall-box")).toBe("asks"); expect(no(".wall-ground")).toBe("asks");
  });
  it("a wall Mini can't read", () => {
    page("news"); document.body.insertAdjacentHTML("beforeend", '<div class="gate" style="position:fixed"><iframe></iframe></div>');
    places = { ".gate, .gate iframe": [0, 0, 1000, 800] };
    Object.defineProperty($(".gate iframe"), "contentDocument", { value: null });
    expect(no(".gate")).toBe("closed");
  });
  it("a wall, a password box and a notice drawn in a web component, and a consent tool Mini can't look into", () => {
    page("news");
    for (const [cls, html, why] of [["a1", "<p>Subscribe to continue reading</p>", "asks"], ["a2", "<input type=password>", "password"], ["a3", "<p>We use cookies and share them with partners</p><button>Reject all</button>", "notice"]] as const) {
      const el = document.body.appendChild(document.createElement("x-box")); el.className = cls; el.attachShadow({ mode: "open" }).innerHTML = html;
      expect(no(`.${cls}`)).toBe(why);
    }
    const tool = document.body.appendChild(document.createElement("div")); tool.id = "usercentrics-root";
    expect(no("#usercentrics-root")).toBe("notice");
  });
  it("a box for a newsletter is no wall, whatever the site calls it", () => {
    page("offer"); places = { ".letter": [0, 0, 1000, 800] }; $(".letter").classList.add("subscribe-modal");
    expect(no(".letter")).toBe("hidden");
  });
  it("shows a hidden part again when it turns into one that asks for a password", async () => {
    page("news"); part(A, ".sticky-bar");
    $(".sticky-bar").insertAdjacentHTML("beforeend", '<input type="password">');
    await vi.waitFor(() => expect(say()?.parts[A]).toEqual({ state: "kept", why: "password" }), { timeout: 2000 });
    expect(hidden($(".sticky-bar"))).toBe(false);
  });
});

describe("a page that is held still", () => {
  const sheet = () => [...document.adoptedStyleSheets].flatMap((s) => [...s.cssRules].map((r) => r.cssText)).join(" ");
  it("scrolls again when the box over the whole page is hidden, and only then", () => {
    page("offer"); places = { ".letter": [0, 0, 1000, 800], ".sticky-bar": [0, 0, 1000, 40] };
    part(A, ".recommended"); expect(say()).toBeTruthy(); expect(sheet()).not.toContain("overflow");
    part(B, ".letter"); expect(sheet()).toContain("overflow");
    set([]); expect(sheet()).not.toContain("overflow");
  });
});

describe("the page as it was made", () => {
  it("is on paper and for a reader of the page, and comes back whole", () => {
    page("news"); const bar = part(A, ".sticky-bar");
    const css = () => [...document.adoptedStyleSheets].flatMap((s) => [...s.cssRules].map((r) => r.cssText)).join(" ");
    expect(css()).toContain("@media screen"); expect(css()).toContain("display: none");
    run(showScript("aside")); expect(css()).not.toContain("display: none"); expect(css()).toContain("opacity: 0");
    run(showScript("on")); expect(css()).toContain("display: none");
    expect(set([bar], false)).toMatchObject({ mode: "off" }); expect(css()).not.toContain("display: none");
    const before = document.adoptedStyleSheets.length;
    run(STOP_SCRIPT);
    expect(document.adoptedStyleSheets.length).toBe(before - 1); expect(document.querySelector("[data-mini-hidden]")).toBeNull(); expect(say()).toBeNull();
  });
  it("another site's page is left alone", () => { page("news"); expect(run(setScript("other.example", [], true))).toBeNull(); expect(run(takeScript("other.example", A, "div"))).toBeNull(); });
});
