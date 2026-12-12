// @vitest-environment happy-dom
// The run block of a note that runs (src/runs/RunBlock.tsx), in each state a person can meet: never run, running, done,
// failed, stopped, the engine app absent, Notes not allowed, a rule refusing, lines to fix, steps that ask first, and a
// run handed to the Agent. The engine is a fake client; nothing here runs unless a test presses Run.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { NOTEBOOK_STARTER, RECIPE_STARTER, type NotebookRunView, type RecipeRunView } from "@mini/sdk/runs";
import type { RunsClient } from "../src/runs/client";

const ui = vi.hoisted(() => ({ openView: vi.fn(), toast: vi.fn() }));
vi.mock("@mini/sdk", () => ({ mini: { ui, context: { workspace: "local:ws_1" }, settings: {} } }));
import { RunBlock, cellState, runVerdict, stepState } from "../src/runs/RunBlock";

const host = document.createElement("div");
document.body.append(host);
afterEach(() => render(null, host));
beforeEach(() => vi.clearAllMocks());
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const buttons = () => [...host.querySelectorAll<HTMLButtonElement>("button")];
const button = (name: string | RegExp) => buttons().find((b) => (typeof name === "string" ? b.textContent?.trim() === name : name.test(b.textContent ?? "")));
const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await tick(); };
const status = () => host.querySelector('[role="status"]')?.textContent?.trim() ?? "";
const states = () => [...host.querySelectorAll(".run-step .run-state")].map((s) => s.textContent);

const TWO_STEPS = `# Weekly report

Sums up the week.

## Steps
1. Read the week: \`recipes.activity.v1\` {"day": "today"}
2. Clean up: \`files.delete.v1\` {"path": "old"} (asks first)

## Settings
Mode: ask
`;

const done = (over: Partial<RecipeRunView> = {}): RecipeRunView => ({
  id: "r_2", at: Date.now() - 60_000, durationMs: 40, status: "ok", summary: "2 of 2 steps ok",
  steps: [{ action: "recipes.activity.v1", status: "ok", output: "3 notes changed" }], ...over,
});

function fake(over: Partial<RunsClient> = {}): RunsClient & { run: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> } {
  return {
    available: vi.fn(async () => "ready" as const),
    history: vi.fn(async () => []),
    run: vi.fn(async () => ({ ok: true as const, run: done() })),
    stop: vi.fn(async () => true),
    ...over,
  } as any;
}

const mount = async (props: Partial<Parameters<typeof RunBlock>[0]> & { client: RunsClient }) => {
  await act(async () => { render(<RunBlock kind="recipe" noteId="n_1" text={RECIPE_STARTER} {...props} />, host); });
  await tick();
};

