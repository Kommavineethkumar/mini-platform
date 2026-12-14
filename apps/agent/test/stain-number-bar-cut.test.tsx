// @vitest-environment happy-dom
// Round two hundred and sixty-nine: the bar's dry run in the Agent pane ("The bar knows the pane") quotes a sub-agent's
// run by its title and a sub-agent at work by its step's title, and the engine cuts both (the run's title is the task's
// first sentence cut on a word and closed with "…", the step's is the task cut at seventy characters). Since round two
// hundred and forty-eight the strip masked a card or routing number in them, but one the cut ran through ("card 4242…") was
// no longer a number the shared rule finds, so its first digits showed. Now each is read against the whole text it was cut
// from, where the view holds it (the run's prompt, or the task its starting step keeps), as the thread reads it. The view's
// state, the context and what any action acts on are unchanged.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { titleFrom } from "../src/core/store";
import { AgentBarDryRun, type BarLike } from "../src/ui/BarDryRun";
import { agentDryContext, agentDryRun, type AgentDryState, type DryAsk } from "../src/ui/barPreview";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const allOf = (r: { run: { caption: string; detail: string[]; quote: string | null }; label: string }) => [r.run.caption, ...r.run.detail, r.run.quote ?? "", r.label].join("\n");
/** A digit left of a card or routing number: any digit run in the strip's words (none below is a date or an order number). */
const DIGITS = /\p{Nd}/u;

const CARD_TASK = "Pay the ferry for Saturday with the company card 4242 4242 4242 4242 and keep the receipt";
const ROUTING_TASK = "Wire the deposit for the harbour ferry to routing 021 000 021 and say when it is done";
const SPACED_TASK = "Book the two of us on the Sunday ferry by card 4111 - 1111 - 1111 - 1111 at the desk";
/** A role's step is titled with its label (core/loop.ts), here the Explore role's. */
const SPACED_TITLE = `Explore · ${SPACED_TASK.slice(0, 70)}`;

type RunsOf = AgentDryState["runs"];
const parent = (subs: { id: string; task: string; title?: string }[]): RunsOf[string] => ({
  id: "run-a", title: "Book the ferry", prompt: "Book the ferry", conversationId: "c1", status: "running", startedAt: 1, origin: "ui",
  steps: subs.map((s, i) => ({ kind: "tool", status: "running", virtual: "delegate", subRunId: s.id, title: s.title ?? `Sub-agent · ${s.task.slice(0, 70)}`, startedAt: 2 + i, input: { task: s.task, mode: "ask" } })),
});
const subRun = (id: string, prompt: string, over: Partial<RunsOf[string]> = {}): RunsOf[string] => ({
  id, title: titleFrom(prompt), prompt, conversationId: `chat-${id}`, status: "running", startedAt: 10, origin: "ui", parentRunId: "run-a", steps: [{ kind: "tool", status: "done", title: "Opened the page", startedAt: 11 }], ...over,
});
const state = (runs: RunsOf, rows: AgentDryState["tasks"]["runs"] = []): AgentDryState => ({
  conv: null, convs: [{ id: "c1", title: "Trip" }], sessions: { c1: { running: true, runId: "run-a" } }, session: { running: false },
  tasks: { loaded: true, runs: rows, pausing: [] }, runs,
});
const dry = (s: AgentDryState, action: string, input: Record<string, string | number | boolean> = {}) => must(agentDryRun({ action: `agent.${action}.v1`, input }, agentDryContext(s)));

describe("the engine's cuts, as the strip would show them", () => {
  it("leave digits of a card or routing number the shared rule cannot find", () => {
    expect(titleFrom(CARD_TASK)).toBe("Pay the ferry for Saturday with the company card 4242…");
    expect(titleFrom(ROUTING_TASK)).toBe("Wire the deposit for the harbour ferry to routing 021…");
    expect(SPACED_TITLE).toBe("Explore · Book the two of us on the Sunday ferry by card 4111 - 1111 - 1111 - 11");
  });
});

