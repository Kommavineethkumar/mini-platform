// @vitest-environment happy-dom
// Consolidated Agent Stain UI suite (ask, bar, bar cut, queue, thread, progress) using stainCardHarness.
import type { Queued } from "../src/core/loop";
import type { WorldAt, WorldStep } from "../src/core/replay-world";
import { titleFrom } from "../src/core/store";
import { childProgressLine } from "../src/core/subagents";
import type { AskQuestionPart, Conversation, FanoutChild, Run, Step } from "../src/core/types";
import { parseAsk } from "../src/core/virtual";
import { AskCard, formatAnswers } from "../src/ui/AskCard";
import { AgentBarDryRun, type BarLike } from "../src/ui/BarDryRun";
import { Queue } from "../src/ui/Composer";
import { ReplayWorld } from "../src/ui/ReplayWorld";
import { AgentsPanel } from "../src/ui/agents/AgentsPanel";
import { agentDryContext, agentDryRun, type AgentDryContext, type AgentDryState, type DryAsk, type KnownRun } from "../src/ui/barPreview";
import { answeredLine } from "../src/ui/childRequests";
import { useCtl } from "../src/ui/common";
import { Controller } from "../src/ui/controller";
import { NumbersMasked, PROGRESS_CHARS, agentMasked, answerMasked, childMasked, progressCut, progressMasked, progressWhole, queuedShown, shownMasked, stepTitleMasked, worldTitleMasked } from "../src/ui/numbersShown";
import { answeredBy, liveLine } from "../src/ui/panel/Thread";
import { StepRow, StepsBlock, SubagentCard, namedMasked } from "../src/ui/parts";
import { nowLine } from "../src/ui/shadesModel";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useStainCardEnv, must, makeStainStub, everythingIn as everything } from "./stainCardHarness";

