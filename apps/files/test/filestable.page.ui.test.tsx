// @vitest-environment happy-dom
// Make a table from these files (Labs): a PDF's page is drawn as a picture, so a screen reader is given the words of the page as well.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { paperOf } from "../src/filestable/paper";
import { SourcePanel } from "../src/filestable/SourcePanel";
import { press } from "./menus";

vi.mock("../src/api", () => ({ explain: (e: unknown) => String((e as Error).message), api: {} }));
const run = (text: string, x: number, base: number) => ({ text, x, base, w: text.length * 5, h: 10 });
const paper = paperOf([
  { w: 600, h: 800, runs: [run("Invoice 104", 40, 50), run("Total", 40, 90), run("88.00", 400, 90)] },
  { w: 600, h: 800, runs: [run("Thank you", 40, 50)] },
]);
vi.mock("../src/filestable/read", () => ({ openSource: async () => ({ kind: "pages", paper, count: 2, draw: async () => ({ url: "data:image/x,page", ratio: 0.75 }), close: () => {} }) }));

const root = document.body.appendChild(document.createElement("div"));
afterEach(() => act(() => render(null, root)));
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((done) => setTimeout(done)); }); };

it("gives a screen reader the words of the page that is shown, line by line", async () => {
  const item = { path: "a.pdf", name: "a.pdf", kind: "file", size: 1 };
  await act(() => render(<SourcePanel item={item} />, root)); await settle();
  const said = () => [...root.querySelectorAll(".ft-page .sr-only > p")].map((p) => p.textContent);
  expect(root.querySelector(".ft-page > img")?.getAttribute("alt")).toBe("Page 1");
  expect(said()).toEqual(["Invoice 104", "Total  88.00"]);
  await press(root.querySelector<HTMLElement>('[aria-label="Next page"]')); await settle();
  expect(said()).toEqual(["Thank you"]);
});
