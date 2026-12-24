// @vitest-environment happy-dom
// The card of changes made together (ui/TogetherCard.tsx), and its one Undo (Controller.undoTogether).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Together, TogetherChange } from "../src/core/together";
import type { Conversation, Run, Step } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { TogetherCard } from "../src/ui/TogetherCard";

type Swap = Record<"expected" | "replacement", { present: boolean; value?: unknown }>;
const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;
const change = (n: number, app: string, title: string, o: Partial<TogetherChange> = {}): TogetherChange => ({ stepId: `c${n}`, action: `${app.toLowerCase()}.add.v1`, title, app, state: "made", ...o });
const group = (changes: TogetherChange[], status: Together["status"] = "made"): Step => ({ id: "g", kind: "tool", virtual: "together", action: "agent.change_together.v1", title: "Plan Lisbon", status: "ok", startedAt: 1, together: { title: "Plan Lisbon", status, changes } });
const made = (n: number, app: string): Step => ({ id: `c${n}`, kind: "tool", action: `${app}.add.v1`, title: "Add", status: "ok", risk: "write_local", startedAt: 1, output: { id: `${app}_${n}`, undo: { action: `${app}.delete.v1`, input: { id: `${app}_${n}` } } } });
const run = (steps: Step[], o: Partial<Run> = {}): Run => ({ id: "r1", conversationId: "conv_1", title: "Trip", prompt: "Plan", status: "done", startedAt: 1, mode: "ask", research: false, maxSteps: 25, steps, segments: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "ui", ...o });

let root: HTMLElement;
let c: Controller;
const calls: { action: string; input: unknown; opts: unknown }[] = [];
let answer: (action: string) => unknown = () => ({ status: "ok", output: { removed: true } });
beforeEach(async () => {
  root = document.createElement("div");
  document.body.append(root);
  calls.length = 0;
  const data = new Map<string, unknown>();
  const actions = ["trips", "bills", "notes"].flatMap((a) => ["add", "create", "delete"].map((v) => ({ id: `${a}.${v}.v1`, appId: `dev.mini.${a}`, appName: a, title: v, sideEffect: "local", handler: "worker" })));
  c = new Controller({
    context: { workspace: "test" }, settings: {}, on: () => () => undefined,
    kv: { get: async (k: string) => structuredClone(data.get(k)), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, arg: Swap & Record<"checks" | "entries", Record<string, unknown>> & { key: string; deleteKeys?: string[] }) => {
      if (cap !== "storage.kv") return op === "list" ? { actions } : {};
      const same = (k: string, want: { present: boolean; value?: unknown }) => JSON.stringify(data.get(k)) === JSON.stringify(want.present ? want.value : undefined);
      const put = (k: string, v: unknown) => void data.set(k, structuredClone(v));
      if (op === "compareExchange") {
        if (!same(arg.key, arg.expected)) return { swapped: false };
        if (arg.replacement.present) put(arg.key, arg.replacement.value); else data.delete(arg.key);
        return { swapped: true };
      }
      if (op !== "compareExchangeMany") return {};
      if (!Object.entries(arg.checks).every(([k, want]) => same(k, want as Swap["expected"]))) return { swapped: false };
      for (const [k, v] of Object.entries(arg.entries)) put(k, v);
      for (const k of arg.deleteKeys ?? []) data.delete(k);
      return { swapped: true };
    },
    actions: { list: async () => actions }, activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async (action: string, input: unknown, opts: unknown) => { calls.push({ action, input, opts }); return answer(action); },
    updateSettings: async () => ({}),
  } as never, init);
  await c.load();
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); c.dispose(); answer = () => ({ status: "ok", output: { removed: true } }); });

const show = async (r: Run) => {
  const conv = { id: "conv_1", title: "Trip", items: [{ id: "i1", kind: "run", runId: "r1" }], history: [], createdAt: 1, updatedAt: 1, lastRunId: "r1" } as unknown as Conversation;
  await c.store.saveConversation(conv);
  await c.store.saveRun(r);
  c.set({ runs: { r1: r }, conv });
  await draw();
};
const draw = () => act(() => render(<TogetherCard step={c.state.runs.r1!.steps[0]!} run={c.state.runs.r1!} c={c} />, root));
const button = () => root.querySelector("button");

