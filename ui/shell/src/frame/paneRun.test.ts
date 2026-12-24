// @vitest-environment happy-dom
// The pane-command run path lifted out of the palette (frame/paneRun.ts): what a press plans, which of a pane's commands
// lead, the confirm step's words, and what a run's answer says (done, waiting for approval, refused, failed).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionInfo, InvokeRequest } from "@mini/types";
import type { PaletteItem } from "../state/rank";
import { schemaToFields, initialValues } from "../state/schema";
import { reviewRequestId, toasts } from "../state/store";
import { labBar, labBarAnswers } from "../state/labs";
import { launcherChanges } from "../state/launcherUndo";
import { barAnswers } from "./palette/barAnswers";
import { clearLabUse, quietDays } from "../state/labUse";
import { BAR_OWN_CAP } from "./palette/bar";
import { HostError } from "../api/client";
import { confirmWhy, fullAction, ownCommands, paneActions, planRun, runAction, runsAsLine } from "./paneRun";

const answer = vi.hoisted(() => ({ next: null as unknown, invokes: [] as InvokeRequest[], list: [] as unknown[] }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return {
    ...m,
    api: {
      ...m.api,
      actions: vi.fn(async () => answer.list),
      requests: vi.fn(async () => []),
      invoke: vi.fn(async (r: InvokeRequest) => {
        answer.invokes.push(r);
        if (answer.next instanceof Error) throw answer.next;
        return answer.next;
      }),
      usageRecord: async () => ({}),
    },
  };
});

const act = (id: string, appId: string, extra: Partial<ActionInfo> = {}): ActionInfo => ({ id, appId, appName: appId === "notes" ? "Notes" : "Board", title: id, sideEffect: "local", ...extra }) as ActionInfo;
const row = (a: ActionInfo): PaletteItem => ({ id: `action:${a.id}`, kind: "action", title: a.title, sub: a.id, data: a });
const NEEDS_TEXT = { type: "object", properties: { text: { type: "string" } }, required: ["text"] };
const lastToast = () => toasts.value[toasts.value.length - 1];

beforeEach(() => { answer.invokes = []; answer.next = { status: "ok", invocation: "i", output: {} }; answer.list = []; toasts.value = []; labBar.value = false; clearLabUse(); });
afterEach(() => { labBarAnswers.value = false; toasts.value = []; reviewRequestId.value = null; vi.clearAllMocks(); });

describe("planRun: what a press does", () => {
  it("marks a missing required field and runs nothing", () => {
    const a = act("notes.create.v1", "notes", { input: NEEDS_TEXT });
    const fs = schemaToFields(a.input);
    const p = planRun(a, fs, initialValues(fs), { confirmRisky: true });
    expect(p.kind).toBe("errors");
    if (p.kind === "errors") expect(Object.keys(p.errors)).toEqual(["text"]);
  });
  it("runs a local change at once, with the form's input", () => {
    const a = act("notes.create.v1", "notes", { input: NEEDS_TEXT });
    expect(planRun(a, schemaToFields(a.input), { text: "Ring buffers" }, { confirmRisky: true })).toEqual({ kind: "run", input: { text: "Ring buffers" } });
  });
  it("an action that sends data out or deletes waits for the second press when asked to", () => {
    for (const sideEffect of ["external", "destructive"] as const) {
      const a = act("x", "notes", { sideEffect });
      expect(planRun(a, [], {}, { confirmRisky: true }).kind).toBe("confirm");
      // The palette with the bar's lab off runs it as before (its own behaviour, unchanged).
      expect(planRun(a, [], {}, { confirmRisky: false }).kind).toBe("run");
    }
  });
  it("a pasted line always waits, even for a read-only action", () => {
    expect(planRun(act("x", "notes", { sideEffect: "none" }), [], {}, { pasted: true, confirmRisky: false }).kind).toBe("confirm");
  });
});

describe("the words", () => {
  it("say why a confirm step asks, as the palette always has", () => {
    expect(confirmWhy(act("Delete note", "notes", { title: "Delete note", sideEffect: "destructive" }))).toBe("Delete note deletes or overwrites something in Notes and may not be undone.");
    expect(confirmWhy(act("Share", "notes", { title: "Share", sideEffect: "external" }))).toBe("Share sends data out of Mini through Notes.");
    expect(confirmWhy(act("Find", "notes", { title: "Find", sideEffect: "none" }), true)).toBe("This line came from outside Mini, so Mini asks before it runs.");
    expect(confirmWhy(act("Share", "notes", { title: "Share", sideEffect: "external" }), true)).toBe("Share sends data out of Mini through Notes. This line came from outside Mini, so Mini asks before it runs.");
  });
  it("say as whom it runs", () => {
    expect(runsAsLine(act("x", "n", { sideEffect: "none" }), { confirmRisky: true })).toBe("Runs as you.");
    expect(runsAsLine(act("x", "n", { sideEffect: "external" }), { confirmRisky: true })).toBe("Runs as you, after you confirm.");
    expect(runsAsLine(act("x", "n", { sideEffect: "external" }), { confirmRisky: false })).toBe("Runs as you; the agent sees this action with the same limits.");
    expect(runsAsLine(act("x", "n", { sideEffect: "local" }), { pasted: true, confirmRisky: false })).toBe("Runs as you, after you confirm.");
  });
});

