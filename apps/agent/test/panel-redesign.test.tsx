// @vitest-environment happy-dom
// The side panel as a calm transcript: earlier turns folded to a line, the latest whole, every tool step of a run under
// one activity line (live status while it works, a summary once it ended), a handoff card when a step waits on the
// person, and the reply attributed to the bot in a bot's chat (a plain chat has no by-line).
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Conversation, ConvItem, ModelMessage, Run, Step } from "../src/core/types";
import { FleetFace } from "../src/ui/bots/Fleet";
import { Controller } from "../src/ui/controller";
import { CrewFace } from "../src/ui/NightCrew";
import { Panel, stripRun } from "../src/ui/Panel";
import { nearBottom } from "../src/ui/panel/follow";
import { agentsUsedLine, askedProjectsLine, changedFiles, someOf, sourceHosts } from "../src/ui/panel/Results";
import { activitySummary, handoffLine, handoffStep, leftOpenRequest, liveLine, liveReply, replySplit, turnElapsed, turnsOf } from "../src/ui/panel/Thread";

type Listener = (v: unknown) => void;
interface Slot { present: boolean; value?: unknown }
interface CasArg { key: string; expected: Slot; replacement: Slot }

/** The value, or a failed test when there is none. */
function must<T>(v: T | null | undefined, what = "value"): T {
  if (v === null || v === undefined) throw new Error(`Expected a ${what}, found none`);
  return v;
}

function stub() {
  const data = new Map<string, unknown>();
  const listeners = new Map<string, Set<Listener>>();
  const views: unknown[] = [];
  const mini = {
    context: { workspace: "test" }, settings: {},
    on(ev: string, cb: Listener) {
      const set = listeners.get(ev) ?? new Set<Listener>();
      listeners.set(ev, set);
      set.add(cb);
      return () => set.delete(cb);
    },
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, arg: CasArg) => {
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
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView(v: unknown) { views.push(v); } },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, data, views, listeners };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "panel", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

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
const click = async (el: Element | null | undefined) => { const target = must(el, "element to press") as HTMLElement; await act(async () => { target.click(); await Promise.resolve(); }); };
/** The first match, or null: for saying something is not there. */
const maybe = <T extends Element = HTMLElement>(sel: string, within: ParentNode = root) => within.querySelector<T>(sel);
/** The first match; the test fails when there is none. */
const one = <T extends Element = HTMLElement>(sel: string, within: ParentNode = root) => must(within.querySelector<T>(sel), sel);
const all = <T extends Element = HTMLElement>(sel: string, within: ParentNode = root) => [...within.querySelectorAll<T>(sel)];

