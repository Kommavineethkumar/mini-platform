// Plan first: the meta-prompt turn that works a person's sentence out into a full build brief before a new app is written.
import type { ModelChunk } from "@mini/sdk";
import { describe, expect, it } from "vitest";
import { draftOf } from "../src/core/blueprints";
import { type ModelOptions, PROGRESS, runTurn, type TurnRequest } from "../src/core/app/engine";
import {
  BRIEF_INTRO,
  BRIEF_MAX_TOKENS,
  BUILD_PROMPT_TOKEN_BUDGET,
  briefMessages,
  briefSystemPrompt,
  cleanBrief,
  createMessages,
  estimateTokens,
  fitBrief,
  type PromptMessage,
  systemPrompt,
} from "../src/core/app/prompt";

const BRIEF = `APP: Tally - Count things as they happen.
FOR: Anyone counting visitors at a door.
DATA: count (number, default 0), saved under "app:count".
FEATURES: 1. Add one. 2. Reset, with undo.
DONE WHEN: The count is still there after the app is opened again.`;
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

interface Call {
  messages: PromptMessage[];
  options: ModelOptions;
}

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

describe("the meta-prompt", () => {
  it("tells the planner what Mini offers, how to call it, and the token budget", () => {
    const text = briefSystemPrompt();
    for (const part of ["localStorage", '"app:"', "mini.notify", '"storage.kv"', '"notify"', "no plain fetch", "mini.net.fetch(url)", "16 KB", `${BUILD_PROMPT_TOKEN_BUDGET} tokens`]) expect(text).toContain(part);
    for (const heading of ["APP:", "FOR:", "DATA:", "SCREEN:", "FEATURES:", "RULES:", "MINI:", "SWAPPED:", "DONE WHEN:"]) expect(text).toContain(`\n${heading}`);
    expect(BUILD_PROMPT_TOKEN_BUDGET).toBe(16000);
    expect(estimateTokens(text) + BRIEF_MAX_TOKENS).toBeLessThan(BUILD_PROMPT_TOKEN_BUDGET);
  });

  it("sends the request and the person's notes to the planner", () => {
    const [system, user] = briefMessages("A tally counter", ["Never use red"]);
    expect(system).toEqual({ role: "system", content: briefSystemPrompt() });
    expect(user.content).toContain("A tally counter");
    expect(user.content).toContain("Never use red");
  });

  it("puts the brief below the person's own words and tells the builder the budget", () => {
    const [system, user] = createMessages("A tally counter", undefined, BRIEF);
    expect(system.content).toBe(systemPrompt());
    expect(user.content.startsWith("A tally counter\n\n")).toBe(true);
    expect(user.content).toContain(BRIEF_INTRO);
    expect(BRIEF_INTRO).toContain(`${BUILD_PROMPT_TOKEN_BUDGET}-token budget`);
    expect(user.content.endsWith(BRIEF)).toBe(true);
    expect(createMessages("A tally counter")[1].content).toBe("A tally counter");
  });

  it("keeps the whole build prompt inside the budget by cutting the brief at a line end", () => {
    const long = Array.from({ length: 4000 }, (_, i) => `Line ${i} of a brief that goes on far too long.`).join("\n");
    const messages = createMessages("A tally counter", undefined, long);
    const total = messages.reduce((n, m) => n + estimateTokens(m.content), 0);
    expect(total).toBeLessThanOrEqual(BUILD_PROMPT_TOKEN_BUDGET);
    expect(messages[1].content).toContain("Line 0 of a brief");
    expect(messages[1].content).toMatch(/far too long\.$/);
    expect(fitBrief(BRIEF, BUILD_PROMPT_TOKEN_BUDGET)).toBe("");
    expect(fitBrief(BRIEF, 0)).toBe(BRIEF);
  });

  it("reads a planning reply: fences and anything that is already an app are cut", () => {
    expect(cleanBrief(`\`\`\`text\n${BRIEF}\n\`\`\``)).toBe(BRIEF);
    expect(cleanBrief(`${BRIEF}\n\n${APP}`)).toBe(BRIEF);
    expect(cleanBrief(APP)).toBeNull();
    expect(cleanBrief("  Sure!  ")).toBeNull();
  });
});

describe("runTurn with plan", () => {
  it("plans first, then writes the app from the brief", async () => {
    const { model, calls } = fakeModel([BRIEF, APP]);
    const { req, lines } = turn(model);
    const result = await runTurn(req);

    expect(result).toMatchObject({ status: "done", committed: true });
    expect(calls).toHaveLength(2);
    expect(calls[0].messages[0].content).toBe(briefSystemPrompt());
    expect(calls[0].options.maxTokens).toBe(BRIEF_MAX_TOKENS);
    expect(calls[1].messages[0].content).toBe(systemPrompt());
    expect(calls[1].messages[1].content).toContain(BRIEF);
    expect(lines.slice(0, 3)).toEqual([PROGRESS.reading, PROGRESS.planning, PROGRESS.writing]);
    // The person's own words are what the turn keeps, not the brief.
    expect(result.draft.app?.turns[0].ask).toBe("A tally counter");
  });

  it("writes the app from the request alone when the plan fails or says nothing", async () => {
    for (const first of [new Error("The model is busy."), "Sure!", [{ type: "error", message: "No answer." } as ModelChunk]]) {
      const { model, calls } = fakeModel([first, APP]);
      const result = await runTurn(turn(model).req);
      expect(result).toMatchObject({ status: "done", committed: true });
      expect(calls[1].messages[1].content).toBe("A tally counter");
    }
  });

  it("does not plan for a change to an app, for a small-memory model, or when plan is off", async () => {
    const small = fakeModel([APP]);
    await runTurn(turn(small.model, { contextWindow: 8192 }).req);
    expect(small.calls).toHaveLength(1);

    const off = fakeModel([APP]);
    const made = await runTurn(turn(off.model, { plan: false }).req);
    expect(off.calls).toHaveLength(1);

    const edit = fakeModel(['<<<<<<< SEARCH\n<button id="add">Add</button>\n=======\n<button id="add">Add one</button>\n>>>>>>> REPLACE']);
    const changed = await runTurn(turn(edit.model, { draft: made.draft, ask: "Rename the button" }).req);
    expect(edit.calls).toHaveLength(1);
    expect(changed.status).toBe("done");
  });

  it("stops during planning without writing anything", async () => {
    const ctl = new AbortController();
    const model = async function* (): AsyncIterable<ModelChunk> {
      ctl.abort();
      yield { type: "text", text: BRIEF };
    };
    const result = await runTurn(turn(model, { signal: ctl.signal }).req);
    expect(result).toMatchObject({ status: "stopped", committed: false, ask: "A tally counter" });
  });
});
