// @vitest-environment happy-dom
// The table's own panels with the keyboard and by ear: the colours are one stop with arrows between them, the way back is to the rule
// one was in, and a menu says which of its rows is the choice now.
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it } from "vitest";
import { ColourRules } from "../src/view/ColourRules";
import { TableMenu, TotalMenu } from "../src/view/GridFoot";
import type { GridLayout } from "../src/view/gridLayout";
import type { Rule } from "../src/view/gridRules";
import { spending } from "./viewSheet";

let root: HTMLDivElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); });

const rule = (id: string, hue: number): Rule => ({ id, col: 3, hue, by: "value", when: { is: "over", n: 5 }, sign: "bold" });
function Host() {
  const [layout, setLayout] = useState({ rules: [rule("a", 1), rule("b", 2)] } as unknown as GridLayout);
  return <ColourRules sheet={spending()} layout={layout} onLayout={(change) => setLayout((l) => ({ ...l, ...change }))} />;
}
const at = () => document.activeElement as HTMLElement;
const group = (label: string) => [...root.querySelectorAll<HTMLElement>(`[role="radiogroup"][aria-label="${label}"] [role="radio"]`)];
const press = (key: string) => act(() => { at().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
const open = (i: number) => { const b = root.querySelectorAll<HTMLElement>(".tb-rule-open")[i] as HTMLElement; act(() => { b.focus(); b.click(); }); };

it("a colour and a sign are each one Tab stop, and the arrows choose", () => {
  act(() => render(<Host />, root));
  open(0);
  for (const label of ["Colour", "And without the colour"]) expect(group(label).filter((r) => r.tabIndex === 0).map((r) => r.getAttribute("aria-checked"))).toEqual(["true"]);
  act(() => group("Colour")[1]?.focus());
  press("ArrowRight");
  expect(at()).toBe(group("Colour")[2]);
  expect(at().getAttribute("aria-checked")).toBe("true");
  expect(group("Colour").filter((r) => r.tabIndex === 0)).toEqual([at()]);
});

it("Back and Done go to the rule that was open", () => {
  act(() => render(<Host />, root));
  open(1);
  act(() => root.querySelector<HTMLElement>('[aria-label="Back to the rules"]')?.click());
  expect(at()).toBe(root.querySelectorAll(".tb-rule-open")[1]);
});

it("the row height and the figure that are chosen say so, not only with a tick", () => {
  const none = () => {}, chosen = () => [...document.querySelectorAll('[role="menuitem"][aria-current="true"] .t')].map((r) => r.textContent?.split(",")[0]);
  const sheet = spending(), layout = { height: "compact", totals: [undefined, undefined, undefined, "sum"] } as unknown as GridLayout;
  act(() => render(<TableMenu sheet={sheet} rows={[0, 1]} page="menu" anchor={root} layout={layout} onLayout={none} groups={undefined} onFit={none} onClose={none} />, root));
  expect(chosen()).toEqual(["Low rows"]);
  act(() => render(<TotalMenu sheet={sheet} rows={[0, 1]} column={3} anchor={root} layout={layout} onLayout={none} onClose={none} />, root));
  expect(chosen()).toEqual(["Sum"]);
});
