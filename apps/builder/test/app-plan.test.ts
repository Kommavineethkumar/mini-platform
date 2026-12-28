// Plan first, past the first plan: the brief kept with the app and sent with every change, the plan in plain words, a
// question first when the request says too little, the check against the plan, plans for large changes, the page structure and style, and thinking for planning.
import { MAX_SOURCE_BYTES } from "../src/core/app/history";
import { catalogText, readCatalog } from "../src/core/app/crossApp";
import type { ModelChunk } from "@mini/sdk";
import { describe, expect, it } from "vitest";
import { draftOf } from "../src/core/blueprints";
import { type ModelOptions, PROGRESS, runTurn, type TurnRequest } from "../src/core/app/engine";
import { MAX_CHANGE_PLAN_CHARS, MAX_PLAN_CHARS, redo, reviveApp, undo } from "../src/core/app/history";
import { hostModel, type SdkModel } from "../src/core/app/model";
import {
  CHANGE_PLAN_MAX_TOKENS,
  changePlanMessages,
  changeSystemPrompt,
  cleanChangePlan,
  doneWhen,
  foldChange,
  appNow,
  isLargeChange,
  MAX_DONE_WHEN,
  planForPeople,
  planQuestions,
  REVIEW_MAX_TOKENS,
  REVIEW_OK,
  reviewHolds,
  reviewMessages,
  reviewSystemPrompt,
  storedBrief,
  withAnswer,
} from "../src/core/app/plan";
import {
  BRIEF_MAX_TOKENS,
  BUILD_PROMPT_TOKEN_BUDGET,
  EDIT_PROMPT_TOKEN_BUDGET,
  briefMessages,
  briefSystemPrompt,
  CHANGE_PLAN_INTRO,
  cleanBrief,
  createMessages,
  EDIT_BRIEF_INTRO,
  EDIT_INSTRUCTION,
  editMessages,
  estimateTokens,
  pageText,
  type PromptMessage,
  stripThinking,
} from "../src/core/app/prompt";
import { BARE_QUESTIONS } from "../src/core/app/questions";
import { keepText } from "../src/core/app/keepPrompt";
import { stepOf } from "../src/ui/BuildProgress";
import { DEFAULT_STYLE, parseStyle, readStyle, STYLE_ATTR } from "../src/core/app/look";

const BRIEF = `APP: Tally - Count things as they happen.
FOR: Anyone counting visitors at a door.
DATA: count (number, default 0), saved under "app:count".
SCREEN: The count, large, with the Add button under it.
FEATURES:
1. Add one to the count.
2. Reset to zero, with undo.
RULES: The count never goes below zero.
MINI: localStorage; permission "storage.kv".
SWAPPED: Nothing
DONE WHEN:
- Pressing Add raises the count by one.
- The count is still there after the app is opened again.`;
const CHANGE_PLAN = `CHANGE: A history view lists every count that was reset.
DATA: history (list of {count, at}), saved under "app:history"; old data has none and starts empty.
DOES: Reset adds the count to the history. The History page shows them newest first.
DONE WHEN: After a reset the old count shows in the history.`;
const APP = `@@SAY Made a tally.
@@APP
{"name":"Tally","description":"Count things.","icon":"check","permissions":[]}
@@END
<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Tally</title><style>body{margin:0}</style></head>
<body><button id="add">Add</button><p id="n">0</p>
<script>
const n = document.getElementById("n");
document.getElementById("add").addEventListener("click", () => { n.textContent = String(Number(n.textContent) + 1); });
</script></body></html>`;
const EDIT = '<<<<<<< SEARCH\n<button id="add">Add</button>\n=======\n<button id="add">Add one</button>\n>>>>>>> REPLACE';
const BIG_CHANGE = "Add a history page that lists every reset";

interface Call {
  messages: PromptMessage[];
  options: ModelOptions;
}

/** A fake model: each call yields the next scripted reply, and `calls` keeps what each was sent. */
function fakeModel(replies: readonly (string | ModelChunk[] | Error)[]) {
  const calls: Call[] = [];
  const model = async function* (messages: PromptMessage[], options: ModelOptions): AsyncIterable<ModelChunk> {
  const reply = replies[calls.length];
    calls.push({ messages, options });
    if (reply === undefined) throw new Error(`No reply scripted for call ${calls.length}`);
    if (reply instanceof Error) throw reply;
    if (typeof reply !== "string") {
      yield* reply;
      return;
    }
    yield { type: "text", text: reply };
    yield { type: "done" };
  };
  return { model, calls };
}

function turn(model: TurnRequest["model"], extra: Partial<TurnRequest> = {}) {
  const lines: string[] = [];
  const req: TurnRequest = { draft: draftOf("focus"), ask: "A tally counter", model, signal: new AbortController().signal, emit: (l) => lines.push(l), plan: true, ...extra };
  return { req, lines };
}

const tokens = (messages: readonly PromptMessage[]) => messages.reduce((n, m) => n + estimateTokens(m.content), 0);

/** A planned app, ready for a change. */
async function planned() {
  const made = await runTurn(turn(fakeModel([BRIEF, APP]).model).req);
  expect(made).toMatchObject({ status: "done", committed: true });
  return made.draft;
}

/** The look of a new app whose plan names none (vibe/styles.ts `styleFor`). */
const NEW_STYLE = { ...DEFAULT_STYLE, ground: "plain", shape: "soft" } as const;