const T0 = 1_700_000_000_000;
const user = (id: string, text: string, at = T0): ConvItem => ({ kind: "user", id, text, at });
const runItem = (id: string, runId: string, at = T0): ConvItem => ({ kind: "run", id, runId, at });
const step = (id: string, title: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", action: "notes.create.v1", title, status: "ok", startedAt: T0, endedAt: T0 + 1000, ...o });
const run = (id: string, o: Partial<Run> = {}): Run => ({
  id, conversationId: "conv_1", title: "Tidy my notes", prompt: "Tidy my notes", status: "done", startedAt: T0, endedAt: T0 + 125_000, mode: "ask", research: false, maxSteps: 25,
  steps: [], segments: [{ type: "text", text: `Reply of ${id}.` }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui", ...o,
});
const history: ModelMessage[] = [{ role: "user", content: "Tidy my notes" }, { role: "assistant", content: [{ type: "text", text: "Done." }] }];
const chat = (o: Partial<Conversation> = {}): Conversation => ({ id: "conv_1", title: "Notes", createdAt: 1, updatedAt: 5, items: [user("m1", "Tidy my notes"), runItem("i1", "r1")], history, lastRunId: "r1", lastStatus: "done", ...o });

async function seed(c: Controller, conv: Conversation, runs: Run[] = []) {
  for (const r of runs) await c.store.saveRun(r);
  await c.store.saveConversation(conv, { raw: true });
  c.set({ convs: await c.store.listConversations() });
  await act(async () => { await c.open(conv.id); });
}
const show = async (c: Controller) => { await act(() => render(<Panel c={c} />, root)); };
const seven = Array.from({ length: 7 }, (_, i) => step(`s${i}`, `Read note ${i + 1}`));

describe("the panel's transcript, as words", () => {
  it("sums a finished run up and names the step in hand of a live one", () => {
    expect(activitySummary(run("r"), seven)).toBe("Worked for 2m 05s · 7 steps");
    expect(activitySummary(run("r", { status: "error", endedAt: T0 + 9000 }), [must(seven[0])])).toBe("Failed after 9s · 1 step");
    // An interrupted run counts to its recorded end, else to when it was last seen; with neither, it says no time.
    const two = [step("a", "Read the notes", { startedAt: T0 + 1000, endedAt: T0 + 2000 }), step("b", "Create a note", { status: "waiting", startedAt: T0 + 3000, endedAt: undefined, request: "req_1" })];
    expect(activitySummary(run("r", { status: "interrupted", endedAt: T0 + 48_000 }), two)).toBe("Interrupted after 48s · 2 steps");
    expect(activitySummary(run("r", { status: "interrupted", endedAt: undefined, resume: { heartbeatAt: T0 + 65_000 } as Run["resume"] }), two)).toBe("Interrupted after 1m 05s · 2 steps");
    // Last seen only as it began the wait it never left: how long it waited is not known, so no time.
    expect(activitySummary(run("r", { status: "interrupted", endedAt: undefined }), two)).toBe("Interrupted · 2 steps");
    expect(activitySummary(run("r", { status: "interrupted", endedAt: T0 + 3200 }), two)).toBe("Interrupted · 2 steps");
    const still = [step("a", "Read", { startedAt: T0, endedAt: undefined, status: "waiting" })];
    expect(activitySummary(run("r", { status: "interrupted", endedAt: undefined }), still)).toBe("Interrupted · 1 step");
    expect(activitySummary(run("r", { status: "done", endedAt: T0 + 300 }), [must(seven[0])])).toBe("Worked for under 1s · 1 step");
    // Failed tool calls are counted at the end of the line, with an end or without.
    expect(activitySummary(run("r"), [...two.slice(0, 1), step("x", "Write", { status: "error" })])).toMatch(/· 1 failed$/);
    expect(activitySummary(run("r", { status: "interrupted", endedAt: undefined }), [step("x", "Write", { status: "error", endedAt: undefined })])).toBe("Interrupted · 1 step · 1 failed");
    expect(liveLine({ status: "running" }, [step("a", "Read the page"), step("b", "Search the notes", { status: "running" })])).toBe("Search the notes");
    expect(liveLine({ status: "running" }, [])).toBe("Thinking…");
    expect(liveLine({ status: "waiting" }, [])).toBe("Waiting for you");
    expect(handoffLine({ virtual: "ask", title: "Which one", ask: { prompt: "Which one", waitFor: { kind: "sign-in" } } })).toContain("sign in");
    // A step that needs approval is named by its request card, not a second time by the sentence over it.
    expect(handoffLine({ title: "Send the email" })).toBe("It needs your approval before it can go on.");
  });

  it("groups a chat's items into turns", () => {
    const conv = chat({ items: [user("m1", "First"), runItem("i1", "r1"), user("m2", "Second"), runItem("i2", "r2"), runItem("i3", "r3")] });
    const runs = { r1: run("r1", { prompt: "First" }), r2: run("r2", { prompt: "Second" }), r3: run("r3", { prompt: "Morning check" }) };
    expect(turnsOf(conv, runs).map((t) => [t.prompt, t.runIds])).toEqual([["First", ["r1"]], ["Second", ["r2"]], ["", ["r3"]]]);
    // The run in hand is a turn even before the chat lists it.
    expect(turnsOf(chat({ items: [] }), { r9: run("r9") }, "r9").map((t) => t.runIds)).toEqual([["r9"]]);
  });
});

describe("the panel's transcript, drawn", () => {
  it("a long message of the person's can be scrolled with the keyboard; a short one is no Tab stop", async () => {
    const all = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(120);
    const seen = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(120);
    try {
      const { c } = await setup();
      await seed(c, chat(), [run("r1")]);
      await show(c);
      expect(one(".pn-prompt").hasAttribute("tabindex")).toBe(false);
      all.mockReturnValue(900);
      await seed(c, chat({ id: "conv_2", items: [user("m2", "Read this\n".repeat(60)), runItem("i2", "r2")], lastRunId: "r2" }), [run("r2")]);
      const words = one(".pn-prompt");
      expect([words.tabIndex, words.getAttribute("aria-label")]).toEqual([0, "Your message"]);
    } finally { all.mockRestore(); seen.mockRestore(); }
  });

  it("a finished run: its steps fold under one summary line that opens to the steps", async () => {
    const { c } = await setup();
    await seed(c, chat(), [run("r1", { steps: seven })]);
    await show(c);
    expect(one(".pn-prompt").textContent).toBe("Tidy my notes");
    const line = one<HTMLButtonElement>("button.pn-act-line");
    expect(line.textContent).toContain("Worked for 2m 05s · 7 steps");
    expect(line.getAttribute("aria-expanded")).toBe("false");
    // Folded, the line names no region: there is none to name.
    expect(line.hasAttribute("aria-controls")).toBe(false);
    expect(all(".step")).toHaveLength(0);
    expect(one(".pn-act").hasAttribute("data-live")).toBe(false);
    expect(one(".pn-reply").textContent).toContain("Reply of r1.");
    await click(line);
    expect(line.getAttribute("aria-expanded")).toBe("true");
    expect(one(`#${CSS.escape(must(line.getAttribute("aria-controls")))}`)).not.toBeNull();
    expect(all(".pn-act-steps .step")).toHaveLength(7);
    await click(line);
    expect(all(".step")).toHaveLength(0);
    expect(line.hasAttribute("aria-controls")).toBe(false);
    // A plain chat: the reply stands alone, with no by-line and no face.
    expect(maybe(".pn-by")).toBeNull();
    expect(maybe(".pn-run .mini-bot")).toBeNull();
    expect(one(".pn-run").firstElementChild?.classList.contains("pn-act")).toBe(true);
    expect(maybe(".pn-handoff")).toBeNull();
    // When it was asked stands above the prompt.
    const when = one<HTMLTimeElement>(".pn-ask time.pn-when");
    expect(when.getAttribute("datetime")).toBe(new Date(T0).toISOString());
    expect(when.nextElementSibling).toBe(one(".pn-prompt"));
  });

  it("a run that ended without taking a step still says how it ended, as a line that does not open", async () => {
    const { c } = await setup();
    await seed(c, chat({ lastStatus: "stopped" }), [run("r1", { status: "stopped", segments: [] })]);
    await show(c);
    const line = one(".pn-act .pn-act-line");
    expect(line.tagName).toBe("DIV");
    expect(one(".pn-act-t", line).textContent).toBe("Stopped");
    expect(maybe("button.pn-act-line")).toBeNull();
    expect(one(".pn-act").hasAttribute("data-live")).toBe(false);
    await act(() => c.set({ runs: { ...c.state.runs, r1: run("r1", { status: "interrupted", segments: [] }) } }));
    expect(one(".pn-act-t").textContent).toBe("Interrupted");
    // A failed one keeps what went wrong underneath.
    await act(() => c.set({ runs: { ...c.state.runs, r1: run("r1", { status: "error", error: "The model refused.", segments: [] }) } }));
    expect(one(".pn-act-t").textContent).toBe("Failed");
    expect(one(".pn-mark", one(".pn-act")).getAttribute("data-kind")).toBe("danger");
    expect(one(".pn-error").textContent).toBe("The model refused.");
    expect(one(".pn-act").compareDocumentPosition(one(".pn-error")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // One that ended well with no steps has only its reply.
    await act(() => c.set({ runs: { ...c.state.runs, r1: run("r1") } }));
    expect(maybe(".pn-act")).toBeNull();
    expect(one(".pn-reply").textContent).toContain("Reply of r1.");
  });

  it("the chat's own lines are drawn: before the first turn, inside the latest, and inside an earlier one once opened", async () => {
    const { c } = await setup();
    const note = (id: string, text: string): ConvItem => ({ kind: "note", id, text, at: T0 });
    const items = [note("n0", "Chat moved here"), user("m1", "First question"), note("n1", "Earlier messages were summarized"), runItem("i1", "r1"), user("m2", "Second question"), runItem("i2", "r2"), note("n2", "Model changed")];
    expect(turnsOf({ items }, {}).map((t) => [t.lead ?? [], t.notes])).toEqual([[["Chat moved here"], ["Earlier messages were summarized"]], [[], ["Model changed"]]]);
    await seed(c, chat({ items, lastRunId: "r2" }), [run("r1", { prompt: "First question" }), run("r2", { prompt: "Second question" })]);
    await show(c);
    expect(all(".note-line").map((n) => n.textContent)).toEqual(["Model changed"]);
    await click(one("button.pn-past-row"));
    expect(all(".pn-past-body .note-line").map((n) => n.textContent)).toEqual(["Chat moved here", "Earlier messages were summarized"]);
    expect(all(".pn-past-body .note-line").every((n) => n.getAttribute("role") === "note")).toBe(true);
    // A chat with lines and no turn yet still shows them.
    await seed(c, chat({ id: "conv_n", items: [note("n9", "Chat moved here")], lastRunId: undefined, lastStatus: undefined }));
    expect(all(".note-line").map((n) => n.textContent)).toEqual(["Chat moved here"]);
  });

  it("a run that is working: one live status line with the step in hand and the time so far", async () => {
    const { c } = await setup();
    await seed(c, chat({ lastStatus: "running" }), [run("r1", { status: "running", endedAt: undefined, startedAt: Date.now() - 5000, segments: [], steps: [step("a", "Read the page"), step("b", "Search the notes", { status: "running", endedAt: undefined, startedAt: Date.now() - 2000 })] })]);
    await show(c);
    const act1 = one(".pn-act");
    expect(act1.hasAttribute("data-live")).toBe(true);
    const line = one<HTMLButtonElement>("button.pn-act-line", act1);
    expect(one(".pn-act-t", line).textContent).toBe("Search the notes");
    expect(one('[role="timer"]', line)).not.toBeNull();
    expect(one(".mini-spin, .mini-spinner, [class*=spin]", line)).not.toBeNull();
    // It is said by the panel's one announcer, not by the line, whose clock ticks.
    expect(act1.querySelector('[role="status"]')).toBeNull();
    expect(one("[data-run-said]").textContent).toBe("Search the notes.");
    // Still one line: the steps stay folded until asked for.
    expect(line.getAttribute("aria-expanded")).toBe("false");
    expect(all(".step")).toHaveLength(0);
    // The clock times what the line names (the step in hand), not the whole run.
    expect(one('[role="timer"]', line).textContent).toBe("2s");
    await click(line);
    // Opened, the line sums the work up and the list is every step in the order taken, the one in hand last (as an ended
    // run's opened list reads): the step in hand is named once, in its place, never above the steps before it.
    expect(one(".pn-act-t", line).textContent).toBe("Working · 2 steps");
    expect(all(".pn-act-steps .step").map((r) => r.textContent)).toEqual([expect.stringContaining("Read the page"), expect.stringContaining("Search the notes")]);
    expect(all(".pn-act-steps .step.running")).toHaveLength(1);
    // The one spinner stays on the line: the call in hand in the list is quiet.
    expect(maybe(".pn-act-steps .mini-spin")).toBeNull();
    // What is announced is still the step in hand, and the clock now times the whole run.
    // It is said by the panel's one announcer, not by the line, whose clock ticks.
    expect(act1.querySelector('[role="status"]')).toBeNull();
    expect(one("[data-run-said]").textContent).toBe("Search the notes.");
    expect(one('[role="timer"]', line).textContent).toBe("5s");
    await click(line);
    expect(one(".pn-act-t", line).textContent).toBe("Search the notes");
  });

  it("a live line on a step that started a sub-agent counts from the sub-agent's start, as the strip's chip does", async () => {
    const { c } = await setup();
    const now = Date.now();
    const going = step("st_help", "Explore · Scout the recipes", { status: "running", endedAt: undefined, virtual: "delegate", subRunId: "r_sub", startedAt: now - 7400 });
    await seed(c, chat({ lastStatus: "running" }), [
      run("r_sub", { conversationId: "conv_sub", parentRunId: "r1", parentStepId: "st_help", status: "running", endedAt: undefined, startedAt: now - 6200 }),
      run("r1", { status: "running", endedAt: undefined, startedAt: now - 9000, segments: [], steps: [going], resume: { heartbeatAt: now } as Run["resume"] }),
    ]);
    await show(c);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    const line = one(".pn-act-line");
    expect(one(".pn-act-t", line).textContent).toBe("Explore · Scout the recipes");
    expect(one('[role="timer"]', line).textContent).toBe(one(".ag-strip-chip .num").textContent);
    // Its only step is the one the line names: there is nothing more to open.
    expect(line.tagName).toBe("DIV");
    expect(maybe(".pn-act-steps")).toBeNull();
  });

  it("a step that waits on the person: a handoff card right under the waiting line, and what was allowed as a line after it", async () => {
    const { c } = await setup();
    const ask = step("q", "Which folder", { status: "waiting", endedAt: undefined, virtual: "ask", request: "req_1", ask: { prompt: "Which folder should I use?", choices: [{ id: "a", label: "Work" }, { id: "b", label: "Home" }] } });
    await seed(c, chat({ lastStatus: "waiting" }), [run("r1", { status: "waiting", endedAt: undefined, segments: [{ type: "text", text: "Before I start I need one thing from you." }, { type: "step", stepId: "q" }], steps: [step("a", "Read the page"), ask], grantsUsed: ["notes.create.v1"] })]);
    await show(c);
    const card = one(".pn-handoff");
    expect(card.tagName).toBe("SECTION");
    const heading = one("h3", card);
    expect(heading.textContent).toBe("The agent needs you");
    expect(card.getAttribute("aria-labelledby")).toBe(heading.id);
    expect(one(".pn-handoff-s", card).textContent).toBe("It has a question for you before it can go on. The task is paused until you answer.");
    expect(one(".ask-card", card).textContent).toContain("Which folder should I use?");
    expect(one(".pn-act-t").textContent).toBe("Waiting for you");
    // The waiting line wears the chat rows' waiting dot, and no spinner; the card title keeps its own.
    expect(one(".pn-act").hasAttribute("data-waiting")).toBe(true);
    expect(one(".pn-act").hasAttribute("data-live")).toBe(false);
    expect(maybe(".pn-act-line .pn-mark")).toBeNull();
    expect(maybe(".pn-act-line .mini-spin")).toBeNull();
    expect(one('.pn-act-line .sicon[data-s="waiting"] .sdot').closest(".sicon")?.getAttribute("aria-hidden")).toBe("true");
    expect(all(".pn-dot")).toEqual([one(".pn-handoff-title .pn-dot")]);
    // The agent's lead-in is read first, then the card that answers it: waiting line, lead-in, card, what was allowed.
    const lead = one(".pn-reply");
    expect(lead.textContent).toContain("Before I start I need one thing from you.");
    expect(one(".pn-act").nextElementSibling).toBe(lead);
    expect(lead.nextElementSibling).toBe(card);
    expect(card.compareDocumentPosition(one(".pn-allowed")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(one(".ag-thread").lastElementChild).toBe(one(".pn-allowed"));
    // Allowed for this task: a line that opens, not a card.
    const allowed = one<HTMLButtonElement>("button.pn-allowed-line");
    expect(allowed.textContent).toContain("Allowed for this task");
    expect(allowed.getAttribute("aria-expanded")).toBe("false");
    expect(allowed.hasAttribute("aria-controls")).toBe(false);
    expect(maybe(".pn-allowed-body")).toBeNull();
    await click(allowed);
    expect(one(".pn-allowed-body").id).toBe(allowed.getAttribute("aria-controls"));
    expect(one(".pn-allowed-body").textContent).toContain("notes.create");
    expect(one(".pn-allowed-body").textContent).toContain("Review requests");
  });

  it("while the card shows a step, the opened activity list leaves that step out (the card says it)", async () => {
    const { c } = await setup();
    const ask = step("q", "Which folder", { status: "waiting", endedAt: undefined, virtual: "ask", request: "req_1", ask: { prompt: "Which folder should I use?", choices: [{ id: "a", label: "Work" }] } });
    await seed(c, chat({ lastStatus: "waiting" }), [run("r1", { status: "waiting", endedAt: undefined, segments: [{ type: "step", stepId: "q" }], steps: [step("a", "Read the page"), ask] })]);
    await show(c);
    expect(one(".pn-handoff .ask-card")).not.toBeNull();
    await click(one("button.pn-act-line"));
    const rows = all(".pn-act-steps .step").map((x) => x.textContent ?? "");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toContain("Read the page");
    expect(one(".pn-act-steps").textContent).not.toContain("Asking you");
  });

  it("an answered question or request leaves one quiet line without guessing refusal origin", async () => {
    const { c, mini } = await setup();
    const getDecision = vi.fn(async () => undefined);
    Object.defineProperty(mini, "request", { value: getDecision });
    const invoke = vi.spyOn(mini, "invoke"), askModel = vi.spyOn(mini, "capStream");
    const asked = step("q", "Which list", { virtual: "ask", action: "agent.ask_user.v1", request: "req_1", summary: "Shopping", ask: { prompt: "Which list should I tidy?", choices: [{ id: "a", label: "Shopping" }] } });
    const allowed = step("w", "Create a note · Notes", { request: "req_2", resolvedBy: "person" });
    const declined = step("x", "Send the mail", { action: "mail.send.v1", request: "req_3", status: "denied", error: "The person denied it.", resolvedBy: "person" });
    const expired = step("y", "Send the mail", { action: "mail.send.v1", request: "req_4", status: "denied", error: "The request expired before anyone answered." });
    const cancelled = step("z", "Which note", { virtual: "ask", action: "agent.ask_user.v1", request: "req_5", status: "denied",
      error: "You cancelled the question.", ask: { prompt: "Which note should I use?" } });
    await seed(c, chat(), [run("r1", {
      steps: [asked, allowed, declined, expired, cancelled],
      segments: [{ type: "text", text: "Before I start I need one thing from you." }, { type: "step", stepId: "q" }, { type: "text", text: "Thanks. I will start with that list." }, { type: "step", stepId: "w" }, { type: "step", stepId: "x" }, { type: "step", stepId: "y" }, { type: "step", stepId: "z" }, { type: "text", text: "All done." }],
    })]);
    await show(c);
    const lines = all(".pn-run .ask-answered");
    expect(lines.map((x) => x.textContent)).toEqual(["You answered: Shopping", "You allowed: Create a note", "You declined: Send the mail", "No answer in time, so not done: Send the mail", "You cancelled: Which note should I use?"]);
    expect(lines[0]?.getAttribute("title")).toBe("You answered: Shopping");
    // In the run's order: the lead-in, what was answered, then the words after it.
    const order = all(".pn-run > *").map((x) => x.className.includes("ask-answered") ? x.textContent : x.className.includes("pn-reply") ? (x.textContent ?? "").trim() : null).filter(Boolean);
    expect(order).toEqual(["Before I start I need one thing from you.", "You answered: Shopping", "Thanks. I will start with that list.", "You allowed: Create a note", "You declined: Send the mail", "No answer in time, so not done: Send the mail", "You cancelled: Which note should I use?", "All done."]);
    expect(maybe(".pn-handoff")).toBeNull();
    expect(getDecision).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
    expect(askModel).not.toHaveBeenCalled();
  });

  it("a sub-agent's answered request leaves its line under the step that started it", async () => {
    const { c } = await setup();
    // Recorded before steps named who decided: the line names nobody.
    const sub = run("sub", { parentRunId: "r1", steps: [step("w", "Create a note", { request: "req_2" })], segments: [] });
    const delegate = step("d", "Worker · File one note", { action: "agent.delegate.v1", virtual: "delegate", subRunId: "sub" });
    await seed(c, chat(), [sub, run("r1", { steps: [delegate], segments: [{ type: "text", text: "A helper will file it." }, { type: "step", stepId: "d" }, { type: "text", text: "Filed." }] })]);
    await show(c);
    // The sub-agent's run is not in memory: the panel reads it, then draws the line.
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    const line = one(".pn-run .ask-answered");
    expect(all(".pn-run .ask-answered").map((x) => x.textContent)).toEqual(["Approved: Create a note"]);
    expect(line.previousElementSibling?.textContent).toContain("A helper will file it.");
    expect(all(".pn-reply").at(-1)?.textContent).toContain("Filed.");
  });

  it("a bot's chat: the reply carries the bot's face and name, and the handoff card names the bot", async () => {
    const { c } = await setup();
    await act(async () => { await c.createBot("Atlas"); });
    const bot = must(c.state.conv);
    const req = step("w", "Send the email", { status: "waiting", endedAt: undefined, request: "req_2" });
    await c.store.saveRun(run("rb", { conversationId: bot.id, status: "waiting", endedAt: undefined, steps: [req] }));
    await c.store.saveConversation({ ...bot, items: [user("m1", "Mail the team"), runItem("i1", "rb")], lastRunId: "rb", lastStatus: "waiting" }, { raw: true });
    await act(async () => { await c.open(bot.id); });
    await show(c);
    const by = one(".pn-by");
    expect(by.textContent).toBe("Atlas");
    expect(one(".mini-bot", by)).not.toBeNull();
    expect(maybe(".pn-by-mark", by)).toBeNull();
    expect(one(".pn-run").firstElementChild).toBe(by);
    expect(one(".pn-handoff h3").textContent).toBe("Atlas needs you");
    // The agent's colour on the card is one small dot beside the title.
    expect(all(".pn-handoff .pn-dot")).toHaveLength(1);
    expect(one(".pn-handoff .pn-dot").getAttribute("aria-hidden")).toBe("true");
    expect(one(".pn-handoff-s").textContent).toBe("It needs your approval before it can go on. The task is paused until you answer.");
  });

  it("a run that ended with a step still marked waiting shows no handoff card, only how it ended and where the request is", async () => {
    const { c } = await setup();
    const req = step("w", "Create a note", { status: "waiting", endedAt: undefined, request: "req_9", requestExpiresAt: Date.now() + 9 * 60_000 });
    const ended = (status: Run["status"], o: Partial<Run> = {}) => run("r1", { status, endedAt: T0 + 48_000, steps: [step("a", "Read the notes"), req], ...o });
    await seed(c, chat({ lastStatus: "interrupted" }), [ended("interrupted")]);
    await show(c);
    // The activity line says how it ended; nothing claims the task is paused on an answer.
    expect(one(".pn-act-t").textContent).toBe("Interrupted after 48s · 2 steps");
    expect(maybe(".pn-handoff")).toBeNull();
    expect(root.textContent).not.toContain("needs you");
    expect(root.textContent).not.toContain("paused until you answer");
    expect(maybe(".mini-approval")).toBeNull();
    // The request it left may still be open on the host: a quiet line points at it, and it is a real button.
    const note = one('.pn-left-open[role="note"]');
    expect(note.textContent).toContain("This run ended while a request was open.");
    expect(one<HTMLButtonElement>("button", note).textContent).toBe("Review request");
    expect(one(".ag-thread").lastElementChild).toBe(note);
    // The same for every other ending.
    for (const status of ["stopped", "error", "done"] as const) {
      await act(() => c.set({ runs: { ...c.state.runs, r1: ended(status) } }));
      expect(maybe(".pn-handoff")).toBeNull();
    }
    // An expired request is not pointed at.
    await act(() => c.set({ runs: { ...c.state.runs, r1: ended("interrupted", { steps: [{ ...req, requestExpiresAt: Date.now() - 1000 }] }) } }));
    expect(maybe(".pn-left-open")).toBeNull();
    // Waiting again (resumed), the card is back and the line is gone.
    await act(() => c.set({ runs: { ...c.state.runs, r1: ended("waiting", { endedAt: undefined }) } }));
    expect(one(".pn-handoff h3").textContent).toBe("The agent needs you");
    expect(maybe(".pn-left-open")).toBeNull();
  });

  it("the handoff is for a run someone is driving: this session, or an owner that reported lately", () => {
    const req = step("w", "Create a note", { status: "waiting", endedAt: undefined, request: "req_9" });
    const now = Date.now();
    const idle = { session: { running: false }, sessions: {} } as never;
    const beat = (heartbeatAt: number) => ({ heartbeatAt }) as Run["resume"];
    const waiting = (o: Partial<Run> = {}) => run("r1", { status: "waiting", endedAt: undefined, steps: [req], ...o });
    // A record with no owner to ask is taken at its word, as the full chat takes it.
    expect(handoffStep(idle, waiting(), now)).toBe(req);
    // A step that waits inside a run that is still running counts too.
    expect(handoffStep(idle, waiting({ status: "running" }), now)).toBe(req);
    // An owner that reported lately is driving it (a full view, another window).
    expect(handoffStep(idle, waiting({ resume: beat(now - 1000) }), now)).toBe(req);
    // One that went quiet long ago is not: the record only says "waiting".
    expect(handoffStep(idle, waiting({ resume: beat(now - 24 * 3600_000) }), now)).toBeUndefined();
    // Unless this panel's own session is on that run.
    expect(handoffStep({ session: { running: true, runId: "r1" }, sessions: {} } as never, waiting({ resume: beat(now - 24 * 3600_000) }), now)).toBe(req);
    // Ended, or with nothing waiting: none.
    for (const status of ["interrupted", "stopped", "error", "done"] as const) expect(handoffStep(idle, waiting({ status }), now)).toBeUndefined();
    expect(handoffStep(idle, waiting({ steps: [step("a", "Read")] }), now)).toBeUndefined();
    expect(handoffStep(idle, undefined, now)).toBeUndefined();
    // What an ended run left open: its request, unless a handoff already shows it or it has expired.
    expect(leftOpenRequest(waiting({ status: "interrupted" }), undefined, now)).toBe("req_9");
    // An interruption now records when the run ended; the request it left open still shows.
    expect(leftOpenRequest(waiting({ status: "interrupted", endedAt: now - 60_000 }), undefined, now)).toBe("req_9");
    expect(leftOpenRequest(waiting(), req, now)).toBeUndefined();
    expect(leftOpenRequest(waiting({ status: "interrupted", steps: [{ ...req, requestExpiresAt: now - 1 }] }), undefined, now)).toBeUndefined();
    expect(leftOpenRequest(run("r1"), undefined, now)).toBeUndefined();
  });

  it("the switcher's menu keeps New chat at its top and Open in full view at its foot; only the list between scrolls", async () => {
    const { c, views } = await setup();
    await seed(c, chat(), [run("r1")]);
    await show(c);
    await click(one(".ag-switch-btn"));
    const menu = one('.ag-switch-menu[role="menu"]');
    expect([...menu.children].map((el) => el.className)).toEqual(["mrow", "ag-switch-list", "mrow"]);
    expect(menu.firstElementChild?.textContent).toBe("New chat");
    expect(menu.lastElementChild?.textContent).toContain("Open in full view");
    const list = one(".ag-switch-list", menu);
    expect(list.getAttribute("role")).toBe("none");
    expect(all('[role="menuitemradio"]', list).map((b) => one(".t", b).textContent)).toEqual(["Notes"]);
    expect(document.activeElement).toBe(menu.querySelector('[role="menuitemradio"][aria-checked="true"]'));
    // Arrow keys still walk every row, the pinned ones included.
    const rows = all<HTMLButtonElement>("button", menu);
    must(rows[0]).focus();
    await act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true })); });
    expect(document.activeElement).toBe(rows[rows.length - 1]);
    await click(rows[rows.length - 1]);
    expect(views.at(-1)).toMatchObject({ view: "main", slot: "full-page", params: { conversationId: "conv_1" } });
    expect(maybe(".ag-switch-menu")).toBeNull();
  });

  it.each(["saved chat", "confirmed empty", "next workspace"] as const)("recovers the compact chat switcher after an unreadable list (%s)", async (mode) => {
    const { mini, listeners } = stub();
    const stream = vi.fn(mini.capStream);
    mini.capStream = stream;
    const c = new Controller(mini as never, init);
    controllers.push(c);
    if (mode !== "confirmed empty") {
      await c.store.saveConversation(chat({ id: "conv_fixture", title: "Saved fixture chat", items: [], history: [], lastRunId: undefined }));
    }
    const listed = await c.store.listConversations();
    const read = vi.spyOn(c.store, "listConversations").mockRejectedValue(new Error("Fixture chat list unreadable"));
    const opened = vi.spyOn(c, "open");
    const newChat = vi.spyOn(c, "newChat");
    await c.load({ openLast: false });
    await show(c);
    const trigger = one<HTMLButtonElement>(".ag-switch-btn");
    await click(trigger);
    const list = one(".ag-switch-list");
    expect(list.querySelector('[role="alert"]')?.textContent).toBe("Could not read saved chats.");
    expect(list.textContent).not.toContain("No chats yet.");
    expect(opened).not.toHaveBeenCalled();

    let finish!: (rows: typeof listed) => void;
    const held = new Promise<typeof listed>((resolve) => { finish = resolve; });
    read.mockImplementation(() => mini.context.workspace === "test" ? held : Promise.resolve([]));
    const count = read.mock.calls.length;
    const retry = must(all<HTMLButtonElement>('button[role="menuitem"]', list).find(b => b.textContent?.trim() === "Retry chat list"), "Retry chat list");
    retry.focus();
    await act(() => { retry.click(); retry.click(); });
    expect(read).toHaveBeenCalledTimes(count + 1);
    expect(document.activeElement).toBe(trigger);
    expect(list.querySelector('[role="status"]')?.textContent).toBe("Reading saved chats…");
    const menuRows = all<HTMLButtonElement>("button", one(".ag-switch-menu"));
    const key = (name: string) => trigger.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
    await act(() => { key("ArrowDown"); });
    expect(document.activeElement).toBe(menuRows[0]);
    trigger.focus();
    await act(() => { key("ArrowUp"); });
    expect(document.activeElement).toBe(menuRows.at(-1));
    expect(list.textContent).not.toContain("No chats yet.");
    if (mode === "next workspace") {
      await act(() => {
        mini.context = { workspace: "new-fixture-workspace" };
        for (const listener of listeners.get("context") ?? []) listener({ context: mini.context });
      });
      await vi.waitFor(() => expect(list.textContent).toContain("No chats yet."));
    }
    await act(async () => { finish(listed); await held; });
    expect(list.textContent).toContain(mode === "saved chat" ? "Saved fixture chat" : "No chats yet.");
    expect(list.querySelector('[role="menuitemradio"]')?.textContent?.includes("Saved fixture chat") ?? false).toBe(mode === "saved chat");
    expect(list.textContent).not.toContain("Retry chat list");
    expect(opened).not.toHaveBeenCalled();
    expect(newChat).not.toHaveBeenCalled();
    expect(stream).not.toHaveBeenCalled();
  });

  it("the button for earlier turns goes with the last of them, and the keyboard goes on to the first it brought", async () => {
    const { c } = await setup();
    await seed(c, chat({ items: Array.from({ length: 15 }, (_, i) => user(`m${i}`, `Question ${i}`)) }), []);
    await show(c);
    const more = must(all<HTMLButtonElement>(".pn-earlier button").find((b) => b.textContent?.startsWith("Show earlier turns")), "earlier turns");
    more.focus(); await click(more);
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    expect(more.isConnected).toBe(false);
    expect(document.activeElement).toBe(all(".pn-past-row")[0]);
  });

  it("earlier turns fold to one line each and open to their reply; the latest is whole", async () => {
    const { c } = await setup();
    const items = [user("m1", "First question", Date.now() - 3 * 3600_000), runItem("i1", "r1"), user("m2", "Second question", Date.now() - 600_000), runItem("i2", "r2"), user("m3", "Third question", Date.now()), runItem("i3", "r3")];
    await seed(c, chat({ items, lastRunId: "r3" }), [run("r1", { prompt: "First question" }), run("r2", { prompt: "Second question", status: "error", error: "The model refused." }), run("r3", { prompt: "Third question" })]);
    await show(c);
    const rows = all<HTMLButtonElement>(".pn-past-list button.pn-past-row");
    expect(rows.map((r) => one(".pn-past-t", r).textContent)).toEqual(["First question", "Second question"]);
    expect(rows.every((r) => r.getAttribute("aria-expanded") === "false")).toBe(true);
    expect(rows.every((r) => !r.hasAttribute("aria-controls"))).toBe(true);
    expect(one("time", must(rows[0])).textContent).toBe("3 h ago");
    expect(one("time", must(rows[1])).textContent).toBe("10 min ago");
    expect(one(".pn-mark", must(rows[0])).getAttribute("data-kind")).toBe("ok");
    expect(one(".pn-mark", must(rows[1])).getAttribute("data-kind")).toBe("danger");
    expect(must(rows[1]).textContent).toContain("Failed");
    // Only the latest turn's prompt and reply are on show.
    expect(all(".pn-prompt").map((p) => p.textContent)).toEqual(["Third question"]);
    expect(all(".pn-reply").map((p) => p.textContent)).toEqual(["Reply of r3."]);
    await click(rows[0]);
    expect(must(rows[0]).getAttribute("aria-expanded")).toBe("true");
    expect(one(".pn-past-body").id).toBe(must(rows[0]).getAttribute("aria-controls"));
    expect(must(rows[1]).hasAttribute("aria-controls")).toBe(false);
    expect(one(".pn-past-body .pn-reply").textContent).toContain("Reply of r1.");
    // An opened turn's reply is the latest turn's reply: the same wrapper, and no list element around it to restyle its lists.
    expect(one(".pn-past-body .pn-reply").className).toBe(one(".pn-turn .pn-reply").className);
    expect(one(".pn-past-body").closest("ul, ol, li")).toBeNull();
    expect(one(".pn-past-list").getAttribute("role")).toBe("list");
    expect(all('.pn-past-list > [role="listitem"]')).toHaveLength(2);
    await click(rows[1]);
    expect(all(".pn-past-body .pn-error").map((e) => e.textContent)).toEqual(["The model refused."]);
    await click(rows[0]);
    expect(must(rows[0]).getAttribute("aria-expanded")).toBe("false");
    expect(all(".pn-reply").map((p) => p.textContent)).toEqual(["Reply of r2.", "Reply of r3."]);
    // Every button in the panel is named.
    expect(all<HTMLButtonElement>("button").filter((b) => !(b.getAttribute("aria-label") || b.textContent?.trim()))).toEqual([]);
  });

  it("the composer says whether a message sent mid-run steers or queues", async () => {
    const { c } = await setup();
    await seed(c, chat(), [run("r1")]);
    await show(c);
    expect(one<HTMLTextAreaElement>("#ag-input").placeholder).toBe("Ask the agent");
    vi.spyOn(c, "followUpDefault").mockReturnValue("steer");
    await act(() => c.set({ session: { ...c.state.session, running: true } }));
    expect(one<HTMLTextAreaElement>("#ag-input").placeholder).toBe("Steer the agent");
    vi.spyOn(c, "followUpDefault").mockReturnValue("queue");
    await act(() => c.set({ newChatKey: c.state.newChatKey }));
    expect(one<HTMLTextAreaElement>("#ag-input").placeholder).toBe("Ask a follow-up (queued)");
    // Nothing chosen: the same plain words as in the full view.
    vi.spyOn(c, "followUpDefault").mockReturnValue("ask");
    await act(() => c.set({ newChatKey: c.state.newChatKey }));
    expect(one<HTMLTextAreaElement>("#ag-input").placeholder).toBe("Message while it works");
  });
});

const diff = (path: string) => ({ path, additions: 2, deletions: 1, unified: "@@ -1 +1 @@\n-a\n+b" });
const edits = [step("e1", "Edit plan", { diff: diff("notes/plan.md") }), step("e2", "Edit plan again", { diff: diff("notes/plan.md") }), step("e3", "Edit list", { diff: diff("notes/list.md") }), step("e4", "Edit ideas", { diff: diff("work/ideas.md") }), step("e5", "Write log", { diff: diff("work/log.txt") })];
const helper = step("sub", "Look things up", { subRunId: "r_sub", subRole: "explore" });
const cited = [{ url: "https://www.example.com/a", title: "A" }, { url: "https://example.com/b" }, { url: "https://docs.example.org/c" }];

describe("what a run left, as words", () => {
  it("names the files once each, the sites without www, and counts the rest", () => {
    expect(changedFiles({ steps: edits, files: [{ app: "notes", action: "notes.create.v1", path: "notes/new.md" }, { app: "notes", action: "notes.create.v1", path: "notes/plan.md" }] } as Pick<Run, "steps" | "files">)).toEqual(["notes/plan.md", "notes/list.md", "work/ideas.md", "work/log.txt", "notes/new.md"]);
    expect(sourceHosts([...cited, { url: "not a url" }])).toEqual(["example.com", "docs.example.org", "not a url"]);
    expect(someOf(["a", "b", "c", "d", "e"])).toBe("a, b, c and 2 more");
    expect(someOf(["a", "b"])).toBe("a, b");
  });

  it("says who helped in one line, and splits a reply around the step that handed work off", () => {
    expect(agentsUsedLine(1, "1 done")).toBe("1 helper · 1 done");
    expect(agentsUsedLine(3, "1 working · 2 done")).toBe("3 helpers · 1 working · 2 done");
    expect(agentsUsedLine(2, "")).toBe("2 helpers");
    // Other projects that answered are named instead, once all are done.
    const by = (role: string, state = "done") => ({ role, state }) as never;
    expect(askedProjectsLine([by("project:Budget"), by("project:Budget")])).toBe("Asked Budget");
    expect(askedProjectsLine([by("project:Budget"), by("project:Taxes")])).toBe("Asked Budget and Taxes");
    expect(askedProjectsLine([by("project:Budget"), by("explore")])).toBeUndefined();
    expect(askedProjectsLine([by("project:Budget", "failed")])).toBeUndefined();
    const segs: Run["segments"] = [{ type: "text", text: "Checking." }, { type: "step", stepId: "a" }, { type: "step", stepId: "sub" }, { type: "text", text: "Done." }];
    expect(replySplit({ segments: segs, steps: [step("a", "Read"), helper] })).toEqual({ before: "Checking.", after: "Done." });
    expect(replySplit({ segments: segs, steps: [step("a", "Read")] })).toEqual({ before: "Checking.\n\nDone.", after: "" });
  });

  it("reads the reply a run is writing as the text since its last step", () => {
    expect(liveReply({ segments: [{ type: "text", text: "Looking." }, { type: "step", stepId: "a" }, { type: "text", text: "Here it is" }] })).toBe("Here it is");
    expect(liveReply({ segments: [{ type: "text", text: "Looking." }, { type: "step", stepId: "a" }] })).toBe("");
    expect(liveReply({ segments: [{ type: "text", text: "Hello" }] })).toBe("Hello");
  });

  it("adds up how long a turn's runs took, and says nothing while none has ended", () => {
    const runs = { a: { startedAt: T0, endedAt: T0 + 125_000 }, b: { startedAt: T0, endedAt: T0 + 5000 }, c: { startedAt: T0 } };
    expect(turnElapsed({ runIds: ["a"] }, runs)).toBe("2m 05s");
    expect(turnElapsed({ runIds: ["a", "b", "c", "gone"] }, runs)).toBe("2m 10s");
    expect(turnElapsed({ runIds: ["c"] }, runs)).toBeUndefined();
  });

  it("counts a reader within 80px of the end as at the bottom", () => {
    expect(nearBottom({ scrollHeight: 1000, clientHeight: 300, scrollTop: 700 })).toBe(true);
    expect(nearBottom({ scrollHeight: 1000, clientHeight: 300, scrollTop: 621 })).toBe(true);
    expect(nearBottom({ scrollHeight: 1000, clientHeight: 300, scrollTop: 620 })).toBe(false);
  });
});

describe("what a run left, drawn", () => {
  it("a finished run shows a card for its files and its sources, and a quiet line for its sub-agents, each a button to the right place", async () => {
    const { c, views } = await setup();
    const segments: Run["segments"] = [{ type: "text", text: "Checking the recipes." }, { type: "step", stepId: "sub" }, { type: "text", text: "None has run yet." }];
    await seed(c, chat(), [run("r_sub", { conversationId: "conv_sub", parentRunId: "r1" }), run("r1", { steps: [...edits, helper], sources: cited, segments })]);
    await show(c);
    const group = one('.pn-results[role="group"]');
    const cards = all<HTMLButtonElement>("button.pn-card", group);
    expect(cards.map((b) => b.getAttribute("data-result"))).toEqual(["files", "sources"]);
    expect(cards.every((b) => b.type === "button")).toBe(true);
    const [files, sources] = cards.map((b) => must(b));
    // The sub-agents are not a card: one muted line, no box, in plain words with the hyphen kept whole.
    const agents = one<HTMLButtonElement>("button.pn-agents");
    expect(agents.closest(".pn-results")).toBeNull();
    expect(maybe(".num", agents)).toBeNull();
    expect(one(".pn-card-t", must(files)).textContent).toBe("4 files changed");
    expect(one(".pn-card-s", must(files)).textContent).toBe("plan.md, list.md, ideas.md and 1 more");
    // Three pages on two sites: the card counts what it lists.
    expect(one(".pn-card-t", must(sources)).textContent).toBe("2 sites cited");
    expect(one(".pn-card-s", must(sources)).textContent).toBe("example.com, docs.example.org");
    expect(one(".pn-card-s", must(sources)).textContent?.split(", ")).toHaveLength(2);
    expect(one(".pn-agents-t", agents).textContent).toBe("1 helper · 1 done");
    expect(maybe(".ag-face-stack", agents)).not.toBeNull();
    // Who helped is said once for an ended run, on that card: not on the activity line, and not on a strip over the composer.
    expect(one(".pn-act-line").textContent).toContain("Worked for 2m 05s · 6 steps");
    expect(maybe(".pn-act-line .ag-face-stack")).toBeNull();
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(maybe(".ag-strip")).toBeNull();
    expect(all(".ag-face-stack")).toHaveLength(1);
    // The cards sit under the activity line and above the reply; the sub-agents line comes after the words that led to
    // it ("Checking the recipes."), before the rest of the reply.
    const block = one(".pn-turn .pn-run");
    const order = [...block.children].map((el) => (el.classList.contains("msg-agent") ? `reply:${el.textContent}` : el.className.split(" ")[0]));
    expect(order).toEqual(["pn-act", "pn-results", "reply:Checking the recipes.", "pn-agents", "reply:None has run yet."]);
    await click(files);
    expect(views.at(-1)).toMatchObject({ view: "run", params: { runId: "r1" } });
    await click(sources);
    expect(views.at(-1)).toMatchObject({ view: "run", params: { runId: "r1" } });
    // The sub-agents line opens the full view of the chat on its Agents tab, at this run's list.
    await click(agents);
    expect(views.at(-1)).toEqual({ view: "main", slot: "full-page", params: { conversationId: "conv_1", agents: "1", agentRun: "r1" } });
    // Opened, the steps keep one order with the folded view (panel-4/5): the words first, then the sub-agents line they
    // led to. The opened list leaves the sub-agent's step out (it is that line), so it never jumps above the words.
    await click(one("button.pn-act-line"));
    const opened = [...block.children].map((el) => (el.classList.contains("msg-agent") ? `reply:${el.textContent}` : el.className.split(" ")[0]));
    expect(opened).toEqual(["pn-act", "pn-results", "reply:Checking the recipes.", "pn-agents", "reply:None has run yet."]);
    const listed = all(".pn-act-steps .step");
    expect(listed).toHaveLength(5);
    expect(maybe('.pn-act-steps [data-step-id="sub"]')).toBeNull();
    await click(one("button.pn-act-line"));
    expect(maybe(".pn-agents")).not.toBeNull();
  });

  it.each([
    { outcome: "denied", edit: { status: "denied" } },
    { outcome: "failed", edit: { status: "error" } },
    { outcome: "simulated", edit: { simulated: true } },
    { outcome: "blocked", edit: { status: "error", blocked: true } },
    { outcome: "unsettled", edit: { unsettled: true } },
  ] satisfies { outcome: string; edit: Partial<Step> }[])("excludes a $outcome diff from the changed-files result", async ({ outcome, edit }) => {
    const { c, views } = await setup();
    const preview = "drafts/outline.md";
    await seed(c, chat(), [run("r1", {
      steps: [
        step("preview", "Edit outline", { action: "editor.write.v1", diff: diff(preview), ...edit }),
        step("confirmed", "Update notes", { action: "notes.update.v1", diff: diff("notes/confirmed") }),
      ],
      files: [
        ...(outcome === "unsettled" ? [{ app: "editor", action: "editor.write.v1", path: preview, existed: true, at: T0 + 1000 }] : []),
        { app: "editor", action: "editor.write.v1", path: "drafts/saved.md", existed: true, at: T0 + 2000 },
      ],
    })]);
    await show(c);

    const card = one('button.pn-card[data-result="files"]');
    expect(one(".pn-card-t", card).textContent).toBe("2 files changed");
    expect(one(".pn-card-s", card).textContent).toBe("confirmed, saved.md");
    expect(card.getAttribute("title")).toBe("notes/confirmed\ndrafts/saved.md");
    await click(card);
    expect(views).toEqual([{ view: "run", params: { runId: "r1" }, slot: "pane" }]);
  });

  it.each([true, undefined])("does not report applied edits from a dry run (step simulated: %s)", async (simulated) => {
    const { c } = await setup();
    await seed(c, chat(), [run("r1", {
      dryRun: true,
      steps: [step("preview", "Preview an outline edit", {
        action: "editor.write.v1", simulated, diff: diff("drafts/outline.md"),
      })],
      sources: cited.slice(0, 1),
    })]);
    await show(c);
    expect(all(".pn-card").map((b) => b.getAttribute("data-result"))).toEqual(["sources"]);
  });

  it("the strip above the composer opens the full view on the Agents list of the run, and a chip on that sub-agent", async () => {
    const { c, views } = await setup();
    const going = step("st_help", "Look into the logs", { status: "running", endedAt: undefined, virtual: "delegate", subRunId: "r_sub" });
    await seed(c, chat({ lastStatus: "running" }), [
      run("r_sub", { conversationId: "conv_sub", parentRunId: "r1", parentStepId: "st_help", status: "running", endedAt: undefined, startedAt: Date.now() - 4000 }),
      // The run is driven (its owner just reported), so what it started is still going.
      run("r1", { status: "running", endedAt: undefined, startedAt: Date.now() - 5000, segments: [], steps: [going], resume: { heartbeatAt: Date.now() } as Run["resume"] }),
    ]);
    await show(c);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    // While the run is going the strip is the one place its sub-agents show: no result card, no faces on the activity line.
    // The going piece's chip carries its face; the strip's button keeps the count and no stack that repeats it.
    expect(one(".ag-strip .ag-strip-chip .ag-face")).not.toBeNull();
    expect(maybe(".ag-strip .ag-face-stack")).toBeNull();
    expect(maybe(".pn-agents")).toBeNull();
    expect(maybe(".pn-results")).toBeNull();
    expect(maybe(".pn-act-line .ag-face-stack")).toBeNull();
    expect(stripRun(c.state, c.state.runs.r1)?.id).toBe("r1");
    await click(one(".ag-strip-open"));
    expect(views.at(-1)).toEqual({ view: "main", slot: "full-page", params: { conversationId: "conv_1", agents: "1", agentRun: "r1" } });
    await click(one(".ag-strip-chip"));
    expect(views.at(-1)).toEqual({ view: "main", slot: "full-page", params: { conversationId: "conv_1", agents: "1", agentRun: "r1", agentId: "st_help" } });
    // The panel has no inspector of its own: nothing opened here.
    expect(c.state.inspectorOpen).toBe(false);
  });

  it("a plain reply has no cards, and neither has a run still going", async () => {
    const { c } = await setup();
    await seed(c, chat(), [run("r1")]);
    await show(c);
    expect(one(".pn-reply").textContent).toContain("Reply of r1.");
    expect(maybe(".pn-results")).toBeNull();
    expect(all(".pn-card")).toHaveLength(0);
    await act(() => c.set({ runs: { ...c.state.runs, r1: run("r1", { status: "running", endedAt: undefined, steps: edits, sources: cited }) } }));
    expect(maybe(".pn-results")).toBeNull();
    // Only the card with something to show is drawn.
    await act(() => c.set({ runs: { ...c.state.runs, r1: run("r1", { sources: cited.slice(0, 1) }) } }));
    expect(all(".pn-card").map((b) => b.textContent)).toEqual(["1 site citedexample.com. See the steps"]);
  });

  it("an expanded earlier turn shows its cards, and its row says how long it took and who helped", async () => {
    const { c } = await setup();
    const items = [user("m1", "First question", Date.now() - 3 * 3600_000), runItem("i1", "r1"), user("m2", "Second question", Date.now()), runItem("i2", "r2")];
    await seed(c, chat({ items, lastRunId: "r2" }), [run("r_sub", { conversationId: "conv_sub", parentRunId: "r1" }), run("r1", { prompt: "First question", steps: [must(edits[0]), helper] }), run("r2", { prompt: "Second question" })]);
    await show(c);
    const row = one<HTMLButtonElement>("button.pn-past-row");
    expect(one(".pn-past-dur", row).textContent).toBe("Took 2m 05s");
    expect(one("time", row).textContent).toBe("3 h ago");
    expect(maybe(".ag-face-stack", row)).not.toBeNull();
    expect(row.textContent).toContain("Used 1 helper");
    expect(maybe(".pn-results")).toBeNull();
    await click(row);
    expect(all(".pn-past-body .pn-card").map((b) => b.getAttribute("data-result"))).toEqual(["files"]);
    expect(one(".pn-past-body .pn-agents-t").textContent).toBe("1 helper · 1 done");
  });

  it("a run that is writing shows the reply as it comes under the activity line, with the caret", async () => {
    const { c } = await setup();
    const going = (segments: Run["segments"]) => run("r1", { status: "running", endedAt: undefined, startedAt: Date.now() - 5000, steps: [step("a", "Read the page")], segments });
    await seed(c, chat({ lastStatus: "running" }), [going([{ type: "text", text: "Let me look." }, { type: "step", stepId: "a" }])]);
    await show(c);
    // Between steps there is nothing being written: the activity line alone speaks.
    expect(maybe(".pn-reply")).toBeNull();
    await act(() => c.set({ runs: { ...c.state.runs, r1: going([{ type: "text", text: "Let me look." }, { type: "step", stepId: "a" }, { type: "text", text: "Here is what I found" }]) } }));
    const reply = one(".pn-reply");
    expect(reply.hasAttribute("data-live")).toBe(true);
    // The text flows in a few characters a frame.
    for (let i = 0; i < 60 && !reply.textContent?.includes("Here is what I found"); i++) await act(() => new Promise<void>((done) => requestAnimationFrame(() => done())));
    expect(reply.textContent).toContain("Here is what I found");
    expect(reply.textContent).not.toContain("Let me look.");
    expect(reply.previousElementSibling?.classList.contains("pn-act")).toBe(true);
    // Once it ends the whole reply stands, without the live mark.
    await act(() => c.set({ runs: { ...c.state.runs, r1: run("r1", { steps: [step("a", "Read the page")], segments: [{ type: "text", text: "Let me look." }, { type: "step", stepId: "a" }, { type: "text", text: "Here is what I found." }] }) } }));
    expect(one(".pn-reply").hasAttribute("data-live")).toBe(false);
    expect(one(".pn-reply").textContent).toContain("Let me look.");
  });
});

describe("the thread follows the latest", () => {
  /** Gives the scroller a size, as a laid-out one has. */
  function sized(height: number, view: number) {
    const el = one(".ag-scroll");
    let h = height;
    Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => h });
    Object.defineProperty(el, "clientHeight", { configurable: true, get: () => view });
    return { el, grow: (by: number) => { h += by; } };
  }
  const scrollTo = async (el: HTMLElement, top: number) => { await act(() => { el.scrollTop = top; el.dispatchEvent(new Event("scroll")); }); };
  const jumpButton = () => all<HTMLButtonElement>("button").find((b) => b.textContent === "Jump to latest");
  const another = (c: Controller) => act(() => c.set({ runs: { ...c.state.runs, [`x${Object.keys(c.state.runs).length}`]: run("x") } }));

  it("a reader at the bottom is carried along; one who scrolled up keeps their place and can jump back", async () => {
    const { c } = await setup();
    await seed(c, chat(), [run("r1")]);
    await show(c);
    const { el, grow } = sized(1000, 300);
    expect(jumpButton()).toBeUndefined();
    await scrollTo(el, 690);
    expect(jumpButton()).toBeUndefined();
    grow(200);
    await another(c);
    expect(el.scrollTop).toBe(1200);
    // Scrolled up: new content leaves them where they are, and the button is offered.
    await scrollTo(el, 100);
    const button = must(jumpButton(), "Jump to latest button");
    expect(button.type).toBe("button");
    expect(button.closest(".pn-jump")?.nextElementSibling).not.toBeNull();
    expect(button.classList.contains("pn-jump-btn")).toBe(true);
    grow(200);
    await another(c);
    expect(el.scrollTop).toBe(100);
    await click(button);
    expect(el.scrollTop).toBe(1400);
    expect(jumpButton()).toBeUndefined();
  });

  it("opening another chat goes to the bottom once", async () => {
    const { c } = await setup();
    await seed(c, chat(), [run("r1")]);
    await show(c);
    const { el } = sized(1000, 300);
    await scrollTo(el, 100);
    expect(jumpButton()).toBeDefined();
    await seed(c, chat({ id: "conv_2", title: "Other", items: [user("m9", "Another"), runItem("i9", "r9")], lastRunId: "r9" }), [run("r9", { conversationId: "conv_2", prompt: "Another" })]);
    expect(el.scrollTop).toBe(1000);
    expect(jumpButton()).toBeUndefined();
  });
});

