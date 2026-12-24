// @vitest-environment happy-dom
// What the sheet says around a run: an undo cut off when Mini closed, the rest of a long list, no pop-up for what shows here, and
// what a result shared with the team may give away.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import type { Recipe, RunOutput, RunRecord } from "../src/core";
import { type ActionInfo, api } from "../src/ui/api";
import { Detail } from "../src/ui/Detail";
import { MAY_NAME_ONLY_ME } from "../src/ui/onlyMeSaid";
import { ShareResultDialog } from "../src/ui/Results";
import { RunDid } from "../src/ui/RunDid";
import type { Team } from "../src/ui/useTeam";
import { UNDO_GOING } from "../src/ui/undoState";

const ACTIONS: ActionInfo[] = [
  { id: "files.copy.v1", appId: "dev.mini.files", title: "Copy", sideEffect: "local" }, { id: "files.checkpoint.restore.v1", appId: "dev.mini.files", title: "Restore", sideEffect: "local" },
];
const recipe: Recipe = { id: "c", title: "Copy", description: "", icon: "wand", category: "other", inputs: [{ name: "files", label: "Files", type: "text", multiline: true }], prompt: "", steps: [{ action: "files.copy.v1", each: "{{steps.0.output.items}}" }], apps: [], actions: ["files.copy.v1"], mode: "ask" } as Recipe;
const run = (o: Partial<RunRecord> = {}): RunOutput => ({ id: "run_1", recipeId: "c", at: Date.now(), durationMs: 1, via: "manual", status: "ok", summary: "1/1 steps done", steps: [{ action: "files.copy.v1", label: "Copy it", status: "ok", ms: 1, undo: { action: "files.checkpoint.restore.v1", input: { id: "c" }, title: "Put it back" } }], ...o }) as RunOutput;
let root: HTMLElement, oldUi: PropertyDescriptor | undefined, visible = true;
const toast = vi.fn();
beforeEach(() => {
  visible = true; toast.mockReset();
  vi.spyOn(mini, "on").mockImplementation((() => () => {}) as never);
  vi.spyOn(mini, "visible", "get").mockImplementation(() => visible);
  vi.spyOn(mini.kv, "get").mockResolvedValue(null as never);
  vi.spyOn(api, "undoLock").mockResolvedValue(null);
  vi.spyOn(api, "actions").mockResolvedValue(ACTIONS);
  oldUi = Object.getOwnPropertyDescriptor(mini, "ui");
  Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {}, toast, toastError() {}, openView() {} } });
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); if (oldUi) Object.defineProperty(mini, "ui", oldUi); vi.useRealTimers(); vi.restoreAllMocks(); });
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const button = (t: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === t);
const press = async (t: string) => { const b = button(t); if (!b) throw new Error(`Missing ${t}`); await act(() => { b.click(); }); await settle(); };
const detail = async () => { await act(() => render(<Detail recipe={recipe} presetInputs={{ files: "a\nb" }} actions={ACTIONS} installed={new Set()} onClose={() => {}} onEdit={() => {}} onRoutine={() => {}} />, root)); await settle(); };

it("says that an undo was cut off, and lets the person go on; while one may still go, it waits", async () => {
  vi.mocked(api.undoLock).mockResolvedValue({ at: Date.now() - 60_000, beat: Date.now() - 31_000 });
  await act(() => render(<RunDid run={run()} actions={ACTIONS} />, root)); await settle();
  expect(root.textContent).toContain("Mini closed before the last undo was done. You can go on with the rest.");
  expect(button("Undo the rest")?.disabled).toBe(false);
  await act(() => render(null, root));
  vi.mocked(api.undoLock).mockResolvedValue({ at: Date.now() - 6000, beat: Date.now() - 2000 });
  await act(() => render(<RunDid run={run()} actions={ACTIONS} />, root)); await settle();
  expect(root.textContent).toContain(UNDO_GOING);
  expect(button("Undoing…")?.disabled).toBe(true);
});

it("after a run that left some of a long list, runs the next ones from there; another list starts afresh", async () => {
  const call = vi.spyOn(api, "run").mockResolvedValueOnce(run({ steps: [{ action: "files.copy.v1", status: "ok", ms: 1, times: { done: 50, of: 60, left: 10, seen: ["a.b"] } }] })).mockResolvedValue(run({ id: "run_2" }));
  await detail();
  await press("Run");
  await press("Run the next 10");
  expect(call.mock.calls[1]).toEqual(["c", { files: "a\nb" }, false, [], [], undefined, "run_1"]);
  expect(button("Run the next 10")).toBeUndefined();
});

it("a run whose result shows in its sheet is not told in a pop-up; one that ends while Mini shows something else is", async () => {
  vi.spyOn(api, "run").mockResolvedValue(run());
  await detail();
  await press("Run");
  expect(toast).not.toHaveBeenCalled();
  visible = false;
  await press("Run");
  expect(toast).toHaveBeenCalledExactlyOnceWith("Copy: 1/1 steps done");
});

const team = { id: "t", name: "Design", results: [], own: () => undefined, origin: () => undefined, offline: false } as unknown as Team;
const read = (o: Partial<RunRecord> = {}) => run({ text: "Dentist at 3", steps: [{ action: "schedule.events.list.v1", status: "ok", ms: 1, output: { events: [] } }], ...o });
const share = async (r: RunRecord) => { await act(() => render(null, root)); await act(() => render(<ShareResultDialog team={team} recipe={recipe} run={r} onDone={() => {}} />, root)); };

it("says before sharing that a result may name Only me events, when the run read Schedule and may read them", async () => {
  let answer: (v: unknown) => void = () => {};
  const call = vi.spyOn(mini, "call").mockImplementation((() => new Promise((ok) => { answer = ok; })) as never);
  await share(read());
  // Not before it is known whether there is something to say.
  expect(button("Share result")?.disabled).toBe(true);
  await act(async () => { await Promise.resolve(); answer({ onlyMe: "shown" }); });
  await settle();
  expect(document.body.textContent).toContain(MAY_NAME_ONLY_ME);
  expect(button("Share result")?.disabled).toBe(false);
  call.mockResolvedValue({ onlyMe: "hidden" } as never);
  await share(read()); await settle();
  expect(document.body.textContent).not.toContain(MAY_NAME_ONLY_ME);
  // Schedule can't say: said, to be safe. It is not there at all: nothing to say.
  call.mockRejectedValue(Object.assign(new Error("busy"), { code: "timeout" }));
  await share(read()); await settle();
  expect(document.body.textContent).toContain(MAY_NAME_ONLY_ME);
  call.mockClear();
  await share(run({ text: "Done" })); await settle();
  expect(document.body.textContent).not.toContain(MAY_NAME_ONLY_ME);
  expect(call).not.toHaveBeenCalled();
});
