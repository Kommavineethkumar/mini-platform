// @vitest-environment happy-dom
// Tint's pane strip: the "More actions" menu is the focused app's, so only the focused pane's strip offers it. In the other pane it
// listed that app's actions under the wrong pane and vanished on the press (the press moves the focus there first).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

vi.mock("../actions", async (orig) => {
  const m = await orig<typeof import("../actions")>();
  return { ...m, MoreActionsButton: () => h("button", { "aria-label": "More actions" }), useSplit: () => null };
});
vi.mock("../FrameField", () => ({ NAV_COLLAPSE_BELOW: 460, FrameField: ({ itemsEnd }: { itemsEnd?: unknown }) => h("div", null, itemsEnd as never) }));

const { TintPaneHead } = await import("./TintFrame");
const item = { id: "p1", appId: "dev.mini.notes", viewId: "main", slot: "pane" } as never;

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); });

const count = (props: { focusedPane: boolean; multi: boolean }) => {
  act(() => { render(h(TintPaneHead, { item, pos: "first", onPointerDown: () => {}, ...props } as never), root); });
  return root.querySelectorAll('[aria-label="More actions"]').length;
};

it("offers More actions in the focused pane and in a lone pane", () => {
  expect(count({ focusedPane: true, multi: true })).toBe(1);
  expect(count({ focusedPane: false, multi: false })).toBe(1);
});
it("does not offer it in an unfocused pane beside another", () => {
  expect(count({ focusedPane: false, multi: true })).toBe(0);
});