describe("faces where rows had none", () => {
  const bot = { id: "bot_1", title: "Scout", role: "Research", mode: "ask" as const, enabled: true, paused: false, circuitState: "closed" as const, consecutiveFailures: 0, deadLetterCount: 0, triggerCount: 1, updatedAt: 1 };

  it("a fleet row's face is the bot's own look, in the state its record says", async () => {
    await act(() => render(<FleetFace s={{ botPictures: {} }} b={{ ...bot, look: { seed: "scout-seed", hue: 200, glyph: "S" } }} />, root));
    const face = one(".mini-bot");
    expect(face.style.getPropertyValue("--bot-h")).toBe("200");
    expect(face.getAttribute("data-state")).toBe("idle");
    expect(face.getAttribute("aria-hidden")).toBe("true");
    expect(one(".mini-bot-glyph", face).textContent).toBe("S");
    await act(() => render(<FleetFace s={{ botPictures: {} }} b={{ ...bot, circuitState: "open" as const }} />, root));
    expect(one(".mini-bot").getAttribute("data-state")).toBe("trouble");
  });

  it("a night crew colleague keeps one face, and it works while a card of theirs does", async () => {
    await act(() => render(<><CrewFace id="wren" state="working" /><CrewFace id="wren" state="idle" /><CrewFace id="tally" state="idle" /></>, root));
    const faces = all(".mini-bot");
    expect(faces.map((f) => f.getAttribute("data-state"))).toEqual(["working", "idle", "idle"]);
    expect(must(faces[0]).style.getPropertyValue("--bot-h")).toBe(must(faces[1]).style.getPropertyValue("--bot-h"));
  });
});

