// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { wordsScript } from "./live";

vi.mock("../live", () => ({ quietToast: vi.fn() }));
vi.mock("../mini", () => ({ mini: {} }));
vi.mock("../pages", () => ({ evalIn: vi.fn() }));
vi.mock("../elementPop", () => ({ pickElement: vi.fn() }));
vi.mock("../state", () => ({ tabs: { peek: () => ({ tabs: [] }) }, settings: { value: {} } }));

type Told = { on: boolean; editing: boolean; changes: { n: number; was: string; now: string }[] } | null;
// biome-ignore lint/security/noGlobalEval: what the engine does with the script
const ask = (o: Record<string, unknown>) => globalThis.eval(wordsScript(o)) as Told;
/** The element the pointer is over: this DOM draws nothing, so what is where is said here. */
let over: Element | null = null;
const seen: string[] = [];
const press = (el: Element) => { over = el; for (const t of ["pointerdown", "mousedown", "mouseup", "click"]) el.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, composed: true, clientX: 5, clientY: 5 })); };
const key = (el: Element, k: string) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }); el.dispatchEvent(e); return e.defaultPrevented; };
const el = (s: string): HTMLElement => { const x = document.querySelector<HTMLElement>(s); if (!x) throw new Error(s); return x; };

beforeEach(() => {
  seen.length = 0;
  document.body.innerHTML = `<h1 id="t" style="color: red">Good <b>coffee</b> here</h1><a id="a" href="#x">Visit  us</a><button id="b" type="button">Buy</button><textarea id="f">mine</textarea><div id="d" contenteditable="true">note</div>`;
  document.elementFromPoint = () => over;
  Range.prototype.getClientRects = () => [{ left: 0, top: 0, right: 100, bottom: 20, width: 100, height: 20 }] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => ({ left: 0, top: 0, right: 100, bottom: 20, width: 100, height: 20 }) as DOMRect;
  window.matchMedia = () => ({ matches: true }) as MediaQueryList;
  for (const id of ["a", "b"]) el(`#${id}`).addEventListener("click", () => { seen.push(id); });
});
afterEach(() => { ask({ do: "stop" }); });

describe("typing into the words of a page", () => {
  it("changes what was pressed, and leaves the element as it was but for its words", () => {
    ask({ do: "start" }); press(el("#a"));
    expect(ask({ do: "take" })).toMatchObject({ on: true, editing: true, changes: [] });
    const node = el("#a").firstChild; if (!node) throw new Error("no words");
    el("#a").textContent = "Come by"; expect(key(el("#a"), "Enter")).toBe(true);
    expect(ask({ do: "take" })).toMatchObject({ editing: false, changes: [{ n: 1, was: "Visit us", now: "Come by" }] });
    expect(el("#a").outerHTML).toBe('<a id="a" href="#x">Come by</a>'); expect(el("#a").firstChild).toBe(node); expect(seen).toEqual([]);
    ask({ do: "undo", n: 1 }); expect(el("#a").innerHTML).toBe("Visit  us");
  });

  it("takes only the piece that was pressed of an element with others in it, and Esc puts it back", () => {
    ask({ do: "start" }); press(el("#t"));
    const span = el("#t span"); expect(span.textContent).toBe("Good ");
    span.textContent = "Better "; key(span, "Enter");
    expect(ask({ do: "take" })?.changes).toMatchObject([{ was: "Good", now: "Better" }]);
    expect(el("#t").innerHTML).toBe("Better <b>coffee</b> here");
    press(el("#t b")); el("#t b").textContent = "tea"; key(el("#t b"), "Escape");
    expect(el("#t").innerHTML).toBe("Better <b>coffee</b> here"); expect(ask({ do: "take" })).toMatchObject({ on: true, changes: [] });
  });

  it("never touches a field or an area the page lets people write in, and lets the page alone once it is over", () => {
    ask({ do: "start" });
    for (const s of ["#f", "#d"]) { press(el(s)); expect(ask({ do: "take" })?.editing).toBe(false); }
    press(el("#b")); el("#b").textContent = "Order"; expect(ask({ do: "stop" })).toMatchObject({ on: false, changes: [{ was: "Buy", now: "Order" }] });
    expect(document.querySelector("mini-words")).toBeNull(); expect(seen).toEqual([]);
    el("#b").click(); expect(seen).toEqual(["b"]);
  });

  it("says what became of a change, also when it is over, and tells a press on its button once", () => {
    const attach = Element.prototype.attachShadow; let shadow: ShadowRoot | null = null;
    Element.prototype.attachShadow = function (o) { shadow = attach.call(this, { ...o, mode: "open" }); return shadow; };
    ask({ do: "start" }); Element.prototype.attachShadow = attach;
    const pill = () => (shadow as ShadowRoot | null)?.querySelector("[role=status]");
    expect(pill()?.textContent).toBe("Press any words to change themDone");
    press(el("#b")); el("#b").textContent = "Order"; key(el("#b"), "Enter");
    // Said while another change waits: that one is still there to take.
    expect(ask({ do: "say", n: 1, text: "Changed in a.jsx", act: "Undo" })?.changes).toEqual([]); expect(ask({ do: "stop" })?.changes).toHaveLength(1);
    expect(document.querySelector("mini-words")).toBeTruthy(); expect(pill()?.textContent).toBe("Changed in a.jsxUndoDone");
    pill()?.querySelectorAll("button")[0]?.click();
    expect(ask({ do: "take" })).toMatchObject({ on: false, acts: [1] }); expect(ask({ do: "take" })).toMatchObject({ acts: [] }); expect(document.querySelector("mini-words")).toBeNull();
  });

  it("started once more with words under the pointer goes on with those", () => {
    ask({ do: "start" }); press(el("#b")); el("#b").textContent = "Order"; over = el("#a");
    expect(ask({ do: "start", x: 5, y: 5 })).toMatchObject({ on: true, editing: true }); expect(document.querySelectorAll("mini-words")).toHaveLength(1);
    expect(ask({ do: "take" })?.changes).toMatchObject([{ was: "Buy", now: "Order" }]);
  });

  it("emptied words, and words typed as they were, change nothing", () => {
    ask({ do: "start" });
    for (const t of ["", " Buy "]) { press(el("#b")); el("#b").textContent = t; key(el("#b"), "Enter"); expect(el("#b").innerHTML).toBe("Buy"); }
    expect(ask({ do: "take" })?.changes).toEqual([]);
  });
});