describe("the brief is kept with the app", () => {
  it("stores the plan on the first turn and sends it with every later change", async () => {
    const draft = await planned();
    expect(draft.app?.turns[0].plan).toBe(BRIEF);
    expect(storedBrief(draft.app)).toBe(BRIEF);

    const edit = fakeModel([EDIT]);
    const changed = await runTurn(turn(edit.model, { draft, ask: "Rename the button" }).req);
    expect(changed.status).toBe("done");
    expect(edit.calls).toHaveLength(1);
    const [, first, , last] = edit.calls[0].messages;
    expect(first.content).toBe(`A tally counter\n\n${EDIT_BRIEF_INTRO}\n${BRIEF}`);
    expect(EDIT_BRIEF_INTRO).toContain(`${EDIT_PROMPT_TOKEN_BUDGET}-token budget`);
    expect(last.content.endsWith("Rename the button")).toBe(true);
    // A small change plans nothing, so its turn keeps no plan and the brief is unchanged.
    expect(changed.draft.app?.turns[1].plan).toBeUndefined();
    expect(storedBrief(changed.draft.app)).toBe(BRIEF);
  });

  it("sends the brief even when plan is off for the turn, and never to a small-memory model", async () => {
    const draft = await planned();
    const off = fakeModel([EDIT]);
    await runTurn(turn(off.model, { draft, ask: "Rename the button", plan: false }).req);
    expect(off.calls[0].messages[1].content).toContain(BRIEF);

    const small = fakeModel([EDIT]);
    await runTurn(turn(small.model, { draft, ask: "Rename the button", contextWindow: 8192 }).req);
    expect(small.calls[0].messages[1].content).toBe("A tally counter");
  });

  it("an app with no brief is changed as before", async () => {
    const made = await runTurn(turn(fakeModel([APP]).model, { plan: false }).req);
    expect(storedBrief(made.draft.app)).toBeUndefined();
    const edit = fakeModel([EDIT]);
    const changed = await runTurn(turn(edit.model, { draft: made.draft, ask: BIG_CHANGE, review: true, clarify: true }).req);
    expect(changed.status).toBe("done");
    expect(edit.calls).toHaveLength(1);
    expect(edit.calls[0].messages).toEqual(editMessages({ header: { ...made.draft.app!.header, name: made.draft.name }, turns: [{ ask: "A tally counter" }] }, made.draft.app!.html, BIG_CHANGE, undefined, { keep: keepText(made.draft.app!.html, readStyle(made.draft.app!.html) ?? undefined) }));
  });

  it("keeps an edit prompt inside the budget: the brief is cut, then dropped, as the file grows", () => {
    const header = { name: "Tally", description: "Count things.", icon: "check", permissions: [] };
    const history = { header, turns: [{ ask: "A tally counter" }] };
    const long = Array.from({ length: 4000 }, (_, i) => `Line ${i} of a brief that goes on far too long.`).join("\n");
    const cut = editMessages(history, "<!doctype html><html></html>", "Rename it", undefined, { brief: long, change: CHANGE_PLAN });
    expect(tokens(cut)).toBeLessThanOrEqual(EDIT_PROMPT_TOKEN_BUDGET);
    expect(cut[1].content).toContain("Line 0 of a brief");
    expect(cut[3].content.endsWith(`${CHANGE_PLAN_INTRO}\n${CHANGE_PLAN}`)).toBe(true);

    // A file that fills the budget by itself gets neither plan: the request is what it always was.
    const huge = `<!doctype html><html>${"x".repeat(216 * 1024)}</html>`;
    expect(editMessages(history, huge, "Rename it", undefined, { brief: BRIEF, change: CHANGE_PLAN })).toEqual(editMessages(history, huge, "Rename it"));
  });

  it("undo and redo carry the plan of a large change with them", async () => {
    const draft = await planned();
    const edit = fakeModel([CHANGE_PLAN, EDIT]);
    const changed = await runTurn(turn(edit.model, { draft, ask: BIG_CHANGE }).req);
    const app = changed.draft.app!;
    expect(storedBrief(app)).toBe(foldChange(BRIEF, BIG_CHANGE, CHANGE_PLAN));
    expect(storedBrief(undo(app))).toBe(BRIEF);
    expect(storedBrief(redo(undo(app)))).toBe(storedBrief(app));
  });

  it("revives a stored plan safely: text only, capped, and old drafts have none", async () => {
    const app = (await planned()).app!;
    const stored = JSON.parse(JSON.stringify(app));
    expect(reviveApp(stored)?.turns[0].plan).toBe(BRIEF);

    stored.turns[0].plan = "x".repeat(MAX_PLAN_CHARS * 3);
    stored.turns.push({ ...stored.turns[0], id: "t2", plan: "y".repeat(MAX_PLAN_CHARS) });
    stored.turns.push({ ...stored.turns[0], id: "t3", plan: { evil: true } });
    const revived = reviveApp(stored)!;
    expect(revived.turns[0].plan).toHaveLength(MAX_PLAN_CHARS);
    expect(revived.turns[1].plan).toHaveLength(MAX_CHANGE_PLAN_CHARS);
    expect(revived.turns[2].plan).toBeUndefined();

    delete stored.turns[0].plan;
    expect(storedBrief(reviveApp(stored))).toBeUndefined();
  });
});

