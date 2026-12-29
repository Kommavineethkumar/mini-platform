// @vitest-environment happy-dom
// Only passive in-memory suggestion labels; putting or closing a link is forbidden.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
const fake = vi.hoisted(() => ({ forbidden: vi.fn(() => { throw new Error("Unexpected link, host or mutation"); }) }));
vi.mock("@mini/kit", () => ({ Button: (p: { children?: unknown }) => h("button", {}, p.children as string), Icon: () => null }));
vi.mock("@mini/sdk", () => ({ mini: { cap: fake.forbidden, call: fake.forbidden } }));
import { LinkField } from "../src/format/LinkField";
const A = "Fiction Alpha", B = "Fiction Beta", C = "Fiction Gamma";
let host: HTMLDivElement;
const show = async (titles: string[]) => { await act(async () => { render(h(LinkField, { start: "Fiction", linked: false, titles, onPut: fake.forbidden, onClose: fake.forbidden }), host); }); };
const need = <T>(value: T | null | undefined, what: string): T => {
  if (value === null || value === undefined) throw new Error(`Missing ${what}`);
  return value;
};
const input = () => need(host.querySelector<HTMLInputElement>('input[role="combobox"]'), "link suggestion input");
const chosen = () => {
  const id = input().getAttribute("aria-activedescendant");
  const picked = [...host.querySelectorAll<HTMLElement>('[role="option"][aria-selected="true"]')];
  expect(picked.length).toBe(id ? 1 : 0);
  if (!id) return null;
  expect(picked[0]?.id).toBe(id);
  return picked[0]?.querySelector(".t")?.textContent;
};
const key = async (k: string) => {
  const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true });
  await act(async () => { input().dispatchEvent(e); });
  expect(e.defaultPrevented).toBe(true);
};
beforeEach(() => {
  fake.forbidden.mockClear();
  host = document.createElement("div"); document.body.append(host);
});
afterEach(async () => {
  await act(async () => { render(null, host); });
  host.remove();
  expect(fake.forbidden).not.toHaveBeenCalled();
});
describe("format link suggestions keep the chosen visible title", () => {
  it("a keyboard-chosen title stays selected when results reorder", async () => {
    await show([A, B, C]); expect(chosen()).toBe(A);
    await key("ArrowDown"); expect(chosen()).toBe(B);
    await show([C, A, B]);
    expect(chosen()).toBe(B);
  });
  it("a removed choice has no active descendant, even when that label later reappears", async () => {
    await show([A, B, C]); await key("ArrowDown"); expect(chosen()).toBe(B);
    await show([A, C]); const removed = chosen();
    await show([C, B, A]); const returned = chosen();
    expect(removed).toBeNull(); expect(returned).toBeNull();
    await key("ArrowDown"); expect(chosen()).toBe(C);
    await key("ArrowUp"); expect(chosen()).toBe(A);
  });
  it("a hovered selection follows that label and retires when it is no longer visible", async () => {
    await show([A, B, C]);
    await act(async () => { need([...host.querySelectorAll('[role="option"]')][2], "third link suggestion").dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); });
    expect(chosen()).toBe(C);
    await show([C, A, B]); const same = chosen();
    await show([A, B]); const removed = chosen();
    expect(same).toBe(C); expect(removed).toBeNull();
  });
  it("implicit first suggestion follows current results, typing resets the explicit choice and arrows wrap", async () => {
    await show([A, B, C]); expect(chosen()).toBe(A);
    await show([B, A, C]); expect(chosen()).toBe(B);
    await key("ArrowUp"); expect(chosen()).toBe(C);
    await act(async () => { input().value = "Fiction A"; input().dispatchEvent(new InputEvent("input", { bubbles: true })); });
    expect(chosen()).toBe(A);
    expect(input().value).toBe("Fiction A");
  });
});