describe("the card", () => {
  it("lists every change with its app before it is done, and says what can't be put back", async () => {
    await show(run([group([change(1, "Trips", "Add a trip · Lisbon", { state: "waiting" }), change(2, "Mail", "Send mail", { state: "waiting", stays: true })], "asking")], { status: "waiting" }));
    expect(root.querySelector('[role="status"]')?.textContent).toBe("2 changes, made together if you say yes");
    expect([...root.querySelectorAll("li")].map((x) => x.textContent?.trim())).toEqual(["Add a trip · LisbonTrips", "Send mailCan't be put backMail"]);
    expect(button()).toBeNull();
  });
  it("undoes all of it with one press, newest first, as the person's own calls, and tells the agent", async () => {
    await show(run([group([change(1, "Trips", "Add a trip"), change(2, "Bills", "Add a bill")]), made(1, "trips"), made(2, "bills")]));
    expect(button()?.getAttribute("aria-label")).toBe("Undo all of Plan Lisbon");
    await act(() => button()!.click());
    await vi.waitFor(() => expect(c.state.runs.r1!.steps[0]!.together!.status).toBe("none"));
    expect(calls.map((x) => x.action)).toEqual(["bills.delete.v1", "trips.delete.v1"]);
    expect(JSON.stringify(calls)).not.toContain("together:");
    await vi.waitFor(() => expect(c.state.conv?.fileNotes?.[0]).toContain("The person undid these changes of yours: Add a bill (Bills); Add a trip (Trips)."));
    await draw();
    expect(root.querySelector('[role="status"]')?.textContent).toBe("Everything was put back");
    expect(button()).toBeNull();
    expect((await c.store.getRun("r1"))?.steps.filter((s) => s.takenBack)).toHaveLength(2);
  });
  it("no longer counts a note as written once it was put back", async () => {
    const note = { ...made(1, "notes"), action: "notes.create.v1", output: { id: "n_1", undo: { action: "notes.delete.v1", input: { id: "n_1" } } } };
    const wrote = [{ action: "notes.create.v1", app: "Notes", id: "n_1", existed: false, at: 1 }, { action: "notes.create.v1", app: "Notes", id: "n_2", existed: false, at: 1 }];
    await show(run([group([{ ...change(1, "Notes", "Create a note"), action: "notes.create.v1" }, change(2, "Bills", "Add a bill")]), note as Step, made(2, "bills")], { files: wrote } as Partial<Run>));
    await act(() => button()!.click());
    await vi.waitFor(() => expect(c.state.runs.r1!.files?.map((f) => f.id)).toEqual(["n_2"]));
  });
  it("says what stays when one was changed since", async () => {
    answer = (a) => (a === "trips.delete.v1" ? { status: "denied", invocation: "", error: { code: "conflict", message: "Lisbon was changed since" } } : { status: "ok", output: {} });
    await show(run([group([change(1, "Trips", "Add a trip"), change(2, "Bills", "Add a bill")]), made(1, "trips"), made(2, "bills")]));
    await act(() => button()!.click());
    await vi.waitFor(() => expect(c.state.runs.r1!.steps[0]!.together!.status).toBe("partly"));
    await draw();
    expect(root.querySelector('[role="status"]')?.textContent).toBe("1 of 2 is still in place");
    expect(root.textContent).toContain("Lisbon was changed since");
  });
  it("offers Undo for a group that was left half made when Mini was closed", async () => {
    await show(run([group([change(1, "Trips", "Add a trip"), change(2, "Bills", "Add a bill", { state: "making", stepId: undefined })], "making"), made(1, "trips")], { status: "interrupted" as Run["status"] }));
    expect(root.textContent).toContain("Check it");
    expect(button()).not.toBeNull();
    // One that had not been answered was not made.
    const { steps, status } = c.state.runs.r1!;
    await show(run([...steps, { ...made(2, "bills"), status: "waiting", request: "req_1", toolUseId: "g:2" }], { status }));
    expect(root.textContent).toContain("Waits for your yes");
    expect(root.textContent).not.toContain("Check it");
  });
});