describe("the run block", () => {
  it("never run: shows the steps and inputs from the note's text, and Run", async () => {
    const client = fake();
    await mount({ client });
    expect(host.querySelector("section[aria-label='Recipe: run']")).toBeTruthy();
    expect(status()).toBe("Not run yet");
    expect(states()).toEqual(["Not run yet"]);
    expect(host.querySelector('fieldset[aria-label="Inputs"]')?.textContent).toContain("Activity from");
    expect(button("Run")?.disabled).toBe(false);
    // nothing ran by itself
    expect(client.run).not.toHaveBeenCalled();
  });

  it("running, then done: Stop while it runs, then the result per step and Run again", async () => {
    let finish!: (v: unknown) => void;
    const client = fake({ run: vi.fn(() => new Promise((r) => { finish = r; })) as any });
    await mount({ client });
    await click(button("Run"));
    expect(client.run).toHaveBeenCalledTimes(1);
    const [kind, input] = client.run.mock.calls[0]!;
    expect(kind).toBe("recipe");
    expect(input).toMatchObject({ text: RECIPE_STARTER, noteId: "n_1", inputs: { day: "yesterday" }, headless: false });
    expect(input.runKey).toMatch(/^[a-z0-9]{16}$/);
    expect(status()).toContain("Running in Recipes");
    expect(button("Stop")).toBeTruthy();
    expect(states()).toEqual(["Running…"]);
    await act(async () => { finish({ ok: true, run: done({ steps: [{ action: "recipes.activity.v1", status: "ok", output: "3 notes changed" }] }) }); });
    await tick();
    expect(status()).toContain("Finished");
    expect(status()).toContain("2 of 2 steps ok");
    expect(states()).toEqual(["Finished"]);
    expect(host.querySelector(".run-out")?.textContent).toBe("3 notes changed");
    expect(button("Run again")).toBeTruthy();
    expect(host.querySelector(".run-history")?.textContent).toContain("Finished");
  });

  it("stopped: Stop asks the engine to stop the run it started, and the steps after say so", async () => {
    let finish!: (v: unknown) => void;
    const client = fake({ run: vi.fn(() => new Promise((r) => { finish = r; })) as any });
    await mount({ client, text: TWO_STEPS });
    await click(button("Run"));
    await click(button("Run without it"));
    const key = client.run.mock.calls[0]![1].runKey;
    expect(client.run.mock.calls[0]![1].confirmed).toBeUndefined();
    await click(button("Stop"));
    expect(client.stop).toHaveBeenCalledWith("recipe", key);
    expect(status()).toContain("Stopping after the step");
    await act(async () => {
      finish({ ok: true, run: done({ stopped: true, status: "partial", summary: "Stopped. 1 of 2 steps ok", steps: [{ action: "recipes.activity.v1", status: "ok" }, { action: "files.delete.v1", status: "skipped", error: "you stopped the run" }] }) });
    });
    await tick();
    expect(status()).toContain("Stopped");
    expect(states()).toEqual(["Finished", "Stopped before this step"]);
  });

  it("failed: the reason shows as an alert, and the steps stay as they were", async () => {
    const client = fake({ run: vi.fn(async () => ({ ok: false, reason: "invalid", message: "Line 6: that action is not here" })) as any });
    await mount({ client });
    await click(button("Run"));
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Line 6: that action is not here");
    expect(status()).toBe("Not run yet");
    expect(button("Run")?.disabled).toBe(false);
  });

  it("a step that failed says why", async () => {
    const client = fake({ history: vi.fn(async () => [done({ status: "error", summary: "0 of 1 steps ok", steps: [{ action: "recipes.activity.v1", status: "error", error: "no such day" }] })]) as any });
    await mount({ client });
    expect(status()).toContain("Failed");
    expect(states()).toEqual(["Failed: no such day"]);
    expect(button("Run again")).toBeTruthy();
  });

  it("the engine app absent or switched off: Run is off, the note says so and offers to find it", async () => {
    const client = fake({ available: vi.fn(async () => "absent" as const) });
    await mount({ client, kind: "notebook", text: NOTEBOOK_STARTER });
    expect(host.querySelector("section[aria-label='Notebook: run']")).toBeTruthy();
    expect(host.textContent).toContain("Moldable is not installed or is switched off here");
    expect(button("Run")?.disabled).toBe(true);
    expect(client.history).not.toHaveBeenCalled();
    await click(button("Find Moldable"));
    expect(ui.openView).toHaveBeenCalledWith({ app: "core", view: "library", params: { q: "Moldable" } });
  });

  it("an engine that turns out to be gone at Run time switches the block to absent", async () => {
    const client = fake({ run: vi.fn(async () => ({ ok: false, reason: "absent", message: "Recipes is not installed or is switched off here." })) as any });
    await mount({ client });
    await click(button("Run"));
    expect(button("Run")?.disabled).toBe(true);
    expect(button("Find Recipes")).toBeTruthy();
  });

  it("Notes not allowed, or a rule refusing: the words say which", async () => {
    for (const [reason, message] of [["not_allowed", "Notes may not run Recipes yet. Update Notes and allow what it asks for."], ["refused", "A rule blocks running this."]] as const) {
      const client = fake({ run: vi.fn(async () => ({ ok: false, reason, message })) as any });
      await mount({ client });
      await click(button("Run"));
      expect(host.querySelector('[role="alert"]')?.textContent).toBe(message);
      render(null, host);
    }
  });

  it("lines to fix: Run is off and each problem names its line", async () => {
    const client = fake();
    await mount({ client, text: "# Broken\n\n## Steps\n1. Do it: `not an action` {\n" });
    const run = button("Run")!;
    expect(run.disabled).toBe(true);
    expect(run.title).toBe("Fix the lines below first");
    expect(host.querySelector(".run-problems")?.textContent).toMatch(/^Line 4: /);
  });

  it("steps that ask first: Run asks which to run, and only the person's choice goes to the engine", async () => {
    const client = fake();
    await mount({ client, text: TWO_STEPS });
    await click(button("Run"));
    expect(client.run).not.toHaveBeenCalled();
    expect(host.querySelector("fieldset.run-ask legend")?.textContent).toBe("This step asks you first");
    await click(button("Cancel"));
    expect(host.querySelector("fieldset.run-ask")).toBeNull();
    await click(button("Run"));
    await click(button("Run it too"));
    expect(client.run).toHaveBeenCalledTimes(1);
    expect(client.run.mock.calls[0]![1].confirmed).toEqual([1]);
  });

  it("a run handed to the Agent opens the Agent's panel and says so", async () => {
    const handoff = { app: "dev.mini.agent" as const, view: "panel" as const, params: { prompt: "Sum up" } };
    const client = fake({ run: vi.fn(async () => ({ ok: true, run: done({ status: "handoff", summary: "Handed to the Agent", handoff }) })) as any });
    await mount({ client, text: `${RECIPE_STARTER}\n## Ask the Agent\nSum up the week.\n` });
    expect(host.textContent).toContain("Ask the Agent");
    await click(button("Run"));
    expect(ui.openView).toHaveBeenCalledWith({ app: "dev.mini.agent", view: "panel", slot: "pane", params: { prompt: "Sum up" } });
    expect(ui.toast).toHaveBeenCalledWith("Sent to the Agent");
  });

  it("a note in a team space warns that someone else may have written the steps", async () => {
    await mount({ client: fake(), shared: true });
    expect(host.textContent).toContain("Someone in this space may have written these steps");
  });

  it("an edit after a run says the result is for the old text, and a moved step loses its old state", async () => {
    const client = fake();
    await mount({ client });
    await click(button("Run"));
    expect(states()).toEqual(["Finished"]);
    const edited = RECIPE_STARTER.replace("1. Read the day's activity: `recipes.activity.v1`", "1. Say hello: `notes.list.v1`");
    await act(async () => { render(<RunBlock kind="recipe" noteId="n_1" text={edited} client={client} />, host); });
    await tick();
    expect(host.textContent).toContain("The note changed since this run");
    expect(states()).toEqual(["Not run yet"]);
  });

  it("a notebook: its scripts, each result, and its examples", async () => {
    const run: NotebookRunView = { id: "m_1", at: Date.now(), durationMs: 5, status: "failed", pass: 0, fail: 1, cells: [
      { index: 0, kind: "script", status: "ok", type: "number", value: "16" },
      { index: 1, kind: "example", status: "ok", type: "undefined", value: "undefined", examples: [{ name: "the sizes add up", status: "fail", error: "16 is not 15" }] },
    ] };
    const client = fake({ run: vi.fn(async () => ({ ok: true, run })) as any });
    await mount({ client, kind: "notebook", text: NOTEBOOK_STARTER });
    expect(host.querySelector('ol[aria-label="Scripts"]')).toBeTruthy();
    await click(button("Run"));
    expect(client.run.mock.calls[0]![1]).toEqual({ text: NOTEBOOK_STARTER, noteId: "n_1", runKey: expect.any(String) });
    expect(status()).toContain("Failed");
    expect(host.querySelectorAll(".run-step")[0]?.querySelector(".run-value")?.textContent).toBe("number: 16");
    expect(host.querySelector(".run-examples")?.textContent).toContain("the sizes add up: 16 is not 15");
    // an example's own value (it defines checks, it gives nothing) is not shown as a result
    expect(host.querySelectorAll(".run-step")[1]?.querySelector(".run-value")).toBeNull();
  });

  it("provider text is drawn as text, never as markup", async () => {
    const client = fake({ run: vi.fn(async () => ({ ok: true, run: done({ summary: "<img src=x onerror=alert(1)>", steps: [{ action: "recipes.activity.v1", status: "ok", output: "<b>bold</b>" }] }) })) as any });
    await mount({ client });
    await click(button("Run"));
    expect(host.querySelector("img")).toBeNull();
    expect(host.querySelector(".run-out b")).toBeNull();
    expect(host.querySelector(".run-out")?.textContent).toBe("<b>bold</b>");
  });

  it("the steps fold away behind a labelled button", async () => {
    await mount({ client: fake() });
    const fold = host.querySelector<HTMLButtonElement>('button[aria-label="Hide the steps"]');
    expect(fold?.getAttribute("aria-expanded")).toBe("true");
    await click(fold);
    expect(host.querySelector(".run-body")).toBeNull();
    expect(host.querySelector('button[aria-label="Show the steps"]')?.getAttribute("aria-expanded")).toBe("false");
  });
});

