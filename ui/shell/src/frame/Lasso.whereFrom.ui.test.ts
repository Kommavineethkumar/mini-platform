// @vitest-environment happy-dom
// "Where does this come from?" on the selection card: only when the app said it can answer, and only a press asks it.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { closeLasso, lassoSelection, openLassoWith, type LassoSelection } from "../state/lasso";
import { askWhereFrom, WHERE_FROM_LABEL } from "../state/whereFrom";
import { Lasso } from "./Lasso";

const sel: LassoSelection = { app: "dev.mini.agent", appName: "Agent", kind: "text", text: "6.4 metres", rect: { x: 0, y: 0, w: 10, h: 10 }, item: "a" };
let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); closeLasso(); });
const rows = () => [...document.querySelectorAll<HTMLElement>('.ls [role="option"]')].map((r) => r.textContent?.trim());
const open = (s: LassoSelection) => { act(() => openLassoWith(s)); act(() => render(h(Lasso, {}), root)); };

it("has the row only for words the app can answer for, once, ahead of the shortcuts", () => {
  open(sel);
  const plain = rows();
  expect(plain).not.toContain(WHERE_FROM_LABEL);
  act(() => openLassoWith({ ...sel, whereFrom: true }));
  expect(rows()).toEqual([WHERE_FROM_LABEL, ...plain]);
});

it("asks that pane with nothing in the command, closes, and says when the words are gone", async () => {
  const call = vi.fn(async (_item: string, _app: string) => ({ output: { ok: true } })), toast = vi.fn();
  open({ ...sel, whereFrom: true });
  await askWhereFrom({ call, toast });
  expect(call).toHaveBeenCalledExactlyOnceWith("a", "dev.mini.agent");
  expect(lassoSelection.value).toBeNull();
  expect(toast).not.toHaveBeenCalled();
  open({ ...sel, whereFrom: true });
  await askWhereFrom({ call: async () => ({ output: { ok: false } }), toast });
  expect(toast).toHaveBeenCalledOnce();
  open(sel);
  await askWhereFrom({ call, toast });
  expect(call).toHaveBeenCalledOnce();
});