describe("the plan in plain words", () => {
  it("shows the parts a person can judge, under everyday headings, with no key or permission names", () => {
    const parts = planForPeople(BRIEF);
    expect(parts.map((p) => p.label)).toEqual(["The app", "Who it is for", "What you can do", "How to tell it works"]);
    expect(parts[2].lines).toEqual(["Add one to the count.", "Reset to zero, with undo."]);
    const text = JSON.stringify(parts);
    for (const hidden of ["app:", "storage.kv", "localStorage", "DATA", "MINI", "RULES"]) expect(text).not.toContain(hidden);
    expect(planForPeople('FEATURES: 1. Add a name (saved under "app:names").')[0].lines).toEqual(["Add a name."]);
  });

  it("keeps the builder's own parts (the look, views, states and sample data) behind the scenes, without running on", () => {
    const full = `${BRIEF}\nVIEWS: Count - the number and Add.\nSTATES: Empty count - "Nothing counted yet".\nSAMPLE: count 12`;
    const reordered = full.replace("FEATURES:", "VIEWS: History - every reset.\nFEATURES:");
    for (const plan of [full, reordered]) {
      const parts = planForPeople(plan);
      expect(parts.map((p) => p.label)).toEqual(["The app", "Who it is for", "What you can do", "How to tell it works"]);
      const text = JSON.stringify(parts);
      for (const hidden of ["LOOK", "layout:", "VIEWS", "History - every reset", "Nothing counted yet", "count 12"]) expect(text).not.toContain(hidden);
    }
  });

  it("shows what was swapped only when something was, a change plan too, and nothing for text that is not a plan", () => {
    expect(planForPeople(`${BRIEF.replace("SWAPPED: Nothing", "SWAPPED: Live prices -> you type the price in.")}`).map((p) => p.label)).toContain("Done a different way");
    expect(planForPeople(CHANGE_PLAN).map((p) => p.label)).toEqual(["The change", "What happens", "How to tell it works"]);
    expect(planForPeople("Sure, here is a plan.")).toEqual([]);
    expect(planForPeople(undefined)).toEqual([]);
  });

  it("hands the plan to the thread as soon as it is known", async () => {
    const seen: string[] = [];
    await runTurn(turn(fakeModel([BRIEF, APP]).model, { onPlan: (p) => seen.push(p) }).req);
    expect(seen).toEqual([BRIEF]);
  });
});

describe("a question first, when the request says too little", () => {
  const ASK = "@@ASK Is this for one person or a team?";

  it("tells the planner that guessing is preferred, and whether it may ask", () => {
    const may = briefMessages("A tracker", undefined, { mayAsk: true })[1].content;
    expect(may).toContain("@@ASK <one short question");
    expect(may).toContain("Guessing a sensible default is almost always right");
    expect(may).not.toContain("may not ask");
    expect(briefMessages("A tracker")[1].content).toContain("You may not ask a question");
    // How to ask goes along only when it may: not in the meta-prompt every request carries, nor beside "You may not".
    expect(briefSystemPrompt()).not.toContain("@@ASK");
    expect(briefMessages("A tracker")[1].content).not.toContain("@@ASK");
    const answered = briefMessages("A tracker\nplants", undefined, { mayAsk: true, answered: "What is tracked?" })[1].content;
    expect(answered).toContain('You asked the person: "What is tracked?"');
    expect(answered).toContain("You may not ask another question");
    expect(answered).not.toContain("@@ASK");
  });

  it("reads a question only from a reply that is one", () => {
    const asked = [{ question: "Is this for one person or a team?", choices: [] }];
    expect(planQuestions(ASK)).toEqual(asked);
    expect(planQuestions(`<think>hmm</think>\n${ASK}\nmore`)).toEqual(asked);
    expect(planQuestions(BRIEF)).toEqual([]);
    expect(planQuestions(`${BRIEF}\n${ASK}`)).toEqual([]);
    expect(planQuestions("@@ASK ?")).toEqual([]);
    expect(cleanBrief(`${ASK}\n${BRIEF}`)).toBeNull();
    expect(withAnswer("A tracker ", " plants")).toBe("A tracker\nplants");
  });

  it("commits nothing and hands the ask back with the question", async () => {
    const { model, calls } = fakeModel([ASK]);
    const result = await runTurn(turn(model, { ask: "inventory", clarify: true }).req);
    expect(result).toMatchObject({ status: "stopped", committed: false, ask: "inventory", questions: [{ question: "Is this for one person or a team?" }] });
    expect(result.draft.app).toBeUndefined();
    expect(calls).toHaveLength(1);
    // It says hardly more than a subject, so the planner is told to ask unless the words can only mean one app.
    expect(calls[0].messages[1].content).toContain("This request says very little.");
  });

  it("builds at once when the request is clear: the planner is told it may not ask, and a question from it is not shown", async () => {
    for (const ask of ["A tally counter", "CRM for a small shop: customers, orders and follow-ups"]) {
      const { model, calls } = fakeModel([ASK, BRIEF, APP]);
      const result = await runTurn(turn(model, { ask, clarify: true }).req);
      expect(result, ask).toMatchObject({ status: "done", committed: true });
      expect(result.questions).toBeUndefined();
      expect(calls[0].messages[1].content).toContain("You may not ask a question");
    }
    // A request in between is left to the planner, with no push to ask.
    const between = fakeModel([BRIEF, APP]);
    expect(await runTurn(turn(between.model, { ask: "meal planner for the week", clarify: true }).req)).toMatchObject({ committed: true });
    expect(between.calls[0].messages[1].content).not.toMatch(/may not ask|says very little/);
  });

  it("asks what the app is for, without a model, when the request names nothing at all", async () => {
    const { model, calls } = fakeModel([]);
    const result = await runTurn(turn(model, { ask: "Make me an app", clarify: true }).req);
    expect(result).toMatchObject({ status: "stopped", committed: false, questions: BARE_QUESTIONS });
    expect(calls).toHaveLength(0);
    // Where nobody can answer (no `clarify`), it is planned like any other.
    const skipped = fakeModel([BRIEF, APP]);
    expect(await runTurn(turn(skipped.model, { ask: "Make me an app" }).req)).toMatchObject({ committed: true });
  });

  it("never asks twice: with an answer, or without clarify, a question is no plan and the app is written anyway", async () => {
    // A question gives no plan, so the planner is asked once more without thinking; then the app is written from the request
    // and the default page.
    const answered = fakeModel([ASK, ASK, APP]);
    const ask = withAnswer("inventory", "Just me");
    const result = await runTurn(turn(answered.model, { ask, clarify: true, answered: "Is this for one person or a team?" }).req);
    expect(result).toMatchObject({ status: "done", committed: true });
    expect(result.questions).toBeUndefined();
    expect(answered.calls[0].messages[1].content).toContain("You may not ask another question");
    expect(answered.calls[1].options).toMatchObject({ thinking: "off", maxTokens: 4000 });
    expect(answered.calls[2].messages[1].content).toBe(`${ask}\n\n${pageText(NEW_STYLE)}`);
    expect(result.draft.app?.turns[0].ask).toBe(ask);

    const off = fakeModel([ASK, ASK, APP]);
    expect(await runTurn(turn(off.model).req)).toMatchObject({ status: "done", committed: true });
  });

  it("never asks on a small-memory model", async () => {
    const { model, calls } = fakeModel([APP]);
    const result = await runTurn(turn(model, { ask: "inventory", clarify: true, contextWindow: 8192 }).req);
    expect(result).toMatchObject({ status: "done", committed: true });
    expect(calls).toHaveLength(1);
  });
});