describe("the words for a state", () => {
  it("covers every run, step and script state", () => {
    expect(runVerdict(done()).text).toBe("Finished");
    expect(runVerdict(done({ status: "partial" })).text).toBe("Finished, some steps skipped");
    expect(runVerdict(done({ status: "skipped" })).text).toBe("Skipped");
    expect(runVerdict(done({ status: "error" })).kind).toBe("danger");
    expect(runVerdict(done({ stopped: true })).text).toBe("Stopped");
    expect(runVerdict({ id: "m", at: 1, durationMs: 1, status: "stopped", cells: [], pass: 0, fail: 0 }).text).toBe("Stopped");
    expect(stepState({ action: "a", status: "denied" }).text).toBe("Not allowed: a rule said no");
    expect(stepState({ action: "a", status: "skipped", error: "not confirmed" }).text).toBe("Skipped: not confirmed");
    expect(stepState({ action: "a", status: "ok", note: "dry run" }).text).toBe("Finished · dry run");
    expect(cellState({ index: 1, kind: "script", status: "stopped" }).text).toBe("Stopped before this script");
    expect(cellState({ index: 1, kind: "script", status: "error", error: "TypeError: x", line: 3 }).text).toBe("Failed: TypeError: x (line 3)");
    expect(cellState({ index: 1, kind: "example", status: "ok", examples: [{ name: "a", status: "pass" }, { name: "b", status: "pass" }] }).text).toBe("Finished · 2 of 2 examples pass");
    expect(cellState({ index: 1, kind: "example", status: "ok", examples: [{ name: "a", status: "pass" }, { name: "b", status: "fail" }] })).toEqual({ text: "Finished · 1 of 2 examples pass", tone: "danger" });
  });
});
