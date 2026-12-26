// @vitest-environment happy-dom
// Builder for a screen reader: a value (light or dark, a typeface) is picked in a radio group, and the parts of a kit stay tabs.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it } from "vitest";
import { forgetDraft, KitMaker } from "../src/ui/KitMaker";
import { LookPanel } from "../src/ui/LookPanel";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { void act(() => render(null, root)); root.remove(); forgetDraft(); });
const checked = (name: string) => [...document.querySelectorAll(`[role="radiogroup"][aria-label="${name}"] [role="radio"]`)].map((r) => `${r.textContent}${r.getAttribute("aria-checked") === "true" ? " (chosen)" : ""}`);

it("picks light or dark for a kit, while its parts are tabs", async () => {
  await act(async () => { render(<KitMaker shelf={null} />, root); });
  expect(checked("Preview")).toEqual(["Light (chosen)", "Dark"]);
  expect(root.querySelector('[role="tablist"][aria-label="Part of the kit"]')).not.toBeNull();
});

it("picks an app's typeface", async () => {
  await act(async () => { render(<LookPanel html="<!doctype html><html><head></head><body></body></html>" x={0} y={0} show={() => {}} onKeep={() => {}} onClose={() => {}} />, root); });
  expect(checked("Typeface").filter((t) => t.endsWith("(chosen)"))).toHaveLength(1);
});
