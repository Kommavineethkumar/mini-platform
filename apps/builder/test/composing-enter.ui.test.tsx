// @vitest-environment happy-dom
// Words written with an input method (Japanese, Chinese, Korean): the Enter that takes a suggested word is part of the typing. It opens
// no app and keeps no value; the next Enter does.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DataValues } from "../src/ui/DataValues";
import { ReadyShelf } from "../src/ui/ReadyShelf";
import { StartScreen } from "../src/ui/StartScreen";

let root: HTMLElement;
beforeEach(() => { Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 900 }); root = document.body.appendChild(document.createElement("div")); });
afterEach(() => { render(null, root); root.remove(); });
const field = (sel: string) => { const f = document.querySelector<HTMLInputElement>(sel); if (!f) throw new Error(`no ${sel}`); return f; };
const type = (sel: string, words: string) => act(async () => { const f = field(sel); f.focus(); f.value = words; f.dispatchEvent(new Event("input", { bubbles: true })); });
const press = (sel: string, key: string, composing: boolean) => act(async () => { field(sel).dispatchEvent(new KeyboardEvent("keydown", { key, isComposing: composing, bubbles: true, cancelable: true })); });

it("in the search of your apps", async () => {
  const onOpenApp = vi.fn(), sel = '[aria-label="Search your apps"]';
  const apps = ["習慣", "習字", "予算", "献立"].map((name, i) => ({ id: `a${i}`, name, blueprint: "quick" as const, updatedAt: 9 - i }));
  await act(async () => { render(h(StartScreen, { model: null, onSend: vi.fn(), onContinue: vi.fn(), onOpenApp, apps }), root); });
  await type(sel, "習");
  await press(sel, "Enter", true); await press(sel, "Escape", true);
  expect([onOpenApp.mock.calls.length, field(sel).value]).toEqual([0, "習"]);
  await press(sel, "Enter", false);
  expect(onOpenApp).toHaveBeenCalledOnce();
});

it("in the search of the ready-made apps", async () => {
  const sel = '[aria-label="Search ready-made apps"]', listed = () => !!document.querySelector(sel);
  await act(async () => { render(h(ReadyShelf, { theme: "light", onUse: vi.fn(async () => {}), onDescribe: vi.fn(), onClose: vi.fn() }), root); });
  await type(sel, "stock list"); await press(sel, "Enter", true);
  expect(listed()).toBe(true);
  await press(sel, "Enter", false);
  expect(listed()).toBe(false);
});

it("in a value of Saved data", async () => {
  const onChange = vi.fn(), sel = ".bd-dv-value-body input";
  await act(async () => { render(h(DataValues, { values: [{ key: "shop", name: "Shop", value: { title: "old" }, raw: false }], find: "", onChange, onDelete: vi.fn() }), root); });
  await type(sel, "新しい"); await press(sel, "Enter", true);
  expect(onChange).not.toHaveBeenCalled();
  await press(sel, "Escape", true);
  expect(field(sel).value).toBe("新しい");
  await press(sel, "Enter", false);
  expect(onChange).toHaveBeenCalledOnce();
});
