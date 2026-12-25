// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lookScript } from "./live";

vi.mock("../live", () => ({ quietToast: vi.fn() }));
vi.mock("../mini", () => ({ mini: {} }));
vi.mock("../pages", () => ({ evalIn: vi.fn() }));
vi.mock("../elementPop", () => ({ pickElement: vi.fn() }));
vi.mock("../state", () => ({ tabs: { peek: () => ({ tabs: [] }) }, settings: { value: {} } }));

interface Part { selector: string; media: string[]; file: string; set: { prop: string; value: string }[] }
type Told = { on: boolean; editing: boolean; changes: { n: number; parts: Part[] }[] } | null;
// biome-ignore lint/security/noGlobalEval: what the engine does with the script
const ask = (o: Record<string, unknown>) => globalThis.eval(lookScript(o)) as Told;
let over: Element | null = null, shadow: ShadowRoot | null = null;
const el = (s: string): HTMLElement => { const x = document.querySelector<HTMLElement>(s); if (!x) throw new Error(s); return x; };
const press = (x: Element) => { over = x; x.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, composed: true, clientX: 5, clientY: 5 })); };
const button = (label: string): HTMLElement => { const b = shadow?.querySelector<HTMLElement>(`button[aria-label="${label}"]`); if (!b) throw new Error(label); return b; };
const labels = () => [...(shadow?.querySelectorAll("[role=dialog] span") ?? [])].map((s) => s.textContent);
const key = (k: string) => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); };
const sheet = (css: string, id: string) => { const s = document.createElement("style"); s.setAttribute("data-vite-dev-id", id); s.textContent = css; document.head.append(s); if (s.sheet) Object.defineProperty(s.sheet, "ownerNode", { value: s }); };
/** What a rule says now: this DOM does not draw a page anew when one is changed. */
const said = (selector: string, prop: string) => [...document.styleSheets].flatMap((x) => [...x.cssRules] as CSSStyleRule[]).find((r) => r.selectorText === selector)?.style.getPropertyValue(prop);

beforeEach(() => {
  document.head.innerHTML = "";
  sheet(".kit { border-radius: 3px; }", "/w/node_modules/kit/kit.css");
  sheet(".card { padding: 1rem 20px; background-color: rgb(255, 255, 255); }\n.card, .chip { border-radius: 8px; }\n.big { font-size: 20px; }", "/w/src/site.css");
  document.body.innerHTML = `<div class="card" id="a"><b class="big" id="t">One</b></div><div class="card" id="b"></div><p class="kit" id="k" style="color: red">x</p>`;
  document.elementFromPoint = () => over;
  for (const k of ["offsetWidth", "offsetHeight"]) Object.defineProperty(HTMLElement.prototype, k, { value: 200, configurable: true });
  window.matchMedia = () => ({ matches: true }) as MediaQueryList;
  const attach = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function (o) { shadow = attach.call(this, { ...o, mode: "open" }); Element.prototype.attachShadow = attach; return shadow; };
  ask({ do: "start" });
});
afterEach(() => { ask({ do: "stop" }); });

describe("changing how a part looks", () => {
  it("offers what the part has, changes the page's own rule, and hands over the rule, its file and the values", () => {
    press(el("#a"));
    expect(labels()).toEqual(expect.arrayContaining(["card", "Background", "Room inside", "Corners", "Changes all 2 like it"])); expect(labels()).not.toContain("Text size");
    button("Corners: more").click(); button("Room inside: less").click();
    expect(said(".card, .chip", "border-radius")).toBe("10px");
    button("Keep").click();
    expect(ask({ do: "take" })?.changes).toMatchObject([{ n: 1, parts: [
      { selector: ".card, .chip", media: [], file: "/w/src/site.css", set: [{ prop: "border-radius", value: "10px" }] },
      { selector: ".card", file: "/w/src/site.css", set: [{ prop: "padding", value: "0.875rem 18px" }] },
    ] }]);
    ask({ do: "undo", n: 1 }); expect(said(".card, .chip", "border-radius")).toBe("8px");
  });

  it("Esc puts it all back, and Enter with nothing changed keeps nothing", () => {
    press(el("#t")); expect(labels()).toContain("Text size"); button("Text size: more").click(); expect(said(".big", "font-size")).toBe("22px");
    key("Escape"); expect(said(".big", "font-size")).toBe("20px"); expect(ask({ do: "take" })).toMatchObject({ on: true, editing: false, changes: [] });
    press(el("#t")); key("Enter"); expect(ask({ do: "take" })?.changes).toEqual([]);
  });

  it("takes the next class of a page made with a tool's classes, and shows it until that is made", () => {
    document.head.innerHTML = "";
    sheet(".px-4 { padding-left: 16px; padding-right: 16px; }\n.py-2 { padding-top: 8px; padding-bottom: 8px; }\n.text-lg { font-size: 18px; }\n.bg-blue-600 { background-color: rgb(0, 0, 255); }\n.text-white { color: rgb(255, 255, 255); }\n.rounded { border-radius: 4px; }", "/w/src/app.css");
    document.body.innerHTML = `<div><a id="a" class="px-4 py-2 text-lg bg-blue-600 text-white rounded" style="top: 1px">A</a><a id="b" class="px-4 py-2 text-lg bg-blue-600 text-white rounded">B</a></div>`;
    ask({ do: "start" }); press(el("#a"));
    for (const l of ["Text", "Text size", "Background", "Room inside", "Corners"]) expect(labels()).toContain(l);
    button("Text size: more").click(); button("Text size: more").click(); button("Room inside: less").click(); button("Corners: more").click(); button("Corners: less").click();
    expect(el("#b").style.fontSize).toBe("1.5rem");
    button("Background color").click(); button("white").click(); button("Keep").click();
    expect(ask({ do: "take" })?.changes).toMatchObject([{ parts: [], classes: { all: "px-4 py-2 text-lg bg-blue-600 text-white rounded", swap: [{ from: "text-lg", to: "text-2xl" }, { from: "px-4", to: "px-3.5" }, { from: "py-2", to: "py-1.5" }, { from: "rounded", to: "rounded-sm" }, { from: "bg-blue-600", to: "bg-white" }] } }]);
    ask({ do: "undo", n: 1 }); expect(el("#a").getAttribute("style")).toBe("top: 1px"); expect(el("#b").hasAttribute("style")).toBe(false);
  });

  it("leaves what a package or the element itself says alone", () => {
    press(el("#k")); expect(labels()).not.toContain("Corners"); expect(labels()).not.toContain("Text"); expect(labels()).toContain("Its look isn't in a style sheet of yours");
  });
});
