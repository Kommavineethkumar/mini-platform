// @vitest-environment happy-dom
// Flows SHL-15 and SHL-19 (state/savedLayouts.ts, state/sharedLayouts.ts): rename a saved layout with plain refusals,
// Undo after Delete (it comes back as it was), Undo after applying a saved or received layout (only while nothing changed
// since), and a bundle that skips an app it cannot open names the app.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { encodeBundle } from "@mini/types/layoutBundle";
import { columns, type ViewItem } from "./layout";
import { emptyHistory } from "./layoutHistory";
import {
  LAYOUT_UNDO_MS, MAX_SAVED_LAYOUTS, PANES_CHANGED, SAVED_LAYOUTS_KEY, appLabelFromId, applySavedLayout, deleteSavedLayoutUndoable, renameProblem, renameSavedLayout,
  renameSavedLayoutChecked, restoreSavedAt, restoreSavedLayout, saveCurrentLayout, savedLayouts, skippedSentence, type SavedLayout,
} from "./savedLayouts";
import { applyBundle, type Arrangement, type Bundle } from "./sharedLayouts";
import { apps, layout, layoutHistory, moveItem, toasts, winW } from "./store";

const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string) => ({ id, enabled: true, manifest: { name, views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const saved = (id: string, name: string): SavedLayout => ({ id, name, kind: "structure", pinned: false, mode: 1, weights: [1], createdAt: 1, updatedAt: 1 });
const must = <T,>(x: T | null | undefined): T => { if (x === null || x === undefined) throw new Error("expected it to be there"); return x; };
const last = () => must(toasts.value.at(-1));
const stored = () => JSON.parse(must(localStorage.getItem(SAVED_LAYOUTS_KEY)));
const press = () => { const t = last(); expect(t.action).toBe("Undo"); t.onAction?.(); };

describe("rename: what is refused, in plain words", () => {
  const list = [saved("a", "Writing desk"), saved("b", "Review bench")];
  it("refuses an empty name and one another layout has, letter case aside", () => {
    expect(renameProblem(list, "a", "   ")).toBe("A layout needs a name. Type one, or press Escape to keep the old one.");
    expect(renameProblem(list, "a", "review BENCH")).toBe("Another saved layout is already called “Review bench”. Pick a different name.");
  });
  it("takes a new name, or its own name again in another case", () => {
    expect(renameProblem(list, "a", "  Deep   work ")).toBeNull();
    expect(renameProblem(list, "a", "writing desk")).toBeNull();
  });
});

describe("restoring a deleted layout's place", () => {
  const a = saved("a", "A"), b = saved("b", "B"), c = saved("c", "C");
  it("goes back where it was, or to the end of a shorter list", () => {
    expect(restoreSavedAt([a, c], b, 1).map((s) => s.id)).toEqual(["a", "b", "c"]);
    expect(restoreSavedAt([a], c, 2).map((s) => s.id)).toEqual(["a", "c"]);
    expect(restoreSavedAt([], a, -3).map((s) => s.id)).toEqual(["a"]);
  });
  it("is not added twice", () => {
    expect(restoreSavedAt([a, b], b, 0).map((s) => s.id)).toEqual(["a", "b"]);
  });
});

describe("naming what was skipped", () => {
  it("reads an app's name, or makes one from its id when it is not installed", () => {
    expect(appLabelFromId("dev.mini.terminal")).toBe("Terminal");
    expect(appLabelFromId("com.acme.time-sheet")).toBe("Time sheet");
    expect(appLabelFromId("dev.mini.canvas", "Canvas board")).toBe("Canvas board");
  });
  it("says one, two or more in a sentence, each once", () => {
    expect(skippedSentence([])).toBe("");
    expect(skippedSentence(["Terminal"])).toBe("Terminal isn’t installed here, so it was skipped.");
    expect(skippedSentence(["Terminal", "Canvas", "Terminal"])).toBe("Terminal and Canvas aren’t installed here, so they were skipped.");
    expect(skippedSentence(["Terminal", "Canvas", "Files"])).toBe("Terminal, Canvas and Files aren’t installed here, so they were skipped.");
  });
});

describe("the store: rename, delete with Undo, apply with Undo", () => {
  beforeEach(() => {
    localStorage.clear();
    savedLayouts.value = [];
    toasts.value = [];
    layoutHistory.value = emptyHistory;
    winW.value = 1400;
    apps.value = [app("agent", "Agent"), app("notes", "Notes"), app("term", "Terminal")];
  });
  afterEach(() => { layout.value = { mode: 1, items: [] }; apps.value = []; savedLayouts.value = []; toasts.value = []; layoutHistory.value = emptyHistory; localStorage.clear(); });

  it("renames, keeps it on this device, and refuses empty or taken names without changing anything", () => {
    layout.value = { mode: 2, items: [v("a", "agent"), v("n", "notes")] };
    const s = saveCurrentLayout({ name: "Writing desk" });
    saveCurrentLayout({ name: "Review bench" });
    expect(renameSavedLayoutChecked(s.id, "  Launch   desk ")).toEqual({ ok: true, name: "Launch desk" });
    expect(stored().find((x: SavedLayout) => x.id === s.id).name).toBe("Launch desk");
    expect(renameSavedLayoutChecked(s.id, "")).toEqual({ ok: false, message: "A layout needs a name. Type one, or press Escape to keep the old one." });
    expect(renameSavedLayoutChecked(s.id, "review bench")).toMatchObject({ ok: false, message: expect.stringContaining("already called “Review bench”") });
    expect(renameSavedLayout(s.id, "Review bench")).toBe(false);
    expect(renameSavedLayoutChecked("gone", "X")).toEqual({ ok: false, message: "That layout is no longer saved." });
    expect(must(savedLayouts.value.find((x) => x.id === s.id)).name).toBe("Launch desk");
  });

  it("deletes at once and Undo brings it back as it was: same id, name, pin, contents and place", () => {
    layout.value = { mode: 2, items: [v("a", "agent"), v("n", "notes")] };
    const first = saveCurrentLayout({ name: "First" });
    const mid = saveCurrentLayout({ name: "Middle", pinned: true });
    const top = saveCurrentLayout({ name: "Top" });
    const before = structuredClone(savedLayouts.value);
    expect(savedLayouts.value.map((s) => s.id)).toEqual([top.id, mid.id, first.id]);
    const panes = structuredClone(layout.value);

    expect(deleteSavedLayoutUndoable(mid.id)).toBe(true);
    expect(savedLayouts.value.map((s) => s.id)).toEqual([top.id, first.id]);
    expect(layout.value).toEqual(panes); // the panes on screen stay as they are
    expect(last()).toMatchObject({ text: "Deleted “Middle”.", action: "Undo", undo: true, ttl: LAYOUT_UNDO_MS });

    press();
    expect(savedLayouts.value).toEqual(before);
    expect(stored()).toEqual(before); // and survives a reload
    expect(last().text).toBe("“Middle” is back in your layouts.");
    expect(restoreSavedLayout(mid, 1)).toBe(false); // already back: not twice
    expect(deleteSavedLayoutUndoable("gone")).toBe(false);
  });

  it("Undo of a delete never evicts a layout when the list has filled up since", () => {
    savedLayouts.value = [saved("x", "Keep me")];
    const gone = must(savedLayouts.value[0]);
    deleteSavedLayoutUndoable("x");
    const undo = last();
    savedLayouts.value = Array.from({ length: MAX_SAVED_LAYOUTS }, (_, k) => saved(`l${k}`, `L${k}`));
    undo.onAction?.();
    expect(savedLayouts.value).toHaveLength(MAX_SAVED_LAYOUTS);
    expect(savedLayouts.value.some((s) => s.id === gone.id)).toBe(false);
    expect(last().text).toMatch(/Delete one to bring “Keep me” back/);
  });

  it("applying a saved layout offers Undo, which puts the arrangement from before back", () => {
    layout.value = { mode: 2, items: [v("a", "agent"), v("n", "notes")] };
    const s = saveCurrentLayout({ name: "Pair" });
    const mine = { mode: 1 as const, items: [v("t", "term")] };
    layout.value = mine;
    expect(applySavedLayout(s.id)).toBe(true);
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["agent", "notes"]);
    expect(last()).toMatchObject({ text: "Applied “Pair”.", icon: "check", action: "Undo", ttl: LAYOUT_UNDO_MS });
    press();
    expect(layout.value).toEqual(mine);
    expect(last().text).toBe("Back to your arrangement.");
  });

  it("Undo puts nothing back once the panes changed since", () => {
    layout.value = { mode: 2, items: [v("a", "agent"), v("n", "notes")] };
    const s = saveCurrentLayout({ name: "Pair" });
    layout.value = { mode: 1, items: [v("t", "term")] };
    applySavedLayout(s.id);
    const undo = last();
    // Another arrangement change after the apply: a pane moved into the dock.
    moveItem(must(columns(layout.value)[1]).id, { slot: "dock" });
    expect(columns(layout.value)).toHaveLength(1);
    const now = structuredClone(layout.value);
    undo.onAction?.();
    expect(layout.value).toEqual(now);
    expect(last().text).toBe(PANES_CHANGED);
  });

  it("Undo puts nothing back after a change that records no history (a pane closed)", () => {
    layout.value = { mode: 2, items: [v("a", "agent"), v("n", "notes")] };
    const s = saveCurrentLayout({ name: "Pair" });
    layout.value = { mode: 1, items: [v("t", "term")] };
    applySavedLayout(s.id);
    const undo = last();
    layout.value = { ...layout.value, items: layout.value.items.slice(0, 1) };
    const now = structuredClone(layout.value);
    undo.onAction?.();
    expect(layout.value).toEqual(now);
    expect(last().text).toBe(PANES_CHANGED);
  });

  it("a layout that changes nothing says it applied, with no Undo to offer", () => {
    layout.value = { mode: 2, items: [v("a", "agent"), v("n", "notes")] };
    const s = saveCurrentLayout({ name: "Pair" });
    expect(applySavedLayout(s.id)).toBe(true);
    expect(last()).toMatchObject({ text: "Applied “Pair”." });
    expect(last().action).toBeUndefined();
  });

  it("names every app a saved bundle skipped, in the one toast that keeps its Undo", () => {
    layout.value = { mode: 3, items: [v("a", "agent"), v("n", "notes"), v("t", "term")] };
    const s = saveCurrentLayout({ name: "Bench" });
    layout.value = { mode: 1, items: [] };
    apps.value = [app("agent", "Agent")];
    toasts.value = [];
    applySavedLayout(s.id);
    expect(toasts.value).toHaveLength(1);
    expect(last()).toMatchObject({ text: "Applied “Bench”. Notes and Term aren’t installed here, so they were skipped.", icon: "warn", action: "Undo" });
  });
});

describe("applying a received layout (SHL-19)", () => {
  const NOTES = "dev.mini.notes", TERM = "dev.mini.terminal";
  const arrangement: Arrangement = { name: "Review bench", kind: "bundle", mode: 2, weights: [1, 1], panes: [{ col: 0, appId: NOTES, viewId: "main" }, { col: 1, appId: TERM, viewId: "main" }] };
  const decoded = (dropped: string[] = []) => ({ ok: true as const, bundle: encodeBundle({ name: "Review bench", parts: { arrangement } }) as Bundle, dropped });
  beforeEach(() => { toasts.value = []; layoutHistory.value = emptyHistory; winW.value = 1400; apps.value = [app(NOTES, "Notes"), app(TERM, "Terminal")]; });
  afterEach(() => { layout.value = { mode: 1, items: [] }; apps.value = []; toasts.value = []; layoutHistory.value = emptyHistory; });

  it("says whose layout it applied, and Undo returns the arrangement from before", async () => {
    const mine = { mode: 1 as const, items: [v("x", NOTES)] };
    layout.value = mine;
    expect(await applyBundle(decoded(), "Tomas Reyes")).toBe(true);
    expect(columns(layout.value).map((c) => c.appId)).toEqual([NOTES, TERM]);
    expect(last()).toMatchObject({ text: "Applied Tomas Reyes’s “Review bench”.", action: "Undo" });
    press();
    expect(layout.value).toEqual(mine);
  });

  it("names a skipped app once, not twice", async () => {
    apps.value = [app(NOTES, "Notes")];
    layout.value = { mode: 1, items: [] };
    await applyBundle(decoded(["1 pane skipped: Terminal is not installed", "2 Dashboard widgets skipped"]));
    expect(toasts.value.map((t) => t.text)).toEqual([
      "Applied “Review bench”. Terminal isn’t installed here, so it was skipped.",
      "2 Dashboard widgets skipped.",
    ]);
  });
});
