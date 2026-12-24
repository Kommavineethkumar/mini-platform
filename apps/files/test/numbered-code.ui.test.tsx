// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { NumberedCode } from "../src/NumberedCode";

const draw = async (text: string) => { const host = document.createElement("div"); await act(() => render(<NumberedCode text={text} />, host)); return host; };

it("keeps each number on its own line, and the text whole", async () => {
  const host = await draw("first\n\nthird");
  expect([...host.querySelectorAll(".code-line")].map((l) => l.textContent)).toEqual(["first\n", "\n", "third"]);
  expect(host.textContent).toBe("first\n\nthird");
});

it("does not wrap a very long file, whose numbers stand in one column", async () => {
  const text = Array.from({ length: 5001 }, (_, i) => `line ${i}`).join("\n"), host = await draw(text);
  expect(host.querySelector(".code.unwrapped")?.textContent).toBe(text);
  expect(host.querySelector(".line-numbers")?.textContent?.endsWith("\n5001")).toBe(true);
});
