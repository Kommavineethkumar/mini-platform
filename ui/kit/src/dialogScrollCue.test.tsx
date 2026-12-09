// @vitest-environment happy-dom
// Dialog's scrolling body carries the same scroll cue as Sheet: the mark appears while rows are hidden below, so the CSS fades the cut row.
import { afterEach, beforeEach, expect, it } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Dialog } from "./components";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); });

it("marks data-more-bottom on a Dialog body with hidden rows, and the CSS fades it", async () => {
  await act(() => { render(h(Dialog, { title: "Keyboard shortcuts", onClose: () => {} }, h("p", null, "row")), root); });
  const db = root.querySelector<HTMLElement>(".mini-dialog .db")!;
  Object.defineProperty(db, "scrollHeight", { configurable: true, value: 900 });
  Object.defineProperty(db, "clientHeight", { configurable: true, value: 300 });
  db.scrollTop = 0;
  await act(() => { db.dispatchEvent(new Event("scroll")); });
  expect(db.hasAttribute("data-more-bottom")).toBe(true);
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "tokens.css"), "utf8");
  expect(css).toMatch(/\.mini-dialog \.db\[data-more-bottom\][^{]*\{[^}]*mask-image/);
  expect(css).toMatch(/\.qs-body\[data-more-bottom\][^{]*\{[^}]*mask-image/);
});
