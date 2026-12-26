// @vitest-environment happy-dom
// A column is as wide as what it holds is drawn. Mini's font draws "-" as wide as a digit where digits have one width, and a canvas does not.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { Grid } from "../src/view/Grid";
import { spending } from "./viewSheet";

const DIGIT = 8, CANVAS_DASH = 4, PADDING = 20;
const each = (text: string, dash: number) => [...text].reduce((w, ch) => w + (/[-\u2212\u2013]/.test(ch) ? dash : DIGIT), 0);
let root: HTMLDivElement;
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

it("gives a column of dates the room its digits and dashes take on the page", () => {
  root = document.createElement("div"); document.body.append(root);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1100);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(400);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ measureText: (t: string) => ({ width: each(t, CANVAS_DASH) }) } as never);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) { return { width: each(this.textContent ?? "", DIGIT) } as DOMRect; });
  const sheet = spending();
  act(() => render(<Grid sheet={sheet} rows={[0, 1, 2, 3, 4, 5]} sort={null} onSort={() => {}} name="Spending" />, root));
  const date = [...root.querySelectorAll<HTMLElement>(".tb-row .tb-cell")].find((c) => c.textContent === "2026-01-04") as HTMLElement;
  expect(Number.parseFloat(date.style.width)).toBeGreaterThanOrEqual("2026-01-04".length * DIGIT + PADDING);
  // Measuring leaves nothing behind in the table.
  expect(root.querySelectorAll('[role="grid"] > [aria-hidden="true"][style*="hidden"]')).toHaveLength(0);
});
