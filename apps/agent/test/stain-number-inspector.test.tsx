// @vitest-environment happy-dom
// Round two hundred and thirty: the Agent's Inspector, the run inspector, Replay and the Changes pane's file row show a
// card or routing number masked wherever they show a step's input, output, title, path or diff (text, titles, accessible
// names and what Copy copies for a person to read), before any cut. What a step sends, replays, restores or stages, and a
// command copied to run again, keep the value as written. (The thread's step rows mask too since round two hundred and
// thirty-six: test/stain-number-thread.test.tsx.)
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Conversation, Run, Step, StepDiff } from "../src/core/types";
import type { WorldAt, WorldFile, WorldStep } from "../src/core/replay-world";
import { ChangesPane } from "../src/ui/ChangesPane";
import { Controller, type UiState } from "../src/ui/controller";
import { Inspector } from "../src/ui/Inspector";
import { NumbersMasked, linesMasked, shownMasked, valueMasked } from "../src/ui/numbersShown";
import { StepRow } from "../src/ui/parts";
import { GoBackDialog } from "../src/ui/GoBack";
import { ReplayWorld } from "../src/ui/ReplayWorld";
import { RunView } from "../src/ui/RunView";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

/** Every digit run a card or routing number below is written with, none of which may be shown. */
/** The world file's real field is named "then"; a computed key keeps the fixture readable to the linter. */
const THEN = "then";
const FULL = ["4242 4242", "4242424242424242", "4242-4242", "5555 5555", "5555555555554444", "021000021", "4111111111111111"];

/** All a person can read or hear in `el`: its text and every title, accessible name, value and placeholder. */
function everything(el: ParentNode): string {
  const parts = [(el as HTMLElement).textContent ?? ""];
  for (const n of el.querySelectorAll<HTMLElement>("*")) {
    for (const a of ["title", "aria-label", "aria-valuetext", "placeholder"]) {
      const v = n.getAttribute(a);
      if (v) parts.push(v);
    }
    if (n instanceof HTMLTextAreaElement || n instanceof HTMLInputElement) parts.push(n.value);
  }
  return parts.join("\n");
}
const noneShown = (el: ParentNode) => {
  const all = everything(el);
  for (const full of FULL) expect(all, full).not.toContain(full);
};

let root: HTMLElement;
let copied: string[] = [];
beforeEach(() => {
  root = document.createElement("div");
  document.body.append(root);
  copied = [];
  vi.spyOn(navigator.clipboard, "writeText").mockImplementation(async (t: string) => { copied.push(t); });
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  vi.restoreAllMocks();
});
const settle = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };

describe("the helpers", () => {
  it("masks a title or line, and text line by line keeping each line's length", () => {
    expect(shownMasked("Pay card 4242 4242 4242 4242 for rent")).toBe("Pay card •••• 4242 for rent");
    expect(shownMasked("021000021")).toBe("•••••• 021");
    expect(shownMasked(undefined)).toBe("");
    expect(shownMasked("Order 1234 and version 1.2.3")).toBe("Order 1234 and version 1.2.3");
    const text = "card: 4242-4242-4242-4242\n021000021\nrouting 021000021 ok\norder 021000021";
    const shown = linesMasked(text);
    expect(shown.split("\n").map((l) => l.length)).toEqual(text.split("\n").map((l) => l.length));
    expect(shown).toBe("card: ••••-••••-••••-4242\n••••••021\nrouting ••••••021 ok\norder 021000021");
  });

  it("masks every string and whole number of a value at any depth, keys kept, the value unchanged", () => {
    const when = new Date(0);
    const value = { card: "4242 4242 4242 4242", n: 4242424242424242, list: [{ routing: "021000021" }, "for 5555 5555 5555 4444"], count: 3, when, ok: true };
    const before = structuredClone(value);
    expect(valueMasked(value)).toEqual({ card: "•••• 4242", n: "•••• 4242", list: [{ routing: "•••••• 021" }, "for •••• 4444"], count: 3, when, ok: true });
    expect(value).toEqual(before);
    expect(valueMasked("4111111111111111")).toBe("•••• 1111");
    expect(valueMasked(null)).toBe(null);
  });
});

// ---------------------------------------------------------------- a step row

