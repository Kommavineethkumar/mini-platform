// @vitest-environment happy-dom
// Flows AGT-08 and AGT-17 in the UI: the run page's big number is the step count with where the steps reached, and its
// receipt is a Reversible / Not reversible chip with a short table (the Activity rows kept below); the inspector has a
// Rules tab (the rules that applied in this run) and a Health tab (from what the window knows, nothing probed).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Conversation, ConvItem, Run, Step } from "../src/core/types";
import { Controller, type UiState } from "../src/ui/controller";
import { Inspector } from "../src/ui/Inspector";
import { RunView } from "../src/ui/RunView";

function stub() {
  const data = new Map<string, unknown>();
  const views: unknown[] = [];
  const calls: string[] = [];
  const mini = {
    context: { workspace: "test" }, settings: {}, on: () => () => {},
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", name: "Fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, arg: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      return { actions: [] };
    },
    capStream: async function* () { yield { type: "text", text: "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [{ id: "ev1", at: 1, kind: "action.invoke", actor: "agent:r1", summary: "Read a note", result: "ok", task: "r1" }] },
    ui: { setTitle() {}, island() {}, toast() {}, openView(v: unknown) { views.push(v); } },
    invoke: async (action: string) => { calls.push(action); return { status: "ok", output: {} }; },
  };
  return { mini, views, calls };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
  vi.restoreAllMocks();
});

async function setup() {
  const s = stub();
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  return { c, ...s };
}
const settle = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
/** The element, or a failed test when it is not there. */
function must<T>(x: T | null | undefined, what = "element"): T {
  if (x === null || x === undefined) throw new Error(`missing ${what}`);
  return x;
}
const q = (sel: string, within: ParentNode = root) => must(within.querySelector<HTMLElement>(sel), sel);
const byLabel = (label: string, within: ParentNode = root) => q(`[aria-label="${label}"]`, within);
const text = (sel: string) => q(sel).textContent;
/** A definition list's rows, label to value. */
const dl = (el: HTMLElement): Record<string, string | null> => Object.fromEntries([...el.querySelectorAll("dt")].map((dt) => [dt.textContent, dt.nextElementSibling?.textContent ?? null]));

let seq = 0;
const step = (o: Partial<Step>): Step => ({ id: `st${++seq}`, kind: "tool", title: "t", status: "ok", startedAt: 1, endedAt: 2, ...o });
const run = (o: Partial<Run> = {}): Run => ({
  id: "r1", conversationId: "conv_1", title: "Q3 invoices vs budget", prompt: "Check Q3 invoices", status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
  steps: [], segments: [{ type: "text", text: "Done." }], tokens: { inputTokens: 1000, outputTokens: 500 }, grantsUsed: [], sources: [], origin: "ui", ...o,
});
const VISION_STEPS = () => [
  step({ action: "files.search.v1", risk: "read" }),
  step({ action: "files.read.v1", risk: "read" }),
  step({ action: "notes.read.v1", risk: "read" }),
  step({ kind: "model", action: "fake" }),
  step({ action: "notes.write.v1", risk: "write_local" }),
];

