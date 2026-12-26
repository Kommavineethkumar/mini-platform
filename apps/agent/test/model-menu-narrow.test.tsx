// @vitest-environment happy-dom
// The model menu in a narrow pane: it opens at its button and moves left far enough to stay whole (`Pop` in Composer.tsx).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { Controller } from "../src/ui/controller";
import { Composer } from "../src/ui/parts";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => { render(null, root); vi.restoreAllMocks(); });

function controller() {
  const mini = {
    context: { workspace: "local:w" }, settings: {}, on: () => () => {},
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {} },
    model: { models: async () => [] }, cap: async () => ({}), actions: { list: async () => [] },
    ui: { setTitle() {}, island() {}, openView() {}, toast() {} }, invoke: async () => ({ status: "ok", output: {} }),
  };
  return new Controller(mini as never, { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "local:w" } } as never);
}

/** Open the menu with its button `at` px from the left of a pane `pane` px wide, and say how far it moved. */
async function moved(pane: number, at: number): Promise<{ left: number; menu: HTMLElement }> {
  vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(pane);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const x = at + (Number.parseFloat(this.style.left) || 0), width = Math.min(300, pane - 24);
    return { x, y: 0, left: x, right: x + width, top: 0, bottom: 100, width, height: 100, toJSON: () => ({}) } as DOMRect;
  });
  const c = controller();
  await act(async () => { render(<Composer c={c} s={c.state} />, root); });
  await act(async () => { root.querySelector<HTMLButtonElement>('button[aria-label^="Model:"]')?.click(); });
  const menu = root.querySelector<HTMLElement>('[role="dialog"][aria-label="Model and effort"]');
  if (!menu) throw new Error("The model menu did not open");
  return { left: Number.parseFloat(menu.style.left), menu };
}

it("moves left in a side panel so its right half is in sight", async () => {
  // 420 px wide, the button 195 px in (as it was seen cut off): 195 + 300 would end 75 px outside.
  const { left } = await moved(420, 195);
  expect(195 + left + 300).toBeLessThanOrEqual(420);
  expect(195 + left).toBeGreaterThanOrEqual(12);
});

it("stays at its button where there is room", async () => {
  expect((await moved(1000, 195)).left).toBe(0);
});

it("is placed again when the pane is made narrower while it is open", async () => {
  const { menu } = await moved(1000, 195);
  vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(420);
  window.dispatchEvent(new Event("resize"));
  expect(195 + Number.parseFloat(menu.style.left) + 300).toBeLessThanOrEqual(420);
});

it("keeps Tab inside while it is open, so Escape still closes it", async () => {
  const { menu } = await moved(1000, 195);
  const stops = [...menu.querySelectorAll<HTMLElement>("button:not(:disabled),[tabindex='0']")].filter((x) => x.tabIndex >= 0);
  const last = stops[stops.length - 1] ?? menu;
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as never); // no layout here: everything shows
  last.focus();
  const tab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
  await act(async () => { last.dispatchEvent(tab); });
  expect(tab.defaultPrevented).toBe(true);
  expect(menu.contains(document.activeElement)).toBe(true);
});