const env = useStainCardEnv();
describe("Stain · ask", () => {
  const DIGITS = ["4242 4242", "4242.4242", "4111", "021000021", "02100002", "4242 42"];
  const noneShown = (text: string, what: string) => {
    for (const d of DIGITS) expect(text, `${what}: ${d}`).not.toContain(d);
  };

  /** The title the engine gives the question (core/loop.ts, the ask tool's call of `askPerson`). */
  const askedTitle = (prompt: string) => `Asked you: ${prompt.length > 80 ? `${prompt.slice(0, 79)}…` : prompt}`;
  /** The summary the engine keeps once it is answered (core/loop.ts `askPerson`). */
  const kept = (said: string) => (said.length > 90 ? `${said.slice(0, 89)}…` : said);

  const PROMPT = "Pay the ferry with the company card 4242 4242 4242 4242 or yours?";
  const LONG = "The booking page for the ferry asks for a card: shall I use the card 4242 4242 4242 4242 from the page?";
  const choices = [
    { id: "co", label: "Company card 4242.4242.4242.4242" },
    { id: "mine", label: "My card 4111 1111 1111 1111" },
  ];
  const ask = (o: Partial<NonNullable<Step["ask"]>> = {}): NonNullable<Step["ask"]> => ({ prompt: PROMPT, choices, ...o });
  const question = (o: Partial<Step> = {}): Step => ({
    id: "q1", kind: "tool", action: "agent.ask_user.v1", virtual: "ask", title: askedTitle(PROMPT), status: "waiting", request: "req_1",
    requestExpiresAt: Date.now() + 9 * 60_000, ask: ask(), startedAt: 1, ...o,
  });

  describe("answerMasked", () => {
    it("masks a picked choice's label and leaves what the person wrote as written", () => {
      expect(answerMasked("Company card 4242.4242.4242.4242", ask())).toBe("Company card •••• 4242");
      expect(answerMasked("Use 4242 4242 4242 4242 please", ask())).toBe("Use 4242 4242 4242 4242 please");
      expect(answerMasked("Work", ask())).toBe("Work");
      expect(answerMasked("My card 4111 1111 1111 1111", undefined)).toBe("My card 4111 1111 1111 1111");
    });

    it("masks the questions and labels a reply to several questions quotes, not the words typed with them", () => {
      const parts: AskQuestionPart[] = [
        { id: "card", prompt: "Pay with card 4242 4242 4242 4242?", choices: [{ id: "y", label: "Yes, card 4111 1111 1111 1111" }, { id: "n", label: "No" }] },
        { id: "note", prompt: "Anything for the crew at routing 021000021?", allowText: true },
      ];
      const reply = formatAnswers(parts, { card: ["y"] }, { card: "my ref 4242 4242 4242 4242", note: "Wire 021000021" });
      expect(reply).toContain("Pay with card 4242 4242 4242 4242?");
      const shown = answerMasked(reply, { prompt: "Two things", allowText: true, questions: parts });
      expect(shown).toBe("1. Pay with card •••• 4242?: Yes, card •••• 1111 — my ref 4242 4242 4242 4242 2. Anything for the crew at routing •••••• 021?: Wire 021000021");
    });

    it("reads a question formatAnswers cut at 160 characters against the whole question", () => {
      const prompt = "Please book the ferry for both of us on the Saturday morning boat, and then the bus to the harbour and the taxi home, paying for all with company card 4242 4242 4242 4242 today";
      const parts: AskQuestionPart[] = Array.from({ length: 4 }, (_, i) => ({ id: `q${i}`, prompt, allowText: true }));
      const reply = formatAnswers(parts, {}, Object.fromEntries(parts.map((q) => [q.id, "x".repeat(300)])));
      expect(reply).toContain(`${prompt.slice(0, 159)}…`);
      expect(reply).toContain("company card 4242 424…");
      noneShown(answerMasked(reply, { prompt: "Four", allowText: true, questions: parts }), "a cut question");
    });

    it("hides the digits left of a number the engine's ninety-character cut ran through", () => {
      const label = "Use the company card that the booking page for Saturday's early ferry shows, card 4242 4242 4242 4242, for both";
      const said = kept(label);
      expect(said).toMatch(/card 4242 42…$/);
      expect(answerMasked(said, { prompt: "Which card?", choices: [{ id: "a", label }] })).toBe("Use the company card that the booking page for Saturday's early ferry shows, card •••• ••…");
    });

    it("leaves dates, order numbers and a reply with no number of the agent's as written", () => {
      const a = { prompt: "Order 2026-12-10-4471 on Saturday the 10th?", choices: [{ id: "y", label: "Yes, order 2026-12-10-4471" }] };
      expect(answerMasked("Yes, order 2026-12-10-4471", a)).toBe("Yes, order 2026-12-10-4471");
    });
  });

  describe("the question's title", () => {
    it("hides the digits left of a number the engine's eighty-character cut ran through", () => {
      const st = question({ title: askedTitle(LONG), ask: ask({ prompt: LONG }) });
      expect(st.title).toMatch(/card 4242 4242 …$/);
      expect(stepTitleMasked(st)).toBe("Asked you: The booking page for the ferry asks for a card: shall I use the card •••• ••••…");
      expect(namedMasked(st).title).toBe(stepTitleMasked(st));
      expect(st.title).toBe(askedTitle(LONG));
    });

    it("masks a number left whole, and leaves a question with none as written", () => {
      expect(stepTitleMasked(question())).toBe("Asked you: Pay the ferry with the company card •••• 4242 or yours?");
      const plain = question({ title: askedTitle("Which folder should I use?"), ask: { prompt: "Which folder should I use?" } });
      expect(stepTitleMasked(plain)).toBe("Asked you: Which folder should I use?");
    });
  });

  describe("the quiet line once it is answered", () => {
    it("masks the agent's words and keeps the person's own", () => {
      expect(answeredLine(question({ status: "ok", summary: kept("Company card 4242.4242.4242.4242") }))).toBe("You answered: Company card •••• 4242");
      expect(answeredLine(question({ status: "ok", summary: "Take 4242 4242 4242 4242" }))).toBe("You answered: Take 4242 4242 4242 4242");
      expect(answeredLine(question({ status: "denied", error: "You cancelled the question." }))).toBe("You cancelled: Pay the ferry with the company card •••• 4242 or yours?");
      const call = { id: "r1", kind: "tool" as const, action: "pay.v1", title: "Pay card 4242 4242 4242 4242 · Shop", status: "ok" as const, request: "req_2", startedAt: 1 };
      expect(answeredLine(call)).toBe("Approved: Pay card •••• 4242");
      expect(answeredLine({ ...call, status: "denied", error: "The person denied it." })).toBe("Request declined: Pay card •••• 4242");
    });

    it("reaches the thread's lines, the step unchanged", () => {
      const st = question({ status: "ok", summary: "My card 4111 1111 1111 1111" });
      const before = structuredClone(st);
      const lines = answeredBy({ steps: [st] }, {});
      expect(lines.get("q1")).toEqual(["You answered: My card •••• 1111"]);
      expect(st).toEqual(before);
    });

    it("masks the Shades line over the box while the question waits", () => {
      const line = nowLine({ id: "r", status: "waiting", steps: [question()], segments: [], startedAt: 1 } as never);
      expect(line?.text).toBe("Asks you: Pay the ferry with the company card •••• 4242 or yours?");
    });
  });

  describe("the question card", () => {
    let root: HTMLElement;
    let shell: { postMessage: ReturnType<typeof vi.fn> };
    let c: Controller;
    const sent = () => shell.postMessage.mock.calls.map((x) => x[0]);

    beforeEach(() => {
      // A view of its own for each test: a view keeps the answer begun to a question (ui/keptWords.ts).
      c = { state: { conv: { id: "conv_1" } }, mini: { context: { workspace: "w" }, on: () => () => {} } } as unknown as Controller;
      root = document.createElement("div");
      document.body.append(root);
      shell = { postMessage: vi.fn() };
      Object.defineProperty(window, "parent", { value: shell, configurable: true });
    });
    afterEach(async () => {
      await act(() => render(null, root));
      root.remove();
      Object.defineProperty(window, "parent", { value: window, configurable: true });
    });

    it("shows the question and its choices masked and sends the choice by its id", async () => {
      const st = question({ ask: ask({ allowText: true }) });
      const before = structuredClone(st);
      await act(() => render(<AskCard step={st} c={c} />, root));
      const all = everything(root);
      noneShown(all, "the card");
      expect(must(root.querySelector(".ask-card .q")).textContent).toBe("Pay the ferry with the company card •••• 4242 or yours?");
      expect(must(root.querySelector(".ask-card")).getAttribute("aria-label")).toBe("The agent asks: Pay the ferry with the company card •••• 4242 or yours?");
      const chips = [...root.querySelectorAll<HTMLButtonElement>(".ask-choice")];
      expect(chips.map((b) => b.textContent)).toEqual(["Company card •••• 4242", "My card •••• 1111"]);
      await act(() => { must(chips[1]).click(); });
      expect(sent()[0]).toMatchObject({ type: "question.answer", requestId: "req_1", decision: "answer", choiceId: "mine" });
      expect(st).toEqual(before);
    });

    it("shows several questions masked and sends them quoted as written", async () => {
      const parts: AskQuestionPart[] = [
        { id: "card", prompt: "Pay with card 4242 4242 4242 4242?", choices: [{ id: "y", label: "Yes, card 4111 1111 1111 1111", description: "The card at routing 021000021" }, { id: "n", label: "No" }] },
        { id: "note", prompt: "Anything for routing 021000021?", allowText: true },
      ];
      const st = question({ ask: { prompt: "Two things about card 4242 4242 4242 4242", allowText: true, questions: parts } });
      await act(() => render(<AskCard step={st} c={c} />, root));
      noneShown(everything(root), "the card with several questions");
      expect(must(root.querySelector('input[aria-label^="Your answer"]')).getAttribute("aria-label")).toBe("Your answer: Anything for routing •••••• 021?");
      expect(root.textContent).toContain("The card at routing •••••• 021");
      await act(() => { must(root.querySelector<HTMLButtonElement>('.ask-option[role="radio"]')).click(); });
      const input = must(root.querySelector<HTMLInputElement>('input[aria-label^="Your answer"]'));
      await act(() => { input.value = "nothing"; input.dispatchEvent(new Event("input", { bubbles: true })); });
      await act(() => { must(root.querySelector<HTMLFormElement>("form.ask-parts")).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
      expect(sent()[0]).toMatchObject({ decision: "answer", text: "1. Pay with card 4242 4242 4242 4242?: Yes, card 4111 1111 1111 1111\n2. Anything for routing 021000021?: nothing" });
    });

    it("keeps every answer and selection editable when a multi-question reply cannot fit", async () => {
      const choices = [
        "Keep test owners visible while triaging the release board",
        "List the dependency team and ask for a named point of contact",
        "Keep a manual go/no-go checkpoint after the preview handoff",
        "Review the tablet layout with the accessibility reviewer",
        "Preserve old links as references while checking the new flow",
        "Leave optional styling for a separate pass with the designer",
      ];
      const prompts = [
        "Review discovery evidence and nominate a volunteer",
        "Prepare handoff with design owners and project-review checkpoints",
        "Review the release rehearsal notes before sharing them with triage",
        "Confirm the final requests for the next planning cycle",
      ];
      const parsed = parseAsk({ question: "Review the launch checkpoints together",
        questions: prompts.map(prompt => ({ prompt, choices, multiSelect: true, allowText: true })) });
      if ("error" in parsed) throw Error(parsed.error);
      const step = question({ ask: parsed.q });
      await act(() => render(<AskCard step={step} c={c} />, root));
      const form = must(root.querySelector("form.ask-parts"));
      const groups = [...form.querySelectorAll(".ask-part")];
      const options = (group: Element) => [...group.querySelectorAll<HTMLButtonElement>('[role="checkbox"]')];
      const inputs = [...form.querySelectorAll("input")];
      const short = ["First note", "Second note", "Third note", "Keep the exact fourth review note"];
      const draft = short.map(t => "Keep the original review summary editable at the next checkpoint. ".repeat(4) + t);
      const edit = (i: number, text: string) => {
        const input = must(inputs[i]);
        input.value = text;
        input.dispatchEvent(new Event("input", { bubbles: true }));
      };
      const submit = () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));

      expect(groups).toHaveLength(4);
      await act(() => {
        for (const group of groups) for (const option of options(group).slice(0, 5)) option.click();
        draft.forEach((value, i) => { edit(i, value); });
      });
      await act(() => { submit(); });
      expect(sent()).toEqual([]);
      expect(root.querySelector('[role="alert"]')?.textContent).toContain("This reply was not sent.");
      expect(inputs.map(input => input.value)).toEqual(draft);
      expect(form.querySelectorAll('[role="checkbox"][aria-checked="true"]')).toHaveLength(20);

      await act(() => {
        for (const group of groups) for (const option of options(group).slice(1, 5)) option.click();
        short.forEach((value, i) => { edit(i, value); });
        submit();
        submit();
      });
      expect(sent()).toHaveLength(1);
      expect(sent()[0]).toMatchObject({ type: "question.answer", requestId: "req_1", decision: "answer",
        text: prompts.map((prompt, i) => `${i + 1}. ${prompt}: ${choices[0]} — ${short[i]}`).join("\n"),
      });
    });

    it("uses the Shell UTF-16 limit and sends one complete reply at exactly 2,000 units", async () => {
      const prompts = ["Review checkpoint 1", "Review checkpoint 2", "Review checkpoint 3", "Review checkpoint 4"];
      const choices = [
        "Keep test owners visible while triaging the release board",
        "List the dependency team and ask for a named point of contact",
        "Keep a manual go/no-go checkpoint after the preview handoff",
      ];
      const parsed = parseAsk({ question: "Review the launch checkpoints together",
        questions: prompts.map(prompt => ({ prompt, choices, multiSelect: true, allowText: true })) });
      if ("error" in parsed) throw Error(parsed.error);
      await act(() => render(<AskCard step={question({ ask: parsed.q })} c={c} />, root));

      const form = must(root.querySelector("form.ask-parts"));
      const inputs = [...form.querySelectorAll("input")];
      const select = (i: number, text: string) => {
        const input = must(inputs[i]);
        input.value = text;
        input.dispatchEvent(new Event("input", { bubbles: true }));
      };
      const submit = () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      const earlier = ["a".repeat(290), "b".repeat(290), "c".repeat(290)];
      const reply = (last: string) => [...earlier, last].map((text, i) => `${i + 1}. ${prompts[i]}: ${choices.join(", ")} — ${text}`).join("\n");
      const suffix = "Finish 🚀 here";
      const exact = "x".repeat(2_000 - reply(suffix).length) + suffix;
      const over = "Z" + exact;
      expect(reply(over)).toHaveLength(2_001);
      expect(Array.from(reply(over))).toHaveLength(2_000);

      await act(() => {
        for (const option of form.querySelectorAll<HTMLButtonElement>('[role="checkbox"]')) option.click();
        [...earlier, over].forEach((text, i) => { select(i, text); });
        submit();
      });
      expect(sent()).toEqual([]);
      expect(inputs.map(input => input.value)).toEqual([...earlier, over]);
      expect(root.querySelector('[role="alert"]')?.textContent).toContain("This reply was not sent.");

      await act(() => { select(3, exact); submit(); submit(); });
      expect(sent()).toHaveLength(1);
      expect(sent()[0]).toMatchObject({ requestId: "req_1", decision: "answer", text: reply(exact) });
      expect(sent()[0].text).toHaveLength(2_000);
    });

    it("names a choice it could not confirm masked", async () => {
      vi.useFakeTimers();
      try {
        await act(() => render(<AskCard step={question()} c={c} />, root));
        await act(() => { must(root.querySelector<HTMLButtonElement>(".ask-choice")).click(); });
        await act(async () => { await vi.advanceTimersByTimeAsync(16_000); });
        const alert = must(root.querySelector(".ask-error"));
        expect(alert.textContent).toContain("Choice: Company card •••• 4242");
        noneShown(everything(root), "the unconfirmed card");
      } finally {
        vi.useRealTimers();
      }
    });
  });
});

