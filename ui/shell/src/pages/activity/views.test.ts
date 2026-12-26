// @vitest-environment happy-dom
// Saved views on this device: what is damaged or a newer Mini's stays as it is.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { activityViews, parseViews, PLAIN, refreshViews, removeView, renameView, saveView, sameFilter, suggestName, VIEWS_KEY, viewById } from "./views";

const own = () => activityViews.value.views.map((v) => v.name);
beforeEach(() => { localStorage.clear(); refreshViews(); });

describe("saved views", () => {
  it("are kept, renamed, taken away and put back where they were", () => {
    const f = { ...PLAIN, actor: "agent" as const, q: " board " };
    const a = saveView("  First  one ", f), b = saveView("Second", { ...PLAIN, range: "day:2026-12-24" });
    if (!("view" in a) || !("view" in b)) throw new Error("not saved");
    expect(own()).toEqual(["First one", "Second"]);
    expect(viewById(a.view.id)?.filter).toEqual({ ...f, q: "board" });
    expect(renameView(a.view.id, "Agents")).toBeUndefined();
    const gone = removeView(a.view.id);
    expect(own()).toEqual(["Second"]);
    if ("undo" in gone) gone.undo();
    expect(own()).toEqual(["Agents", "Second"]);
    expect(parseViews(localStorage.getItem(VIEWS_KEY))).toMatchObject({ locked: false, views: [{ name: "Agents" }, { name: "Second" }] });
  });
  it.each([["not JSON", "{"], ["a newer Mini's", JSON.stringify({ v: 2, views: [] })], ["one it cannot read", JSON.stringify({ v: 1, views: [{ id: "x", name: "X", filter: { actor: "all", app: "", q: "", range: "a year" } }] })]])("leaves %s as it is", (_what, raw) => {
    localStorage.setItem(VIEWS_KEY, raw);
    refreshViews();
    expect(saveView("Mine", PLAIN)).toEqual({ why: expect.stringContaining("left as they are") });
    expect(removeView("x")).toHaveProperty("why");
    expect(localStorage.getItem(VIEWS_KEY)).toBe(raw);
  });
  it("say when the storage is full, and keep what there was", () => {
    saveView("One", PLAIN);
    const full = vi.spyOn(localStorage, "setItem").mockImplementation(() => { throw new Error("full"); });
    expect(saveView("Two", PLAIN)).toEqual({ why: expect.stringContaining("storage on this device is full") });
    full.mockRestore();
    expect(own()).toEqual(["One"]);
  });
  it("start from a name that says the filters", () => {
    const words = { who: "Any agent", app: "Board", show: "Changes", range: "Last 7 days" };
    expect(suggestName({ ...PLAIN, actor: "agent", app: "b", show: "changes", range: "7d" }, words)).toBe("Changes by any agent in Board (last 7 days)");
    expect(sameFilter(PLAIN, { ...PLAIN, q: "  " })).toBe(true);
  });
});
