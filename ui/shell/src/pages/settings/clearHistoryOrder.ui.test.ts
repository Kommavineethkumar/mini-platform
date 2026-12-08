// @vitest-environment happy-dom
// Privacy and data → Delete browsing data: the Time range control sits before the "Delete history" button it applies to.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { ClearHistory } from "./Privacy";

let root: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h(ClearHistory, {}), root));
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.unstubAllGlobals(); });

it("puts the time range before the Delete history button", () => {
  const range = root.querySelector('[data-setting="delete-history-range"]');
  const del = root.querySelector('[data-setting="delete-history"]');
  expect(range).not.toBeNull();
  expect(del).not.toBeNull();
  expect(range!.compareDocumentPosition(del!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const button = [...root.querySelectorAll("button")].find((b) => b.textContent === "Delete history")!;
  const segment = root.querySelector('[aria-label="Time range"]')!;
  expect(segment.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});
