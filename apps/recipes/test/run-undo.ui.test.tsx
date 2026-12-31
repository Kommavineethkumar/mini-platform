// @vitest-environment happy-dom
// "What this run did" and "Undo this run" on screen: after a run, in earlier runs and in a routine's history.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { BUILTIN, KEY, type Recipe, type RunOutput, type RunRecord } from "../src/core";
import { type ActionInfo, type RoutineRow, api } from "../src/ui/api";
import { App } from "../src/ui/App";
import { Detail } from "../src/ui/Detail";
import { RunResult } from "../src/ui/parts";

const data = vi.hoisted(() => ({ routines: [] as unknown[], actions: [] as unknown[], refresh: (async () => {}) as () => Promise<void> }));
vi.mock("../src/ui/parts", async (load) => {
  const actual = await load<typeof import("../src/ui/parts")>();
  return { ...actual, useData: () => ({ recipes: BUILTIN, routines: data.routines, actions: data.actions, installed: new Set(), error: null, routineError: null, refresh: data.refresh }) };
});
const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("Missing"); return x; };
const ACTIONS: ActionInfo[] = [
  { id: "notes.list.v1", appId: "dev.mini.notes", title: "List notes", sideEffect: "none" },
  { id: "notes.create.v1", appId: "dev.mini.notes", title: "Create a note", sideEffect: "local" },
  { id: "notes.delete.v1", appId: "dev.mini.notes", title: "Delete a note", sideEffect: "destructive" },
  { id: "files.write.v1", appId: "dev.mini.files", title: "Write a file", sideEffect: "local" },
  { id: "files.checkpoint.restore.v1", appId: "dev.mini.files", title: "Restore", sideEffect: "local" },
  { id: "teamboard.task.create.v1", appId: "dev.mini.teamboard", title: "Create a task", sideEffect: "external" },
];
const run = (o: Partial<RunRecord> = {}): RunRecord => ({
  id: "run_1", recipeId: "digest", at: Date.now() - 1000, durationMs: 1, via: "manual", status: "ok", summary: "4/4 steps done", steps: [
    { action: "notes.list.v1", label: "List notes", status: "ok", output: { notes: [] }, ms: 1 },
    { action: "notes.create.v1", label: "Save a note", status: "ok", output: {}, ms: 1, made: { name: "Standup", open: { app: "dev.mini.notes", params: { noteId: "n_1" } } }, undo: { action: "notes.delete.v1", input: { id: "n_1" }, title: "Move “Standup” to Trash" } },
    { action: "teamboard.task.create.v1", label: "Add a task", status: "ok", output: {}, ms: 1, made: { name: "Fix login" } },
    { action: "files.write.v1", label: "Write the log", status: "ok", output: {}, ms: 1, made: { name: "log.md", open: { app: "dev.mini.files", params: { path: "log.md" } } }, undo: { action: "files.checkpoint.restore.v1", input: { id: "c" }, title: "Put “log.md” back as it was before the write" } },
  ], ...o,
});
const safe = () => { const r = run(); return { ...r, steps: r.steps.filter((s) => s.action !== "notes.create.v1") }; };
const recipe: Recipe = { id: "digest", title: "Digest", description: "", icon: "wand", category: "notes", inputs: [], prompt: "", steps: [], apps: [], actions: [], mode: "ask" };

let root: HTMLElement;
let oldUi: PropertyDescriptor | undefined;
let recent: unknown;
const openView = vi.fn();
const undoRun = vi.fn();
beforeEach(() => {
  recent = null; data.actions = ACTIONS; data.routines = []; data.refresh = async () => {};
  openView.mockReset(); undoRun.mockReset().mockResolvedValue({ undone: [3], left: [], text: "" });
  vi.spyOn(api, "undoRun").mockImplementation(undoRun as never);
  vi.spyOn(mini.kv, "get").mockImplementation((async (k: string) => (k === KEY.recent ? recent : null)) as never);
  vi.spyOn(mini.kv, "set").mockResolvedValue();
  vi.spyOn(mini, "on").mockImplementation((() => () => {}) as never);
  oldUi = Object.getOwnPropertyDescriptor(mini, "ui");
  Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {}, toast() {}, toastError() {}, openView } });
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => {
  await act(() => render(null, root)); root.remove();
  if (oldUi) Object.defineProperty(mini, "ui", oldUi);
  vi.restoreAllMocks();
});
const wait = () => new Promise<void>((r) => setTimeout(r, 0));
const buttons = (t: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].filter((b) => b.textContent?.trim() === t);
const press = (b: HTMLElement | undefined) => act(async () => { must(b).click(); await wait(); });
const did = () => must(document.querySelector<HTMLElement>('[aria-label="What this run did"]'));
const rows = () => [...did().querySelectorAll(".rdid-list li")].map((x) => x.textContent);
async function afterRun(out: RunRecord) {
  vi.spyOn(api, "run").mockResolvedValue(out as RunOutput);
  await act(() => render(<Detail recipe={recipe} actions={ACTIONS} installed={new Set()} onClose={() => {}} onEdit={() => {}} onRoutine={() => {}} />, root));
  await press(buttons("Run")[0]);
}