describe("Stain · bar", () => {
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
      expect(stop.run.detail[0]).toBe("With no run named, the Agent takes the newest run going: the helper working on “Pay card •••• 4242 for the ferry”.");
      noneShown(allOf(stop), "stop");
      const pause = ask("run.pause", {}, c);
      expect(pause.run.detail[0]).toBe("With no run named, the Agent takes the newest run going: the helper working on “Pay card •••• 4242 for the ferry”, not the run itself.");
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
            { kind: "tool", status: "running", virtual: "delegate", subRunId: "sub-1", title: "Helper · Pay card 4242-4242-4242-4242", startedAt: 2 },
            { kind: "tool", status: "running", title: "Parallel sub-agents · 2 tasks", startedAt: 3, children: [{ task: "Fill card 4111 1111 1111 1111", status: "running" }, { task: "Wire to routing 021000021", status: "waiting" }] },
          ],
        },
      },
    });

    it("keeps the context and the state as written and masks what is drawn", () => {
      const s = state();
      const before = structuredClone(s);
      const c = agentDryContext(s);
      expect(c.runs[0]?.subsGoing).toEqual(["Fill card 4111 1111 1111 1111", "Wire to routing 021000021", "Helper · Pay card 4242-4242-4242-4242"]);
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
      expect(shown).toContain("the helper working on “Fill card •••• 1111”");
      noneShown(shown, "strip");
      expect(label).toBe("Would stop the newest run going, a helper's task");
      expect(s.runs["run-a"]?.steps[1]?.children?.[0]?.task).toBe("Fill card 4111 1111 1111 1111");
    });
  });
});

