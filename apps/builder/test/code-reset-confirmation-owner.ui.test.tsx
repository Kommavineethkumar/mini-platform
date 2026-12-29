// @vitest-environment happy-dom
// Actual CodeEditor UI, fictitious local text and nondelegating reset/set receipts; no real editor file, generated app, preview or host.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CodeEditor } from "../src/ui/CodeEditor";
import type { Draft, FileKey, SurfaceId } from "../src/core/types";

vi.mock("@mini/kit", () => ({ Tabs: () => null, formatShortcut: () => "Save shortcut" }));
vi.mock("../src/core/generate", () => ({ byteLength: (s: string) => s.length }));
vi.mock("../src/core/edit", () => ({
  resetFile: (draft: Draft, key: FileKey) => ({ ...draft, files: { ...draft.files, [key]: "Fixture baseline " + key } }),
  setFile: () => { throw new Error("unexpected text write"); },
}));

const fixture = (id: string, surfaces: SurfaceId[] = ["main"]): Draft => ({
  id, projectId: id, blueprint: "focus", surfaces, files: { view: "Synthetic view", worker: "Synthetic worker", styles: "", skill: "", bot: "" },
} as Draft);
let root: HTMLDivElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); vi.useFakeTimers(); });
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); vi.clearAllTimers(); vi.useRealTimers(); });
const show = async (draft: Draft, set: (d: Draft) => void, file: FileKey = "view") => {
  await act(async () => { render(h(CodeEditor, { draft, set, issues: [], file, onFile: () => { throw new Error("unexpected tab operation"); } }), root); });
};
const wording = () => root.querySelector(".ed-bar button")?.textContent;
const press = async () => {
  const b = root.querySelector<HTMLButtonElement>(".ed-bar button");
  if (!b || b.disabled) throw new Error("missing actionable reset");
  await act(async () => { b.click(); });
};
describe("Reset file confirmation owner", () => {
  it("requires a new confirmation after a different draft with the same blueprint and file opens", async () => {
    const set = vi.fn(), a = fixture("fixture-a"), b = fixture("fixture-b");
    await show(a, set); await press();
    expect(wording()).toBe("Press again to reset");
    await show(b, set);
    expect(wording()).toBe("Reset file");
    await press();
    expect(set).not.toHaveBeenCalled();
    await press();
    expect(set.mock.calls).toEqual([[{ ...b, files: { ...b.files, view: "Fixture baseline view" } }]]);
  });
  it("requires confirmation for the actual fallback file when the requested file's surface disappears", async () => {
    const set = vi.fn(), a = fixture("fixture-a"), hidden = fixture("fixture-a", []);
    await show(a, set); await press();
    await show(hidden, set, "view");
    expect(root.querySelector("textarea")?.getAttribute("aria-label")).toContain("worker");
    expect(wording()).toBe("Reset file");
    await press();
    expect(set).not.toHaveBeenCalled();
    await press();
    expect(set.mock.calls).toEqual([[{ ...hidden, files: { ...hidden.files, worker: "Fixture baseline worker" } }]]);
  });
  it("retires confirmation when the same file's reviewed text changes", async () => {
    const set = vi.fn(), a = fixture("fixture-a"), edited = { ...a, files: { ...a.files, view: "Newer synthetic words" } };
    await show(a, set); await press();
    await show(edited, set);
    expect(wording()).toBe("Reset file");
    await press();
    expect(set).not.toHaveBeenCalled();
  });
  it("preserves ordinary unchanged-target confirmation until its existing deadline, then requires two presses again", async () => {
    const set = vi.fn(), a = fixture("fixture-a");
    await show(a, set); await press();
    await show({ ...a }, set);
    expect(wording()).toBe("Press again to reset");
    await act(async () => { vi.advanceTimersByTime(3000); });
    expect(wording()).toBe("Reset file");
    await press();
    expect(set).not.toHaveBeenCalled();
    await press();
    expect(set).toHaveBeenCalledOnce();
  });
});