describe("which of the pane's commands lead", () => {
  const notes = Array.from({ length: 10 }, (_, i) => act(`notes.a${i}`, "notes"));
  const board = [act("board.add", "board"), act("board.move", "board")];
  it("ownCommands keeps the pool's order, only that app's rows, at most the bar's cap", () => {
    const pool = [...board, ...notes].map(row);
    const own = ownCommands(pool, "notes");
    expect(own).toHaveLength(BAR_OWN_CAP);
    expect(own.every((i) => (i.data as ActionInfo).appId === "notes")).toBe(true);
    expect(own[0]?.id).toBe("action:notes.a0");
  });
  it("paneActions: pins first, then most used, then the catalog's order, never another app's", () => {
    const usage = new Map([["action:notes.a5", 4], ["action:notes.a2", 9], ["action:board.add", 50]]);
    const out = paneActions([...board, ...notes], "notes", { usage, pins: ["action:notes.a7", "action:board.move"], cap: 4 }).map((a) => a.id);
    expect(out).toEqual(["notes.a7", "notes.a2", "notes.a5", "notes.a0"]);
    expect(paneActions(board, "notes")).toEqual([]);
  });
});

describe("fullAction", () => {
  it("finds the host's full row for a slim one, or says it is gone", async () => {
    const full = act("notes.create.v1", "notes", { input: NEEDS_TEXT });
    answer.list = [full];
    expect(await fullAction({ appId: "notes", id: "notes.create.v1" })).toBe(full);
    expect(await fullAction({ appId: "board", id: "notes.create.v1" })).toBeNull();
    expect(await fullAction({ appId: "notes", id: "notes.create.v1" }, Promise.resolve([]))).toBeNull();
  });
});

describe("runAction: the host decides, and the toast says what it decided", () => {
  it("runs as the person with exactly the input given, and says it is done", async () => {
    const a = act("notes.create.v1", "notes", { title: "Remember something" });
    expect(await runAction(a, { text: "hi" })).toBe("ok");
    expect(answer.invokes).toEqual([{ action: "notes.create.v1", input: { text: "hi" } }]);
    expect(lastToast()?.text).toBe("Remember something: done.");
  });
  it("says nothing when the app shows it already", async () => {
    answer.next = { status: "ok", invocation: "i", output: { ok: true, message: "" } };
    expect(await runAction(act("notes.create.v1", "notes", { title: "Remember something" }), {})).toBe("ok");
    expect(toasts.value).toEqual([]);
  });
  it("uses the action's own message when it gives one", async () => {
    answer.next = { status: "ok", invocation: "i", output: { message: "Saved to Inbox." } };
    await runAction(act("x", "notes"), {});
    expect(lastToast()?.text).toBe("Saved to Inbox.");
  });
  it("says what a read-only one read when it fits a line, and never a secret or bare fields", async () => {
    const find = act("notes.find.v1", "notes", { title: "Find notes", sideEffect: "none" });
    const said = async (output: unknown, input = {}) => { answer.next = { status: "ok", invocation: "i", output }; await runAction(find, input); return lastToast()?.text; };
    expect(await said({ notes: [{ title: "Groceries" }, { title: "Plan" }], truncated: false })).toBe("2 notes: Groceries, Plan");
    expect(await said({ goals: [], dates: [], text: "One goal, half way.\nMore" })).toBe("One goal, half way.");
    expect(await said({ goals: [{ title: "Ship" }], dates: [] })).toBe("Find notes: done.");
    expect(await said({ count: 3, ok: true })).toBe("Find notes: done.");
    expect(await said({ notes: [{ title: "Groceries" }] }, { password: "x" })).toBe("Find notes: done.");
    expect((await said({ notes: [{ title: "a".repeat(70) }, { title: "b".repeat(70) }, { title: "c".repeat(70) }] }))?.length).toBeLessThanOrEqual(140);
  });
  it("a run waiting for approval says so and offers Review", async () => {
    answer.next = { status: "pending", request: "req-1" };
    const a = act("share", "notes", { title: "Share", sideEffect: "external" });
    expect(await runAction(a, {})).toBe("pending");
    const t = lastToast();
    expect(t?.text).toBe("Share is waiting for approval.");
    t?.onAction?.();
    expect(reviewRequestId.value).toBe("req-1");
  });
  it("a refusal says what the host said, or that it was denied", async () => {
    answer.next = { status: "denied", error: { message: "A rule blocks sharing from Notes." } };
    expect(await runAction(act("share", "notes"), {})).toBe("denied");
    expect(lastToast()?.text).toBe("A rule blocks sharing from Notes.");
    answer.next = { status: "denied" };
    await runAction(act("share", "notes"), {});
    expect(lastToast()?.text).toBe("That action was denied.");
  });
  it("an app saying it is not the moment (conflict) is a plain notice with the info icon, not a warning", async () => {
    answer.next = new HostError(409, { code: "conflict", message: "Nothing is playing sound right now." });
    expect(await runAction(act("browser.media.control.v1", "browser"), {}, { viaBar: true })).toBeUndefined();
    expect(lastToast()).toMatchObject({ text: "Nothing is playing sound right now.", icon: "info" });
    answer.next = new HostError(500, { code: "internal", message: "Disk full." });
    await runAction(act("browser.media.control.v1", "browser"), {});
    expect(lastToast()).toMatchObject({ icon: "warn" });
  });
  it("a call that fails answers undefined and says so", async () => {
    answer.next = new Error("offline");
    expect(await runAction(act("x", "notes"), {})).toBeUndefined();
    expect(toasts.value.length).toBeGreaterThan(0);
  });
  it("an undo that is not the one kept runs nothing", async () => {
    labBar.value = true;
    expect(await runAction(act("x", "notes"), {}, { undoId: "nope" })).toBeUndefined();
    expect(answer.invokes).toEqual([]);
    expect(lastToast()?.text).toBe("That can no longer be undone from here.");
  });
});