describe("Stain · bar cut", () => {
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
      expect(r.run.detail[0]).toBe("With no run named, the Agent takes the newest run going: the helper working on “Explore · Book the two of us on the Sunday ferry by card ••…”.");
      expect(r.run.detail.join("\n")).not.toMatch(/card \p{Nd}/u);
      expect(dry(s, "run.pause").run.detail[0]).toContain("card ••…”, not the run itself.");
      // A step whose input keeps no task is quoted masked as before.
      const bare = state({ "run-a": { ...parent([{ id: "sub-4", task: SPACED_TASK, title: SPACED_TITLE }]), steps: [{ kind: "tool", status: "running", virtual: "delegate", subRunId: "sub-4", title: "Helper · Pay card 4242 4242 4242 4242", startedAt: 2 }] } });
      expect(dry(bare, "run.cancel").run.detail[0]).toContain("“Helper · Pay card •••• 4242”");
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
});

describe("Stain · queue", () => {
  const CARD = "Pay the ferry with card 4242 4242 4242 4242 today";
  const ROUTING = "Wire the deposit to routing 021000021 for payroll";
  const DIGITS = /4242 4242|021000021/;

  function fake(o: { bot: boolean; queue: Queued[]; running?: boolean; cancel?: { text: string } }) {
    const queue = o.queue.map((q) => ({ ...q }));
    const c = {
      stop: vi.fn(), updateQueuedMessage: vi.fn(), moveQueuedMessage: vi.fn(), removeQueuedMessage: vi.fn(), removeQueued: vi.fn(async () => "cancelled"),
      interruptAndSend: vi.fn(), session: { resume: vi.fn() },
      get state() { return s; },
    };
    const s = {
      conv: { id: "c1", ...(o.bot ? { bot: { id: "b1" } } : {}) },
      session: { running: o.running ?? true, waiting: false, pauseRequested: false, queue },
      slots: { running: 1, limit: 2 }, runs: {},
      ...(o.cancel ? { queueCancel: { convId: "c1", id: "q9", text: o.cancel.text, state: "cancelled" } } : {}),
    };
    return { c, s, queue };
  }

  const mount = (f: ReturnType<typeof fake>) => act(() => { render(<Queue c={f.c as never} s={f.s as never} />, env.root); });
  /** Every word a person can meet in the tray: its text, titles and accessible names. */
  const shownWords = (): string => [env.root.textContent ?? "", ...[...env.root.querySelectorAll("[title],[aria-label]")].flatMap((el) => [el.getAttribute("title") ?? "", el.getAttribute("aria-label") ?? ""])].join("\n");

  describe("queuedShown", () => {
    it("masks a bot's message and keeps the person's own as written", () => {
      expect(queuedShown(CARD, false)).toBe("Pay the ferry with card •••• 4242 today");
      expect(queuedShown(ROUTING, false)).toBe("Wire the deposit to routing •••••• 021 for payroll");
      expect(queuedShown(CARD, false)).toBe(shownMasked(CARD));
      expect(queuedShown(CARD, true)).toBe(CARD);
      expect(queuedShown("Order 2026-12-10, version 1.2.3.4", false)).toBe("Order 2026-12-10, version 1.2.3.4");
    });
  });

  describe("the queued row", () => {
    it("in a bot's chat, masks the message in its text, title and the Cancel button's name", async () => {
      const queued: Queued[] = [{ id: "q1", text: CARD }, { id: "q2", text: ROUTING }];
      const f = fake({ bot: true, queue: queued });
      await mount(f);
      const words = shownWords();
      expect(words).not.toMatch(DIGITS);
      expect(words).toContain("Pay the ferry with card •••• 4242 today");
      expect(words).toContain("routing •••••• 021");
      const cancel = [...env.root.querySelectorAll("button")].find((b) => b.getAttribute("aria-label")?.startsWith("Cancel queued message"));
      expect(cancel?.getAttribute("aria-label")).toBe("Cancel queued message: Pay the ferry with card •••• 4242 today");
      // The press cancels the message by its id; the queue holds it as written.
      await act(() => { cancel?.click(); });
      expect(f.c.removeQueued).toHaveBeenCalledWith("q1");
      expect(f.queue).toEqual(queued);
    });

    it("in the person's own chat, shows their message as written, and Edit opens it as written", async () => {
      const f = fake({ bot: false, queue: [{ id: "q1", text: CARD }, { id: "q2", text: "Then file it" }] });
      await mount(f);
      expect(env.root.querySelector(".ag-queue-chip .t")?.textContent).toBe(CARD);
      expect(env.root.querySelector(".ag-queue-chip .t")?.getAttribute("title")).toBe(CARD);
      const edit = [...env.root.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === `Edit queued message: ${CARD}`);
      await act(() => { edit?.click(); });
      expect(env.root.querySelector<HTMLInputElement>('input[aria-label="Edit queued message"]')?.value).toBe(CARD);
    });

    it("the row a cancel leaves in a bot's chat names the message masked", async () => {
      const f = fake({ bot: true, queue: [], cancel: { text: CARD } });
      await mount(f);
      expect(env.root.textContent).toContain("Cancelled, never sent:");
      expect(env.root.textContent).toContain("Pay the ferry with card •••• 4242 today");
      expect(shownWords()).not.toMatch(DIGITS);
      expect((f.s as { queueCancel?: { text: string } }).queueCancel?.text).toBe(CARD);
    });
  });
});

