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
  pageText,
  type PromptMessage,
  SIZE_TARGET_TEXT,
  systemPrompt,
} from "../src/core/app/prompt";
import { storedBrief } from "../src/core/app/plan";
import { ACCENTS, DEFAULT_STYLE, DENSITIES, DISPLAYS, GROUNDS, LAYOUTS, parseStyle, readStyle, SHAPES, styleLine } from "../src/core/app/look";
import { tryLines } from "../src/core/app/planread";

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

/** The look of a new app whose plan names none (vibe/styles.ts `styleFor`). */
const NEW_STYLE = { ...DEFAULT_STYLE, ground: "plain", shape: "soft" } as const;

describe("the meta-prompt", () => {
  it("tells the planner what Mini offers and how to call it, and leaves sizes and budgets to code", () => {
    const text = briefSystemPrompt();
    for (const part of ["localStorage", '"app:"', "mini.notify", '"storage.kv"', '"notify"', "no plain fetch", "than mini.fetch ("]) expect(text).toContain(part);
    expect(text).not.toContain(SIZE_TARGET_TEXT);
    expect(text).not.toContain(`${BUILD_PROMPT_TOKEN_BUDGET}`);
    for (const heading of ["APP:", "FOR:", "DATA:", "SCREEN:", "FEATURES:", "RULES:", "MINI:", "SWAPPED:", "DONE WHEN:"]) expect(text).toContain(`\n${heading}`);
    // The output format lists every heading once, in this order.
    const order = ["APP", "FOR", "DATA", "VIEWS", "STYLE", "SCREEN", "FEATURES", "RULES", "STATES", "SAMPLE", "MINI", "SWAPPED", "DONE WHEN"];
    const at = order.map((heading) => text.indexOf(`\n${heading}: <`));
    expect(at.every((n) => n > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(BUILD_PROMPT_TOKEN_BUDGET).toBe(32000);
    expect(estimateTokens(text) + BRIEF_MAX_TOKENS).toBeLessThan(BUILD_PROMPT_TOKEN_BUDGET);
  });

  it("asks for one focal result, one primary action and the rest in More, in a short SCREEN line", () => {
    const text = briefSystemPrompt();
    expect(text).toContain("5. Name the one thing the person needs to see or do first.");
    expect(text).toContain("Omit optional extras before adding another toolbar.");
    expect(text).toContain("A small tool is one view with 3–5 linked actions, finished.");
    expect(text).toContain("SCREEN: <main object, labelled result, primary action, selected item if any>");
    expect(text).toContain("FEATURES: <action → state change → visible result, including invalid input and recovery>");
    expect(text).not.toContain("search, dates, statuses, history and summaries");
  });

  it("asks for a worked example with exact values, its inverse, and optional TRY steps in the smoke run's grammar", () => {
    const text = briefSystemPrompt();
    expect(text).toContain("before -> action -> after, one failure or Undo, and a reopen");
    expect(text).toContain("DONE WHEN: <one worked example with exact values, one failure or undo, one reopen check>");
    expect(text).toContain("SAMPLE: <up to four realistic examples in DATA format, or none. Supply real game content separately.");
    expect(text).toMatch(/TRY: <only when the worked example takes a few clicks/);
    // The example TRY block in the prompt is one the smoke run can read.
    const example = text.slice(text.lastIndexOf("Example:\npress"));
    expect(tryLines(`TRY:\n${example.replace("Example:\n", "")}`)).toHaveLength(5);
  });

  it("asks the planner for one STYLE line of table values and a LOOK in plain words, and nothing else about looks", () => {
    const text = briefSystemPrompt();
    expect(text).toContain(`STYLE: <${LAYOUTS.join("|")}> <#rrggbb|${ACCENTS.join("|")}> <${DENSITIES.join("|")}> <${DISPLAYS.join("|")}> <${GROUNDS.join("|")}> <${SHAPES.join("|")}>`);
    expect(text).toContain("LOOK: <");
    // What the person named, or the house style they work in, wins over the planner's choice (vibe/styles.ts holds it in code).
    expect(text).toContain("When the person or their house style names one, that wins.");
    // The example lines are ones that code reads whole.
    const lines = [...text.matchAll(/^[\w ]+: ((?:focus|list-detail|board|dashboard|canvas) #[0-9a-f]{6} .+)$/gm)].map((m) => m[1] ?? "");
    expect(lines.length).toBeGreaterThanOrEqual(4);
    for (const line of lines) expect(styleLine(parseStyle(line))).toBe(line);
    expect(text).not.toContain("layout, colour, size or typeface, pick the closest value");
    expect(text).not.toContain("RECIPE");
    expect(text).not.toContain("art director");
  });

  it("sends the request and the person's notes to the planner", () => {
    const [system, user] = briefMessages("A tally counter", ["Never use red"]);
    expect(system).toEqual({ role: "system", content: briefSystemPrompt() });
    expect(user.content).toContain("A tally counter");
    expect(user.content).toContain("Never use red");
  });

  it("puts the brief below the person's own words, then the page structure, and never the STYLE line", () => {
    const [system, user] = createMessages("A tally counter", undefined, `${BRIEF}\nSTYLE: board teal compact book`, parseStyle("board teal compact book"));
    expect(system.content).toBe(systemPrompt());
    expect(user.content.startsWith(`A tally counter\n\n${BRIEF_INTRO}\n${BRIEF}`)).toBe(true);
    expect(user.content).not.toContain("STYLE");
    expect(user.content.endsWith(`\n\n${pageText(parseStyle("board"))}`)).toBe(true);
    expect(createMessages("A tally counter")[1].content).toBe(`A tally counter\n\n${pageText(DEFAULT_STYLE)}`);
  });

  it("keeps the whole build prompt inside the budget by cutting the brief at a line end", () => {
    const long = Array.from({ length: 4000 }, (_, i) => `Line ${i} of a brief that goes on far too long.`).join("\n");
    const messages = createMessages("A tally counter", undefined, long);
    const total = messages.reduce((n, m) => n + estimateTokens(m.content), 0);
    expect(total).toBeLessThanOrEqual(BUILD_PROMPT_TOKEN_BUDGET);
    expect(messages[1].content).toContain("Line 0 of a brief");
    expect(messages[1].content).toMatch(/far too long\.\n\nPAGE/);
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
    // The plan, then the build: no separate style turn. The STYLE line is read by code and never sent to the builder.
    const { model, calls } = fakeModel([`${BRIEF}\nSTYLE: board teal compact book`, APP]);
    const { req, lines } = turn(model);
    const result = await runTurn(req);

    expect(result).toMatchObject({ status: "done", committed: true });
    expect(calls).toHaveLength(2);
    expect(calls[0].messages[0].content).toBe(briefSystemPrompt());
    expect(calls[0].options.maxTokens).toBe(BRIEF_MAX_TOKENS);
    expect(calls[1].messages[0].content).toBe(systemPrompt());
    expect(calls[1].messages[1].content).toContain(BRIEF);
    expect(calls[1].messages[1].content).not.toContain("STYLE");
    expect(calls[1].messages[1].content).toContain(pageText(parseStyle("board teal compact book plain soft")));
    expect(readStyle(result.draft.app?.html ?? "")).toEqual(parseStyle("board teal compact book plain soft @mini")); // Mini standard takes the look the plan chose
    expect(lines.slice(0, 3)).toEqual([PROGRESS.reading, PROGRESS.planning, PROGRESS.writing]);
    // The person's own words are what the turn keeps, not the brief.
    expect(result.draft.app?.turns[0].ask).toBe("A tally counter");
  });

  it("makes a new app in the style it is given, and the person's own words come first", async () => {
    const house = { id: "house", name: "House", look: { accent: "#0e7490", density: "compact" }, rules: ["Say technician"] } as const;
    const made = async (ask: string, line: string) => { const { model } = fakeModel([`${BRIEF}\nSTYLE: ${line}`, APP]); return readStyle((await runTurn({ ...turn(model).req, ask, house })).draft.app?.html ?? ""); };
    expect(await made("A tally counter", "board teal")).toEqual(parseStyle("board #0e7490 compact sans plain soft @house"));
    expect(await made("A tally counter in dark green", "board #14532d")).toEqual(parseStyle("board #14532d compact sans plain soft @house"));
    expect(await made("A tally counter, colourful", "board")).toEqual(parseStyle("board #0e7490 compact sans plain soft @house"));
  });

  it("writes the app from the request alone, in the default style, when the plan fails or says nothing", async () => {
    const failed = [new Error("The model is busy."), [{ type: "error", message: "No answer." } as ModelChunk]];
    // A plan that says nothing is asked for once more (see below); one that fails is not.
    const scripts = [...failed.map((first) => [first, APP]), ["Sure!", "Sure!", APP]];
    for (const script of scripts) {
      const { model, calls } = fakeModel(script);
      const result = await runTurn(turn(model).req);
      expect(result).toMatchObject({ status: "done", committed: true });
      expect(calls).toHaveLength(script.length);
      const build = calls.at(-1)?.messages[1].content ?? "";
      expect(build).toBe(`A tally counter\n\n${pageText(NEW_STYLE)}`);
      expect(readStyle(result.draft.app?.html ?? "")).toEqual({ ...NEW_STYLE, of: "mini" });
    }
  });

  it("asks for the plan once more, without thinking, when thinking used up the first reply", async () => {
    const thoughtOnly = [{ type: "thinking", text: "Who is it for? ".repeat(50) } as unknown as ModelChunk, { type: "done" } as ModelChunk];
    const { model, calls } = fakeModel([thoughtOnly, BRIEF, APP]);
    const result = await runTurn(turn(model).req);
    expect(result).toMatchObject({ status: "done", committed: true });
    expect(calls).toHaveLength(3);
    expect(calls[1].messages).toEqual(calls[0].messages);
    expect(calls[1].options).toMatchObject({ thinking: "off", maxTokens: 4000 });
    expect(storedBrief(result.draft.app)?.endsWith(BRIEF)).toBe(true);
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
