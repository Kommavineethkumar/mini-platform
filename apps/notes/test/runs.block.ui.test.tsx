// @vitest-environment happy-dom
// The run block of a note that runs (src/runs/RunBlock.tsx), in each state a person can meet: never run, running, done,
// failed, stopped (also while it waits for the person's OK), the engine app absent, Notes not allowed, a rule refusing,
// lines to fix, steps that ask first, a run handed to the Agent, readable outputs, Recent runs, and a recipe note's
// schedule. The engine is a fake client; nothing here runs or is scheduled unless a test presses the button.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { NOTEBOOK_STARTER, RECIPE_STARTER, definitionDigest, stepOutputView, type NoteScheduleView, type NotebookRunView, type RecipeRunView } from "@mini/sdk/runs";
import type { RunOutcome, RunsClient, ScheduleOutcome } from "../src/runs/client";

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

type Waiting = (now: boolean) => void;
type AnyRun = RecipeRunView | NotebookRunView;
/** A fake engine client: every method a mock, answers that can be held open. */
function fake(over: {
  available?: () => Promise<"ready" | "absent" | "unknown">;
  history?: () => Promise<{ runs: AnyRun[]; schedule: NoteScheduleView | null }>;
  run?: (kind: string, input: Record<string, unknown>, signal?: AbortSignal, waiting?: Waiting) => Promise<RunOutcome<AnyRun>>;
  stop?: (kind: string, key: string, waiting?: Waiting) => Promise<boolean>;
  schedule?: (request: Record<string, unknown>) => Promise<ScheduleOutcome>;
} = {}) {
  return {
    available: vi.fn(over.available ?? (async () => "ready" as const)),
    history: vi.fn(over.history ?? (async () => ({ runs: [], schedule: null }))),
    run: vi.fn(over.run ?? (async () => ({ ok: true as const, run: done() }))),
    stop: vi.fn(over.stop ?? (async () => true)),
    schedule: vi.fn(over.schedule ?? (async () => ({ ok: true as const, schedule: null }))),
  };
}
type Fake = ReturnType<typeof fake>;
const asClient = (c: Fake) => c as unknown as RunsClient;
/** What the block sent with the nth run. */
const runInput = (c: Fake, n = 0) => (c.run.mock.calls[n]?.[1] ?? {}) as Record<string, unknown>;
/** A run that answers only when the test says so. */
function held() {
  let finish: (v: RunOutcome<AnyRun>) => void = () => {};
  const run = vi.fn((_k: string, _i: Record<string, unknown>, _s?: AbortSignal, _w?: Waiting) => new Promise<RunOutcome<AnyRun>>((r) => { finish = r; }));
  return { run, finish: (v: RunOutcome<AnyRun>) => finish(v) };
}

