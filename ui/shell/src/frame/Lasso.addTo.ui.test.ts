// @vitest-environment happy-dom
// "Add to “…”" on the selection card: only when the app named a note, first, saying when it is shared; the press sends nothing.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { addSelection } from "../state/addTo";
import { closeLasso, lassoRun, lassoSelection, openLassoWith, type LassoSelection } from "../state/lasso";
import { WHERE_FROM_LABEL } from "../state/whereFrom";
import { Lasso } from "./Lasso";

const sel: LassoSelection = { app: "dev.mini.reader", appName: "Reader", kind: "text", text: "6.4 metres", rect: { x: 0, y: 0, w: 10, h: 10 }, item: "a" };
let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); closeLasso(); });
const rows = () => [...document.querySelectorAll<HTMLElement>('.ls [role="option"]')].map((r) => r.textContent?.trim());
const open = (s: LassoSelection) => { act(() => openLassoWith(s)); act(() => render(h(Lasso, {}), root)); };

it("stands first, before the shortcuts and the app's own answer, and says that others read the note", () => {
  open(sel);
  const plain = rows();
  act(() => openLassoWith({ ...sel, addTo: { name: "Harbour notes" }, whereFrom: true }));
  expect(rows()).toEqual(["Add to “Harbour notes”", WHERE_FROM_LABEL, ...plain]);
  act(() => openLassoWith({ ...sel, addTo: { name: "Harbour notes", shared: true } }));
  expect(rows()).toEqual(["Add to “Harbour notes” (shared)", ...plain]);
  // A selection the shell cannot send back to a pane has no row.
  act(() => openLassoWith({ ...sel, item: undefined, addTo: { name: "Harbour notes" } }));
  expect(rows()).toEqual(plain);
});

it("a long answer can be scrolled with the keys: its box takes the focus", () => {
  open(sel);
  act(() => { lassoRun.value = { status: "done", answer: "Long. ".repeat(400) } as typeof lassoRun.value; });
  const answer = document.querySelector<HTMLElement>(".ls-answer");
  expect([answer?.tabIndex, answer?.getAttribute("aria-label")]).toEqual([0, "Answer"]);
});

it("asks that pane, closes, and speaks only when the pane gave no answer", async () => {
  const call = vi.fn(async (_item: string, _app: string) => ({ output: { ok: false } })), toast = vi.fn();
  open({ ...sel, addTo: { name: "Harbour notes" } });
  await addSelection({ call, toast });
  expect(call).toHaveBeenCalledExactlyOnceWith("a", "dev.mini.reader");
  expect(lassoSelection.value).toBeNull();
  expect(toast).not.toHaveBeenCalled();
  open({ ...sel, addTo: { name: "Harbour notes" } });
  await addSelection({ call: async () => ({ error: { code: "timeout", message: "" } }), toast });
  expect(toast).toHaveBeenCalledOnce();
  open(sel);
  await addSelection({ call, toast });
  expect(call).toHaveBeenCalledOnce();
});
