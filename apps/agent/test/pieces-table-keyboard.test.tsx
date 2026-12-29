// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TablePiece } from "../src/ui/pieces/TablePiece";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); root.id = "fictional"; document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); });

const head = [{ raw: "Fictional city", shown: <a href="#fictional">Fictional city</a> }];
const rows = ["Zulu", "Alpha", "Beta"].map((raw) => [{ raw, shown: raw }]);
function required<T extends Element>(element: T | null, name: string): T {
  if (!element) throw new Error(`Missing ${name} in the answer table fixture`);
  return element;
}
const column = () => [...root.querySelectorAll("tbody td")].map((c) => c.textContent);
const key = (target: Element, key: string, extra: KeyboardEventInit = {}) => act(() => {
  target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra }));
});

describe("Answer table: sortable heading keyboard access", () => {
  it("sorts up, down and back on the focused heading, without stealing nested control keys", () => {
    act(() => render(<TablePiece head={head} rows={rows} aligns={[]} live />, root));
    const th = required(root.querySelector<HTMLTableCellElement>("th"), "table heading");
    const button = required(th.querySelector<HTMLButtonElement>("button"), "sort button");
    const link = required(th.querySelector<HTMLAnchorElement>("a"), "heading link");
    expect(th.getAttribute("tabindex")).toBe("-1");
    expect(button.tabIndex).toBe(0);
    th.focus();
    expect(document.activeElement).toBe(th);
    key(th, "Enter");
    expect(column()).toEqual(["Alpha", "Beta", "Zulu"]);
    expect(th.getAttribute("aria-sort")).toBe("ascending");
    key(th, "Enter", { repeat: true });
    key(th, "Enter", { isComposing: true });
    key(th, " ", { shiftKey: true });
    key(link, "Enter");
    key(button, "Enter");
    expect(column()).toEqual(["Alpha", "Beta", "Zulu"]);
    key(th, " ");
    expect(column()).toEqual(["Zulu", "Beta", "Alpha"]);
    expect(th.getAttribute("aria-sort")).toBe("descending");
    // The actual native button activation (click) still sorts just once.
    act(() => button.click());
    expect(column()).toEqual(["Zulu", "Alpha", "Beta"]);
    expect(th.hasAttribute("aria-sort")).toBe(false);
    act(() => th.click());
    expect(column()).toEqual(["Alpha", "Beta", "Zulu"]);
    act(() => link.click());
    expect(column()).toEqual(["Alpha", "Beta", "Zulu"]);
  });

  it("does not add sorting or a heading focus target to a one-row table", () => {
    act(() => render(<TablePiece head={head} rows={rows.slice(0, 1)} aligns={[]} live />, root));
    const th = required(root.querySelector<HTMLTableCellElement>("th"), "table heading");
    expect(th.hasAttribute("tabindex")).toBe(false);
    expect(th.querySelector("button")).toBeNull();
    key(th, "Enter");
    expect(th.hasAttribute("aria-sort")).toBe(false);
  });
});
