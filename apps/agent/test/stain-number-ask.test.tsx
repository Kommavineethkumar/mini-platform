// @vitest-environment happy-dom
// Round two hundred and fifty-four: the agent's own question and the person's reply to it. The question card in the thread
// shows the agent's words (its question, each part's question, every choice's label and description) with a card or
// routing number masked, in text and accessible names alike; the step's "Asked you: …" title, cut at eighty characters by the
// engine, hides the digits left of a number the cut ran through; and the quiet line left once it is answered ("You answered:
// …", "You cancelled: …", "You allowed: …") masks the agent's words in it while what the person wrote stays as written. What
// the shell is sent (the choice's id, a typed reply quoting the questions as written) and the step are unchanged.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AskQuestionPart, Step } from "../src/core/types";
import { parseAsk } from "../src/core/virtual";
import { AskCard, formatAnswers } from "../src/ui/AskCard";
import { answeredLine } from "../src/ui/childRequests";
import type { Controller } from "../src/ui/controller";
import { answerMasked, stepTitleMasked } from "../src/ui/numbersShown";
import { answeredBy } from "../src/ui/panel/Thread";
import { namedMasked } from "../src/ui/parts";
import { nowLine } from "../src/ui/shadesModel";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

const DIGITS = ["4242 4242", "4242.4242", "4111", "021000021", "02100002", "4242 42"];
const everything = (el: ParentNode): string => {
  const parts = [(el as HTMLElement).textContent ?? ""];
  for (const n of el.querySelectorAll<HTMLElement>("*")) {
    for (const a of ["title", "aria-label", "placeholder"]) {
      const v = n.getAttribute(a);
      if (v) parts.push(v);
    }
  }
  return parts.join("\n");
};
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
      draft.forEach((value, i) => edit(i, value));
    });
    await act(() => { submit(); });
    expect(sent()).toEqual([]);
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("This reply was not sent.");
    expect(inputs.map(input => input.value)).toEqual(draft);
    expect(form.querySelectorAll('[role="checkbox"][aria-checked="true"]')).toHaveLength(20);

    await act(() => {
      for (const group of groups) for (const option of options(group).slice(1, 5)) option.click();
      short.forEach((value, i) => edit(i, value));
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
      [...earlier, over].forEach((text, i) => select(i, text));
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