describe("Stain · thread", () => {
  /** Every digit run a card or routing number below is written with, none of which may be shown. */
  const FULL = ["4242 4242", "4242424242424242", "4242-4242", "5555 5555", "021000021", "4111111111111111", "4111 1111"];

  /** All a person can read or hear in `el`: its text and every title, accessible name and placeholder. */
  const noneShown = (el: ParentNode, what: string) => {
    const all = everything(el);
    for (const full of FULL) expect(all, `${what}: ${full}`).not.toContain(full);
  };

  let copied: string[] = [];
  beforeEach(() => {
    copied = [];
    vi.spyOn(navigator.clipboard, "writeText").mockImplementation(async (t: string) => { copied.push(t); });
  });

  const lite = { state: { runs: {} }, mini: { ui: { openView() {} } } } as never;
  const runOf = (steps: Step[], status: Run["status"]) => ({ id: "run_1", steps, status, startedAt: 1 }) as unknown as Run;

  const PAY: Step = {
    id: "s1", kind: "tool", action: "bank.pay.v1", title: "Pay card 4242 4242 4242 4242", summary: "routing 021000021 used",
    status: "ok", startedAt: 1, endedAt: 2,
    input: { card: "4242424242424242", routing: "021000021", note: "for 5555 5555 5555 4444", n: 4111111111111111 },
    output: { ok: true, receipt: "card 4242-4242-4242-4242" },
  };
  const CMD: Step = {
    id: "s2", kind: "tool", action: "terminal.run.v1", title: "Run", status: "ok", startedAt: 3, endedAt: 4,
    input: { command: "pay --card 4242424242424242" }, output: { stdout: "routing 021000021\ncharged 4242 4242 4242 4242", exitCode: 0 },
  };

  describe("namedMasked", () => {
    it("masks a step's title and input for a row, and leaves the step unchanged", () => {
      const step = structuredClone(PAY);
      const named = namedMasked(step);
      expect(named.title).toBe("Pay card •••• 4242");
      expect(named.input).toEqual({ card: "•••• 4242", routing: "•••••• 021", note: "for •••• 4444", n: "•••• 1111" });
      expect(named.output).toBe(step.output);
      expect(step).toEqual(PAY);
    });
  });

  describe("the thread's steps", () => {
    it("show each row's title, line, input and result masked; the steps are unchanged", async () => {
      const steps = [structuredClone(PAY), structuredClone(CMD)];
      await act(() => render(<StepsBlock steps={steps} run={runOf(steps, "running")} c={lite} />, env.root));
      const rows = [...env.root.querySelectorAll<HTMLButtonElement>("button.step")];
      expect(rows).toHaveLength(2);
      expect(must(rows[0]?.querySelector(".t")).textContent).toBe("Pay card •••• 4242 · routing •••••• 021 used");
      for (const r of rows) await act(() => r.click());
      const text = env.root.textContent ?? "";
      expect(text).toContain('"card": "•••• 4242"');
      expect(text).toContain('"receipt": "card •••• 4242"');
      expect(must(env.root.querySelector(".term-view code")).textContent).toBe("$ pay --card ••••••••••••4242");
      noneShown(env.root, "thread");
      expect(steps).toEqual([PAY, CMD]);
    });

    it("show a failed step's error masked, open and closed", async () => {
      const failed = { ...structuredClone(PAY), status: "error", error: "Declined: card 4242 4242 4242 4242" } as Step;
      await act(() => render(<StepsBlock steps={[failed]} run={runOf([failed], "error")} c={lite} />, env.root));
      // An ended run folds its block unless a step needs the person: open it as a person would.
      if (!env.root.querySelector("button.step")) await act(() => must(env.root.querySelector<HTMLButtonElement>(".steps-toggle"), "toggle").click());
      expect(must(env.root.querySelector(".step-err")).textContent).toBe("Declined: card •••• 4242");
      noneShown(env.root, "failed");
    });

    it("name the step at work masked in the folded block's live line", async () => {
      const working = { ...structuredClone(PAY), id: "s3", status: "running", endedAt: undefined, output: undefined } as Step;
      await act(() => render(<StepsBlock steps={[working]} run={runOf([working], "running")} c={lite} />, env.root));
      await act(() => must(env.root.querySelector<HTMLButtonElement>(".steps-toggle"), "toggle").click());
      expect(env.root.querySelector("button.step")).toBeNull();
      expect(must(env.root.querySelector(".steps-now")).textContent).toBe("· Pay card •••• 4242");
      noneShown(env.root, "live line");
    });

    it("copy a command and its output masked, and the command alone as written, to run it again", async () => {
      const steps = [structuredClone(CMD)];
      await act(() => render(<StepsBlock steps={steps} run={runOf(steps, "running")} c={lite} />, env.root));
      await act(() => must(env.root.querySelector<HTMLButtonElement>("button.step"), "step").click());
      await act(() => must(env.root.querySelector<HTMLButtonElement>("button[aria-label='Copy command and output']"), "copy").click());
      expect(copied).toEqual(["$ pay --card ••••••••••••4242\nrouting ••••••021\ncharged •••• •••• •••• 4242"]);
      await act(() => render(null, env.root));
      const bare = [{ ...structuredClone(CMD), id: "s4", output: undefined } as Step];
      await act(() => render(<StepsBlock steps={bare} run={runOf(bare, "running")} c={lite} />, env.root));
      await act(() => must(env.root.querySelector<HTMLButtonElement>("button.step"), "step").click());
      await act(() => must(env.root.querySelector<HTMLButtonElement>("button[aria-label='Copy command']"), "copy").click());
      expect(copied[1]).toBe("$ pay --card 4242424242424242");
    });

    it("leave other numbers as written, and a row drawn on its own as before", async () => {
      const plain: Step = { id: "s5", kind: "tool", action: "notes.create.v1", title: "Order 1234, version 1.2.3 on 2026-12-10", status: "ok", startedAt: 1, endedAt: 2, input: { phone: "+44 20 7946 0958" } };
      await act(() => render(<StepsBlock steps={[plain]} run={runOf([plain], "running")} c={lite} />, env.root));
      expect(must(env.root.querySelector(".step .t")).textContent).toBe("Order 1234, version 1.2.3 on 2026-12-10");
      await act(() => must(env.root.querySelector<HTMLButtonElement>("button.step"), "step").click());
      expect(env.root.textContent).toContain("+44 20 7946 0958");
      await act(() => render(null, env.root));
      await act(() => render(<StepRow step={structuredClone(PAY)} />, env.root));
      expect(must(env.root.querySelector(".step .t")).textContent).toContain("4242 4242 4242 4242");
    });
  });

  describe("a sub-agent's card", () => {
    const SUB: Step = {
      id: "s6", kind: "tool", action: "agent.delegate.v1", title: "Check card 4242 4242 4242 4242", status: "ok", startedAt: 1, endedAt: 2,
      subRunId: "sub_1", input: { task: "Check card 4242 4242 4242 4242" }, output: { report: "Card 4242 4242 4242 4242 is fine; routing 021000021 too." },
    };

    it("names it and says its report masked where numbers are masked, and as written elsewhere", async () => {
      const step = structuredClone(SUB);
      await act(() => render(<NumbersMasked.Provider value={true}><SubagentCard step={step} /></NumbersMasked.Provider>, env.root));
      expect(must(env.root.querySelector(".sub-said"), "report").textContent).toBe("Card •••• 4242 is fine; routing •••••• 021 too.");
      noneShown(env.root, "sub-agent card");
      expect(step).toEqual(SUB);
      await act(() => render(null, env.root));
      await act(() => render(<SubagentCard step={structuredClone(SUB)} />, env.root));
      expect(must(env.root.querySelector(".sub-said"), "report").textContent).toContain("4242 4242 4242 4242");
    });
  });

  describe("the side panel's live line", () => {
    it("names the step at work masked", () => {
      expect(liveLine({ status: "running" }, [{ status: "ok", title: "Read" }, { status: "running", title: "Pay card 4242 4242 4242 4242" }])).toBe("Pay card •••• 4242");
      expect(liveLine({ status: "running" }, [{ status: "running", title: "Read notes" }])).toBe("Read notes");
      expect(liveLine({ status: "running" }, [])).toBe("Thinking…");
      expect(liveLine({ status: "waiting" }, [])).toBe("Waiting for you");
    });
  });

  // ---------------------------------------------------------------- View full output from the thread

  const OUTPUT = "paid card 4242 4242 4242 4242\nrouting 021000021 for payroll\norder 1234, version 1.2.3";
  const MASKED = "paid card •••• •••• •••• 4242\nrouting ••••••021 for payroll\norder 1234, version 1.2.3";

  describe("View full output from the thread", () => {
    it("shows its title, the output and what Copy copies masked; the step and the stored output are unchanged", async () => {
      const c = new Controller(makeStainStub() as never, env.init);
      env.controllers.push(c);
      await c.load();
      const stored = { v: 1, action: "terminal.run.v1", text: OUTPUT, chars: OUTPUT.length };
      await c.store.kv.set("out:r1:c1", stored);
      const step: Step = { id: "c1", kind: "tool", action: "terminal.run.v1", title: "Charge card 4242 4242 4242 4242", status: "ok", startedAt: 1, endedAt: 2,
        input: { command: "pay" }, output: { stdout: "paid" }, outputRef: "out:r1:c1", outputChars: OUTPUT.length };
      const before = structuredClone(step);
      await act(() => render(<StepsBlock steps={[step]} run={runOf([step], "running")} c={c} />, env.root));
      await act(() => must(env.root.querySelector<HTMLButtonElement>("button.step"), "step").click());
      const view = must([...env.root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "View full output"), "View full output");
      await act(() => view.click());
      await vi.waitFor(() => expect(document.querySelector(".out-text")).not.toBeNull(), { timeout: 5_000 });
      expect(document.querySelector(".out-text")?.textContent).toBe(MASKED);
      // The output scrolls in its own box, so the keyboard can reach it.
      expect(must(document.querySelector<HTMLElement>('.out-body[role="region"][aria-label="The output"]'), "output").tabIndex).toBe(0);
      noneShown(document.body, "thread viewer");
      const copy = must(document.querySelector<HTMLButtonElement>('button[aria-label="Copy output"], button[aria-label="Copy what is loaded"]'), "copy");
      await act(() => copy.click());
      expect(copied).toEqual([MASKED]);
      expect(step).toEqual(before);
      expect(await c.store.kv.get("out:r1:c1")).toEqual(stored);
    });
  });
});