it("after a run, lists what changed by name with Open, and folds what only read", async () => {
  await afterRun(run());
  expect(rows()).toEqual(["Save a note StandupOpen", "Add a task Fix login", "Write the log log.mdOpen"]);
  expect(did().querySelector("details")?.open).toBe(false);
  expect(did().querySelector("summary")?.textContent).toBe("Read 1 thing");
  await press(buttons("Open")[0]);
  expect(openView).toHaveBeenCalledWith({ app: "dev.mini.notes", view: "main", params: { noteId: "n_1" } });
});

it("undoes with one press when nothing is deleted, saying beforehand what happens, and marks the rows", async () => {
  await afterRun(safe());
  const button = must(buttons("Undo this run")[0]);
  expect(must(button.getAttribute("aria-describedby")).split(" ").map((id) => document.getElementById(id)?.textContent)).toEqual(["Puts “log.md” back as it was before the write. A file edited since the run is left as it is.", "“Fix login” stays: your team may have seen it."]);
  undoRun.mockResolvedValue({ undone: [2], left: [], text: "" });
  await press(button);
  expect(undoRun.mock.calls.map((c) => c.slice(1))).toEqual([[[2], []]]);
  expect(rows()[1]).toBe("Write the log log.md · Undone");
  expect(did().querySelector('[role="status"]')?.textContent).toContain("Undone: Write the log");
  expect(buttons("Undo this run")).toEqual([]);
  expect(buttons("Undo the rest")).toEqual([]);
  expect(did().querySelector(".rdid-stays")?.textContent).toBe("“Fix login” stays: your team may have seen it.");
});

it("says so when nothing in the run can be undone, and offers no button", async () => {
  const r = run();
  await afterRun({ ...r, steps: r.steps.filter((s) => s.action === "teamboard.task.create.v1") });
  expect(buttons("Undo this run")).toEqual([]);
  expect(did().querySelector(".rdid-stays")?.textContent).toBe("This run can’t be undone. “Fix login” stays: your team may have seen it.");
});

it("asks first, naming it, when an undo deletes something; Cancel does nothing", async () => {
  await afterRun(run());
  await press(buttons("Undo this run")[0]);
  const ask = must(did().querySelector("fieldset"));
  expect(ask.textContent).toContain("Moves “Standup” to Trash.");
  expect(document.activeElement).toBe(ask);
  await press(buttons("Cancel").at(-1));
  expect(undoRun).not.toHaveBeenCalled();
  await press(buttons("Undo this run")[0]);
  undoRun.mockResolvedValue({ undone: [3], left: [{ step: 1, why: "That note changed since.", final: true }], text: "" });
  await press(did().querySelector<HTMLButtonElement>("fieldset .btn.danger") ?? undefined);
  expect(undoRun.mock.calls.map((c) => c.slice(1))).toEqual([[[3, 1], [1]]]);
  expect(rows()[0]).toContain("Not undone. That note changed since.");
  expect(did().querySelectorAll(".rdid-undo")).toHaveLength(0);
});

it("answers its question with a no on Escape, and leaves the sheet for the next one", async () => {
  const onClose = vi.fn();
  vi.spyOn(api, "run").mockResolvedValue(run() as RunOutput);
  await act(() => render(<Detail recipe={recipe} actions={ACTIONS} installed={new Set()} onClose={onClose} onEdit={() => {}} onRoutine={() => {}} />, root));
  await press(buttons("Run")[0]);
  await press(buttons("Undo this run")[0]);
  const pressEscape = () => act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); await wait(); });
  await pressEscape();
  expect(did().querySelector("fieldset")).toBeNull();
  expect(onClose).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(buttons("Undo this run")[0]);
  await pressEscape();
  expect(onClose).toHaveBeenCalledOnce();
  expect(undoRun).not.toHaveBeenCalled();
});

