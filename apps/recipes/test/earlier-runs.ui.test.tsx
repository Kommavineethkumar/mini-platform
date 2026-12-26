// @vitest-environment happy-dom
// Run history in a recipe's sheet: what the runs gave, by hand or by a routine, read from what Recipes already keeps.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { KEY, type Recipe, type RunOutput, type RunRecord } from "../src/core";
import { EARLIER_MAX, earlierRuns } from "../src/earlierRuns";
import { type RoutineRow, api } from "../src/ui/api";
import { Detail } from "../src/ui/Detail";

const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("Missing"); return x; };
const recipe: Recipe = { id: "digest", title: "Digest", description: "", icon: "wand", category: "notes", inputs: [], prompt: "Sum it up", steps: [], apps: [], actions: [], mode: "ask" };
const NOW = Date.now();
const run = (id: string, minsAgo: number, o: Partial<RunRecord> = {}): RunRecord => ({ id, recipeId: "digest", at: NOW - minsAgo * 60_000, durationMs: 5, via: "manual", status: "ok", summary: id, steps: [], text: `Answer ${id}`, ...o });
const routine = (history: RunRecord[]) => ({ id: "rt", label: "Evening digest", history }) as unknown as RoutineRow;

describe("which runs are picked", () => {
  it("this recipe's, newest first, by hand and by routines, each once and at most five", () => {
    const mine = [run("a", 1), run("b", 30), run("x", 2, { recipeId: "other" })];
    const got = earlierRuns("digest", mine, [routine([run("r", 10, { via: "schedule" }), run("a", 1)])]);
    expect(got.map((r) => [r.run.id, r.routine])).toEqual([["a", undefined], ["r", "Evening digest"], ["b", undefined]]);
    expect(earlierRuns("digest", Array.from({ length: 9 }, (_, i) => run(`n${i}`, i)), [])).toHaveLength(EARLIER_MAX);
    expect(earlierRuns("digest", mine, [], "a").map((r) => r.run.id)).toEqual(["b"]);
  });
  it("leaves out runs with nothing to read, and anything in storage that is not a run", () => {
    expect(earlierRuns("digest", [run("s", 1, { status: "skipped" }), run("h", 1, { status: "handoff", text: undefined }), run("e", 1, { text: " " }), null, 3, { id: "z" }], [])).toEqual([]);
    expect(earlierRuns("digest", { not: "a list" }, [])).toEqual([]);
    expect(earlierRuns("digest", [run("f", 1, { status: "error", text: undefined, error: "No model" })], [])).toHaveLength(1);
  });
});

describe("in the sheet", () => {
  let root: HTMLElement;
  let oldUi: PropertyDescriptor | undefined;
  let kept: unknown;
  let context: (() => void)[];
  const toast = vi.fn();
  const writeText = vi.fn(async (_t: string) => {});
  beforeEach(() => {
    kept = null; context = [];
    vi.spyOn(mini.kv, "get").mockImplementation((async (k: string) => (k === KEY.recent ? kept : null)) as never);
    vi.spyOn(mini, "on").mockImplementation(((ev: string, cb: () => void) => { if (ev === "context") context.push(cb); return () => {}; }) as never);
    vi.spyOn(mini, "cap").mockResolvedValue({ actions: [] } as never);
    oldUi = Object.getOwnPropertyDescriptor(mini, "ui");
    Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {}, toast, toastError: toast } });
    vi.spyOn(navigator, "clipboard", "get").mockReturnValue({ writeText } as never);
    root = document.createElement("div"); document.body.append(root);
  });
  afterEach(async () => {
    await act(() => render(null, root)); root.remove();
    if (oldUi) Object.defineProperty(mini, "ui", oldUi);
    vi.restoreAllMocks(); toast.mockClear(); writeText.mockClear();
  });
  const wait = () => new Promise<void>((r) => setTimeout(r, 0));
  const show = async (routines?: RoutineRow[]) => { await act(() => render(<Detail recipe={recipe} routines={routines} installed={new Set()} onClose={() => {}} onEdit={() => {}} onRoutine={() => {}} />, root)); await act(wait); };
  const line = () => document.querySelector<HTMLElement>(".rh-line");
  const fold = () => document.querySelector<HTMLElement>('[aria-label^="Run history of"]');
  const open = () => act(async () => { must(line()).click(); await wait(); });
  const rows = () => [...must(fold()).querySelectorAll<HTMLButtonElement>(".rh-open")];
  const press = (b: HTMLElement | undefined) => act(async () => { must(b).click(); await wait(); });
  const button = (t: string, scope: ParentNode = document) => [...scope.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === t);

  it("a recipe that never ran shows no line, nor does one whose runs cannot be read", async () => {
    await show();
    expect(line()).toBeNull();
    vi.mocked(mini.kv.get).mockRejectedValue(new Error("locked"));
    await act(() => render(null, root));
    await show();
    expect(line()).toBeNull();
    expect(button("Run")).toBeTruthy();
  });

  it("opens on the latest answer, copies it, and moves to an older one", async () => {
    kept = [run("new", 5), run("old", 90)];
    await show([routine([run("night", 60, { via: "schedule", routineId: "rt" })])]);
    expect(must(line()).textContent).toContain("3 runs");
    expect(must(line()).textContent).toContain("Working");
    await open();
    expect(rows().map((b) => b.getAttribute("aria-expanded"))).toEqual(["true", "false", "false"]);
    expect(rows()[1]?.textContent).toContain("Evening digest");
    await press(button("Copy answer", must(fold())));
    expect(writeText).toHaveBeenCalledWith("Answer new");
    expect(toast).toHaveBeenCalledWith("Answer copied");
    await press(rows()[2]);
    expect(must(fold()).textContent).toContain("Answer old");
    expect(must(fold()).textContent).not.toContain("Answer new");
    await press(rows()[2]);
    expect(must(fold()).textContent).not.toContain("Answer");
  });

  it("hides what looks like a secret, on screen and in the copy, and says why a failed run stopped", async () => {
    kept = [run("s", 1, { text: "Use sk-abcdefghijklmnopqrstuvwx now" }), run("f", 2, { status: "error", text: undefined, steps: [{ action: "notes.list.v1", label: "List notes", status: "error", error: "Notes is closed", ms: 1 }] })];
    await show(); await open();
    expect(must(fold()).textContent).toContain("Use (hidden) now");
    await press(button("Copy answer", must(fold())));
    expect(writeText).toHaveBeenCalledWith("Use (hidden) now");
    await press(rows()[1]);
    expect(must(fold()).textContent).toContain("Step 1, List notes: Notes is closed");
  });

  it("the run just made is among them once, and its answer can be copied where it shows", async () => {
    kept = [run("old", 90)];
    vi.spyOn(api, "run").mockImplementation(async () => { const out = run("now", 0) as RunOutput; kept = [out, run("old", 90)]; return out; });
    await show();
    await press(button("Run"));
    await press(button("Copy answer", must(document.querySelector(".rc-result"))));
    expect(writeText).toHaveBeenCalledWith("Answer now");
    await open();
    expect(rows()).toHaveLength(2);
  });

  it("another workspace's runs replace these, and a late answer from the first is dropped", async () => {
    let late: (v: unknown) => void = () => {};
    vi.mocked(mini.kv.get).mockImplementationOnce((() => new Promise((r) => { late = r; })) as never);
    await show();
    await act(async () => { for (const c of context) c(); await wait(); });
    await act(async () => { late([run("first", 1)]); await wait(); });
    expect(line()).toBeNull();
  });
});