describe("checking the app against the plan", () => {
  it("reads the DONE WHEN statements of a plan, and of the changes folded into it", () => {
    expect(doneWhen(BRIEF)).toEqual(["Pressing Add raises the count by one.", "The count is still there after the app is opened again."]);
    expect(doneWhen(foldChange(BRIEF, BIG_CHANGE, CHANGE_PLAN))).toHaveLength(3);
    expect(doneWhen("APP: A thing")).toEqual([]);
    const many = `DONE WHEN:\n${Array.from({ length: 30 }, (_, i) => `- Statement ${i}`).join("\n")}`;
    expect(doneWhen(many)).toHaveLength(MAX_DONE_WHEN);
    expect(doneWhen(many).at(-1)).toBe("Statement 29");
  });

  it("builds a review prompt that holds the budget and says so, or none at all", () => {
    const messages = reviewMessages(doneWhen(BRIEF), "<!doctype html><html></html>")!;
    expect(messages[0].content).toBe(reviewSystemPrompt());
    expect(reviewSystemPrompt()).toContain(`${EDIT_PROMPT_TOKEN_BUDGET}-token budget`);
    expect(messages[1].content).toContain("1. Pressing Add raises the count by one.");
    expect(tokens(messages)).toBeLessThanOrEqual(EDIT_PROMPT_TOKEN_BUDGET);
    expect(reviewMessages([], "<!doctype html>")).toBeNull();
    // The largest app that can be kept still gets its review, and its plan with a change.
    expect(reviewMessages(doneWhen(BRIEF), "x".repeat(MAX_SOURCE_BYTES))).not.toBeNull();
    expect(editMessages({ header: { name: "Tally", description: "Count things.", icon: "check", permissions: [] }, turns: [{ ask: "A tally counter" }] }, "x".repeat(MAX_SOURCE_BYTES), "Rename it", undefined, { change: CHANGE_PLAN })[3].content).toContain(CHANGE_PLAN);
    expect(reviewMessages(doneWhen(BRIEF), "x".repeat(216 * 1024))).toBeNull();
    expect(reviewHolds(REVIEW_OK)).toBe(true);
    expect(reviewHolds(`${REVIEW_OK}\n${EDIT}`)).toBe(false);
    expect(reviewHolds("Looks fine to me")).toBe(false);
  });

  it("keeps the app when everything holds, after one review turn with thinking off", async () => {
    const { model, calls } = fakeModel([BRIEF, APP, REVIEW_OK]);
    const { req, lines } = turn(model, { review: true });
    const result = await runTurn(req);
    expect(result).toMatchObject({ status: "done", committed: true });
    expect(calls).toHaveLength(3);
    expect(calls[2].messages[0].content).toBe(reviewSystemPrompt());
    expect(calls[2].options).toMatchObject({ maxTokens: REVIEW_MAX_TOKENS, thinking: "off" });
    expect(result.draft.app?.html).toContain('<button id="add">Add</button>');
    expect(result.draft.app?.turns[0].fixes).toBe(0);
    expect(lines).toContain(PROGRESS.reviewing);
    expect(stepOf(PROGRESS.reviewing)).toBe("checking");
    expect(stepOf(PROGRESS.reviewFix)).toBe("fixing");
  });

  it("applies a fix that fits and still passes the checks and the smoke run", async () => {
    const { model } = fakeModel([BRIEF, APP, EDIT]);
    const smoked: string[] = [];
    const { req, lines } = turn(model, { review: true, smoke: async (html) => { smoked.push(html); return []; } });
    const result = await runTurn(req);
    expect(result).toMatchObject({ status: "done", committed: true });
    expect(result.draft.app?.html).toContain('<button id="add">Add one</button>');
    expect(result.draft.app?.turns[0].fixes).toBe(1);
    expect(smoked).toHaveLength(2);
    expect(lines).toContain(PROGRESS.reviewFix);
  });

  it("hands the smoke run's measured defects that need the script to the review turn as statements to make true", async () => {
    for (const code of ["try.failed", "layout.blank", "js.dialog"]) {
      const { model, calls } = fakeModel([BRIEF, APP, EDIT, APP, APP, APP]);
      const found = [{ code, message: `Measured ${code}.`, severity: "warn" as const }];
      await runTurn(turn(model, { review: true, smoke: async () => found }).req);
      const review = calls[2]?.messages.map((m) => m.content).join("\n") ?? "";
      expect(review, code).toContain(`This measured defect is fixed: Measured ${code}.`);
    }
    const { model, calls } = fakeModel([BRIEF, APP, EDIT, APP, APP, APP]);
    const overlap = [{ code: "layout.overlap", message: "Text overlaps.", severity: "warn" as const }];
    await runTurn(turn(model, { review: true, smoke: async () => overlap }).req);
    expect(calls[2]?.messages.map((m) => m.content).join("\n") ?? "").not.toContain("This measured defect is fixed");
  });

  it("keeps the app as it was when the fix misses, breaks the app, fails the smoke run, or the request fails", async () => {
    const miss = '<<<<<<< SEARCH\n<button id="nope">\n=======\n<button>\n>>>>>>> REPLACE';
    const breaks = '<<<<<<< SEARCH\n<button id="add">Add</button>\n=======\n<button id="add" onclick="go()">Add</button><script src="https://example.com/x.js"></script>\n>>>>>>> REPLACE';
    for (const review of [miss, breaks, "I would change a few things.", new Error("The model is busy."), APP]) {
      const { model, calls } = fakeModel([BRIEF, APP, review]);
      const result = await runTurn(turn(model, { review: true }).req);
      expect(result).toMatchObject({ status: "done", committed: true, problems: [] });
      expect(calls).toHaveLength(3);
      expect(result.draft.app?.html).toContain('<button id="add">Add</button><p id="n">0</p>');
    }
    const { model } = fakeModel([BRIEF, APP, EDIT]);
    let runs = 0;
    const result = await runTurn(turn(model, { review: true, smoke: async () => (runs++ === 0 ? [] : [{ code: "smoke.error", message: "It broke." }]) }).req);
    expect(result).toMatchObject({ status: "done", committed: true });
    expect(result.draft.app?.html).toContain('<button id="add">Add</button>');
  });

  it("keeps the app as it was when the fix makes the worked example fail where it passed", async () => {
    const { model } = fakeModel([BRIEF, APP, EDIT]);
    const failed = { code: "try.failed", message: 'The worked example did not show "1".', severity: "warn" as const };
    const smoke = async (html: string) => (html.includes("Add one") ? [failed] : []);
    const result = await runTurn(turn(model, { review: true, smoke }).req);
    expect(result).toMatchObject({ status: "done", committed: true });
    expect(result.draft.app?.html).toContain('<button id="add">Add</button>');
    expect(result.draft.app?.turns[0].fixes).toBe(0);
  });

  it("is skipped with no plan, on a small-memory model, without review, and when the app already has problems", async () => {
    // No plan, even when asked again without thinking: the app keeps only its look, which has nothing to check.
    const noPlan = fakeModel(["Sure!", "Sure!", APP]);
    await runTurn(turn(noPlan.model, { review: true }).req);
    expect(noPlan.calls).toHaveLength(3);

    const small = fakeModel([APP]);
    await runTurn(turn(small.model, { review: true, contextWindow: 8192 }).req);
    expect(small.calls).toHaveLength(1);

    const off = fakeModel([BRIEF, APP]);
    await runTurn(turn(off.model).req);
    expect(off.calls).toHaveLength(2);

    const broken = fakeModel([BRIEF, APP, EDIT, EDIT]);
    const result = await runTurn(turn(broken.model, { review: true, smoke: async () => [{ code: "smoke.error", message: "It broke." }] }).req);
    expect(result.status).toBe("failed");
    expect(broken.calls.every((c) => c.messages[0].content !== reviewSystemPrompt())).toBe(true);
  });

  it("honours Stop during the review: nothing is committed", async () => {
    const ctl = new AbortController();
    let n = 0;
    const model = async function* (): AsyncIterable<ModelChunk> {
      n += 1;
      if (n === 3) ctl.abort();
      yield { type: "text", text: n === 1 ? BRIEF : n === 2 ? APP : REVIEW_OK };
    };
    const result = await runTurn(turn(model, { review: true, signal: ctl.signal }).req);
    expect(result).toMatchObject({ status: "stopped", committed: false, ask: "A tally counter" });
  });
});