it("says why when nothing could be done, and lets the person try again", async () => {
  await afterRun(safe());
  undoRun.mockRejectedValue(Object.assign(new Error("This run is being undone already."), { code: "conflict" }));
  await press(buttons("Undo this run")[0]);
  expect(did().querySelector('[role="alert"]')?.textContent).toBe("This run is being undone already.");
  expect(buttons("Undo this run")).toHaveLength(1);
});

it("a run that only read, or a list of actions that is not known, offers no undo", async () => {
  await afterRun({ ...run(), steps: run().steps.slice(0, 1) });
  expect(did().textContent).toBe("Read 1 thingList notes");
  await act(() => render(null, root));
  await act(() => render(<RunResult run={run()} />, root));
  expect(document.querySelector(".rdid")).toBeNull();
  expect(root.textContent).toContain("Save a note");
});

it("in the run history, an undone run says so after it is read again", async () => {
  recent = [safe()];
  await act(() => render(<Detail recipe={recipe} actions={ACTIONS} installed={new Set()} onClose={() => {}} onEdit={() => {}} onRoutine={() => {}} />, root));
  await act(wait);
  await act(async () => { must(document.querySelector<HTMLElement>(".rh-line")).click(); await wait(); });
  undoRun.mockImplementation(async () => { recent = [{ ...safe(), undone: { at: Date.now(), steps: [2] } }]; return { undone: [2], left: [], text: "" }; });
  await press(buttons("Undo this run")[0]);
  expect(rows()[1]).toContain("Undone");
});

const routine = (history: RunRecord[]) => ({ id: "a", recipeId: "daily-standup", label: "Morning", inputs: {}, schedule: { kind: "daily", at: "18:00" }, tzOffsetMinutes: 0, notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1, history }) as RoutineRow;
const history = async (params: object, settings = {}) => {
  data.routines = [routine([{ ...safe(), routineId: "a" }, { ...safe(), id: "run_0", routineId: "a" }])];
  vi.spyOn(mini, "view", "get").mockReturnValue({ id: "main", instance: "t", slot: "full-page", params: { tab: "routines", routineId: "a", ...params } } as never);
  vi.spyOn(mini, "settings", "get").mockReturnValue(settings);
  await act(() => render(<App />, root)); await act(wait);
};

it("in a routine's history, each run that changed something has a fold; the finish message opens the one it names", async () => {
  await history({});
  const folds = () => [...root.querySelectorAll<HTMLDetailsElement>(".rdid-fold > details")];
  expect(folds().map((d) => [d.open, d.textContent])).toEqual([[false, "Changed 2 things"], [false, "Changed 2 things"]]);
  await act(() => render(null, root));
  await history({ runId: "run_0" });
  expect(folds().map((d) => d.open)).toEqual([false, true]);
  const refreshed = vi.fn(async () => {}); data.refresh = refreshed;
  await act(() => render(<App />, root));
  await press(buttons("Undo this run")[0]);
  expect(undoRun.mock.calls[0]?.[0]).toMatchObject({ id: "run_0", routineId: "a" });
  expect(refreshed).toHaveBeenCalled();
});

it("with What this run found on, it is at the top of the opened run", async () => {
  await history({ runId: "run_1" }, { labsRunDetail: true });
  expect(root.querySelector(".rd-body")?.firstElementChild).toBe(did());
  expect(root.querySelectorAll(".rdid-fold")).toHaveLength(0);
});

it("does not call a recipe under way when the Agent it went to has no model", async () => {
  const handed = { ...run(), status: "handoff" as const, prompt: "Read the page", steps: [] };
  await act(() => render(<RunResult run={handed} noModel />, root));
  expect(root.textContent).toContain("The Agent has no model yet, so its part is not done.");
  expect(root.querySelector(".rc-result.good")).toBeNull();
  await act(() => render(<RunResult run={handed} />, root));
  expect(root.textContent).toContain("The prompt went to the Agent panel.");
});
