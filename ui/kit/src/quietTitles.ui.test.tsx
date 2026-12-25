// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { MenuItem, Popover } from "./components";
import { setOverlayReady } from "./overlay";
import { quietTitles } from "./quietTitles";

const over = (el: Element) => el.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
const root = document.createElement("div");
document.body.append(root);
afterEach(() => { act(() => render(null, root)); setOverlayReady(null); document.querySelectorAll(".row").forEach((e) => { e.remove(); }); });
/** The one element there must be, or a failed test that names it. */
function must<T extends Element = HTMLElement>(selector: string, from: ParentNode = document): T {
  const el = from.querySelector<T>(selector);
  if (!el) throw new Error(`missing ${selector}`);
  return el;
}
const row = () => {
  const el = document.createElement("div");
  el.className = "row";
  el.title = "Trip to Goa";
  el.innerHTML = `<button title="Lunch menu"><span>Lunch menu</span></button>`;
  document.body.append(el);
  return { el, button: must("button", el), text: must("span", el) };
};

describe("OS tooltips while a menu is open", () => {
  it("lifts the title off what the pointer comes over, and what holds it, and puts them back", () => {
    const { el, button, text } = row();
    const back = quietTitles();
    over(text);
    expect([button.hasAttribute("title"), el.hasAttribute("title")]).toEqual([false, false]);
    back();
    expect([button.title, el.title]).toEqual(["Lunch menu", "Trip to Goa"]);
    over(text);
    expect(button.title).toBe("Lunch menu");
  });

  it("keeps a title the page set again while the menu was open", () => {
    const { button, text } = row();
    const back = quietTitles();
    over(text);
    button.title = "Dinner menu";
    back();
    expect(button.title).toBe("Dinner menu");
  });

  it("holds from the moment a menu opens, also while it waits for the page behind to make way", async () => {
    const { button, text } = row();
    let go = () => {};
    setOverlayReady(() => new Promise<void>((r) => { go = r; }));
    act(() => render(<Popover x={0} y={0} onClose={vi.fn()}><MenuItem onClick={() => {}}><span title="Opens it">Open</span></MenuItem></Popover>, root));
    expect(must(".mini-menu").dataset.ready).toBe("0");
    over(text);
    expect(button.hasAttribute("title")).toBe(false);
    await act(async () => { go(); await Promise.resolve(); });
    expect(must(".mini-menu").dataset.ready).toBe("1");
    expect(button.hasAttribute("title")).toBe(false);
    const inside = must(".mini-menu [title]");
    over(inside);
    expect(inside.title).toBe("Opens it"); // the menu's own tips stay
    act(() => render(null, root));
    expect(button.title).toBe("Lunch menu");
  });
});

describe("the second text of a menu row", () => {
  const stacked = (title: string, sub: string) => {
    act(() => render(<MenuItem sub={sub}>{title}</MenuItem>, root));
    return must("button", root).classList.contains("mi-stack");
  };

  it("goes under the title when it is a sentence, or when a few words would not fit beside a long title", () => {
    expect(stacked("Open", "It opens beside what you are doing")).toBe(true);
    expect(stacked("Take the group apart", "The files stay shared")).toBe(true);
    expect(stacked("Copy as text", "The files stay shared")).toBe(false);
    expect(stacked("Everything your team shared this month", "24")).toBe(false);
  });
});