describe("runAction: use of the bar (labUse)", () => {
  const used = () => quietDays("bar", true, Date.now() + 60 * 86_400_000) === 60;
  it("counts a run from the bar once the host accepted it", async () => {
    labBar.value = true;
    await runAction(act("x", "notes"), {}, { viaBar: true });
    expect(used()).toBe(true);
  });
  it("does not count a run from elsewhere (phone shell and the like), or the bar's undo", async () => {
    labBar.value = true;
    await runAction(act("x", "notes"), {});
    expect(used()).toBe(false);
    await runAction(act("x", "notes"), {}, { undoId: "nope", viaBar: true });
    expect(used()).toBe(false);
  });
  it("does not count a run that was refused or failed", async () => {
    labBar.value = true;
    answer.next = { status: "denied" };
    await runAction(act("x", "notes"), {}, { viaBar: true });
    answer.next = new Error("offline");
    await runAction(act("x", "notes"), {}, { viaBar: true });
    expect(used()).toBe(false);
  });
});

describe("recent answers are scoped to this opt-in and the bar", () => {
  const list = act("notes.list.v1", "notes", { sideEffect: "none" });
  const result = { status: "ok", invocation: "list", output: { message: "2 notes" } };

  it.each(["answers off at launch", "answers toggled", "pane bar toggled"])("drops a late answer: %s", async (scenario) => {
    labBar.value = true;
    labBarAnswers.value = scenario !== "answers off at launch";
    let finish!: () => void;
    answer.next = new Promise((resolve) => { finish = () => resolve(result); });
    const pending = runAction(list, {}, { viaBar: true });
    expect(answer.invokes).toHaveLength(1);
    const flag = scenario === "pane bar toggled" ? labBar : labBarAnswers;
    flag.value = false;
    flag.value = true;
    finish();
    expect(await pending).toBe("ok");
    expect(barAnswers.value).toEqual([]);
    answer.next = result;
    await runAction(list, {}, { viaBar: true });
    expect(barAnswers.value.map((a) => a.text)).toEqual(["2 notes"]);
  });

  it("does not put a phone fan action into the bar", async () => {
    labBar.value = true;
    labBarAnswers.value = true;
    answer.next = result;
    expect(await runAction(list, {})).toBe("ok");
    expect(barAnswers.value).toEqual([]);
  });
});

describe("what is kept to be taken back", () => {
  afterEach(() => { launcherChanges.value = []; });
  it("names what was pressed and on which thing when the app has no words, with Undo whether the bar's lab is on or not", async () => {
    answer.next = { status: "ok", output: { undo: { action: "x.back.v1", input: { id: "1" }, title: "Take back “Rent” paid" } } };
    for (const on of [false, true]) {
      labBar.value = on;
      await runAction(act("x", "notes"), {}, { viaBar: true, what: "Mark as paid: Rent" });
      expect(toasts.value.at(-1)).toMatchObject({ text: "Mark as paid: Rent.", action: "Undo", private: true });
    }
    expect(launcherChanges.value.map((c) => c.line)).toEqual(["Mark as paid: Rent", "Mark as paid: Rent"]);
  });
  it("is not one more change when it is itself a way back, or when nothing takes it back", async () => {
    labBar.value = false;
    answer.next = { status: "ok", output: { undo: { action: "x.back.v1" } } };
    await runAction(act("x", "notes"), {}, { said: "Put it back.", takesBack: true });
    answer.next = { status: "ok", output: {} };
    await runAction(act("x", "notes"), {}, {});
    expect(launcherChanges.value).toEqual([]);
    expect(toasts.value.at(-1)?.action).toBeUndefined();
  });
});