const mount = async (props: Partial<Omit<Parameters<typeof RunBlock>[0], "client">> & { client: Fake }) => {
  const { client, ...rest } = props;
  await act(async () => { render(<RunBlock kind="recipe" noteId="n_1" text={RECIPE_STARTER} {...rest} client={asClient(client)} />, host); });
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
    const h = held();
    const client = fake({ run: h.run });
    await mount({ client });
    await click(button("Run"));
    expect(client.run).toHaveBeenCalledTimes(1);
    expect(client.run.mock.calls[0]?.[0]).toBe("recipe");
    const input = runInput(client);
    expect(input).toMatchObject({ text: RECIPE_STARTER, noteId: "n_1", inputs: { day: "yesterday" }, headless: false });
    expect(input.runKey).toMatch(/^[a-z0-9]{16}$/);
    expect(status()).toContain("Running in Recipes");
    expect(button("Stop")).toBeTruthy();
    expect(states()).toEqual(["In this run"]);
    await act(async () => { h.finish({ ok: true, run: done({ steps: [{ action: "recipes.activity.v1", status: "ok", output: "3 notes changed" }] }) }); });
    await tick();
    expect(status()).toContain("Finished");
    expect(status()).toContain("2 of 2 steps ok");
    expect(states()).toEqual(["Finished"]);
    expect(host.querySelector(".run-out")?.textContent).toBe("3 notes changed");
    expect(button("Run again")).toBeTruthy();
    // the one run is the status line; Recent runs does not repeat it (and its heading never stands alone)
    expect(host.querySelector(".run-history")).toBeNull();
    expect(host.textContent).not.toContain("Recent runs");
  });

  it("stopped: Stop asks the engine to stop the run it started, and the steps after say so", async () => {
    const h = held();
    const client = fake({ run: h.run });
    await mount({ client, text: TWO_STEPS });
    await click(button("Run"));
    await click(button("Run without it"));
    const key = runInput(client).runKey;
    expect(runInput(client).confirmed).toBeUndefined();
    await click(button("Stop"));
    expect(client.stop).toHaveBeenCalledWith("recipe", key, expect.any(Function));
    expect(client.run.mock.calls[0]?.[2]?.aborted).toBe(true);
    expect(status()).toContain("Stopping after the step");
    await act(async () => {
      h.finish({ ok: true, run: done({ stopped: true, status: "partial", summary: "Stopped. 1 of 2 steps ok", steps: [{ action: "recipes.activity.v1", status: "ok" }, { action: "files.delete.v1", status: "skipped", error: "you stopped the run" }] }) });
    });
    await tick();
    expect(status()).toContain("Stopped");
    expect(states()).toEqual(["Finished", "Stopped before this step"]);
  });

  it("failed: the reason shows as an alert, and the steps stay as they were", async () => {
    const client = fake({ run: async () => ({ ok: false, reason: "invalid", message: "Line 6: that action is not here" }) });
    await mount({ client });
    await click(button("Run"));
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Line 6: that action is not here");
    expect(status()).toBe("Not run yet");
    expect(button("Run")?.disabled).toBe(false);
  });

  it("a step that failed says why", async () => {
    const client = fake({ history: async () => ({ runs: [done({ status: "error", summary: "0 of 1 steps ok", steps: [{ action: "recipes.activity.v1", status: "error", error: "no such day" }] })], schedule: null }) });
    await mount({ client });
    expect(status()).toContain("Failed");
    expect(states()).toEqual(["Failed: no such day"]);
    expect(button("Run again")).toBeTruthy();
  });

  it("the engine app absent or switched off: Run is off, the note says so and offers to find it", async () => {
    const client = fake({ available: async () => "absent" as const });
    await mount({ client, kind: "notebook", text: NOTEBOOK_STARTER });
    expect(host.querySelector("section[aria-label='Notebook: run']")).toBeTruthy();
    expect(host.textContent).toContain("Moldable is not installed or is switched off here");
    expect(button("Run")?.disabled).toBe(true);
    expect(client.history).not.toHaveBeenCalled();
    expect(button("Schedule…")).toBeUndefined();
    await click(button("Find Moldable"));
    expect(ui.openView).toHaveBeenCalledWith({ app: "core", view: "library", params: { q: "Moldable" } });
  });

  it("an engine that turns out to be gone at Run time switches the block to absent", async () => {
    const client = fake({ run: async () => ({ ok: false, reason: "absent", message: "Recipes is not installed or is switched off here." }) });
    await mount({ client });
    await click(button("Run"));
    expect(button("Run")?.disabled).toBe(true);
    expect(button("Find Recipes")).toBeTruthy();
    expect(button("Schedule…")).toBeUndefined();
  });

  it("Notes not allowed, or a rule refusing: the words say which", async () => {
    for (const [reason, message] of [["not_allowed", "Notes may not run Recipes yet. Update Notes and allow what it asks for."], ["refused", "One of your rules blocks this, so nothing ran. You can change it in Settings, under Trust."]] as const) {
      const client = fake({ run: async () => ({ ok: false, reason, message }) });
      await mount({ client });
      await click(button("Run"));
      expect(host.querySelector('[role="alert"]')?.textContent).toBe(message);
      render(null, host);
    }
  });

  it("lines to fix: Run is off and each problem names its line", async () => {
    const client = fake();
    await mount({ client, text: "# Broken\n\n## Steps\n1. Do it: `not an action` {\n" });
    const run = button("Run");
    expect(run?.disabled).toBe(true);
    expect(run?.title).toBe("Fix the lines below first");
    expect(button("Schedule…")).toBeUndefined();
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
    expect(runInput(client).confirmed).toEqual([1]);
  });

  it("a run handed to the Agent opens the Agent's panel and says so", async () => {
    const handoff = { app: "dev.mini.agent" as const, view: "panel" as const, params: { prompt: "Sum up" } };
    const client = fake({ run: async () => ({ ok: true, run: done({ status: "handoff", summary: "Handed to the Agent", handoff }) }) });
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
    await act(async () => { render(<RunBlock kind="recipe" noteId="n_1" text={edited} client={asClient(client)} />, host); });
    await tick();
    expect(host.textContent).toContain("The note changed since this run");
    expect(states()).toEqual(["Not run yet"]);
  });

  it("a notebook: its scripts, each result, and its examples", async () => {
    const run: NotebookRunView = { id: "m_1", at: Date.now(), durationMs: 5, status: "failed", pass: 0, fail: 1, cells: [
      { index: 0, kind: "script", status: "ok", type: "number", value: "16" },
      { index: 1, kind: "example", status: "ok", type: "undefined", value: "undefined", examples: [{ name: "the sizes add up", status: "fail", error: "16 is not 15" }] },
    ] };
    const client = fake({ run: async () => ({ ok: true, run }) });
    await mount({ client, kind: "notebook", text: NOTEBOOK_STARTER });
    expect(host.querySelector('ol[aria-label="Scripts"]')).toBeTruthy();
    // a notebook is not scheduled from here
    expect(button("Schedule…")).toBeUndefined();
    await click(button("Run"));
    expect(runInput(client)).toEqual({ text: NOTEBOOK_STARTER, noteId: "n_1", runKey: expect.any(String) });
    expect(status()).toContain("Failed");
    expect(host.querySelectorAll(".run-step")[0]?.querySelector(".run-value")?.textContent).toBe("number: 16");
    expect(host.querySelector(".run-examples")?.textContent).toContain("the sizes add up: 16 is not 15");
    // an example's own value (it defines checks, it gives nothing) is not shown as a result
    expect(host.querySelectorAll(".run-step")[1]?.querySelector(".run-value")).toBeNull();
  });

  it("provider text is drawn as text, never as markup", async () => {
    const client = fake({ run: async () => ({ ok: true, run: done({ summary: "<img src=x onerror=alert(1)>", steps: [{ action: "recipes.activity.v1", status: "ok", output: "<b>bold</b>" }] }) }) });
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

describe("stopping", () => {
  it("Stop while the run waits for your OK ends the wait at once and sends nothing to the engine", async () => {
    const h = held();
    const client = fake({ run: h.run });
    await mount({ client });
    await click(button("Run"));
    const waiting = client.run.mock.calls[0]?.[3];
    await act(async () => { waiting?.(true); });
    expect(status()).toBe("Waiting for your OK in Requests…");
    await click(button("Stop"));
    expect(client.run.mock.calls[0]?.[2]?.aborted).toBe(true);
    expect(client.stop).not.toHaveBeenCalled();
    // the SDK ends the wait at once; the client says it stopped before it started
    await act(async () => { h.finish({ ok: false, reason: "cancelled", message: "Stopped before it started." }); });
    await tick();
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Stopped before it started.");
    expect(button("Run")?.disabled).toBe(false);
  });

  it("after the OK, Stop goes to the engine; a rule that asks before Stop too is said plainly", async () => {
    const h = held();
    const client = fake({ run: h.run, stop: (_k, _key, waiting) => { waiting?.(true); return new Promise<boolean>(() => {}); } });
    await mount({ client });
    await click(button("Run"));
    const waiting = client.run.mock.calls[0]?.[3];
    await act(async () => { waiting?.(true); });
    await act(async () => { waiting?.(false); });
    expect(status()).toBe("Running in Recipes…");
    await click(button("Stop"));
    expect(client.stop).toHaveBeenCalledTimes(1);
    expect(status()).toBe("Stop waits for your OK in Requests: your rules ask before it too.");
  });
});

describe("where things stand in the block", () => {
  it("the question about steps that ask first comes before the steps, and the status says why nothing runs yet", async () => {
    const client = fake();
    await mount({ client, text: TWO_STEPS });
    await click(button("Hide the steps") ?? host.querySelector('[aria-label="Hide the steps"]'));
    await click(button("Run"));
    const ask = host.querySelector("fieldset.run-ask");
    expect(ask?.querySelector("legend")?.textContent).toBe("This step asks you first");
    // shown even when the steps were hidden, and above them
    expect(ask?.compareDocumentPosition(host.querySelector(".run-steps") as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(status()).toBe("One step asks you before it runs.");
    await click(button("Cancel"));
    expect(status()).toBe("Not run yet");
    expect(client.run).not.toHaveBeenCalled();
  });

  it("the line about the last run reads as one sentence, with no dot left over when there is no summary", async () => {
    const at = Date.now() - 5 * 60_000;
    await mount({ client: fake({ history: async () => ({ runs: [done({ at, via: "schedule" })], schedule: null }) }) });
    expect(host.querySelector(".run-summary")?.textContent?.replace(/\u00a0/g, " ")).toBe("2 of 2 steps ok · on schedule · 5 min ago");
    render(null, host);
    await mount({ client: fake({ history: async () => ({ runs: [done({ at, summary: "" })], schedule: null }) }) });
    expect(host.querySelector(".run-summary")?.textContent).toBe("5 min ago");
  });

  it("a line to fix shows an action name as code, never its backticks", async () => {
    await mount({ client: fake(), text: "# x\n\n## Steps\n1. No action here\n" });
    expect(host.querySelector(".run-problems code")?.textContent).toBe("notes.create.v1");
    expect(host.querySelector(".run-problems")?.textContent).not.toContain("`");
  });
});

describe("readable results", () => {
  const records = { notes: Array.from({ length: 8 }, (_, i) => ({ id: `n_${i}`, title: `Note ${i}`, tags: ["a"] })), total: 8 };
  const withOutput = (output: unknown) => fake({ run: async () => ({ ok: true, run: done({ steps: [{ action: "recipes.activity.v1", status: "ok", output: JSON.stringify(output), view: stepOutputView(output) }] }) }) });

  it("a list of records is a short list with Show more and Show raw, all reached with Tab", async () => {
    await mount({ client: withOutput(records) });
    await click(button("Run"));
    const list = host.querySelector('ul.run-records[aria-label="step 1: notes"]');
    expect(list?.querySelectorAll("li")).toHaveLength(5);
    expect(list?.querySelector("li")?.textContent).toBe("Note 0id: n_0\u00a0· tags: a");
    expect(host.querySelector(".run-rec-foot")?.textContent).toContain("8 notes");
    await click(button("Show 3 more"));
    expect(host.querySelectorAll("ul.run-records li")).toHaveLength(8);
    expect(button("Show fewer")?.getAttribute("aria-expanded")).toBe("true");
    expect(host.querySelector("pre.run-out")).toBeNull();
    await click(button("Show raw"));
    // the raw JSON is long, so it is cut too until Show all
    expect(host.querySelector("pre.run-out")?.textContent).toMatch(/…$/);
    await click(button("Show all"));
    expect(JSON.parse(host.querySelector("pre.run-out")?.textContent ?? "").notes).toHaveLength(8);
    // nothing scrolls on its own, so nothing needs a tab stop of its own
    expect(host.querySelectorAll("[tabindex]")).toHaveLength(0);
  });

  it("long text is cut with Show all", async () => {
    const long = Array.from({ length: 30 }, (_, i) => `Line ${i + 1}`).join("\n");
    await mount({ client: withOutput(long) });
    await click(button("Run"));
    expect(host.querySelector(".run-out")?.textContent).toMatch(/^Line 1\n[\s\S]*Line 10…$/);
    await click(button("Show all"));
    expect(host.querySelector(".run-out")?.textContent).toBe(long);
    expect(button("Show less")?.getAttribute("aria-label")).toBe("Show less of step 1");
  });

  it("a flat object is names and values", async () => {
    await mount({ client: withOutput({ id: "n_9", created: true }) });
    await click(button("Run"));
    expect([...host.querySelectorAll(".run-fields dt")].map((d) => d.textContent)).toEqual(["id", "created"]);
    expect([...host.querySelectorAll(".run-fields dd")].map((d) => d.textContent)).toEqual(["n_9", "yes"]);
  });
});

describe("Recent runs", () => {
  it("lists the runs before the last one, a scheduled run says so, and the heading only stands over rows", async () => {
    const runs = [done({ id: "r_3", via: "schedule", summary: "1 of 1 steps ok" }), done({ id: "r_2", status: "error", summary: "0 of 1 steps ok" }), done({ id: "r_1", via: "schedule" })];
    await mount({ client: fake({ history: async () => ({ runs, schedule: null }) }) });
    expect(status()).toContain("on schedule");
    const rows = [...host.querySelectorAll(".run-history li .run-h-what")].map((r) => r.textContent);
    expect(rows).toEqual(["Failed · 0 of 1 steps ok", "Finished · on schedule · 2 of 2 steps ok"]);
    expect(host.querySelector('section[aria-label="Recent runs"]')).toBeTruthy();
  });

  it("no heading when the only run is the one shown", async () => {
    await mount({ client: fake({ history: async () => ({ runs: [done()], schedule: null }) }) });
    expect(host.textContent).not.toContain("Recent runs");
  });
});

describe("a recipe note's schedule", () => {
  const TEXT = `${TWO_STEPS}\n## Ask the Agent\nSum it up.\n`;
  const tomorrowAt8 = (() => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(8, 0, 0, 0); return d.getTime(); })();
  const view = (over: Partial<NoteScheduleView> = {}): NoteScheduleView => ({
    routineId: "rt_1", form: { kind: "weekdays", at: "08:00" }, enabled: true, digest: definitionDigest(TEXT), savedAt: 1, mode: "ask", inputs: {}, nextAt: tomorrowAt8, ...over,
  });

  it("Schedule… says what will run, when and how, and sends the note's text as the copy, only on the person's press", async () => {
    const client = fake({ schedule: async () => ({ ok: true, schedule: view() }) });
    await mount({ client, text: TEXT });
    expect(client.schedule).not.toHaveBeenCalled();
    await click(button("Schedule…"));
    const form = host.querySelector("fieldset.run-sched-form");
    expect(form?.querySelector("legend")?.textContent).toBe("Run this note on its own");
    const facts = [...host.querySelectorAll('.run-sched-facts li')].map((l) => l.textContent);
    expect(facts).toEqual([
      "Runs every weekday at 8:00, while Mini is open. A run missed while Mini was closed runs once when it opens.",
      "What runs: a copy of the 2 steps and the part for the Agent as the note is now. Editing the note changes nothing until you update the schedule.",
      "Make changes in Mini: changes inside Mini go ahead; steps that send data out or delete are skipped, since nobody is there to say OK.",
      "Step 2 asks you first, so it is skipped when the note runs on its own.",
      "The Agent part runs in the background; its answer shows under Recent runs.",
    ]);
    // When it runs is the one fact shown at rest; the rest is folded, and open here because a step will be skipped.
    expect([...host.querySelectorAll('[aria-label="What will run"] li')].map((l) => l.textContent)).toEqual([facts[0]]);
    const more = host.querySelector<HTMLDetailsElement>("details.run-sched-more");
    expect(more?.querySelector("summary")?.textContent).toBe("More about this schedule");
    expect(more?.open).toBe(true);
    expect(more?.querySelectorAll("li")).toHaveLength(4);
    // While the form is open, its Schedule is the one primary button in the block.
    expect(host.querySelector(".run-head .btn.primary")).toBeNull();
    expect(client.schedule).not.toHaveBeenCalled();
    await click(button("Schedule"));
    expect(host.querySelector(".run-head .btn.primary")?.textContent).toContain("Run");
    expect(client.schedule).toHaveBeenCalledTimes(1);
    expect(client.schedule.mock.calls[0]?.[0]).toMatchObject({ noteId: "n_1", text: TEXT, schedule: { kind: "weekdays", at: "08:00" }, inputs: {}, tzOffsetMinutes: expect.any(Number) });
    expect(host.querySelector(".run-sched-what")?.textContent).toBe("Runs every weekday at 8:00 · next tomorrow at 8:00");
    expect(ui.toast).toHaveBeenCalledWith("Scheduled in Recipes");
    expect(button("Schedule…")).toBeUndefined();
  });

  it("with no step that asks first, the rest of what will run stays folded under \"More about this schedule\"", async () => {
    await mount({ client: fake(), text: TWO_STEPS.replace(" (asks first)", "") });
    await click(button("Schedule…"));
    const more = host.querySelector<HTMLDetailsElement>("details.run-sched-more");
    expect(more?.open).toBe(false);
    expect(more?.textContent).toContain("Make changes in Mini:");
    expect(host.querySelector('[aria-label="What will run"]')?.textContent).toContain("Runs every weekday at 8:00");
  });

  it("shows the schedule Recipes keeps, Change opens the form with it, Stop schedule stops it", async () => {
    const client = fake({ history: async () => ({ runs: [], schedule: view({ form: { kind: "days", at: "09:30", days: [1, 4] } }) }) });
    await mount({ client, text: TEXT });
    expect(host.querySelector('section[aria-label="Schedule"]')?.textContent).toContain("Runs every Monday and Thursday at 9:30");
    await click(button("Change"));
    expect(host.querySelector("fieldset.run-sched-form legend")?.textContent).toBe("Change when this note runs");
    expect(host.querySelector<HTMLInputElement>('input[type="time"]')?.value).toBe("09:30");
    await click(button("Cancel"));
    await click(button("Stop schedule"));
    expect(client.schedule).toHaveBeenCalledWith({ noteId: "n_1", stop: true });
    expect(host.querySelector('[aria-label="Schedule"]')).toBeNull();
    expect(button("Schedule…")).toBeTruthy();
  });

  it("the keyboard goes on to what a press led to, never to the page, as its own button leaves", async () => {
    let answer: (v: ScheduleOutcome) => void = () => {};
    const client = fake({ schedule: () => new Promise<ScheduleOutcome>((r) => { answer = r; }) });
    const push = async (name: string) => { button(name)?.focus(); await click(button(name)); };
    const at = () => document.activeElement as HTMLElement;
    await mount({ client, text: TEXT });
    // Run asks first: the question gets the keyboard, not its "Run it too" (a held Enter would press that).
    await push("Run");
    expect(at().className).toBe("run-ask");
    await push("Cancel");
    expect(at()).toBe(button("Run"));

    await push("Schedule…");
    expect(at().closest(".run-sched-form")).toBeTruthy();
    expect(at().tagName).toBe("SELECT");
    // The engine says no: back on the button that was pressed.
    await push("Schedule");
    at().blur(); // a browser takes the keyboard from a button that turns off
    await act(async () => { answer({ ok: false, reason: "invalid", message: "Recipes said no" } as ScheduleOutcome); });
    await tick();
    expect(at()).toBe(button("Schedule"));
    await push("Schedule");
    await act(async () => { answer({ ok: true, schedule: view() }); });
    await tick();
    expect(at()).toBe(button("Change"));
    await push("Change");
    expect(at().tagName).toBe("SELECT");
    await push("Cancel");
    expect(at()).toBe(button("Change"));
    await push("Stop schedule");
    await act(async () => { answer({ ok: true, schedule: null }); });
    await tick();
    expect(at()).toBe(button("Schedule…"));
  });

  it("an edited note says the schedule still runs the copy, and offers Update schedule", async () => {
    const client = fake({ history: async () => ({ runs: [], schedule: view({ digest: definitionDigest("an older text") }) }) });
    await mount({ client, text: TEXT });
    expect(host.querySelector(".run-sched-changed")?.textContent).toContain("still runs the copy you scheduled");
    await click(button("Update schedule…"));
    await click(button("Save schedule"));
    expect(client.schedule.mock.calls[0]?.[0]).toMatchObject({ text: TEXT });
  });

  it("a paused schedule says why", async () => {
    await mount({ client: fake({ history: async () => ({ runs: [], schedule: view({ enabled: false, pausedReason: "Paused after 5 failed runs in a row" }) }) }), text: TEXT });
    expect(host.querySelector(".run-sched.paused .run-sched-what")?.textContent).toBe("Paused after 5 failed runs in a row");
  });

  it("a schedule Recipes keeps off until the person turns it on there: the line says so and Open Recipes goes to it", async () => {
    const off = view({ enabled: false, pausedReason: "Waiting for you to turn it on in Recipes" });
    const client = fake({ schedule: async () => ({ ok: true, schedule: off }) });
    await mount({ client, text: TEXT });
    await click(button("Schedule…"));
    await click(button("Schedule"));
    expect(ui.toast).toHaveBeenCalledWith("Saved in Recipes. Turn it on there to let it run.");
    expect(host.querySelector(".run-sched.paused .run-sched-what")?.textContent).toBe("Waiting for you to turn it on in Recipes");
    await click(button("Open Recipes"));
    expect(ui.openView).toHaveBeenCalledWith({ app: "dev.mini.recipes", view: "main", slot: "pane", params: { tab: "routines", routineId: "rt_1" } });
    expect(button("Stop schedule")).toBeTruthy();
  });

  it("a team-space note needs the person to say they read the steps before it can be scheduled", async () => {
    const client = fake({ schedule: async () => ({ ok: true, schedule: view() }) });
    await mount({ client, text: TEXT, shared: true });
    await click(button("Schedule…"));
    expect(host.querySelector(".run-sched-form .run-note")?.textContent).toContain("a schedule runs them as you, with nobody watching");
    expect(button("Schedule")?.disabled).toBe(true);
    await click(host.querySelector<HTMLInputElement>('.run-sched-form input[type="checkbox"]'));
    expect(button("Schedule")?.disabled).toBe(false);
  });

  it("a schedule that fails says why in plain words and keeps the form", async () => {
    const client = fake({ schedule: async () => ({ ok: false, reason: "not_allowed", message: "Notes may not schedule a note in Recipes yet. Update Notes and allow what it asks for." }) });
    await mount({ client, text: TEXT });
    await click(button("Schedule…"));
    await click(button("Schedule"));
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Notes may not schedule a note in Recipes yet. Update Notes and allow what it asks for.");
    expect(host.querySelector("fieldset.run-sched-form")).toBeTruthy();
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
