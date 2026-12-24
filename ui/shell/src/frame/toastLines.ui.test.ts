// @vitest-environment happy-dom
import { render, h, Fragment } from "preact";
import { expect, it } from "vitest";
import { toastLines } from "./toastLines";

it("keeps a notice of one line as it is", () => {
  expect(toastLines("Saved")).toEqual({ text: "Saved" });
  expect(toastLines("")).toEqual({ text: "" });
});
it("lists the lines after the first, as text", () => {
  const { text, detail } = toastLines("Daily summary: 2 routines ran\nA: <b>done</b>\n\nB: done");
  expect(text).toBe("Daily summary: 2 routines ran");
  const root = document.createElement("div");
  render(h(Fragment, null, detail), root);
  expect([...root.children].map((c) => c.textContent)).toEqual(["A: <b>done</b>", "B: done"]);
  expect(root.querySelector("b")).toBeNull();
});
