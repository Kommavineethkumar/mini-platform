// @vitest-environment happy-dom
// The empty board's card offers Paste only once there is a reason to: shapes copied on this Canvas, or the paste key pressed
// with nothing to show for it. "Add a sticky note" stays its one main button.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FirstRunCard, PASTE_WAIT_MS } from "../src/FirstRun";
import { TOOL_ENTRIES } from "../src/kinds";
import { MENU_SHORTCUT } from "../src/navigation";

const el = document.createElement("div");
document.body.append(el);
const onPaste = vi.fn();
const show = (o: { show?: boolean; copied?: string | null } = {}) => act(() => { render(<FirstRunCard show={o.show ?? true} copied={o.copied} tools={TOOL_ENTRIES} menuShortcut={MENU_SHORTCUT} onFirstStep={() => {}} onStarter={() => {}} onPaste={onPaste} />, el); });
const buttons = () => [...el.querySelectorAll<HTMLButtonElement>(".first-run-go button")];
const names = () => buttons().map((b) => b.textContent);
const pressPaste = (on: EventTarget = document.body) => act(() => { on.dispatchEvent(new KeyboardEvent("keydown", { key: "v", metaKey: true, bubbles: true })); });
beforeEach(() => { vi.useFakeTimers(); onPaste.mockClear(); });
afterEach(() => { act(() => { render(null, el); }); vi.useRealTimers(); });

it("has its main button alone until there is something to paste, and then names it", () => {
  show();
  expect(names()).toEqual(["Add a sticky note"]);
  show({ copied: "3 shapes" });
  expect(names()).toEqual(["Add a sticky note", "Paste 3 shapes"]);
  act(() => { buttons()[1]?.click(); });
  expect(onPaste).toHaveBeenCalledOnce();
});

it("offers a plain Paste after the paste key left the board empty, not while a paste may still land", () => {
  show();
  pressPaste();
  expect(names()).toEqual(["Add a sticky note"]);
  act(() => { vi.advanceTimersByTime(PASTE_WAIT_MS); });
  expect(names()).toEqual(["Add a sticky note", "Paste"]);
  // The paste landed after all, or the board filled another way: the next empty board starts plain.
  show({ show: false });
  show();
  expect(names()).toEqual(["Add a sticky note"]);
});

it("does not change on its way out", () => {
  show({ copied: "3 shapes" });
  show({ show: false, copied: null });
  expect(names()).toEqual(["Add a sticky note", "Paste 3 shapes"]);
  act(() => { vi.advanceTimersByTime(PASTE_WAIT_MS); });
  expect(names()).toEqual([]);
});
