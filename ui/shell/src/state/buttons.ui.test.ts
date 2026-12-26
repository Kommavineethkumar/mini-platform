// @vitest-environment happy-dom
// A button's run as the window follows it (state/buttons.ts): the step from Recipes' sidebar row, one run at a time, how it ended,
// and its undo. Only the host's answers are stood in for.
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { type ButtonRow, buttonRowId, readButtons } from "./buttonRows";
import { buttonRuns, endOf, followButtons, resetButtonsForTest, startButton, stopButton, undoButton, watchRun } from "./buttons";
import { launcherChanges } from "./launcherUndo";
import { handleEvent } from "./store";
import { buttonRows } from "../frame/picker/rows";
import { marksOf } from "../frame/picker/ButtonPlace";

const RECIPES = "dev.mini.recipes";
const b: ButtonRow = { id: "plan", title: "Plan it", icon: "cal", tone: "blue", inputs: [], steps: [{ label: "One" }, { label: "Two" }] };
const tick = () => new Promise((r) => setTimeout(r, 0));
afterEach(() => { resetButtonsForTest(); launcherChanges.value = []; vi.restoreAllMocks(); });

describe("a button's run", () => {
  it("is Recipes' run, followed step by step, and can be taken back", async () => {
    let answer: (v: unknown) => void = () => {};
    const invoke = vi.spyOn(api, "invoke").mockImplementation(((r: { action: string }) => (r.action === "recipes.run.v1" ? new Promise((ok) => { answer = ok; }) : Promise.resolve({ status: "ok", output: r.action.includes("list") ? { buttons: [] } : { stopping: true, text: "Took it back." } }))) as never);
    followButtons();
    watchRun("plan");
    startButton(b, { a: "1" }, [1]);
    startButton(b, {}, []);
    expect(invoke.mock.calls.filter(([r]) => r.action === "recipes.run.v1")).toHaveLength(1);
    const sent = invoke.mock.calls.find(([r]) => r.action === "recipes.run.v1")?.[0].input as Record<string, unknown>;
    expect(sent).toMatchObject({ id: "plan", inputs: { a: "1" }, confirmed: [1] });
    expect(String(sent.runKey)).toMatch(/^[\w-]{8,64}$/);
    handleEvent({ type: "sidebar.changed", appId: RECIPES, op: "upsert", entries: [{ id: "recipe:plan", subtitle: "Step 2 of 2" }] } as never);
    expect(marksOf(buttonRuns.value.plan, 2)).toEqual(["ok", "going"]);
    handleEvent({ type: "sidebar.changed", appId: "com.example.other", op: "upsert", entries: [{ id: "recipe:plan", subtitle: "Step 1 of 2" }] } as never);
    expect(buttonRuns.value.plan.at).toBe(1);
    stopButton("plan");
    expect(invoke).toHaveBeenCalledWith({ action: "recipes.run.stop.v1", input: { runId: sent.runKey } });
    answer({ status: "ok", output: { id: "r1", status: "ok", message: "Done.", steps: [{ status: "ok" }, { status: "ok" }], undo: { action: "recipes.run.undo.v1", input: { runId: "r1" } } } });
    await tick();
    expect(buttonRuns.value.plan.end).toMatchObject({ status: "ok", said: "Done." });
    expect(launcherChanges.value[0].line).toBe("Ran “Plan it”");
    await undoButton("plan");
    expect(invoke).toHaveBeenLastCalledWith({ action: "recipes.run.undo.v1", input: { runId: "r1" } });
    expect(buttonRuns.value.plan).toMatchObject({ undo: "done", undoSaid: "Took it back." });
  });
  it("says in plain words why one did not work", () => {
    const end = endOf({ status: "error", message: "“Plan it” did not finish. Notes is off.", steps: [{ status: "ok" }, { status: "error", error: "Notes is off." }] }, "Plan it");
    expect(end).toMatchObject({ status: "error", steps: [{ state: "ok" }, { state: "error", why: "Notes is off." }] });
    expect(endOf(null, "Plan it")).toMatchObject({ status: "error", said: "“Plan it” did not finish." });
  });
  it("is a row of the bar by an id a key and a pin can hold", () => {
    const [row] = buttonRows(readButtons({ buttons: [{ id: "plan", title: "Plan it", steps: [{ label: "One" }] }, { title: "no id" }] }));
    expect(row).toMatchObject({ id: buttonRowId("plan"), title: "Plan it", sub: "Button · 1 step" });
    expect(row.id).toMatch(/^launch:/);
  });
});
