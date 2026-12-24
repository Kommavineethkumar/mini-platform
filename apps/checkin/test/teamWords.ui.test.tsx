// @vitest-environment happy-dom
// The team's own words in a check-in: marked once in the whole of it, as it was written and at a glance.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@mini/sdk", () => ({ mini: { on: () => () => {}, words: { list: () => [{ id: "w:1", word: "NPI", means: "New product introduction" }], onChange: () => () => {}, open: vi.fn() } } }));
import { GlanceBody, WrittenBody } from "../src/GlanceBody";
import { body } from "./labsHarness";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => { act(() => render(null, root)); });
const marks = () => [...root.querySelectorAll(".mini-word")].map((m) => [m.textContent, m.closest("p, li")?.textContent]);
const text = body("- Sent the NPI plan", "- Second NPI round", "");

it("marks it where it is said first", async () => {
  await act(() => render(<WrittenBody body={text} />, root));
  expect(marks()).toEqual([["NPI", "- Sent the NPI plan"]]);
  await act(() => render(<GlanceBody body={text} query="" marked={false} />, root));
  expect(marks()).toEqual([["NPI", "Sent the NPI plan"]]);
});
it("marks a check-in of one line too", async () => {
  await act(() => render(<WrittenBody body="NPI is done" />, root));
  expect(root.innerHTML).toMatch(/^<p class="body"><span[^>]*>NPI<\/span> is done<\/p>$/);
});