describe("planning a large change", () => {
  it("tells a new feature from a tweak", () => {
    for (const large of [
      BIG_CHANGE,
      "Add due dates and a filter for overdue tasks",
      "Track my weekly totals in a chart",
      "I want to group the entries by category",
      "Let me search the list",
      "Make a new view for the archive",
      "x".repeat(200),
    ]) expect(isLargeChange(large), large).toBe(true);
    for (const small of [
      "Rename the button",
      "Make the title bigger",
      "Change the colour of the add button to green",
      "Add a reset button",
      "Add more padding around the list",
      "Fix the total, it is wrong",
      "Remove the search",
      "Darker",
      "Add tags",
      "",
    ]) expect(isLargeChange(small), small).toBe(false);
  });

  it("plans a short change that reaches what is saved, and leaves the look and the page alone", () => {
    const html = `<script type="application/json" data-mini-tables>{"equipment":{"one":"item","title":"name","fields":{"name":"text!","kind":"choice: Laptop | Monitor | Phone","price":"number","warrantyEnds":"date"}},"repairs":{"one":"repair","title":"problem","fields":{"problem":"text!"}}}</script>`;
    for (const large of [
      "Rename phones to mobile everywhere",
      "Rename phone to mobile",
      "Change Phone to Mobile",
      "Remove the price",
      "Delete the repairs",
      "Take the repairs out again",
      "Remove the warranty ends date",
      "Bulk tick and change",
      "I want to tick several items at once and change them",
      "Let me delete several together",
      "Merge the two kinds, also in the items already saved",
    ]) expect(isLargeChange(large, html), large).toBe(true);
    for (const small of [
      "Rename the button",
      "Rename the app to Gear",
      "Change the name to Office gear",
      "Rename the price column to Cost",
      "Remove the search",
      "Remove the icon beside the price",
      "Change the colour of the phone rows to green",
      "Change the font everywhere to a rounded one",
      "Make the price bold",
      "Move several buttons to the top",
      "Fix the price, it is wrong",
    ]) expect(isLargeChange(small, html), small).toBe(false);
    // Without the file, only the words can say it.
    expect(isLargeChange("Remove the price")).toBe(false);
  });

  it("tells the change planner and the editor how to rename a word of a choice field", () => {
    for (const text of [changeSystemPrompt(), EDIT_INSTRUCTION]) {
      expect(text).toContain("To rename a word of a choice field, keep the old word last in its list and");
      expect(text).toMatch(/records with (?:the old|either) word/);
    }
  });

  it("plans a change that keeps, links or splits things, and says what the app has become since", async () => {
    expect(isLargeChange("Keep contacts as their own list, and link leads to them")).toBe(true);
    const app = (await planned()).app!;
    const turn = { ...app.turns[0], plan: undefined };
    const grown = { turns: [app.turns[0], { ...turn, ask: "Keep contacts as their own list" }, { ...turn, ask: "Rename the title" }], head: 2 };
    expect(storedBrief(grown)).toBe(`${BRIEF}\n\nLATER CHANGE (the person asked: Keep contacts as their own list)`);
  });

  it("tells the change planner what the file holds now, which the plan may have fallen behind", () => {
    const html = `<section data-tab="pipeline"></section><section data-tab="report" hidden></section>
<script type="application/json" data-mini-tables>{"leads":{"one":"lead","title":"company","fields":{"company":"text!","stage":"choice: New | Won"}}}</script>
<script type="text/mini-tool" id="win-rate" data-title="Win rate" data-input='{"month":"text"}'>return { rate: 1 };</script>`;
    const now = appNow(html);
    expect(now).toContain("Views: pipeline, report");
    expect(now).toContain("Table leads: company text!, stage choice (New | Won)");
    expect(now).toContain("Tool win-rate: Win rate (month; reads)");
    expect(appNow("<p>Hi</p>")).toBe("");
    expect(changePlanMessages(BRIEF, BIG_CHANGE, undefined, undefined, now)[1].content).toContain(now);
  });

  it("gives the change planner the stored brief, the change and the budget", () => {
    const [system, user] = changePlanMessages(BRIEF, BIG_CHANGE, ["Never use red"]);
    expect(system.content).toBe(changeSystemPrompt());
    expect(changeSystemPrompt()).toContain(`${EDIT_PROMPT_TOKEN_BUDGET} tokens`);
    for (const part of [BRIEF, BIG_CHANGE, "Never use red"]) expect(user.content).toContain(part);
    const long = Array.from({ length: 4000 }, (_, i) => `Line ${i} of a brief that goes on far too long.`).join("\n");
    expect(tokens(changePlanMessages(long, BIG_CHANGE)) + CHANGE_PLAN_MAX_TOKENS).toBeLessThanOrEqual(EDIT_PROMPT_TOKEN_BUDGET);
    expect(cleanChangePlan(`<think>x</think>\`\`\`\n${CHANGE_PLAN}\n\`\`\``)).toBe(CHANGE_PLAN);
    expect(cleanChangePlan(EDIT)).toBeNull();
    expect(cleanChangePlan("ok")).toBeNull();
    expect(cleanChangePlan(`CHANGE: ${"y".repeat(5000)}`)!.length).toBeLessThanOrEqual(MAX_CHANGE_PLAN_CHARS);
  });

  it("plans a change with what an app can really do, and with the other apps its words name", () => {
    const text = changeSystemPrompt();
    for (const call of ["mini.fetch(", "mini.ask(", "mini.inbox(", "app:reminders", "FileReader"]) expect(text).toContain(call);
    expect(text).not.toMatch(/offline HTML file|No internet/);
    const catalog = readCatalog([{ id: "notes.list.v1", title: "List notes", appName: "Notes", description: "The notes.", sideEffect: "none", handler: "worker" }]);
    expect(changePlanMessages(BRIEF, "Show my notes beside each guest", undefined, catalogText(catalog, "Show my notes beside each guest", true))[1].content).toContain("notes.list.v1");
    expect(catalogText(catalog, "Add a total row", true)).toBe("");
  });

  it("plans a large change with thinking on, sends the plan with the edit, and folds it into the brief", async () => {
    const draft = await planned();
    const { model, calls } = fakeModel([CHANGE_PLAN, EDIT, REVIEW_OK]);
    const { req, lines } = turn(model, { draft, ask: BIG_CHANGE, review: true });
    const result = await runTurn(req);
    expect(result).toMatchObject({ status: "done", committed: true });
    expect(calls).toHaveLength(3);
    expect(calls[0].messages[0].content).toBe(changeSystemPrompt());
    expect(calls[0].options).toMatchObject({ maxTokens: CHANGE_PLAN_MAX_TOKENS, thinking: "on" });
    expect(calls[1].options.thinking).toBe("off");
    expect(calls[1].messages[1].content).toContain(BRIEF);
    expect(calls[1].messages[3].content.endsWith(`${CHANGE_PLAN_INTRO}\n${CHANGE_PLAN}`)).toBe(true);
    // The review reads the change's own DONE WHEN, not the whole app's.
    expect(calls[2].messages[1].content).toContain("1. After a reset the old count shows in the history.");
    expect(calls[2].messages[1].content).not.toContain("Pressing Add raises");
    expect(lines.slice(0, 2)).toEqual([PROGRESS.reading, PROGRESS.planningChange]);
    expect(stepOf(PROGRESS.planningChange)).toBe("reading");
    expect(result.draft.app?.turns[1].plan).toBe(CHANGE_PLAN);
    expect(storedBrief(result.draft.app)).toContain("LATER CHANGE (the person asked: Add a history page that lists every reset)");

    // The next change is sent the brief with that change in it.
    const next = fakeModel([EDIT.replace("Add</button>\n=", "Add one</button>\n=").replace("Add one</button>\n>", "Plus</button>\n>")]);
    await runTurn(turn(next.model, { draft: result.draft, ask: "Rename the button" }).req);
    expect(next.calls[0].messages[1].content).toContain(CHANGE_PLAN);
  });

  it("makes the change from the person's words when the change plan fails, and skips it for small changes and without plan", async () => {
    const draft = await planned();
    for (const first of [new Error("The model is busy."), "ok"]) {
      const { model, calls } = fakeModel([first, EDIT]);
      const result = await runTurn(turn(model, { draft, ask: BIG_CHANGE }).req);
      expect(result).toMatchObject({ status: "done", committed: true });
      expect(calls[1].messages[3].content.endsWith(BIG_CHANGE)).toBe(true);
      expect(result.draft.app?.turns[1].plan).toBeUndefined();
    }
    const off = fakeModel([EDIT]);
    await runTurn(turn(off.model, { draft, ask: BIG_CHANGE, plan: false }).req);
    expect(off.calls).toHaveLength(1);
    const small = fakeModel([EDIT]);
    await runTurn(turn(small.model, { draft, ask: BIG_CHANGE, contextWindow: 8192 }).req);
    expect(small.calls).toHaveLength(1);
  });

  it("stops during change planning without changing anything", async () => {
    const draft = await planned();
    const ctl = new AbortController();
    const model = async function* (): AsyncIterable<ModelChunk> {
      ctl.abort();
      yield { type: "text", text: CHANGE_PLAN };
    };
    const result = await runTurn(turn(model, { draft, ask: BIG_CHANGE, signal: ctl.signal }).req);
    expect(result).toMatchObject({ status: "stopped", committed: false, ask: BIG_CHANGE });
    expect(result.draft).toBe(draft);
  });
});

