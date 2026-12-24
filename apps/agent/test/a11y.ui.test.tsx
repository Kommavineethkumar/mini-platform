// @vitest-environment happy-dom
// What a screen reader is given in the Agent: one short announcement per event of a run, never the reply as it streams;
// who wrote each message, as headings; and honest names, roles and states around the composer and the answers.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Conversation, Run, Step } from "../src/core/types";
import type { Controller, UiState } from "../src/ui/controller";
import { RunAnnouncer, STEP_GAP_MS } from "../src/ui/RunAnnouncer";
import { MentionMenu } from "../src/ui/Composer";
import { Markdown } from "../src/ui/markdown";
import { NoModels, RunBody, Sources, ThreadNote } from "../src/ui/parts";
import { SideChat, type SideAsker } from "../src/ui/SideChat";
import { PanelThread } from "../src/ui/panel/Thread";

const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("Missing"); return x; };
let root: HTMLElement;
beforeEach(() => { vi.useFakeTimers(); root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { void act(() => render(null, root)); root.remove(); vi.useRealTimers(); });

const step = (id: string, p: Partial<Step> = {}): Step => ({ id, kind: "tool", title: id, status: "ok", startedAt: 0, ...p });
const run = (p: Partial<Run> = {}): Run => ({
  id: "r1", conversationId: "c1", title: "T", prompt: "Compare", startedAt: 1, mode: "ask", research: false, maxSteps: 25, status: "running",
  segments: [], steps: [], grantsUsed: [], sources: [], origin: "ui", ...p,
} as unknown as Run);
const conv = (id = "c1", items: unknown[] = []) => ({ id, title: "Chat", items }) as unknown as Conversation;
const said = () => root.querySelector("[data-run-said]")?.textContent ?? "";
const text = (t: string) => ({ type: "text", text: t }) as Run["segments"][number];
/** Every live region a change inside `el` would be read from. */
const liveOver = (el: Element | null) => el?.closest('[aria-live]:not([aria-live="off"]), [role="status"], [role="alert"], [role="log"]');

describe("what is spoken about a run", () => {
  const log: string[] = [];
  const show = (r: Run | undefined, c = conv(), name?: string) => act(() => {
    render(<RunAnnouncer s={{ runs: r ? { [r.id]: r } : {}, sessions: {} } as unknown as UiState} conv={c} run={r} name={name} />, root);
  }).then(() => { if (log[log.length - 1] !== said()) log.push(said()); });
  beforeEach(() => { log.length = 0; });

  it("says each event once and never the words as they stream", async () => {
    await show(undefined);
    expect(root.querySelector('[role="status"]')).not.toBeNull();
    await show(run());
    expect(said()).toBe("The agent is working.");
    for (const t of ["The", "The plan", "The plan costs"]) await show(run({ segments: [text(t)] }));
    await show(run({ status: "done", segments: [text("The plan costs **12 euros**.")] }));
    expect(log.filter(Boolean)).toEqual(["The agent is working.", "The agent answered: The plan costs 12 euros."]);
  });

  it("only says that a long answer is there", async () => {
    await show(run());
    await show(run({ status: "done", segments: [text("word ".repeat(100))] }));
    expect(said()).toBe("The agent finished its answer.");
  });

  it("says who is waiting, and for what", async () => {
    await show(run());
    await show(run({ status: "waiting", steps: [step("s1", { status: "waiting", title: "Create a note · Notes", request: "req_1" })] }));
    expect(said()).toBe("The agent needs your approval: Create a note.");
    await show(run({ status: "waiting", steps: [step("s2", { status: "waiting", title: "Asked you: Which one?", virtual: "ask", ask: { prompt: "Which one?" } } as Partial<Step>)] }), conv(), "Scout");
    expect(said()).toBe("Scout has a question for you: Which one?");
  });

  it("says a step by name, and skips the ones that come too fast", async () => {
    await show(run());
    await show(run({ steps: [step("a", { status: "running", title: "Read budget.md" })] }));
    expect(said()).toBe("The agent is working.");
    await show(run({ steps: [step("a"), step("b", { status: "running", title: "Search the web" })] }));
    await act(() => { vi.advanceTimersByTime(STEP_GAP_MS); });
    expect(said()).toBe("Search the web.");
    await show(run({ steps: [step("a"), step("b")] }));
    expect(said()).toBe("Search the web.");
  });

  it("says that a run failed or stopped", async () => {
    await show(run());
    await show(run({ status: "error", error: "The key was refused" }));
    expect(said()).toBe("The run failed: The key was refused.");
    await show(run({ id: "r2" }));
    await show(run({ id: "r2", status: "stopped", reason: "stopped", endedAt: 5 }));
    expect(said()).toMatch(/^The run stopped\./);
  });

  it("says nothing of a run that had already ended when its chat was opened, but does say one that waits", async () => {
    await show(undefined, conv("old"));
    await show(run({ status: "error", error: "x" }), conv("old"));
    expect(said()).toBe("");
    // One so quick that it was over before anything was drawn is news all the same.
    await show(run({ id: "r8", status: "done", endedAt: Date.now(), segments: [text("Yes.")] }), conv("quick"));
    expect(said()).toBe("The agent answered: Yes.");
    await show(run({ id: "r9", status: "waiting", steps: [step("s", { status: "waiting", title: "Send a mail", request: "q" })] }), conv("other"));
    expect(said()).toBe("The agent needs your approval: Send a mail.");
  });

  it("does not go on saying an answer once an earlier version of it is on screen", async () => {
    await show(run({ id: "second" }));
    await show(run({ id: "second", status: "done", endedAt: Date.now(), segments: [text("Second try.")] }));
    expect(said()).toBe("The agent answered: Second try.");
    // "Previous version" on the message: the first answer, ended long ago, is in the thread. It is not news either.
    await show(run({ id: "first", status: "done", endedAt: 5, segments: [text("First try.")] }));
    expect(said()).toBe("");
  });

  it("says a line of the chat's own that arrives, not the ones already there", async () => {
    const note = (id: string, t: string) => ({ kind: "note", id, text: t, at: 1 });
    await show(undefined, conv("c1", [note("n1", "Old line")]));
    expect(said()).toBe("");
    await show(undefined, conv("c1", [note("n1", "Old line"), note("n2", "Earlier messages were summarized")]));
    expect(said()).toBe("Earlier messages were summarized");
  });
});

const controller = (state: object = {}) => ({ state: { runs: {}, sessions: {}, session: {}, ...state }, subscribe: () => () => {}, subscribeRun: () => () => {}, mini: { ui: {} } }) as unknown as Controller;

describe("the thread", () => {
  it("raises no alert or status of its own for a run", async () => {
    for (const p of [{ status: "running" }, { status: "waiting" }, { status: "error", error: "Refused" }, { status: "interrupted" }] as Partial<Run>[]) {
      await act(() => render(<RunBody run={run(p)} c={controller()} />, root));
      expect(root.textContent).not.toBe("");
      expect(root.querySelector('[role="status"], [role="alert"]')).toBeNull();
    }
  });

  it("warns aloud about a page's instructions only while the run goes", async () => {
    await act(() => render(<ThreadNote kind="guard" text="A page tried to instruct the agent" live />, root));
    expect(root.querySelector('[aria-live="assertive"]')).not.toBeNull();
    await act(() => render(null, root));
    await act(() => render(<ThreadNote kind="guard" text="A page tried to instruct the agent" />, root));
    expect(root.querySelector("[aria-live]")).toBeNull();
  });

  it("heads each message in the side panel with who wrote it, and keeps the reply out of live regions", async () => {
    const r = run({ status: "running", segments: [text("Hello there")], steps: [step("a", { status: "running", title: "Read it" })] });
    const c = conv("c1", [{ kind: "user", id: "u1", text: "Hi", at: 1 }, { kind: "run", id: "i1", runId: "r1", at: 2 }]);
    const s = { runs: { r1: r }, sessions: {}, session: { running: true, runId: "r1" }, conv: c, convs: [] } as unknown as UiState;
    await act(() => render(<PanelThread c={{ ...controller(), state: s } as unknown as Controller} s={s} run={r} />, root));
    expect([...root.querySelectorAll("h2")].map((h) => h.textContent)).toEqual(["You said", "The agent answered"]);
    expect(root.querySelector('[role="status"], [role="alert"]')).toBeNull();
  });
});

describe("answers", () => {
  it("names a code block by its language and a table by its columns", async () => {
    await act(() => render(<Markdown text={"```js\nlet a = 1;\n```\n\n| Plan | Price |\n| --- | --- |\n| One | 2 |"} />, root));
    expect(root.querySelector(".md-pre-wrap")?.getAttribute("role")).toBe("group");
    expect(root.querySelector(".md-pre-wrap")?.getAttribute("aria-label")).toBe("js code");
    expect(root.querySelector(".md-table-wrap")?.getAttribute("aria-label")).toBe("Table: Plan, Price");
  });

  it("groups the sources under their name", async () => {
    await act(() => render(<Sources sources={[{ url: "https://a.example/x", title: "A" }] as never} />, root));
    expect(root.querySelector('[role="group"][aria-label="Sources"] a')?.textContent).toBe("A");
  });

  it("says a side answer once it is whole, not as it is written", async () => {
    let stream: ((t: string) => void) | undefined;
    let done: ((v: unknown) => void) | undefined;
    const c = { askAside: (_q: string, o?: { onText?: (t: string) => void }) => { stream = o?.onText; return new Promise((r) => { done = r; }); } } as unknown as SideAsker;
    await act(() => render(<SideChat c={c as never} onClose={() => {}} />, root));
    const box = must(root.querySelector("textarea"));
    const status = must(root.querySelector('[role="dialog"] > [role="status"]'));
    expect(status.textContent).toBe("");
    await act(() => { box.value = "Why?"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => { must(root.querySelector("form")).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(status.textContent).toBe("Thinking…");
    await act(() => { stream?.("Because"); });
    expect(status.textContent).toBe("Thinking…");
    expect(liveOver(root.querySelector(".ag-aside-a"))).toBeFalsy();
    await act(async () => { done?.({ ok: true, text: "Because it rains." }); await Promise.resolve(); });
    expect(status.textContent).toBe("The agent answered: Because it rains.");
  });
});

describe("starting", () => {
  it("heads the screen that asks for a model", async () => {
    await act(() => render(<NoModels c={controller()} />, root));
    expect(root.querySelector("h2")?.textContent).toBe("Connect a model to start");
  });

  it("gives each suggestion the id the message box points at", async () => {
    await act(() => render(<MentionMenu s={{} as UiState} items={[{ kind: "file", id: "a", label: "a.md", icon: "doc" }, { kind: "file", id: "b", label: "b.md", icon: "doc" }] as never} active={1} onPick={() => {}} />, root));
    const list = must(root.querySelector('[role="listbox"]'));
    expect(list.id).toBe("ag-suggestions");
    expect(root.querySelector("#ag-suggestions-1")?.getAttribute("aria-selected")).toBe("true");
  });
});
