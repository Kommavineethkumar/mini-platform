// @vitest-environment happy-dom
// A long run of added or removed words in "What changed": a row shows its start, in a script with no spaces too.
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
vi.mock("@mini/sdk", () => ({ mini: { on: () => () => {}, handle: () => () => {}, ui: {}, typed: () => ({ call: () => new Promise(() => {}) }), fs: {} } }));
import { Words } from "../src/labs/ComparePanel";

const shown = async (text: string) => {
  const host = document.createElement("div");
  await act(async () => { render(<Words segments={[{ kind: "ins", text }]} />, host); });
  const words = host.querySelector("ins")?.textContent ?? "";
  render(null, host);
  return words;
};

it("shows the start of a long run, cut between words where there are any", async () => {
  expect(await shown("合同自签订之日起生效。")).toBe("合同自签订之日起生效。");
  expect(await shown("合".repeat(5000))).toBe(`${"合".repeat(420)}…`);
  expect(await shown(`第3条 ${"合".repeat(5000)}`)).toBe(`第3条 ${"合".repeat(416)}…`);
  expect(await shown(`a${"\u{20bb7}".repeat(5000)}`)).toBe(`a${"\u{20bb7}".repeat(209)}…`);
  expect(await shown("word ".repeat(1000))).toBe(`${"word ".repeat(84).trimEnd()}…`);
});