const PAY: Step = {
  id: "s1", kind: "tool", action: "bank.pay.v1", title: "Pay card 4242 4242 4242 4242", summary: "routing 021000021 used",
  status: "ok", startedAt: 1, endedAt: 2,
  input: { card: "4242424242424242", routing: "021000021", note: "for 5555 5555 5555 4444", n: 4111111111111111 },
  output: { ok: true, receipt: "card 4242-4242-4242-4242" },
};

describe("a step row in the Inspector and the run inspector", () => {
  it("shows its title, line, input and result masked, and the step is unchanged", async () => {
    const step = structuredClone(PAY);
    await act(() => render(<NumbersMasked.Provider value={true}><StepRow step={step} /></NumbersMasked.Provider>, root));
    expect(must(root.querySelector(".step .t")).textContent).toBe("Pay card •••• 4242 · routing •••••• 021 used");
    await act(() => must(root.querySelector<HTMLButtonElement>("button.step"), "step").click());
    const detail = must(root.querySelector(".step-detail"), "detail");
    expect(detail.textContent).toContain('"card": "•••• 4242"');
    expect(detail.textContent).toContain('"routing": "•••••• 021"');
    expect(detail.textContent).toContain('"n": "•••• 1111"');
    expect(detail.textContent).toContain('"receipt": "card •••• 4242"');
    noneShown(root);
    expect(step).toEqual(PAY);
  });

  it("masks a failed step's error, and stays as written in a row drawn on its own", async () => {
    const failed = { ...structuredClone(PAY), status: "error", error: "Declined: card 4242 4242 4242 4242" } as Step;
    await act(() => render(<NumbersMasked.Provider value={true}><StepRow step={failed} /></NumbersMasked.Provider>, root));
    expect(must(root.querySelector(".step-err")).textContent).toBe("Declined: card •••• 4242");
    await act(() => render(null, root));
    await act(() => render(<StepRow step={structuredClone(PAY)} />, root));
    expect(must(root.querySelector(".step .t")).textContent).toContain("4242 4242 4242 4242");
  });

  it("masks a command and its output and what Copy command and output copies; Copy command copies it as written", async () => {
    const cmd: Step = { id: "s2", kind: "tool", action: "terminal.run.v1", title: "Run", status: "ok", startedAt: 1, endedAt: 2,
      input: { command: "pay --card 4242424242424242" }, output: { stdout: "routing 021000021\ncharged 4242 4242 4242 4242", exitCode: 0 } };
    await act(() => render(<NumbersMasked.Provider value={true}><StepRow step={cmd} /></NumbersMasked.Provider>, root));
    await act(() => must(root.querySelector<HTMLButtonElement>("button.step"), "step").click());
    noneShown(root);
    await act(() => must(root.querySelector<HTMLButtonElement>("button[aria-label='Copy command and output']"), "copy").click());
    expect(copied).toEqual(["$ pay --card ••••••••••••4242\nrouting ••••••021\ncharged •••• •••• •••• 4242"]);
    await act(() => render(null, root));
    const bare = { ...cmd, id: "s3", output: undefined } as Step;
    await act(() => render(<NumbersMasked.Provider value={true}><StepRow step={bare} /></NumbersMasked.Provider>, root));
    await act(() => must(root.querySelector<HTMLButtonElement>("button.step"), "step").click());
    expect(must(root.querySelector(".term-view code")).textContent).toBe("$ pay --card ••••••••••••4242");
    await act(() => must(root.querySelector<HTMLButtonElement>("button[aria-label='Copy command']"), "copy").click());
    expect(copied[1]).toBe("$ pay --card 4242424242424242");
  });
});

// ---------------------------------------------------------------- the Inspector and the run inspector

