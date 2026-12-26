// @vitest-environment happy-dom
// The keyboard comes back to a button that was drawn afresh while its screen was away.
import { afterEach, describe, expect, it } from "vitest";
import { openedFrom } from "./openedFrom";

const draw = (html: string) => { document.body.innerHTML = html; };
const on = (q: string) => { const el = document.querySelector<HTMLElement>(q) as HTMLElement; el.focus(); return el; };
afterEach(() => draw(""));

describe("openedFrom", () => {
  const list = '<button class="b primary">Add someone</button><button class="b">Ada</button><button class="b">Bo</button>';
  it("gives the button itself while it is there", () => {
    draw(list);
    const el = on("button:nth-of-type(3)"), back = openedFrom();
    expect(back()).toBe(el);
  });
  it("finds the new button of the same name", () => {
    draw(list);
    on("button:nth-of-type(3)");
    const back = openedFrom();
    draw(list);
    expect(back()?.textContent).toBe("Bo");
  });
  it("knows a button that says something else by now, when only one looks like it", () => {
    draw(list);
    on(".primary");
    const back = openedFrom();
    draw(list.replace("Add someone", "Go on adding"));
    expect(back()?.textContent).toBe("Go on adding");
  });
  it("comes back to the menu's button from a row of the menu", () => {
    draw('<button aria-label="More" aria-haspopup="menu" aria-expanded="true"></button><div role="menu"><button role="menuitem">Find cards</button></div>');
    on("[role=menuitem]");
    const back = openedFrom();
    draw('<button aria-label="More" aria-haspopup="menu" aria-expanded="false"></button>');
    expect(back()?.getAttribute("aria-label")).toBe("More");
  });
  it("gives nothing when nothing stands in its place, or nothing had the keyboard", () => {
    draw(list);
    on("button:nth-of-type(3)");
    const back = openedFrom();
    draw('<button class="b">Ada</button><button class="b">Cy</button><button class="b primary" disabled>Add someone</button>');
    expect(back()).toBeNull();
    (document.activeElement as HTMLElement | null)?.blur?.();
    expect(openedFrom()()).toBeNull();
  });
});
