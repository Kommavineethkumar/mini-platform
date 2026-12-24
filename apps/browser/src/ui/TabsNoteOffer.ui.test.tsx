// @vitest-environment happy-dom
// "Save your open tabs in a note every week?" after "Bookmark all tabs": once, for where the person is, with nothing of the tabs sent.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ kept: new Map<string, unknown>(), apps: [] as unknown, openView: vi.fn() }));
vi.mock("../mini", () => ({ mini: { context: { workspace: "w" }, kv: { get: async (k: string) => h.kept.get(k), set: async (k: string, v: unknown) => { h.kept.set(k, v); } }, request: async () => h.apps, ui: { openView: h.openView } } }));
vi.mock("../state", async () => { const { signal } = await import("@preact/signals"); return { tabs: signal({ activeId: "a", tabs: [{ id: "a", url: "https://secret.example/", title: "Secret" }] }) }; });
const { TabsNoteOffer } = await import("./TabsNoteOffer");
const { offerTabsNote, tabsNoteOffer } = await import("../tabsNoteOffer");
const { tabs } = await import("../state");

const root = document.body.appendChild(document.createElement("div"));
const button = (name: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === name || b.getAttribute("aria-label") === name);
const offer = () => act(async () => { await offerTabsNote(); });
beforeEach(async () => { h.kept.clear(); h.openView.mockClear(); tabsNoteOffer.value = null; tabs.value = { ...tabs.value, activeId: "a" }; h.apps = [{ id: "dev.mini.recipes" }, { id: "dev.mini.notes" }]; await act(() => render(<TabsNoteOffer />, root)); });
afterEach(async () => { await act(() => render(null, root)); });

it("opens Recipes with the recipe on Fridays, and nothing of the tabs", async () => {
  await offer();
  expect(root.textContent).toContain("Save your open tabs in a note every week?");
  await act(async () => { button("Set it up…")?.click(); });
  expect(h.openView.mock.calls).toEqual([[{ app: "dev.mini.recipes", view: "main", slot: "pane", params: { recipeId: "tabs-to-note", routine: { onlyOne: true, schedule: { kind: "days", days: [5], at: "17:00" } } } }]]);
  expect(root.textContent).toBe("");
  await offer();
  expect(root.textContent).toBe("");
});
it("goes with “Not now” for good, and when the person goes on to another tab", async () => {
  await offer();
  await act(async () => { button("Not now")?.click(); });
  expect(root.textContent).toBe("");
  await offer();
  expect(root.textContent).toBe("");
  h.kept.clear(); await offer();
  expect(root.textContent).not.toBe("");
  await act(async () => { tabs.value = { ...tabs.value, activeId: "b" }; });
  expect(root.textContent).toBe("");
  expect(tabsNoteOffer.value).toBeNull();
});
it("is not there without Notes, which the recipe writes in", async () => {
  h.apps = [{ id: "dev.mini.recipes" }];
  await offer();
  expect(root.textContent).toBe("");
});
