// @vitest-environment happy-dom
// Under a finished answer: a chip for each thing the run made, which opens that thing in its app on a press; the same in the side
// panel; and "Open in Board" on the opened step that made it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Run, Step } from "../src/core/types";
import type { Controller } from "../src/ui/controller";
import { ResultCards } from "../src/ui/panel/Results";
import { RunBody, StepRow } from "../src/ui/parts";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); document.body.innerHTML = ""; vi.restoreAllMocks(); });

const step = (id: string, action: string, output: unknown, p: Partial<Step> = {}): Step => ({ id, kind: "tool", title: id, action, input: {}, output, status: "ok", risk: "write_local", startedAt: 0, ...p });
const task = (n: number, title: string) => step(`t${n}`, "teamboard.task.create.v1", { task: { id: `t_${n}`, title } });
const note = step("n", "notes.create.v1", { id: "n_1", note: { id: "n_1", title: "Quotes" } });
const base = {
  id: "r1", conversationId: "c1", title: "Plumber", prompt: "Plan it", status: "done", startedAt: 1000, endedAt: 4000, mode: "ask", research: false, maxSteps: 25,
  segments: [{ type: "text", text: "Done." }], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "ui", context: { workspace: "acct/ws", project: "p1" }, steps: [task(1, "Call the plumber"), note],
} as unknown as Run;
const actions = [
  { id: "teamboard.task.create.v1", appId: "dev.mini.teamboard", appName: "Board" }, { id: "notes.create.v1", appId: "dev.mini.notes", appName: "Notes" },
  { id: "editor.write.v1", appId: "dev.mini.editor", appName: "Editor" }, { id: "files.write.v1", appId: "dev.mini.files", appName: "Files" },
];

function ctl(p: { runs?: Record<string, Run>; actions?: unknown; context?: unknown } = {}) {
  const openView = vi.fn(), loadRun = vi.fn(async (_id: string) => undefined);
  const c = {
    state: { runs: p.runs ?? {}, sessions: {}, actions: "actions" in p ? p.actions : actions }, subscribeRun: () => () => {}, loadRun,
    mini: { context: "context" in p ? p.context : { workspace: "acct/ws", project: "p1" }, ui: { openView } },
  } as unknown as Controller;
  return { c, openView, loadRun };
}
const show = (node: preact.ComponentChild) => act(async () => { render(node, root); });
const group = () => root.querySelector('[role="group"][aria-label="Made or changed"]');
const chips = () => [...root.querySelectorAll<HTMLButtonElement>(".made-chip")];
const press = (el: HTMLElement | null | undefined) => act(async () => { must(el).click(); });