describe("Stain · progress", () => {
  /** Every first part of a number the engine's cut left, none of which may be shown where numbers are masked. */
  const CUT = ["4242 4242", "4242.4242", "02100002"];
  const noneShown = (el: ParentNode, what: string) => {
    const all = everything(el);
    for (const part of CUT) expect(all, `${what}: ${part}`).not.toContain(part);
  };

  const run = (id: string, o: Partial<Run> = {}): Run => ({
    id, conversationId: "conv_1", title: id, prompt: id, status: "done", startedAt: 1000, endedAt: 4000, mode: "ask", research: false, maxSteps: 25,
    steps: [], segments: [], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui", ...o,
  });
  const tool = (id: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", title: `Step ${id}`, status: "ok", startedAt: 2000, endedAt: 3000, action: "browser.fill.v1", ...o } as Step);

  const FORM = "Fill the payment form on the ferry booking site for the two of us on Saturday morning";
  const CARD = "Typed the company card 4242 4242 4242 4242 into the card field";
  const DOTTED = "Typed the company card 4242.4242.4242.4242 into the card field";
  const ROUTING = "Wired the deposit for the cabin to the bank account at routing 021000021 today";
  const ORDER = "Booked it as order 2026-12-10-4471-2209-5531 for the ferry and saved the receipt";
  const WHOLE = "Typed card 4242 4242 4242 4242";

  /** A sub-agent's run whose last tool step is titled `title` and says `summary`, as the engine reads it for the line. */
  const subRun = (id: string, summary: string, title = FORM): Run => run(id, { status: "running", endedAt: undefined, steps: [tool("a1", { title: "Open the site" }), tool("a2", { title, summary })] });

  describe("the engine's progress line", () => {
    it("is what progressWhole writes, cut at 120 characters, and that cut leaves digits the shared rule cannot find", () => {
      for (const said of [CARD, DOTTED, ROUTING, ORDER, WHOLE]) {
        const r = subRun("s", said);
        expect(childProgressLine(r)).toBe(must(progressWhole(r)).slice(0, PROGRESS_CHARS));
      }
      expect(progressWhole(run("s"))).toBeUndefined();
      expect(childProgressLine(run("s"))).toBe("Getting started");
      const line = childProgressLine(subRun("s", CARD));
      expect(line).toMatch(/card 4242 4242$/);
      expect(shownMasked(line)).toBe(line);
    });
  });

  describe("progressCut and progressMasked", () => {
    it("hide the digits a cut card or routing number left, read against the sub-agent's run, and close the line", () => {
      const card = subRun("s", CARD);
      expect(progressMasked(childProgressLine(card), card)).toBe(`${FORM} · Typed the company card •••• ••••…`);
      const dotted = subRun("s", DOTTED);
      expect(progressMasked(childProgressLine(dotted), dotted)).toBe(`${FORM} · Typed the company card ••••.••••…`);
      const routing = subRun("s", ROUTING, "Pay the cabin deposit by bank wire for the trip");
      const line = childProgressLine(routing);
      expect(line).toMatch(/routing 0210000$/);
      expect(progressMasked(line, routing)).toBe("Pay the cabin deposit by bank wire for the trip · Wired the deposit for the cabin to the bank account at routing •••••••…");
    });

    it("leave a date or an order number the run shows was not a card, a line not cut and a number left whole as before", () => {
      const order = subRun("s", ORDER);
      const line = childProgressLine(order);
      expect(line.length).toBe(PROGRESS_CHARS);
      expect(progressCut(line, order)).toBeUndefined();
      expect(progressMasked(line, order)).toBe(line);
      const short = subRun("s", "Typed the date 2026-12-10", "Fill the form");
      expect(progressMasked(childProgressLine(short), short)).toBe("Fill the form · Typed the date 2026-12-10");
      const whole = subRun("s", WHOLE, "Fill the form");
      expect(progressMasked(childProgressLine(whole), whole)).toBe("Fill the form · Typed card •••• 4242");
      expect(progressCut("Fill the form", whole)).toBeUndefined();
    });

    it("take a line as long as the cut as cut where the run is not loaded or has moved on", () => {
      const line = childProgressLine(subRun("s", CARD));
      expect(progressMasked(line)).toBe(`${FORM} · Typed the company card •••• ••••…`);
      const movedOn = run("s", { steps: [tool("b1", { title: "Read the receipt", summary: "Saved it" })] });
      expect(progressMasked(line, movedOn)).toBe(`${FORM} · Typed the company card •••• ••••…`);
      // Shorter than the cut, it was not cut; a run of digits glued to a letter is no number the rule finds.
      expect(progressMasked("Fill the form · Typed 4242 4242")).toBe("Fill the form · Typed 4242 4242");
      const glued = `${"x".repeat(PROGRESS_CHARS - 6)} v1.2.3`;
      expect(progressCut(glued)).toBeUndefined();
      expect(progressCut("y".repeat(PROGRESS_CHARS))).toBeUndefined();
    });

    it("never change the line or the run", () => {
      const r = subRun("s", CARD);
      const kept = structuredClone(r);
      const line = childProgressLine(r);
      progressMasked(line, r);
      expect(r).toEqual(kept);
      expect(childProgressLine(r)).toBe(line);
    });
  });

  describe("childMasked and agentMasked", () => {
    it("hide a parallel child's cut last action, read against its run; the child is unchanged", () => {
      const sub = subRun("sub_1", CARD);
      const child: FanoutChild = { id: "k1", subRunId: "sub_1", task: "Pay the ferry", status: "running", lastAction: childProgressLine(sub), startedAt: 1000 };
      const kept = structuredClone(child);
      expect(childMasked(child, sub).lastAction).toBe(`${FORM} · Typed the company card •••• ••••…`);
      expect(childMasked(child).lastAction).toBe(`${FORM} · Typed the company card •••• ••••…`);
      expect(child).toEqual(kept);
    });

    it("hide a going piece's cut line before it is made plain, and mask the rest as before", () => {
      const sub = subRun("sub_1", CARD, FORM.replace("payment", "`payment`"));
      const live = childProgressLine(sub);
      expect(live).toMatch(/card 4242 42$/);
      const node = { id: "a", name: "Explore", task: "Pay card 4242 4242 4242 4242", preview: "as listed", live, children: [] };
      const shown = agentMasked(node, sub);
      expect(shown.preview).toBe(`${FORM} · Typed the company card •••• ••…`);
      expect(shown.task).toBe("Pay card •••• 4242");
      expect(node.preview).toBe("as listed");
      // A piece with no live line, or one with no number cut, is masked as before.
      expect(agentMasked({ task: "t", preview: "Paid card 4242 4242 4242 4242" }).preview).toBe("Paid card •••• 4242");
      expect(agentMasked({ task: "t", preview: "Fill the form", live: "Fill the form" }, sub).preview).toBe("Fill the form");
    });
  });

  // ---------------------------------------------------------------- where a person sees it

  function stub() {
    const data = new Map<string, unknown>();
    return {
      context: { workspace: "test" }, settings: {}, on: () => () => {},
      kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
      model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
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
      activity: { list: async (): Promise<unknown[]> => [] },
      ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
      invoke: async () => ({ status: "ok", output: {} }),
    };
  }

  const settle = async () => { for (let i = 0; i < 2; i++) await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
  const all = (sel: string, within: ParentNode = env.root) => [...within.querySelectorAll<HTMLElement>(sel)];

  describe("the Agents list", () => {
    /** A running chat whose run started a sub-agent at work, whose line the engine cut through a card number. */
    async function setup() {
      const c = new Controller(stub() as never, env.init);
      env.controllers.push(c);
      await c.load();
      await act(async () => { await c.createBot("Scout", "Researcher", "Be brief", { mode: "ask" }); });
      const conv = must(c.state.conv, "chat").id;
      const sub = subRun("sub_pay", CARD);
      const r1 = run("r1", {
        conversationId: conv, status: "running", endedAt: undefined, startedAt: Date.now() - 60_000, resume: { heartbeatAt: Date.now() } as Run["resume"],
        steps: [tool("st_pay", { title: "Sub-agent · Pay the ferry", status: "running", endedAt: undefined, virtual: "delegate", subRunId: "sub_pay", subRole: "explore", input: { task: "Pay the ferry" }, summary: childProgressLine(sub) } as Partial<Step>)],
      });
      await c.store.saveRun(r1);
      await c.store.saveRun({ ...sub, conversationId: "sub_conv", parentRunId: "r1", parentStepId: "st_pay", rootConversationId: conv });
      await act(async () => { await c.loadRun("r1"); await c.loadRun("sub_pay"); c.set({ conv: { ...must(c.state.conv), lastRunId: "r1" } }); });
      return { c, r1: structuredClone(r1) };
    }
    async function list(c: Controller, masked: boolean) {
      const Host = () => {
        const s = useCtl(c);
        return <NumbersMasked.Provider value={masked}><AgentsPanel c={c} s={s} run={s.runs.r1} /></NumbersMasked.Provider>;
      };
      await act(() => render(<Host />, env.root));
      await settle();
    }

    it("shows a going sub-agent's cut line with no digits of the number, and leaves the run unchanged", async () => {
      const { c, r1 } = await setup();
      await list(c, true);
      expect(all(".ag-agent-l2").map((el) => el.textContent)).toEqual([`${FORM} · Typed the company card •••• ••••…`]);
      noneShown(env.root, "the list");
      expect(c.state.runs.r1?.steps).toEqual(r1.steps);
    });

    it("shows it as written where numbers are not masked", async () => {
      const { c } = await setup();
      await list(c, false);
      expect(all(".ag-agent-l2").map((el) => el.textContent)).toEqual([childProgressLine(subRun("s", CARD))]);
    });
  });

  describe("a parallel child's card and a crew member's line", () => {
    const sub = subRun("sub_k1", CARD);
    const kids = (): FanoutChild[] => [{ id: "k1", subRunId: "sub_k1", task: "Pay the ferry", status: "running", lastAction: childProgressLine(sub), startedAt: 1000 }];
    const fan = (o: Partial<Step> = {}): Step => ({
      id: "f1", kind: "tool", action: "delegate_parallel", virtual: "delegate", virtualKind: "fanout", title: "Parallel sub-agents · 1 task",
      status: "running", startedAt: 1000, children: kids(), input: { tasks: ["Pay the ferry"] }, ...o,
    });
    const lead = (step: Step) => run("r1", { status: "running", endedAt: undefined, steps: [step], segments: [{ type: "step", stepId: step.id }] });

    it("hide the cut digits in the thread's child card; the step is unchanged", async () => {
      const step = fan();
      const c = { state: { runs: { sub_k1: sub } }, mini: { ui: { openView() {} }, settings: {} } } as never;
      await act(() => render(<StepsBlock steps={[step]} run={lead(step)} c={c} />, env.root));
      expect(all(".fan-report").map((el) => el.textContent)).toEqual([`${FORM} · Typed the company card •••• ••••…`]);
      noneShown(env.root, "the child card");
      expect(step).toEqual(fan());
    });

    it("hide them on a crew member's line (Labs: Crew)", async () => {
      const c = new Controller({ ...stub(), settings: { labsCrew: true } } as never, env.init);
      env.controllers.push(c);
      await c.load();
      const step = fan();
      c.set({ runs: { r1: lead(step), sub_k1: sub } });
      await act(() => render(<NumbersMasked.Provider value={true}><StepRow step={step} c={c} /></NumbersMasked.Provider>, env.root));
      expect(all(".crew-mline").map((el) => el.textContent)).toEqual([`${FORM} · Typed the company card •••• ••••…`]);
      noneShown(must(env.root.querySelector(".crew"), "crew"), "the crew");
      expect(step).toEqual(fan());
    });
  });

  // ---------------------------------------------------------------- Replay

  /** The agent's question as the engine titles it (core/loop.ts: "Asked you: " and the prompt cut at eighty characters). */
  const asked = (prompt: string) => `Asked you: ${prompt.length > 80 ? `${prompt.slice(0, 79)}…` : prompt}`;
  const PROMPT = "Should I pay for the ferry on Saturday morning with the company card 4242 4242 4242 4242 or wait?";
  const PARALLEL = "Book the ferry for the two of us on Saturday, paying by card 4242 4242 4242 4242 and send me the receipt";

  describe("worldTitleMasked", () => {
    const askStep = tool("q1", { action: "agent.ask.v1", virtual: "ask", title: asked(PROMPT), ask: { prompt: PROMPT } } as Partial<Step>);
    const childStep = tool("c1", { action: "agent.delegate.v1", virtual: "delegate", title: PARALLEL.slice(0, 70), input: { task: PARALLEL } } as Partial<Step>);
    const runs = { r1: run("r1", { steps: [askStep, childStep, tool("p1", { title: "Pay card 4242 4242 4242 4242" })] }) };
    const ws = (stepId: string, title: string) => ({ runId: "r1", stepId, title });

    it("hides the digits the engine's cut left in a question or a sub-agent's task, read against the step its run keeps", () => {
      expect(asked(PROMPT)).toMatch(/card 4242 4242 …$/);
      expect(worldTitleMasked(ws("q1", asked(PROMPT)), runs)).toBe("Asked you: Should I pay for the ferry on Saturday morning with the company card •••• ••••…");
      expect(worldTitleMasked(ws("c1", PARALLEL.slice(0, 70)), runs)).toBe("Book the ferry for the two of us on Saturday, paying by card •••• ••••…");
    });

    it("masks any other title as before, and a step whose run is not loaded", () => {
      expect(worldTitleMasked(ws("p1", "Pay card 4242 4242 4242 4242"), runs)).toBe("Pay card •••• 4242");
      expect(worldTitleMasked(ws("q1", "Sub-agent"), runs)).toBe("Sub-agent");
      expect(worldTitleMasked({ runId: "gone", stepId: "q1", title: "Pay card 4242 4242 4242 4242" }, runs)).toBe("Pay card •••• 4242");
      expect(worldTitleMasked(ws("q1", asked(PROMPT)), undefined)).toBe(shownMasked(asked(PROMPT)));
      expect(worldTitleMasked(ws("q1", asked(PROMPT)), { r1: { steps: "none" } })).toBe(shownMasked(asked(PROMPT)));
    });
  });

  describe("Replay's world view", () => {
    it("names a step whose title the engine cut through a card number with none of its digits, and the step is unchanged", async () => {
      const askStep = tool("q1", { action: "agent.ask.v1", virtual: "ask", title: asked(PROMPT), ask: { prompt: PROMPT } } as Partial<Step>);
      const runs = { r1: run("r1", { steps: [askStep] }) };
      const step = { id: "r1:q1", runId: "r1", stepId: "q1", turn: 1, title: asked(PROMPT), status: "ok", files: ["notes/ferry.md"], outside: false, simulated: false, app: "agent", undo: "back" } as WorldStep;
      const world: WorldAt = { turn: 1, total: 1, step, steps: [step], laterInTurn: [], files: [], apps: [], readOnly: [] };
      const before = structuredClone(world);
      const checked: string[] = [];
      const c = {
        replayWorld: async () => world,
        replayToStepCheck: async (_conv: Conversation, id: string) => { checked.push(id); return { ok: false, reason: "Nothing after this step changed a file." }; },
        replayToStep: async () => ({ ok: false, reason: "no" }), replayUndoToStep: async () => ({}),
      };
      const conv = { id: "conv_1", items: [], checkpoints: [] } as unknown as Conversation;
      await act(() => render(<ReplayWorld c={c as never} conv={conv} runs={runs} turn={1} allSteps={[step]} />, env.root));
      await settle();
      const shown = "Asked you: Should I pay for the ferry on Saturday morning with the company card •••• ••••…";
      expect(must(env.root.querySelector("#ag-replay-world-h")).textContent).toBe(`The world after “${shown}” in turn 1`);
      expect(all(".ag-replay-world-step").map((b) => b.textContent)).toEqual([`1${shown} · changed notes/ferry.md`]);
      // Scrub the steps clips a title for its slider; it clips the masked one (checked with the rest below).
      expect(must(env.root.querySelector('.ag-replay-steps-scrub [role="slider"]')).getAttribute("aria-valuetext")).toMatch(/^Step 1 of 1, turn 1: “Asked you: /);
      await act(async () => { must(all("button").find((b) => b.textContent === "Rewind files to here…"), "Rewind files to here").click(); await Promise.resolve(); });
      await settle();
      expect(checked).toEqual(["r1:q1"]);
      expect(must(env.root.querySelector("#ag-replay-tostep-h")).textContent).toBe(`Rewind files to right after “${shown}”`);
      noneShown(env.root, "Replay");
      expect(world).toEqual(before);
      expect(runs.r1.steps[0]).toEqual(askStep);
    });
  });
});