describe("the page structure", () => {
  it("ends a new app's build prompt with the page for its STYLE line, and never sends the STYLE line itself", async () => {
    const styled = `${BRIEF}\nSTYLE: list-detail rust compact rounded`;
    const { model, calls } = fakeModel([styled, APP]);
    const made = await runTurn(turn(model).req);
    expect(made.status).toBe("done");
    const user = calls[1].messages[1].content;
    expect(user.endsWith(`\n\n${pageText(parseStyle("list-detail rust compact rounded plain soft"))}`)).toBe(true);
    expect(user).not.toContain("STYLE");
    expect(readStyle(made.draft.app?.html ?? "")).toEqual(parseStyle("list-detail rust compact rounded plain soft @mini"));
  });

  it("keeps the brief inside the budget with the page counted first", () => {
    const long = Array.from({ length: 4000 }, (_, i) => `Line ${i} of a brief that goes on far too long.`).join("\n");
    const messages = createMessages("An expense log", undefined, long, parseStyle("dashboard"));
    expect(tokens(messages)).toBeLessThanOrEqual(BUILD_PROMPT_TOKEN_BUDGET);
    expect(messages[1].content.endsWith(pageText(parseStyle("dashboard")))).toBe(true);
  });

  it("gives a small-memory model and an app made without a plan the default page and style, with no model call for it", async () => {
    const small = fakeModel([APP]);
    const made = await runTurn(turn(small.model, { ask: "A habit tracker", contextWindow: 8192 }).req);
    expect(small.calls).toHaveLength(1);
    expect(small.calls[0].messages[1].content).toBe(`A habit tracker\n\n${pageText(NEW_STYLE)}`);
    expect(readStyle(made.draft.app?.html ?? "")).toEqual({ ...NEW_STYLE, of: "mini" });

    const off = fakeModel([APP]);
    const plain = await runTurn(turn(off.model, { plan: false }).req);
    expect(readStyle(plain.draft.app?.html ?? "")).toEqual({ ...NEW_STYLE, of: "mini" });
  });

  it("sends no page on an edit, and keeps the app's style whatever the reply does to its element", async () => {
    const made = await runTurn(turn(fakeModel([`${BRIEF}\nSTYLE: board teal`, APP]).model).req);
    const style = readStyle(made.draft.app?.html ?? "");
    expect(style).toEqual(parseStyle("board teal regular sans plain soft @mini"));
    // A whole-file reply that writes its own style element: the words and the CSS are code's again.
    const forged = APP.replace("<head>", '<head><style data-mini-style="canvas red">body{--accent:#ff00ff}</style>');
    const edit = fakeModel([forged]);
    const edited = await runTurn(turn(edit.model, { draft: made.draft, ask: "Rename the button" }).req);
    expect(JSON.stringify(edit.calls[0].messages)).not.toContain("PAGE (");
    const html = edited.draft.app?.html ?? "";
    expect(readStyle(html)).toEqual(style);
    expect(html).not.toContain("#ff00ff");
    expect(html.match(new RegExp(`<style ${STYLE_ATTR}=`, "g"))).toHaveLength(1);
  });

  it("moves an app to another layout only when a large change's plan picks one, and then sends the new page", async () => {
    const made = await runTurn(turn(fakeModel([BRIEF, APP]).model).req);
    expect(readStyle(made.draft.app?.html ?? "")).toEqual({ ...NEW_STYLE, of: "mini" });
    const edit = fakeModel([`${CHANGE_PLAN}\nSTYLE: board`, EDIT]);
    const changed = await runTurn(turn(edit.model, { draft: made.draft, ask: BIG_CHANGE }).req);
    expect(changed.status).toBe("done");
    const user = edit.calls[1].messages.at(-1)?.content ?? "";
    expect(user).toContain(pageText({ ...NEW_STYLE, layout: "board" }));
    expect(user).not.toContain("STYLE:");
    expect(readStyle(changed.draft.app?.html ?? "")?.layout).toBe("board");
  });

  it("gives an app made before styles none, before or after an edit", async () => {
    const made = await runTurn(turn(fakeModel([APP]).model, { plan: false }).req);
    const old = { ...made.draft, app: { ...made.draft.app!, html: (made.draft.app?.html ?? "").replace(/<style data-mini-style[\s\S]*?<\/style>/, "") } };
    expect(readStyle(old.app.html)).toBeNull();
    const edited = await runTurn(turn(fakeModel([EDIT]).model, { draft: old, ask: "Rename the button" }).req);
    expect(readStyle(edited.draft.app?.html ?? "")).toBeNull();
  });
});

