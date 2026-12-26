// @vitest-environment happy-dom
// Settings by keyboard alone: a switch that saves keeps the keyboard, Tab goes on from it meanwhile, and a row that goes hands it on.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { must } from "../../testSupport";
import { useKeepKeyboard } from "./keepKeyboard";
import { MoreOptions, Setting, SettingGroup } from "./SettingsUi";

let root: HTMLElement;
interface Row { id: string; off?: boolean }
function Page({ rows, folded }: { rows: Row[]; folded?: Row[] }) {
  const box = useRef<HTMLDivElement>(null);
  useKeepKeyboard(box);
  const row = (r: Row) => h(Setting, { key: r.id, id: r.id, title: r.id, control: h("button", { type: "button", disabled: r.off, "aria-label": r.id }) });
  return h("div", { ref: box }, h(SettingGroup, { title: "Card" }, rows.map(row), folded && h(MoreOptions, {}, folded.map(row))));
}
const draw = (rows: Row[], folded?: Row[]) => act(async () => { render(h(Page, { rows, folded }), root); });
const button = (id: string) => must(root.querySelector<HTMLElement>(`button[aria-label="${id}"]`), id);
const at = () => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.tagName;
const putDown = () => act(async () => { (document.activeElement as HTMLElement).blur(); });
/** What a browser does to a control that is disabled while it has focus, and happy-dom does not: nothing has the keyboard. */
const drop = () => {
  const el = document.activeElement as HTMLElement;
  const free = vi.spyOn(document, "activeElement", "get").mockReturnValue(document.body);
  const focus = HTMLElement.prototype.focus;
  vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function (this: HTMLElement, o) { free.mockRestore(); focus.call(this, o); });
  return act(async () => { el.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: null })); });
};
const tab = (shiftKey = false) => act(async () => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true })); });
const three = (off?: string): Row[] => ["one", "two", "three"].map((id) => ({ id, off: id === off }));

beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { vi.restoreAllMocks(); act(() => render(null, root)); root.remove(); });

it("a switch that is off limits while it saves has the keyboard again afterwards", async () => {
  await draw(three());
  button("two").focus();
  await draw(three("two")); await drop();
  expect(at()).toBe("BODY");
  await draw(three());
  await vi.waitFor(() => expect(at()).toBe("two"));
});

it("Tab and Shift+Tab go on from a control that cannot be used", async () => {
  await draw(three());
  for (const [back, to] of [[false, "three"], [true, "one"]] as const) {
    await draw(three());
    vi.restoreAllMocks();
    button("two").focus();
    await draw(three("two")); await drop();
    await tab(back);
    expect(at()).toBe(to);
  }
});

it("a row that is removed hands the keyboard to the next, and the last one to the row before", async () => {
  await draw(three());
  button("two").focus();
  await draw([{ id: "one" }, { id: "three" }]);
  await vi.waitFor(() => expect(at()).toBe("three"));
  await draw([{ id: "one" }]);
  await vi.waitFor(() => expect(at()).toBe("one"));
});

it("does not take the keyboard back once the person has put it down or somewhere else", async () => {
  await draw(three());
  button("two").focus();
  await putDown();
  await draw(three("one")); await draw(three());
  expect(at()).toBe("BODY");
  button("two").focus();
  await draw(three("two")); await drop();
  button("three").focus();
  await draw(three());
  expect(at()).toBe("three");
});

it("skips what is in a closed fold, and stops at the fold itself", async () => {
  await draw([{ id: "one" }], [{ id: "inside" }]);
  button("one").focus();
  await draw([{ id: "one", off: true }], [{ id: "inside" }]); await drop();
  await tab();
  expect(document.activeElement?.tagName).toBe("SUMMARY");
});

it("a Tab away from a control goes through when something beside it is taken away in the same moment, as a \"?\" takes its bubble", async () => {
  await draw(three());
  const el = button("two");
  const tip = must(el.closest(".set-row")).appendChild(document.createElement("span"));
  await act(async () => { el.focus(); });
  // WebKit: the control has lost the keyboard, the next one does not have it yet, and nothing has said so to the page.
  const nowhere = vi.spyOn(document, "activeElement", "get").mockReturnValue(document.body);
  const taken = vi.spyOn(HTMLElement.prototype, "focus");
  await act(async () => { tip.remove(); await new Promise((r) => setTimeout(r)); });
  expect(taken).not.toHaveBeenCalled();
  nowhere.mockRestore();
});