describe("a sub-agent's own run", () => {
  it("is named with the digits its title's cut left hidden, read against its prompt", () => {
    const s = state({ "run-a": parent([{ id: "sub-1", task: CARD_TASK }]), "sub-1": subRun("sub-1", CARD_TASK) });
    const stop = dry(s, "run.cancel", { task: "sub-1" });
    expect(stop.run.caption).toBe("Would stop “Pay the ferry for Saturday with the company card ••••…”");
    expect(stop.run.detail[0]).toBe("“Pay the ferry for Saturday with the company card ••••…”, 1 step so far.");
    for (const [action, input] of [["run.cancel", {}], ["run.pause", { task: "sub-1" }], ["run.pause", { task: "sub-1", resume: true }], ["run.steer", { task: "sub-1", text: "Use the other one" }]] as const) {
      const r = dry(s, action, input);
      expect(allOf(r), `${action} ${JSON.stringify(input)}`).not.toMatch(/card \p{Nd}/u);
    }
  });

  it("hides a labelled routing number its cut ran through", () => {
    const s = state({ "run-a": parent([{ id: "sub-2", task: ROUTING_TASK }]), "sub-2": subRun("sub-2", ROUTING_TASK) });
    expect(dry(s, "run.cancel", { task: "sub-2" }).run.caption).toBe("Would stop “Wire the deposit for the harbour ferry to routing •••…”");
  });

  it("is read against the task its starting step keeps when only the Tasks list lists it", () => {
    const row = { id: "sub-1", title: titleFrom(CARD_TASK), conversationId: "chat-sub-1", status: "running" as const, startedAt: 10, steps: 1, origin: "ui" as const, parentRunId: "run-a" };
    const s = state({ "run-a": { ...parent([{ id: "sub-1", task: CARD_TASK }]), status: "done" } }, [row]);
    expect(dry(s, "run.cancel", { task: "sub-1" }).run.caption).toBe("Would stop “Pay the ferry for Saturday with the company card ••••…”");
  });

  it("keeps an order number its cut ran through as written, and a run the person started as written", () => {
    const order = "Check the ferry booking for Saturday under order number 4242 4242 4242 4241 and report";
    const s = state({ "run-a": parent([{ id: "sub-3", task: order }]), "sub-3": subRun("sub-3", order) });
    expect(dry(s, "run.cancel", { task: "sub-3" }).run.caption).toBe(`Would stop “${titleFrom(order)}”`);
    const mine = state({ "run-a": { ...parent([]), title: titleFrom(CARD_TASK), prompt: CARD_TASK } });
    expect(dry(mine, "run.cancel").run.caption).toBe(`Would stop “${titleFrom(CARD_TASK)}”`);
  });
});

describe("a sub-agent at work, with no run named", () => {
  it("is quoted by its step's title with the digits the engine's cut left hidden, read against the task", () => {
    const s = state({ "run-a": parent([{ id: "sub-4", task: SPACED_TASK, title: SPACED_TITLE }]) });
    const r = dry(s, "run.cancel");
    expect(r.run.detail[0]).toBe("With no run named, the Agent takes the newest run going: the sub-agent working on “Explore · Book the two of us on the Sunday ferry by card ••…”.");
    expect(r.run.detail.join("\n")).not.toMatch(/card \p{Nd}/u);
    expect(dry(s, "run.pause").run.detail[0]).toContain("card ••…”, not the run itself.");
    // A step whose input keeps no task is quoted masked as before.
    const bare = state({ "run-a": { ...parent([{ id: "sub-4", task: SPACED_TASK, title: SPACED_TITLE }]), steps: [{ kind: "tool", status: "running", virtual: "delegate", subRunId: "sub-4", title: "Sub-agent · Pay card 4242 4242 4242 4242", startedAt: 2 }] } });
    expect(dry(bare, "run.cancel").run.detail[0]).toContain("“Sub-agent · Pay card •••• 4242”");
  });
});

describe("the view's state and the context", () => {
  it("stay as written", () => {
    const s = state({ "run-a": parent([{ id: "sub-4", task: SPACED_TASK, title: SPACED_TITLE }]), "sub-1": subRun("sub-1", CARD_TASK) });
    const before = structuredClone(s);
    const c = agentDryContext(s);
    expect(c.runs.find((r) => r.id === "run-a")?.subsGoing).toEqual([SPACED_TITLE]);
    expect(c.runs.find((r) => r.id === "sub-1")?.title).toBe(titleFrom(CARD_TASK));
    dry(s, "run.cancel", { task: "sub-1" });
    dry(s, "run.cancel");
    expect(s).toEqual(before);
  });

  let root: HTMLElement | null = null;
  afterEach(() => { if (root) { render(null, root); root.remove(); root = null; } });

  it("draws the strip with no digit the cut left, in its text, titles and names, and sends the bar no name", () => {
    let handler: ((req: DryAsk) => { label?: string; end: () => void } | null) | null = null;
    const bar: BarLike = { onPreview: (h) => { handler = h; return vi.fn(); } };
    const el = document.body.appendChild(document.createElement("div"));
    root = el;
    const s = state({ "run-a": parent([{ id: "sub-1", task: CARD_TASK }]), "sub-1": subRun("sub-1", CARD_TASK) });
    act(() => { render(<AgentBarDryRun c={{ state: s, mini: { bar } }} />, el); });
    let label = "";
    act(() => { const h = must(handler) as (req: DryAsk) => { label?: string } | null; label = must(h({ action: "agent.run.cancel.v1", input: { task: "sub-1" } })).label ?? ""; });
    const strip = must(el.querySelector<HTMLElement>(".ag-bar-dry"));
    const shown = [strip.textContent ?? "", ...[...strip.querySelectorAll("*")].flatMap((n) => ["title", "aria-label"].map((a) => n.getAttribute(a) ?? ""))].join("\n");
    expect(shown).toContain("Would stop “Pay the ferry for Saturday with the company card ••••…”");
    expect(shown.replace(/\d+ steps? so far/g, "")).not.toMatch(DIGITS);
    expect(label).toBe("Would stop the named run, 1 step in");
    expect(s.runs["sub-1"]?.title).toBe(titleFrom(CARD_TASK));
  });
});
