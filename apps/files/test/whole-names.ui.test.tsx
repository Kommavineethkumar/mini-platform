// @vitest-environment happy-dom
// A long name is drawn in two parts so that its end stays in sight. Read aloud it is one name: two parts would be read as two words.
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";

vi.mock("@mini/sdk", () => ({ mini: { context: { workspace: "w" }, on: () => () => {}, typed: () => ({ call: async () => ({}) }), ui: {} } }));
import { Name } from "../src/start/StartPage";

it("the start page says a long name whole, and a short one is only its text", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  await act(() => render(<><Name path="Bills/Electricity bill.pdf" /><Name path="a.md" /></>, root));
  const [long, short] = [...root.querySelectorAll(".start-name")];
  expect([long?.children.length, long?.textContent, long?.getAttribute("aria-label")]).toEqual([2, "Electricity bill.pdf", "Electricity bill.pdf"]);
  expect([short?.textContent, short?.getAttribute("aria-label")]).toEqual(["a.md", null]);
});
