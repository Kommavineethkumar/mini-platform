// @vitest-environment happy-dom
import { expect, it } from "vitest";
import { stepsView } from "../src/core/app/steps";

it("styles the record steps progress bar with the shared pill and duration scale", () => {
  // This reads only the stylesheet returned by the same generated page renderer.
  // Neither a record nor a host is needed to construct its CSS.
  const words = { say: (text: string) => text } as Parameters<typeof stepsView>[2];
  const { css } = stepsView(document, [], words, () => { throw new Error("Unexpected record access"); });
  expect(css).toContain(".steps .bar{height:.375rem;border-radius:var(--r-pill,999px);");
  expect(css).toContain(".steps .bar i{display:block;height:100%;border-radius:inherit;background:var(--accent);transition:width calc(2 * var(--dur-base,100ms)) ease-out}");
  expect(css).toContain("@media (prefers-reduced-motion:reduce){.steps .bar i{transition:none}}");
});