function stub() {
  const data = new Map<string, unknown>();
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
    capStream: async function* () { yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [{ id: "ev1", at: 1, kind: "action.invoke", actor: "agent:r1", summary: "Paid card 4242 4242 4242 4242", result: "ok", task: "r1" }] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return mini;
}
const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;
const controllers: Controller[] = [];
afterEach(() => { for (const c of controllers.splice(0)) c.dispose(); });
async function controller() {
  const c = new Controller(stub() as never, init);
  controllers.push(c);
  await c.load();
  return c;
}

const PATCH = ["@@ -1,2 +1,2 @@", " {", "-  \"card\": \"4242 4242 4242 4242\"", "+  \"routing\": \"021000021\"", " }"].join("\n");
const DIFF: StepDiff = { path: "cards/4242424242424242.json", unified: PATCH, additions: 1, deletions: 1 };
const run = (steps: Step[]): Run => ({
  id: "r1", conversationId: "conv_1", title: "Pay", prompt: "Pay", status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
  steps, segments: [{ type: "text", text: "Done." }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
});
const WRITE: Step = { id: "w1", kind: "tool", action: "files.write.v1", title: "Write cards/4242424242424242.json", status: "ok", startedAt: 1, endedAt: 2,
  input: { path: "cards/4242424242424242.json", content: "{}" }, diff: DIFF };

describe("the run inspector", () => {
  it("shows the trace, the steps and the activity lines masked, and keeps the run as it ran", async () => {
    const c = await controller();
    const r = run([structuredClone(PAY), structuredClone(WRITE)]);
    await c.store.saveRun(r);
    await act(() => render(<RunView c={c} runId="r1" />, root));
    await settle();
    await settle();
    expect(must(root.querySelector(".trace")).textContent).toContain("Pay card •••• 4242");
    for (const b of root.querySelectorAll<HTMLButtonElement>("button.step")) await act(() => b.click());
    expect(root.querySelectorAll(".diff").length).toBe(1);
    expect(root.textContent).toContain("Paid card •••• 4242");
    noneShown(root);
    expect((await c.store.getRun("r1"))?.steps).toEqual(r.steps);
  });
});

describe("the Inspector's files", () => {
  it("shows newly recorded unsnapshotted edits without rereading the same run's saved snapshots", async () => {
    const c = await controller();
    const retained: StepDiff = { path: "retained.txt", unified: "@@ -1 +1 @@\n-before\n+after", additions: 1, deletions: 1, complete: true };
    const skipped: Step = { ...WRITE, title: "Fixture edit", id: "fixture-edit", diff: { ...DIFF, path: "new-step.txt" } };
    const r = run([]);
    const conv: Conversation = { id: "conv_1", title: "Fixture", createdAt: 1, updatedAt: 2, history: [], lastRunId: r.id, lastStatus: "done",
      items: [{ kind: "run", id: "i1", runId: r.id, at: 1 }],
      checkpoints: [{ id: "fixture-cp", runId: r.id, label: "Snapshot", itemCount: 1, historyLength: 0, createdAt: 1,
        files: [{ app: "editor", action: "editor.write.v1", path: retained.path, existed: true, at: 1 }] }] };
    await c.store.saveRun(r);
    await c.store.saveConversation(conv, { raw: true });
    c.set({ convs: await c.store.listConversations() });
    await act(async () => { await c.open(conv.id); });
    let release = () => {};
    const held = new Promise<{ diffs: StepDiff[]; unavailable: boolean }>(resolve => {
      release = () => resolve({ diffs: [retained], unavailable: false });
    });
    const read = vi.spyOn(c, "netRunDiffs").mockReturnValue(held);
    const restore = vi.spyOn(c, "restoreCheckpointFiles").mockRejectedValue(new Error("No restore in this fixture"));
    const show = () => render(<Inspector c={c} s={c.state} />, root);
    const nextRun = (steps: Step[]) => { c.set({ runs: { ...c.state.runs, [r.id]: { ...r, steps } } }); show(); };
    try {
      await act(() => { c.toggleInspector(true, "files"); show(); });
      await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
      expect(root.textContent).toContain("Checking saved snapshots…");
      const files = c.state.conv?.checkpoints?.[0]?.files;
      await act(() => nextRun([skipped, { ...WRITE, id: "retained-step", diff: retained }]));
      expect(c.state.conv?.checkpoints?.[0]?.files).toBe(files);
      await act(async () => { release(); await held; });
      expect(root.textContent).toContain("new-step.txt: Incomplete: snapshots unavailable.");
      expect(root.querySelector('.diff[aria-label="Changes to retained.txt: 1 added, 1 removed"] table')).not.toBeNull();
      // The run's net edits open in the Editor too, at their line.
      const opened = vi.spyOn(c.mini.ui, "openView");
      await act(() => must(root.querySelector<HTMLButtonElement>('button[aria-label="Open retained.txt in Editor at line 1"]'), "Open in Editor").click());
      expect(opened.mock.calls[0]?.[0]).toMatchObject({ params: { path: "retained.txt", line: 1 } });
      expect(root.querySelector('.diff[aria-label="Changes to new-step.txt: 0 added, 0 removed"]')).toBeNull();
      expect(root.querySelector('details .diff[aria-label^="Changes to new-step.txt"]')).not.toBeNull();
      await act(() => nextRun([{ ...skipped, id: "replacement-step", diff: { ...DIFF, path: "later-step.txt" } }]));
      expect(root.textContent).not.toContain("new-step.txt");
      expect(root.textContent).toContain("later-step.txt: Incomplete: snapshots unavailable.");
      expect(read).toHaveBeenCalledTimes(1);
      expect(restore).not.toHaveBeenCalled();
    } finally { release(); }
  });

  it("shows a run's diffs and their paths masked, and opens the real path", async () => {
    const c = await controller();
    const r = run([structuredClone(WRITE)]);
    const conv: Conversation = { id: "conv_1", title: "Pay", createdAt: 1, updatedAt: 2, history: [], lastRunId: "r1", lastStatus: "done",
      items: [{ kind: "user", id: "m1", text: "Pay", at: 1 }, { kind: "run", id: "i1", runId: "r1", at: 1 }] };
    await c.store.saveRun(r);
    await c.store.saveConversation(conv, { raw: true });
    c.set({ convs: await c.store.listConversations() });
    await act(async () => { await c.open(conv.id); });
    await act(() => { c.toggleInspector(true, "files"); render(<Inspector c={c} s={c.state} />, root); });
    await settle();
    await act(() => render(<Inspector c={c} s={c.state} />, root));
    await settle();
    const diffs = [...root.querySelectorAll(".diff")];
    expect(diffs.length).toBeGreaterThan(0);
    const step = must(diffs.find((d) => d.querySelector("tr.diff-row")), "step diff");
    expect(step.textContent).toContain("\"card\": \"•••• •••• •••• 4242\"");
    expect(step.textContent).toContain("\"routing\": \"••••••021\"");
    expect(step.getAttribute("aria-label")).toBe("Changes to cards/•••• 4242.json: 1 added, 1 removed");
    noneShown(root);
    const opened = vi.spyOn(c.mini.ui, "openView");
    await act(() => must(step.querySelector<HTMLButtonElement>("button[aria-label^='Open ']"), "Open in Editor").click());
    expect(JSON.stringify(opened.mock.calls)).toContain("cards/4242424242424242.json");
    expect((await c.store.getRun("r1"))?.steps[0]?.diff).toEqual(DIFF);
  });
});

// ---------------------------------------------------------------- the Changes pane's file row

describe("the Changes pane's file row", () => {
  it("names the file masked in its label, title and buttons, and stages and discards the real path", async () => {
    const repo = "/fixture-repo";
    const path = "cards/4242424242424242.json";
    const gitStage = vi.fn(async () => ({}));
    const gitDiscard = vi.fn(async () => ({}));
    const c = {
      gitRepo: () => ({ repo }),
      gitChanges: async () => ({ status: { repo, branch: "b", ahead: 0, behind: 0, files: [{ path, index: ".", worktree: "M", unstaged: true }] }, diff: { files: [], patch: null } }),
      gitPatch: async () => ({ patch: PATCH, additions: 1, deletions: 1, patchHash: "h1" }),
      gitStage, gitDiscard, gitStageHunk: vi.fn(),
    } as unknown as Controller;
    const s = { conv: { id: "c1", lastRunId: "r1" }, sessions: { c1: { running: false, runId: "r1", queue: [] } }, runs: { r1: { id: "r1", steps: [] } as unknown as Run } } as unknown as UiState;
    await act(async () => render(<ChangesPane c={c} s={s} />, root));
    await vi.waitFor(() => expect(root.querySelector("button.ag-change-name")).not.toBeNull());
    const row = must(root.querySelector<HTMLButtonElement>("button.ag-change-name"), "row");
    expect(row.getAttribute("title")).toBe("cards/•••• 4242.json");
    expect(must(row.querySelector(".p")).textContent).toBe("cards/•••• 4242.json");
    expect(root.querySelector("[aria-label='Stage cards/•••• 4242.json']")).not.toBeNull();
    await act(async () => row.click());
    await vi.waitFor(() => expect(root.querySelector(".diff")).not.toBeNull());
    noneShown(root);
    await act(async () => must(root.querySelector<HTMLButtonElement>("[aria-label='Stage cards/•••• 4242.json']"), "Stage").click());
    await vi.waitFor(() => expect(gitStage).toHaveBeenCalledWith([path], true, { repo }));
    await vi.waitFor(() => expect(root.querySelector("[aria-label='Discard changes to cards/•••• 4242.json']:not([disabled])")).not.toBeNull());
    await act(async () => must(root.querySelector<HTMLButtonElement>("[aria-label='Discard changes to cards/•••• 4242.json']"), "Discard").click());
    const confirm = must(root.querySelector(".ag-changes-confirm"), "confirm");
    expect(confirm.getAttribute("aria-label")).toBe("Discard changes to cards/•••• 4242.json");
    noneShown(root);
  });
});

// ---------------------------------------------------------------- Replay

describe("the Go back window", () => {
  it("names the files and what stays masked, and keeps an unticked file by its real path", async () => {
    const path = "pay/4242424242424242.txt";
    const goBack = vi.fn(async () => ({ ok: false as const, error: "Could not change card 5555 5555 5555 4444." }));
    const c = {
      previewRewind: async () => ({
        scope: { itemId: "m2", hiddenItems: 2, laterMessages: 0, runIds: ["r2"], files: [], untracked: 0, outside: [], kept: [] },
        stays: [{ kind: "sent", titles: ["Sent card 4242 4242 4242 4242 to Sam"] }],
        plan: { checkpointId: "ck", restored: 0, deleted: 0, skipped: 1, conflicts: [], errors: [], changed: [], plan: [
          { path, action: "files.write.v1", op: "restore" },
          { path: "routing 021000021.md", action: "files.write.v1", op: "skip", reason: "Changed since: routing 021000021" },
        ] },
      }),
      goBack, replayEnabled: () => false,
    } as unknown as Controller;
    await act(() => render(<GoBackDialog c={c} itemId="m2" locked={false} onClose={() => {}} />, root));
    await settle();
    const box = must(document.querySelector<HTMLElement>(".ag-back"), "window");
    expect(box.textContent).toContain("pay/•••• 4242.txt");
    expect(box.textContent).toContain("Sent card •••• 4242 to Sam");
    noneShown(document.body);
    await act(() => must(box.querySelector<HTMLInputElement>("input[type=checkbox]"), "box").click());
    await act(async () => must([...box.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Go back"), "Go back").click());
    await settle();
    expect(goBack).toHaveBeenCalledWith("m2", { keep: [path], apps: [] });
    expect([...document.querySelectorAll("[role=alert]")].map((e) => e.textContent)).toContain("Could not change card •••• 4444.");
    noneShown(document.body);
  });
});

describe("Replay's world at a step", () => {
  it("shows the step, the file, the file as it was and the change since masked", async () => {
    const step: WorldStep = { id: "r1:s1", runId: "r1", stepId: "s1", turn: 1, title: "Save card 4242 4242 4242 4242", status: "ok",
      files: ["cards/4242424242424242.json"], outside: false, simulated: false, app: "files", undo: "back" } as WorldStep;
    const file = { label: "cards/4242424242424242.json", state: "changed", existedThen: true, existsNow: true, [THEN]: "card: 4242 4242 4242 4242\nrouting 021000021",
      diff: { path: "cards/4242424242424242.json", unified: PATCH, additions: 1, deletions: 1 }, changedHere: true, laterChanges: 1,
      summary: "Changed later by routing 021000021", app: "files" } as WorldFile;
    const world: WorldAt = { turn: 1, total: 1, step, steps: [step], laterInTurn: [], files: [file], apps: [], readOnly: [] };
    const before = structuredClone(world);
    const c = { replayWorld: async () => world };
    const conv = { id: "conv_1", items: [], checkpoints: [] } as unknown as Conversation;
    await act(() => render(<ReplayWorld c={c as never} conv={conv} runs={{}} turn={1} />, root));
    await settle();
    expect(root.textContent).toContain("Save card •••• 4242");
    for (const label of ["Show the change since", "Show the file as it was"]) {
      await act(() => must([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === label), label).click());
    }
    expect(must(root.querySelector(".ag-replay-world-text")).textContent).toBe("card: •••• •••• •••• 4242\nrouting ••••••021");
    expect(must(root.querySelector(".diff")).textContent).toContain("\"routing\": \"••••••021\"");
    noneShown(root);
    expect(world).toEqual(before);
  });
});
