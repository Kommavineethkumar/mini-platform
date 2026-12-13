// @vitest-environment happy-dom
// Round two hundred and forty-eight: the bar's dry run in the Agent pane ("The bar knows the pane") names a sub-agent at work
// by its task with a card or routing number masked, as the thread's steps, the fan-out's cards and the Agents list show the
// same task. A sub-agent's own run is titled with its task, so its title (and its own chat's) is masked too; a run the
// person started is titled with their own words and shown as written. The view's state, the context and what any action
// sends are unchanged, and the one sentence that goes to the shell's bar still names no run.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentBarDryRun, type BarLike } from "../src/ui/BarDryRun";
import { agentDryContext, agentDryRun, type AgentDryContext, type AgentDryState, type DryAsk, type KnownRun } from "../src/ui/barPreview";

const T0 = Date.UTC(2026, 11, 13, 10, 0, 0);
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };

/** Every digit run a card or routing number below is written with, none of which may be shown. */
const FULL = ["4242 4242", "4242-4242", "4242.4242", "4111 1111", "021000021", "4242 42", "4242 4"];
const noneShown = (text: string, what: string) => {
  for (const full of FULL) expect(text, `${what}: ${full}`).not.toContain(full);
};
const allOf = (r: { run: { caption: string; detail: string[]; quote: string | null }; label: string }) => [r.run.caption, ...r.run.detail, r.run.quote ?? "", r.label].join("\n");

const run = (over: Partial<KnownRun> = {}): KnownRun => ({ id: "run-a", title: "Book the ferry", chatId: "c1", status: "running", startedAt: T0, steps: 3, headless: false, paused: false, pausing: false, sub: false, subsGoing: [], ...over });
const ctx = (over: Partial<AgentDryContext> = {}): AgentDryContext => ({ open: null, chats: [{ id: "c1", title: "Trip" }], runs: [run()], listed: true, runningChats: 1, ...over });
const ask = (action: string, input: Record<string, string | number | boolean> = {}, c = ctx()) => must(agentDryRun({ action: `agent.${action}.v1`, input }, c));

describe("a sub-agent at work, named with no run named", () => {
  it("masks its task in the stop, pause and resume lines", () => {
    const c = ctx({ runs: [run({ subsGoing: ["Pay card 4242 4242 4242 4242 for the ferry"] })] });
    const stop = ask("run.cancel", {}, c);
    expect(stop.run.detail[0]).toBe("With no run named, the Agent takes the newest run going: the sub-agent working on “Pay card •••• 4242 for the ferry”.");
    noneShown(allOf(stop), "stop");
    const pause = ask("run.pause", {}, c);
    expect(pause.run.detail[0]).toBe("With no run named, the Agent takes the newest run going: the sub-agent working on “Pay card •••• 4242 for the ferry”, not the run itself.");
    noneShown(allOf(pause), "pause");
    noneShown(allOf(ask("run.pause", { resume: true }, c)), "resume");
    // The context keeps the task as written; only the words drawn are masked.
    expect(c.runs[0]?.subsGoing).toEqual(["Pay card 4242 4242 4242 4242 for the ferry"]);
  });

  it("masks a card number before the line cuts a long task, so no part of it shows", () => {
    const task = "Book the ferry for two and pay with card 4242 4242 4242 4242 at checkout";
    const r = ask("run.cancel", {}, ctx({ runs: [run({ subsGoing: [task] })] }));
    noneShown(allOf(r), "cut");
    expect(r.run.detail[0]).toContain("pay with card •••• 4242 at check…”");
  });

  it("masks a labelled routing number and any separators, and leaves dates and order numbers as written", () => {
    expect(ask("run.cancel", {}, ctx({ runs: [run({ subsGoing: ["Wire to routing 021000021"] })] })).run.detail[0]).toContain("“Wire to routing •••••• 021”");
    expect(ask("run.cancel", {}, ctx({ runs: [run({ subsGoing: ["Fill 4242.4242.4242.4242"] })] })).run.detail[0]).toContain("“Fill •••• 4242”");
    expect(ask("run.cancel", {}, ctx({ runs: [run({ subsGoing: ["Ship order 12345678 on 2026-12-10"] })] })).run.detail[0]).toContain("“Ship order 12345678 on 2026-12-10”");
  });
});