const panelCss = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../src/ui/panel.css"), "utf8");
describe("every leading mark of the panel shares one column", () => {
  const css = panelCss;
  const rule = (sel: string) => css.split("\n").find((l) => l.startsWith(`${sel} {`)) ?? "";
  it("centres the waiting dot and the handoff dot in the marks' column, with the same gap before their words", () => {
    // The waiting line's dot sits in the 16px icon box (.sicon), as every other mark does: no narrower box of its own.
    expect(rule(".ag-panel .pn-act[data-waiting] .pn-act-line > .sicon")).toBe("");
    expect(rule(".ag-panel .pn-dot")).toContain("width: var(--sp-15);");
    // The handoff's dot is centred in the same --sp-4 column.
    expect(rule(".ag-panel .pn-handoff-title .pn-dot")).toContain("margin-inline: calc((var(--sp-4) - var(--sp-15)) / 2);");
    // The same gap after each mark: one edge for "Waiting for you", "The agent needs you" and the sentence under it.
    expect(rule(".ag-panel .pn-act-line")).toContain("gap: var(--sp-15);");
    expect(rule(".ag-panel .pn-handoff-title")).toContain("gap: var(--sp-15);");
    expect(rule(".ag-panel .pn-handoff-s")).toContain("padding-inline-start: calc(var(--sp-4) + var(--sp-15));");
  });

  it("puts an earlier turn's mark and the allowed line's shield in that column: their rows stand out by their padding", () => {
    const rows = rule(".ag-panel :is(.pn-past-row, .pn-allowed-line)");
    expect(rows).toContain("margin-inline: calc(var(--sp-15) * -1);");
    expect(rows).toContain("width: calc(100% + 2 * var(--sp-15));");
    expect(rows).toContain("gap: var(--sp-15);");
    // The 12px shield is padded to the column's 16px.
    expect(rule(".ag-panel .pn-allowed-line > svg:first-child")).toContain("margin-inline: var(--sp-05);");
    expect(rule(".ag-panel .pn-allowed-body")).toContain("calc(var(--sp-4) + var(--sp-15))");
  });
});