describe("AGT-08 · the run page", () => {
  const open = async (c: Controller, r: Run) => {
    await c.store.saveRun(r);
    await act(() => render(<RunView c={c} runId={r.id} />, root));
    await settle();
    await settle();
  };

  it("shows the step count and where the steps reached, not N of M, for a finished run", async () => {
    const { c } = await setup();
    await open(c, run({ steps: VISION_STEPS(), checkpointId: "ckpt_r1" }));
    expect(text(".run-count .num")).toBe("4 steps");
    expect(text(".run-reach")).toBe("3 reads · 1 write in Mini");
  });

  it("tells the run in plain lines first, each opening to its steps, with the technical part folded below", async () => {
    const { c } = await setup();
    await open(c, run({ endedAt: 60_001, cost: { usd: 0.21, unpriced: false }, steps: [
      step({ action: "notes.read.v1", title: "Read a note", risk: "read", startedAt: 1, endedAt: 2001 }),
      step({ action: "notes.write.v1", title: "Write a note", risk: "write_local", status: "error", error: "The app is closed.", input: { password: "hunter2hunter2", text: "4242 4242 4242 4242" }, startedAt: 3001, endedAt: 9001 }),
    ], segments: [{ type: "text", text: "Done." }] }));
    const told = byLabel("What it did");
    expect(told.textContent).toContain("Done in 1m");
    expect(told.textContent).toContain("It cost $0.21.");
    const rows = [...told.querySelectorAll<HTMLButtonElement>("button.rh-row")];
    expect(rows.map((r) => r.querySelector(".rh-words")?.textContent)).toEqual(["Read a note", "Write a noteIt did not work. The app is closed."]);
    expect(rows.map((r) => r.getAttribute("aria-expanded"))).toEqual(["false", "false"]);
    await act(() => must(rows[1]).click());
    expect(must(rows[1]).getAttribute("aria-expanded")).toBe("true");
    for (const b of told.querySelectorAll<HTMLButtonElement>("button.step")) await act(() => b.click());
    expect(root.textContent).not.toMatch(/hunter2|4242 4242/);
    const tech = q("details.run-tech") as HTMLDetailsElement;
    expect([tech.open, text(".run-tech > summary")]).toEqual([false, "Technical details"]);
    for (const has of [".run-count", ".trace", ".rh-record"]) expect(tech.querySelector(has)).not.toBeNull();
  });

  it("the button for the earlier lines goes with its press, and the keyboard goes on to the first it brought", async () => {
    const { c } = await setup();
    await open(c, run({ endedAt: 60_001, segments: [], steps: Array.from({ length: 50 }, (_, i) => i % 2
      ? step({ id: `s${i}`, action: "notes.write.v1", title: `Write ${i}`, risk: "write_local", startedAt: i, endedAt: i + 1 })
      : step({ id: `s${i}`, action: "notes.read.v1", title: `Read ${i}`, risk: "read", startedAt: i, endedAt: i + 1 })) }));
    const told = byLabel("What it did"), more = must([...told.querySelectorAll("button")].find((b) => /^Show \d+ earlier$/.test(b.textContent ?? "")));
    more.focus(); await act(() => more.click());
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    expect(more.isConnected).toBe(false);
    expect(document.activeElement).toBe(told.querySelector("button.rh-row"));
  });

  it("shows what goes into the file before it is saved, without secrets, and takes out the words you name", async () => {
    const { c } = await setup();
    const files: string[] = [];
    vi.stubGlobal("URL", Object.assign(class extends URL {}, { createObjectURL: (b: Blob) => { void b.text().then((t) => files.push(t)); return "blob:x"; }, revokeObjectURL: () => {} }));
    await open(c, run({ prompt: "Log in, my password is marigold, and tell Priya", ranWith: { notes: ["m1"] }, steps: [step({ action: "notes.write.v1", toolUseId: "u1", title: "Write a note", input: { text: "marigold for Priya" }, output: { ok: true } })] }));
    const button = (label: string) => must([...document.querySelectorAll<HTMLButtonElement>("button")].filter((b) => b.textContent?.trim() === label).pop(), label);
    await act(() => button("Save for replay…").click());
    await settle();
    const shown = () => must(document.querySelector(".rh-save-text")).textContent ?? "";
    expect(shown()).toContain("tell Priya");
    expect(shown()).not.toContain("marigold");
    expect(document.body.textContent).toContain("Add what Mini remembered (1 note)");
    const field = must(document.querySelector<HTMLInputElement>(".rh-save input:not([type=checkbox])"));
    await act(() => { field.value = "priya"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    // Not until the file has caught up with what was typed.
    expect(button("Save file").disabled).toBe(true);
    await settle(400);
    expect(shown()).not.toContain("Priya");
    await act(() => button("Save file").click());
    await settle();
    expect(document.querySelector(".rh-save")).toBeNull();
    expect(root.textContent).toContain("Saved as a file on this computer.");
    expect(files).toHaveLength(1);
    expect(files[0]).not.toMatch(/marigold|Priya/);
    expect(JSON.parse(files[0] ?? "")).toMatchObject({ kind: "mini.agent-run", gaps: expect.arrayContaining(["What Mini remembered and showed the agent is left out."]) });
    vi.unstubAllGlobals();
  });

  it("hides a password everywhere on the page once it was given away anywhere in the run", async () => {
    const { c } = await setup();
    await open(c, run({ prompt: "The shop's password is marigold", steps: [step({ action: "notes.read.v1", title: "Type marigold", risk: "read", input: { text: "marigold" }, error: "marigold was not taken", status: "error" })] }));
    for (const b of byLabel("What it did").querySelectorAll<HTMLButtonElement>("button.rh-row")) await act(() => b.click());
    for (const b of root.querySelectorAll<HTMLButtonElement>("button.step")) await act(() => b.click());
    expect(q(".run-main").textContent).not.toContain("marigold");
  });

  it("deletes the details only after a yes, and says they are gone", async () => {
    const { c } = await setup();
    await open(c, run({ steps: VISION_STEPS() }));
    const press = async (label: string, within: ParentNode = document) => { await act(() => must([...within.querySelectorAll<HTMLButtonElement>("button")].filter((b) => b.textContent?.trim() === label).pop(), label).click()); await settle(); };
    await press("Delete details…");
    expect((await c.store.getRun("r1"))?.steps.length).toBe(5);
    expect(document.body.textContent).toContain("You cannot undo this.");
    await press("Delete details");
    expect((await c.store.getRun("r1"))?.steps).toEqual([]);
    expect(byLabel("What it did").textContent).toContain("You deleted the details of this run.");
    // Nothing on the page may read as if the run had done nothing.
    for (const gone of ["Save for replay", "Technical details", "Save as recipe", "Nothing was changed"]) expect(q(".run-main").textContent).not.toContain(gone);
    expect(q(".run-body").hasAttribute("data-tech")).toBe(false);
  });

  it("keeps N of M while the run is going", async () => {
    const { c } = await setup();
    await open(c, run({ status: "running", endedAt: undefined, steps: [step({ action: "notes.read.v1", risk: "read" }), step({ action: "notes.write.v1", risk: "write_local", status: "running", endedAt: undefined })] }));
    expect(text(".run-count .num")).toBe("1 of 2");
    expect(text(".run-reach")).toBe("1 read · 1 going");
  });

  it("gives the receipt a Reversible chip and a short table, and keeps the Activity rows", async () => {
    const { c } = await setup();
    await open(c, run({ steps: VISION_STEPS(), checkpointId: "ckpt_r1" }));
    const side = byLabel("What it can touch");
    expect(side.textContent).toContain("Reversible");
    const rows = dl(byLabel("Receipt", side));
    expect(Object.keys(rows)).toEqual(["Started", "Cost", "Steps", "Changed", "Left Mini"]);
    expect(rows.Changed).toBe("1 write in Mini (undo from the checkpoint)");
    expect(rows["Left Mini"]).toBe("Nothing");
    expect(side.textContent).toContain("Read a note");
    expect([...side.querySelectorAll("button")].some((b) => b.textContent === "Open in Activity")).toBe(true);
  });

  it("names an action the catalog no longer holds by its step's title, not its id", async () => {
    const { c } = await setup();
    await open(c, run({ steps: [step({ action: "gone.look_up.v1", title: "Look up a word", risk: "read" })] }));
    const names = [...byLabel("What it can touch").querySelectorAll(".touch .nm")].map((n) => n.textContent);
    expect(names).toEqual(["Look up a word"]);
  });

  it("says Not reversible once a step reached outside Mini", async () => {
    const { c } = await setup();
    await open(c, run({ steps: [step({ action: "mail.send.v1", risk: "send_publish" })], checkpointId: "ckpt_r1" }));
    const side = byLabel("What it can touch");
    expect(side.textContent).toContain("Not reversible");
    expect(side.textContent).toContain("1 step reached outside Mini");
    expect(text(".run-reach")).toBe("1 outside Mini");
  });
});

describe("Inspector Run details availability", () => {
  const c = { mini: { context: { workspace: "test" } } } as unknown as Controller;
  const conversation: Conversation = { id: "conv_1", title: "Release brief", createdAt: 1, updatedAt: 2, items: [], history: [] };
  const neighbor = run({ id: "older", model: "Older saved details" });
  type InspectorState = Pick<UiState, "inspectorOpen" | "inspectorTab" | "session" | "sessions" | "conv" | "runs">;
  const base: InspectorState = {
    inspectorOpen: true, inspectorTab: "run", session: { running: false, queue: [] }, sessions: {},
    conv: conversation, runs: { older: neighbor },
  };
  const draw = (s: InspectorState) => act(() => render(<Inspector c={c} s={s as UiState} />, root));
  const panel = () => q('[role="tabpanel"][aria-label="Run"]');
  const status = () => panel().querySelector('[role="status"]')?.textContent;

  it.each(["saved run", "same-chat active run"] as const)("does not claim no run when a known %s is missing its details", async (source) => {
    const selected: InspectorState = source === "saved run"
      ? { ...base, conv: { ...conversation, lastRunId: "r1", items: [{ kind: "run", id: "item1", runId: "r1", at: 2 }] } }
      : { ...base, session: { ...base.session, running: true, runId: "r1", conversationId: conversation.id } };
    await draw(selected);
    expect(status()).toBe("Details for this run aren’t available.");
    expect(panel().textContent).not.toMatch(/No run yet|Send a message|Older saved details/);
    expect(panel().querySelector("button")).toBeNull();

    const exact = run({ model: "Current saved details" });
    await draw({ ...selected, runs: { ...selected.runs, [exact.id]: exact } });
    expect(panel().textContent).toContain("Current saved details");
    expect(panel().textContent).not.toMatch(/aren’t available|Older saved details/);
  });

  it("keeps the keyboard beside a pin that was taken out, and a goal's Evidence opens with a press", async () => {
    const drawn = vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList); // no layout here: everything shows
    const { c: real } = await setup();
    const show = () => act(() => render(<Inspector c={real} s={real.state} />, root));
    const conv = { ...conversation, pinnedContext: [], goal: { id: "g", objective: "Ship", status: "active", successCriteria: [{ id: "a", text: "Tests pass", met: true, evidence: "All 12 passed" }], usage: { tokens: 0, ms: 0, continuations: 0 }, limits: { maxContinuations: 3 } } } as unknown as Conversation;
    await real.store.saveConversation(conv, { raw: true });
    real.set({ convs: await real.store.listConversations() });
    await act(async () => { await real.open(conv.id); });
    for (const content of ["one", "two"]) await act(async () => { await real.pinContext({ kind: "text", label: content, content }); });
    await act(() => { real.toggleInspector(true, "context"); });
    await show();
    byLabel("Unpin one").focus();
    await act(async () => { byLabel("Unpin one").click(); });
    await settle();
    await show();
    await settle();
    expect(document.activeElement).toBe(byLabel("Unpin two"));
    await act(() => { real.toggleInspector(true, "plan"); });
    await show();
    const evidence = q("details.ag-fold > summary");
    expect([evidence.textContent, evidence.parentElement?.textContent]).toEqual(["Evidence", "EvidenceAll 12 passed"]);
    drawn.mockRestore();
  });

  it("keeps the genuinely empty Run tab even if an unrelated session has a run", async () => {
    await draw({ ...base, session: { ...base.session, running: true, runId: "another-run", conversationId: "another-chat" } });
    expect(status()).toBe("No run yet. Send a message and its steps, cost and changes show here.");
    expect(panel().textContent).not.toContain("Details for this run aren’t available.");
  });
});

describe("AGT-17 · the inspector's Rules and Health tabs", () => {
  const user = (id: string, text: string): ConvItem => ({ kind: "user", id, text, at: 1 });
  const chat = (o: Partial<Conversation> = {}): Conversation => ({ id: "conv_1", title: "Notes", createdAt: 1, updatedAt: 5, items: [user("m1", "Check Q3"), { kind: "run", id: "i1", runId: "r1", at: 1 }], history: [], lastRunId: "r1", lastStatus: "done", ...o });
  const openOn = async (tab: "rules" | "health", conv: Conversation, r: Run) => {
    const s = await setup();
    await s.c.store.saveRun(r);
    await s.c.store.saveConversation(conv, { raw: true });
    s.c.set({ convs: await s.c.store.listConversations() });
    await act(async () => { await s.c.open(conv.id); });
    await act(() => { s.c.toggleInspector(true, tab); render(<Inspector c={s.c} s={s.c.state} />, root); });
    await settle();
    await act(() => render(<Inspector c={s.c} s={s.c.state} />, root));
    return s;
  };

  it("Rules: lists the rules that applied in this run, the calls a rule stopped and the task's yeses", async () => {
    const conv = chat({ permissionRules: [
      { id: "rule_n", actionPattern: "notes.*", decision: "allow", scope: "chat", createdAt: 1 },
      { id: "rule_m", actionPattern: "mail.send.v1", decision: "deny", scope: "chat", createdAt: 1 },
      { id: "rule_c", actionPattern: "calendar.*", decision: "ask", scope: "chat", createdAt: 1 },
    ] });
    const r = run({ grantsUsed: ["files.write.v1"], steps: [
      step({ action: "notes.read.v1", risk: "read" }),
      step({ action: "notes.write.v1", risk: "write_local" }),
      step({ action: "mail.send.v1", risk: "send_publish", status: "denied", error: "A permission rule (Deny mail.send.v1) blocks mail.send.v1." }),
    ] });
    const { c } = await openOn("rules", conv, r);
    const body = q(".ag-inspector-body");
    expect(body.getAttribute("aria-label")).toBe("Rules");
    const applied = byLabel("Rules that applied", body);
    const items = [...applied.querySelectorAll("li")].map((li) => li.textContent);
    expect(items).toHaveLength(2);
    expect(items[0]).toContain("notes.*");
    expect(items[0]).toContain("2 calls: notes.read, notes.write");
    expect(items[1]).toContain("Don't allow");
    expect(applied.textContent).not.toContain("calendar.*");
    expect(byLabel("Calls a rule stopped", body).textContent).toContain("blocks mail.send.v1");
    expect(body.textContent).toContain("files.write");
    expect(body.textContent).toContain("Mini's own rules are applied by Mini");
    // Read-only: nothing to remove here, and nothing ran.
    expect(body.querySelector('[aria-label^="Remove rule"]')).toBeNull();
    expect(c.state.conv?.permissionRules).toHaveLength(3);
  });

  it("Rules: says so when no rule decided anything", async () => {
    await openOn("rules", chat(), run({ steps: [step({ action: "notes.read.v1", risk: "read" })] }));
    expect(text(".ag-inspector-body")).toContain("No rule of this chat or workspace decided any of its calls.");
  });

  it("Health: a failed catalogue read does not decide whether the bot’s saved provider is usable", async () => {
    const { c, mini, calls } = await openOn("health", chat({ bot: true, botModel: "test::fake" }), run());
    const rows = () => dl(byLabel("Health", q(".ag-inspector-body")));
    expect(rows()).toMatchObject({ Model: "Fake", Provider: "test · set up" });
    // Opening a bot's chat reads its responsibilities once, from a chunk loaded on demand, so it may land late: wait for it, then
    // hold Health to no calls at all.
    await vi.waitFor(() => expect(c.state.routines).toMatchObject({ convId: "conv_1", loading: false }));
    expect(calls.splice(0)).toEqual(["recipes.routine.list.v1"]);

    const read = vi.spyOn(mini.model, "models").mockRejectedValueOnce(new Error("Private fixture catalogue diagnostic."));
    const model = vi.spyOn(mini, "capStream"), write = vi.spyOn(mini.kv, "set");
    const draw = () => act(async () => {
      await c.loadModels(); // the normal catalogue read, not a new probe performed by Health
      render(<Inspector c={c} s={c.state} />, root);
    });
    await draw();
    expect(rows()).toMatchObject({
      Model: "Could not check available models. Retry the model check.",
      Provider: "test · couldn’t check",
    });
    expect(q(".ag-inspector-body").textContent).not.toMatch(/not usable|Private fixture/);
    expect(c.state.conv?.botModel).toBe("test::fake");
    expect(read).toHaveBeenCalledTimes(1);

    await draw();
    expect(rows()).toMatchObject({ Model: "Fake", Provider: "test · set up" });
    expect(read).toHaveBeenCalledTimes(2);
    expect(model).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it("Health: for an ordinary chat, the model and provider, last error, queue and slots, with no call made", async () => {
    const { calls } = await openOn("health", chat(), run({ status: "error", error: "Rate limited" }));
    const body = q(".ag-inspector-body");
    expect(body.getAttribute("aria-label")).toBe("Health");
    const rows = dl(byLabel("Health", body));
    expect(rows.Model).toBe("Fake");
    expect(rows["Last error"]).toBe("Rate limited");
    expect(rows["Running now"]).toMatch(/^0 of \d+ at once$/);
    expect(rows["This chat"]).toBe("Idle");
    expect(body.textContent).toContain("Needs a look");
    expect(body.textContent).toContain("nothing is sent to check");
    expect(calls).toEqual([]);
  });
});