describe("a sub-agent's own run", () => {
  const sub = run({ id: "sub-1", title: "Fill card 4111 1111 1111 1111", chatId: "s1", sub: true, steps: 2 });

  it("masks its title in every caption and line that names it", () => {
    const c = ctx({ runs: [run({ startedAt: T0 - 1 }), sub] });
    for (const [action, input] of [["run.cancel", {}], ["run.cancel", { task: "sub-1" }], ["run.pause", { task: "sub-1" }], ["run.steer", { task: "sub-1", text: "Use the other card" }]] as const) {
      const r = ask(action, input, c);
      expect(allOf(r), `${action}`).toContain("“Fill card •••• 1111”");
      noneShown(allOf(r), `${action} ${JSON.stringify(input)}`);
    }
    expect(ask("run.cancel", { task: "sub-1" }, c).run.caption).toBe("Would stop “Fill card •••• 1111”");
    expect(ask("run.pause", { task: "sub-1", resume: true }, ctx({ runs: [{ ...sub, paused: true }] })).run.caption).toBe("“Fill card •••• 1111” would carry on from where it stopped");
    expect(ask("run.cancel", { task: "sub-1" }, ctx({ runs: [{ ...sub, status: "done" }] })).run.detail[0]).toBe("“Fill card •••• 1111”, 2 steps so far.");
  });

  it("names its own chat only when it differs, masked as its task is", () => {
    const same = ask("run.cancel", { task: "sub-1" }, ctx({ chats: [{ id: "s1", title: "Fill card 4111 1111 1111 1111" }], runs: [sub] }));
    expect(same.run.detail[0]).toBe("“Fill card •••• 1111”, 2 steps so far.");
    const other = ask("run.cancel", { task: "sub-1" }, ctx({ chats: [{ id: "s1", title: "Pay card 4242 4242 4242 4242" }], runs: [sub] }));
    expect(other.run.detail[0]).toBe("“Fill card •••• 1111” in “Pay card •••• 4242”, 2 steps so far.");
  });

  it("leaves a run the person started, and their steering message, as written", () => {
    const mine = ask("run.cancel", {}, ctx({ runs: [run({ title: "Pay card 4242 4242 4242 4242" })] }));
    expect(mine.run.caption).toBe("Would stop “Pay card 4242 4242 4242 4242”");
    const steer = ask("run.steer", { task: "sub-1", text: "Use card 4242 4242 4242 4242" }, ctx({ runs: [sub] }));
    expect(steer.run.quote).toBe("Use card 4242 4242 4242 4242");
  });
});

describe("from the view's state", () => {
  const state = (): AgentDryState => ({
    conv: null,
    convs: [{ id: "c1", title: "Trip" }],
    sessions: { c1: { running: true, runId: "run-a" } },
    session: { running: false },
    tasks: { loaded: true, runs: [], pausing: [] },
    runs: {
      "run-a": {
        id: "run-a", title: "Book the ferry", conversationId: "c1", status: "running", startedAt: 1, origin: "ui",
        steps: [
          { kind: "tool", status: "running", virtual: "delegate", subRunId: "sub-1", title: "Sub-agent · Pay card 4242-4242-4242-4242", startedAt: 2 },
          { kind: "tool", status: "running", title: "Parallel sub-agents · 2 tasks", startedAt: 3, children: [{ task: "Fill card 4111 1111 1111 1111", status: "running" }, { task: "Wire to routing 021000021", status: "waiting" }] },
        ],
      },
    },
  });

  it("keeps the context and the state as written and masks what is drawn", () => {
    const s = state();
    const before = structuredClone(s);
    const c = agentDryContext(s);
    expect(c.runs[0]?.subsGoing).toEqual(["Fill card 4111 1111 1111 1111", "Wire to routing 021000021", "Sub-agent · Pay card 4242-4242-4242-4242"]);
    const r = must(agentDryRun({ action: "agent.run.cancel.v1", input: {} }, c));
    expect(r.run.detail[0]).toContain("“Fill card •••• 1111”");
    noneShown(allOf(r), "from state");
    expect(s).toEqual(before);
  });

  let root: HTMLElement | null = null;
  afterEach(() => { if (root) { render(null, root); root.remove(); root = null; } });

  it("draws the strip with nothing in full, in its text, titles and names, and sends the bar no name", () => {
    let handler: ((req: DryAsk) => { label?: string; end: () => void } | null) | null = null;
    const bar: BarLike = { onPreview: (h) => { handler = h; return vi.fn(); } };
    const el = document.body.appendChild(document.createElement("div"));
    root = el;
    const s = state();
    act(() => { render(<AgentBarDryRun c={{ state: s, mini: { bar } }} />, el); });
    let label = "";
    act(() => { const h = must(handler) as (req: DryAsk) => { label?: string } | null; label = must(h({ action: "agent.run.cancel.v1", input: {} })).label ?? ""; });
    const strip = must(el.querySelector<HTMLElement>(".ag-bar-dry"));
    const shown = [strip.textContent ?? "", ...[...strip.querySelectorAll("*")].flatMap((n) => ["title", "aria-label"].map((a) => n.getAttribute(a) ?? ""))].join("\n");
    expect(shown).toContain("the sub-agent working on “Fill card •••• 1111”");
    noneShown(shown, "strip");
    expect(label).toBe("Would stop the newest run going, a sub-agent's task");
    expect(s.runs["run-a"]?.steps[1]?.children?.[0]?.task).toBe("Fill card 4111 1111 1111 1111");
  });
});
