// @vitest-environment happy-dom
// Intent tiling (Labs): a plan read against one set of open views is not applied after those views changed, and
// Undo arrangement stops being offered once its ten minutes have passed (even though no signal changes then).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NOTES_APP, TERMINAL_APP, BROWSER_APP, UNDO_MS } from "./intentTile";
import { __resetIntentTileForTests, arrangeIntent, previewIntent, undoOffered } from "./intentTileStore";
import { labIntentTile } from "./labs";
import type { ShellLayout } from "./layout";
import { emptyHistory } from "./layoutHistory";
import { apps, focusedId, layout, layoutHistory, toasts, winW } from "./store";

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as unknown as (typeof apps.value)[number];
const two: ShellLayout = { mode: 2, items: [{ id: "n1", appId: NOTES_APP, viewId: "main", slot: "pane" }, { id: "t1", appId: TERMINAL_APP, viewId: "main", slot: "pane" }] };
const one: ShellLayout = { mode: 1, items: [{ id: "t1", appId: TERMINAL_APP, viewId: "main", slot: "pane" }] };

beforeEach(() => {
  localStorage.clear();
  __resetIntentTileForTests();
  labIntentTile.value = true;
  toasts.value = [];
  winW.value = 1600;
  apps.value = [app(NOTES_APP, "Notes"), app(BROWSER_APP, "Browser"), app(TERMINAL_APP, "Terminal")];
  focusedId.value = "t1";
  layoutHistory.value = emptyHistory;
});
afterEach(() => {
  __resetIntentTileForTests();
  labIntentTile.value = false;
  apps.value = [];
  vi.restoreAllMocks();
});

describe("intent tiling, staleness", () => {
  it("does not apply a plan that names a view which has since been closed", () => {
    layout.value = two;
    const p = previewIntent("notes and terminal");
    expect(p?.result.ok).toBe(true);
    if (!p?.result.ok) return;
    layout.value = one; // the Notes view is closed after the words were read
    expect(arrangeIntent(p.result.plan)).toBe(false);
    expect(layout.value).toEqual(one);
    expect(toasts.value.at(-1)?.text).toContain("changed since this was read");
  });

  it("stops offering Undo arrangement after ten minutes", () => {
    layout.value = two;
    const p = previewIntent("just notes");
    expect(p?.result.ok).toBe(true);
    if (!p?.result.ok) return;
    expect(arrangeIntent(p.result.plan)).toBe(true);
    expect(undoOffered()).toBe(true);
    const later = Date.now() + UNDO_MS + 1000;
    vi.spyOn(Date, "now").mockReturnValue(later);
    expect(undoOffered()).toBe(false);
  });
});
