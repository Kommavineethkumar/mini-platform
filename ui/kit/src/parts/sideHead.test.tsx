// @vitest-environment happy-dom
// The heading over a group in a side list: words, or a button that folds the group and then says how many it holds.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SideHead } from "./sideHead";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); });
const head = () => root.firstElementChild as HTMLElement;

it("is plain words without a way to fold it", () => {
  act(() => render(<SideHead title="Pinned" count={3} attrs={{ "data-flip-key": "head:Pinned" }} />, root));
  expect(head().tagName).toBe("DIV");
  expect(head().textContent).toBe("Pinned");
  expect(head().dataset.flipKey).toBe("head:Pinned");
});

it("folds and opens, and says how many rows are folded away", () => {
  const toggled = vi.fn();
  act(() => render(<SideHead title="Billing" icon="folder" count={3} open onToggle={toggled} />, root));
  expect(head().getAttribute("aria-expanded")).toBe("true");
  expect(head().textContent).toBe("Billing");
  act(() => head().click());
  expect(toggled).toHaveBeenCalledExactlyOnceWith(false);
  act(() => render(<SideHead title="Billing" icon="folder" count={3} open={false} onToggle={toggled} />, root));
  expect(head().getAttribute("aria-expanded")).toBe("false");
  expect(head().getAttribute("aria-label")).toBe("Billing, 3");
  expect(head().querySelector(".mini-sh-n")?.textContent).toBe("3");
});

it("counts what waits on the person", () => {
  act(() => render(<SideHead title="Needs you" count={2} tone="attention" />, root));
  expect(head().dataset.tone).toBe("attention");
  expect(head().querySelector(".mini-sh-n")?.textContent).toBe("2");
});

it("takes its colours from tokens only", () => {
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "sideHead.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
});
