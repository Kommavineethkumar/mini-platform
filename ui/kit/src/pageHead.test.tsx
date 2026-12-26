// @vitest-environment happy-dom
// PageHead in a narrow pane: the buttons on the right wrap under the title instead of squeezing the title and subtitle
// ("Apps / you / can / add / to / Mini" in a half-width Library).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { PageHead } from "./components";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });

describe("PageHead", () => {
  it("lets the right-hand buttons wrap under a title block that keeps a minimum width", () => {
    act(() => { render(<PageHead icon="grid" title="Library" sub="Apps you can add to Mini" right={<div class="acts"><button type="button">Install from file…</button><button type="button">Publish…</button></div>} />, root); });
    const head = root.querySelector<HTMLElement>(".mini-pagehead")!;
    expect(head.style.flexWrap).toBe("wrap");
    const title = root.querySelector<HTMLElement>(".mini-pagehead-title")!;
    expect(title.style.flexBasis).toBe("16em");
    expect(title.style.flexGrow).toBe("1");
    expect(title.style.minWidth).toBe("0px");
    expect(title.textContent).toContain("Apps you can add to Mini");
    // The right-hand slot is still a direct item of the row (so it is what wraps), after the title.
    expect(title.nextElementSibling?.classList.contains("acts")).toBe(true);
  });

  it("renders no extra wrapper without right or icon", () => {
    act(() => { render(<PageHead title="Requests" count={3} />, root); });
    const head = root.querySelector<HTMLElement>(".mini-pagehead")!;
    expect(head.children.length).toBe(1);
    expect(head.querySelector("h1")?.textContent).toBe("Requests");
  });
});