describe("thinking, for planning turns only", () => {
  it("is on for the plan and off for the app", async () => {
    const { model, calls } = fakeModel([BRIEF, APP]);
    await runTurn(turn(model).req);
    expect(calls[0].options).toMatchObject({ thinking: "on", maxTokens: BRIEF_MAX_TOKENS });
    expect(calls[1].options.thinking).toBe("off");
  });

  it("passes the value to the host as CONTRACT § 3 takes it", () => {
    const sent: unknown[] = [];
    const sdk: SdkModel = {
      complete: (req) => { sent.push(req); return (async function* () {})(); },
      catalog: async () => ({ models: [] }),
    };
    const signal = new AbortController().signal;
    hostModel(sdk).complete([{ role: "user", content: "Hi" }], { maxTokens: 10, signal, temperature: 0.4, thinking: "on" });
    expect(sent[0]).toMatchObject({ thinking: "on" });
  });

  it("ignores reasoning chunks and strips reasoning written into the text", async () => {
    expect(stripThinking(`<think>Who is it for?</think>${BRIEF}`)).toBe(BRIEF);
    expect(stripThinking(`<thinking>\nA\n</thinking>\n${BRIEF}`).trim()).toBe(BRIEF);
    expect(stripThinking(`reasoning with no open tag</think>${BRIEF}`)).toBe(BRIEF);
    expect(stripThinking(`${BRIEF}<think>cut off`)).toBe(BRIEF);
    expect(cleanBrief(`<think>APP: not this one, it is only a thought that runs long enough to pass for a brief.</think>\n${BRIEF}`)).toBe(BRIEF);
    expect(cleanBrief("<think>never closed, so there is no plan here at all, however long the thought goes on and on")).toBeNull();

    const chunks = [{ type: "thinking", text: "Let me think." } as unknown as ModelChunk, { type: "text", text: BRIEF } as ModelChunk, { type: "done" } as ModelChunk];
    const { model, calls } = fakeModel([chunks, APP]);
    const result = await runTurn(turn(model).req);
    expect(result.draft.app?.turns[0].plan).toBe(BRIEF);
    expect(calls[1].messages[1].content).not.toContain("Let me think.");
  });
});