describe("the row under an answer", () => {
  it("shows one chip a thing, says where it opens, and opens that very thing on a press", async () => {
    const { c, openView } = ctl();
    await show(<RunBody run={base} c={c} />);
    expect(chips().map((b) => [b.textContent, b.getAttribute("aria-label"), b.title])).toEqual([
      ["Call the plumber", "Call the plumber. Open in Board", "Call the plumber\nOpen in Board"],
      ["Quotes", "Quotes. Open in Notes", "Quotes\nOpen in Notes"],
    ]);
    expect(openView).not.toHaveBeenCalled();
    await press(chips()[0]);
    expect(openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.teamboard", view: "main", slot: "pane", params: { task: "t_1" } });
  });

  it("stands above the footer, and is not there for a run that is going, in a small preview, or that made nothing", async () => {
    const { c } = ctl();
    await show(<RunBody run={base} c={c} />);
    expect(must(group()).compareDocumentPosition(must(root.querySelector(".run-foot"))) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await show(<RunBody run={{ ...base, status: "running" }} c={c} />);
    expect(group()).toBeNull();
    await show(<RunBody run={base} c={c} compact />);
    expect(group()).toBeNull();
    await show(<RunBody run={{ ...base, steps: [step("x", "notes.search.v1", { notes: [] })] }} c={c} />);
    expect(group()).toBeNull();
  });

  it("shows four, then the rest in place", async () => {
    await show(<RunBody run={{ ...base, steps: [1, 2, 3, 4, 5, 6].map((n) => task(n, `Task ${n}`)) }} c={ctl().c} />);
    const more = must(root.querySelector<HTMLButtonElement>(".ag-made .sources-more"));
    expect([chips().length, more.textContent, more.getAttribute("aria-expanded")]).toEqual([4, "+2 more", "false"]);
    await press(more);
    expect([chips().length, more.textContent, more.getAttribute("aria-expanded")]).toEqual([6, "Show fewer", "true"]);
  });

  it("names the workspace and project of a chat tied to another place", async () => {
    const { c, openView } = ctl();
    await show(<RunBody run={{ ...base, skillsContext: { workspace: "acct/ws", project: "p2" } }} c={c} />);
    await press(chips()[1]);
    expect(openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.notes", view: "main", slot: "pane", params: { noteId: "n_1", made: "app" }, context: { workspace: "acct/ws", project: "p2" } });
  });

  it("offers no chip for an app that is gone, or before the list of apps is read", async () => {
    await show(<RunBody run={base} c={ctl({ actions: actions.slice(1) }).c} />);
    expect(chips().map((b) => b.textContent)).toEqual(["Quotes"]);
    await show(<RunBody run={base} c={ctl({ actions: undefined }).c} />);
    expect(group()).toBeNull();
  });

  it("cuts a long title on the chip and keeps it whole in the tooltip, with a card number masked in both", async () => {
    await show(<RunBody run={{ ...base, steps: [task(1, "Ask the landlord about the boiler and the leak"), task(2, "Card 4242 4242 4242 4242")] }} c={ctl().c} />);
    expect(chips()[0]?.textContent).toBe("Ask the landlord about the boil…");
    expect(chips()[0]?.title).toBe("Ask the landlord about the boiler and the leak\nOpen in Board");
    expect(must(chips()[1]).outerHTML).not.toContain("4242 4242");
  });

  it("reads a sub-agent's run it lacks, and no other, and lists what it made", async () => {
    const steps = [step("s", "agent.delegate", {}, { virtual: "delegate", subRunId: "sub" })];
    const away = ctl();
    await show(<RunBody run={{ ...base, steps }} c={away.c} />);
    expect(new Set(away.loadRun.mock.calls.flat())).toEqual(new Set(["sub"])); // "Apps used" beside it may ask for the same one
    await show(<RunBody run={{ ...base, steps }} c={ctl({ runs: { sub: { ...base, id: "sub" } } }).c} />);
    expect(chips()).toHaveLength(2);
  });
});

describe("in the side panel", () => {
  const diff = (path: string) => ({ path, unified: "", added: 1, removed: 0 }) as unknown as Step["diff"];

  it("shows the same chips over the cards, and a file or a note only once", async () => {
    const { c, openView } = ctl();
    const steps = [task(1, "Call the plumber"), { ...note, diff: diff("notes/n_1") }, step("e", "editor.write.v1", { path: "src/a.ts", bytes: 1 }, { diff: diff("src/a.ts") }), step("f", "files.write.v1", { path: "plan.md", bytes: 1 })];
    const files = [{ action: "notes.create.v1", app: "dev.mini.notes", id: "n_1", title: "Quotes", existed: false, at: 0 }, { action: "editor.write.v1", app: "dev.mini.editor", path: "src/a.ts", title: "a.ts", existed: true, at: 0 }];
    await show(<ResultCards run={{ ...base, steps, files }} c={c} />);
    expect(chips().map((b) => b.textContent)).toEqual(["Call the plumber", "Quotes", "plan.md"]);
    const card = must(root.querySelector('[data-result="files"]'));
    expect(card.textContent).toContain("1 file changed");
    expect(card.textContent).toContain("a.ts");
    await press(chips()[2]);
    expect(openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.files", view: "main", slot: "pane", params: { path: "plan.md" } });
  });

  it("has no chip for what the list of changes already has a line for", async () => {
    const made = { action: "notes.create.v1", title: "Quotes", app: "Notes", state: "made", stepId: "n" };
    const list = { ...step("tg", "", undefined), virtual: "together", together: { title: "Set up", status: "made", changes: [made] } } as unknown as Step;
    await show(<ResultCards run={{ ...base, steps: [list, ...base.steps] }} c={ctl().c} />);
    expect(chips().map((b) => b.textContent)).toEqual(["Call the plumber"]);
  });

  it("shows them for a run that left nothing else, and none while it goes", async () => {
    await show(<ResultCards run={base} c={ctl().c} />);
    expect(chips()).toHaveLength(2);
    await show(<ResultCards run={{ ...base, status: "running" }} c={ctl().c} />);
    expect(root.textContent).toBe("");
  });
});

describe("on an opened step", () => {
  const button = () => [...root.querySelectorAll<HTMLButtonElement>(".step-detail button")].find((b) => b.textContent?.startsWith("Open in "));

  it("opens the thing the step made, and is not there while the step is closed", async () => {
    const { c, openView } = ctl();
    await show(<StepRow step={must(base.steps[0])} run={base} c={c} />);
    expect(button()).toBeUndefined();
    await press(root.querySelector<HTMLButtonElement>("button.step"));
    expect(button()?.textContent).toBe("Open in Board");
    await press(button());
    expect(openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.teamboard", view: "main", slot: "pane", params: { task: "t_1" } });
  });

  it("finds the run by its id where the row is given only that, and offers nothing for a step that failed", async () => {
    await show(<StepRow step={must(base.steps[0])} runId="r1" c={ctl({ runs: { r1: base } }).c} startOpen />);
    expect(button()?.textContent).toBe("Open in Board");
    const failed = { ...must(base.steps[0]), id: "bad", status: "error" as const, error: "No" };
    await show(<StepRow key="bad" step={failed} run={{ ...base, steps: [failed] }} c={ctl().c} startOpen />);
    expect(button()).toBeUndefined();
  });

  it("leaves a file of the Editor to the way in its diff has already", async () => {
    const wrote = step("e", "editor.write.v1", { path: "src/a.ts", bytes: 1 }, { input: { path: "src/a.ts", content: "a" } });
    await show(<StepRow step={wrote} run={{ ...base, steps: [wrote] }} c={ctl().c} startOpen />);
    expect(button()).toBeUndefined();
    expect(root.querySelector('[aria-label^="Open a.ts in Editor"], [aria-label*="in Editor"]')).not.toBeNull();
  });
});
