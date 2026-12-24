// @vitest-environment happy-dom
// The sentence of a column that works itself out: typed in plain words or pressed word by word, with its first results under it.
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it } from "vitest";
import { withChanges } from "../src/file/index";
import type { FileSheet, Work } from "../src/types";
import { WorkBox } from "../src/view/WorkBox";
import { nameFor, workWords } from "../src/work/index";
import { orders } from "./workSheet";

let root: HTMLDivElement, sheet: FileSheet, now: Work | null, called: string;
beforeEach(async () => { root = document.createElement("div"); document.body.append(root); sheet = await orders(); });
afterEach(() => { act(() => render(null, root)); root.remove(); document.getElementById("mini-overlay-root")?.replaceChildren(); });

function Host({ start, from }: { start: Work | null; from?: (c: number) => boolean }) {
  const [work, setWork] = useState(start), [name, setName] = useState("");
  now = work; called = name;
  const at = sheet.columns.length, columns = [...sheet.columns.map((c, col) => ({ col, name: c.name })), ...(work ? [{ col: at, name: name || nameFor(sheet, work), work }] : [])];
  return <WorkBox sheet={sheet} work={work} onWork={setWork} name={name} onName={setName} tried={work ? { sheet: withChanges(sheet, { cells: new Map(), columns }), column: at } : null} {...(from ? { from } : {})} />;
}
const TIMES: Work = { do: "math", op: "times", a: { col: 2 }, b: { col: 3 }, digits: 2 };
const show = (start: Work | null = TIMES, from?: (c: number) => boolean) => act(() => render(<Host start={start} from={from} />, root));
const words = () => (now ? workWords(now, (c) => sheet.columns[c]) : null);
const field = () => root.querySelector(".tb-ask-line input") as HTMLInputElement;
const input = (el: HTMLInputElement, text: string) => act(() => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); });
const enter = () => act(() => { root.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
const word = (text: string) => { const b = [...root.querySelectorAll<HTMLElement>("button.tb-word")].find((x) => x.textContent === text); if (!b) throw new Error(`no word ${text} in ${root.querySelector(".tb-say")?.textContent}`); act(() => b.click()); };
const options = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')];
const pick = (text: string) => { const o = options().find((x) => x.textContent?.includes(text)); if (!o) throw new Error(`no ${text} among ${options().map((x) => x.textContent)}`); act(() => o.click()); };
const peek = () => [...root.querySelectorAll(".tb-peek tbody tr")].map((r) => [...r.querySelectorAll("td")].map((c) => c.textContent));
const said = () => root.querySelector(".tb-note")?.textContent;

it("says the column in words that can be pressed, with the first results beside what they come from", () => {
  show();
  expect(root.querySelector(".tb-say")?.textContent?.replace(/\s+/g, " ")).toMatch(/^ ?is Price times Stock/);
  expect((root.querySelector(".tb-work-name input") as HTMLInputElement).value).toBe(nameFor(sheet, TIMES));
  expect(peek()).toEqual([["$120.50", "4", "$482.00"], ["$19.99", "10", "$199.90"], ["$75.00", "0", "$0.00"]]);
  expect(root.querySelector(".tb-peek .tb-hush")?.textContent).toMatch(/^1 of 4 rows stays empty/);
  word("times"); pick("plus");
  expect(words()).toBe("Price plus Stock");
  word("Stock"); pick("Amount");
  expect([words(), peek()[0]]).toEqual(["Price plus Amount", ["$120.50", "$1,482.00", "$1,602.50"]]);
});

it("takes a number or a percentage in place of a column, and the sentence stays right", () => {
  show();
  word("Stock"); pick("A percentage");
  const n = document.querySelector<HTMLInputElement>('[role="dialog"] input') as HTMLInputElement;
  input(n, "1"); input(n, "15");
  expect(words()).toBe("15% of Price");
  act(() => { n.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  word("of"); pick("Price plus 15%");
  expect([words(), peek()[2]]).toEqual(["Price plus 15%", ["$75.00", "$86.25"]]);
});

it("is filled in by plain words while they are typed, and by Return only where they were not sure", () => {
  show();
  input(field(), "10% of am");
  expect(words()).toBe("Price times Stock");
  input(field(), "10% of amount");
  expect([words(), said()]).toEqual(["10% of Amount", ""]);
  input(field(), "price times banana");
  expect([words(), said()]).toEqual(["10% of Amount", ""]);
  enter();
  expect([words(), said()]).toEqual(["10% of Amount", expect.stringMatching(/“banana”/)]);
  input(field(), "Fee = 5% of amount");
  expect([words(), called]).toEqual(["5% of Amount", "Fee"]);
});

it("changes to another kind of column from one list, with an example of each", () => {
  show();
  word("Something else…");
  const list = options().map((o) => o.textContent ?? "");
  expect(list.length).toBeLessThanOrEqual(8);
  pick("Days");
  expect([words(), peek()[0]]).toEqual(["the days from Ordered to Delivered", ["2026-03-02", "2026-03-09", "7"]]);
});

it("writes one thing or another by a condition that is chosen as in a question", () => {
  show();
  input(field(), "'High' when amount is over 100, otherwise 'Low'");
  expect([words(), peek().map((r) => r.at(-1))]).toEqual([expect.stringMatching(/High.*Amount.*100.*Low/), ["High", "High", "Low"]]);
  word("Low");
  input(document.querySelector('[role="dialog"] input') as HTMLInputElement, "Small");
  expect(peek().map((r) => r.at(-1))).toEqual(["High", "High", "Small"]);
});

it("offers no column that is worked out from this one, and refuses it in words too", () => {
  show(TIMES, (c) => c !== 4);
  word("Price");
  expect(options().map((o) => o.textContent).some((t) => t?.includes("Amount"))).toBe(false);
  act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  input(field(), "10% of amount"); enter();
  expect([words(), said()]).toEqual(["Price times Stock", "This would go round in a circle: that column is worked out from this one."]);
});

it("shows what a cell holds as text, never as a part of the page", async () => {
  const { sheetFrom } = await import("./workSheet");
  sheet = await sheetFrom("First,<b>Last</b>\n<img src=x onerror=alert(1)>,<script>x</script>\n");
  show({ do: "join", a: 0, b: 1, between: " " });
  expect([root.querySelector("img, script, b"), peek()[0].at(-1)]).toEqual([null, "<img src=x onerror=alert(1)> <script>x</script>"]);
});
