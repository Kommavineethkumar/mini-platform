import type { ModelChunk } from "@mini/sdk";
import { describe, expect, it } from "vitest";
import { draftOf } from "../src/core/blueprints";
import { type ModelOptions, runTurn, type TurnRequest } from "../src/core/app/engine";
import type { PromptMessage } from "../src/core/app/prompt";
import { STEPS_ASK_CHANGE, STEPS_ASK_NEW, type StepsRead } from "../src/core/planSteps";
import type { Draft } from "../src/core/types";

// Steps made for each build (Labs, `labsPlanSteps`): the engine's side of it.

const HEADER = '@@APP\n{"name":"Tally","description":"Count things.","icon":"check","permissions":[]}\n@@END';
const PLAN = '@@STEPS {"name":"Tally","for":"Count things","icon":"check","steps":["Lay out the counter","Make the button count"]}';
const page = (pad = "") => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Tally</title>
<style>
body { margin: 0; font-family: system-ui; }
</style>
</head>
<body>
<main>
<h1>Tally</h1>
<button id="add">Add</button>
<p id="count">0</p>${pad}
</main>
<!-- @@STEP 2 -->
<script>
// @@STEP 2
const out = document.getElementById("count");
document.getElementById("add").addEventListener("click", () => {
  out.textContent = String(Number(out.textContent) + 1);
});
</script>
</body>
</html>`;
const plain = `@@SAY Made a tally.\n${HEADER}\n${page().replace("<!-- @@STEP 2 -->\n", "").replace("// @@STEP 2\n", "")}`;
const planned = (pad = "") => `${PLAN}\n@@SAY Made a tally.\n${HEADER}\n@@STEP 1\n${page(pad)}`;
const edit = (search: string, replace: string) => `<<<<<<< SEARCH\n${search}\n=======\n${replace}\n>>>>>>> REPLACE`;

function fakeModel(replies: readonly string[], size = 97) {
  const calls: { messages: PromptMessage[]; options: ModelOptions }[] = [];
  const model = async function* (messages: PromptMessage[], options: ModelOptions): AsyncIterable<ModelChunk> {
    const reply = replies[calls.length];
    calls.push({ messages, options });
    if (reply === undefined) throw new Error(`No reply scripted for call ${calls.length}`);
    for (let i = 0; i < reply.length; i += size) yield { type: "text", text: reply.slice(i, i + size) };
    yield { type: "done" };
  };
  return { model, calls };
}

function request(draft: Draft, ask: string, model: TurnRequest["model"], extra: Partial<TurnRequest> = {}): TurnRequest {
  return { draft, ask, model, signal: new AbortController().signal, emit: () => {}, ...extra };
}

async function created(): Promise<Draft> {
  const { model } = fakeModel([plain]);
  const result = await runTurn(request(draftOf("focus"), "A tally counter", model));
  expect(result.status).toBe("done");
  return result.draft;
}

describe("runTurn with steps", () => {
  it("asks for steps only when the callback is given", async () => {
    const off = fakeModel([plain]);
    await runTurn(request(draftOf("focus"), "A tally counter", off.model));
    const offText = off.calls[0].messages.map((m) => m.content).join("\n");
    expect(offText).not.toContain("@@STEPS");

    const on = fakeModel([planned()]);
    await runTurn(request(draftOf("focus"), "A tally counter", on.model, { steps: () => {} }));
    const last = on.calls[0].messages.filter((m) => m.role === "user").at(-1);
    expect(last?.content.endsWith(STEPS_ASK_NEW)).toBe(true);
    expect(on.calls[0].messages.filter((m) => m.content.includes("@@STEPS"))).toHaveLength(1);
    // Everything else is the same request.
    expect(on.calls[0].messages.map((m) => m.content.replace(`\n\n${STEPS_ASK_NEW}`, ""))).toEqual(off.calls[0].messages.map((m) => m.content));
  });

  it("asks a change for its own steps, under the change", async () => {
    const draft = await created();
    const { model, calls } = fakeModel([`@@STEPS {"steps":["Rename the heading","Tidy up"]}\n@@STEP 1\n${edit("<h1>Tally</h1>", "<h1>Score</h1>")}\n@@STEP 2\n`]);
    const result = await runTurn(request(draft, "Call it Score", model, { steps: () => {} }));
    expect(calls[0].messages.at(-1)?.content.endsWith(STEPS_ASK_CHANGE)).toBe(true);
    expect(result.status).toBe("done");
    expect(result.draft.app?.html).toContain("<h1>Score</h1>");
    expect(result.draft.app?.lastReply).not.toContain("@@STEP");
  });

  it("is not asked of a small-memory model", async () => {
    const { model, calls } = fakeModel([plain]);
    await runTurn(request(draftOf("focus"), "A tally counter", model, { steps: () => {}, contextWindow: 8000 }));
    expect(calls[0].messages.some((m) => m.content.includes("@@STEPS"))).toBe(false);
  });

  it("strips the step lines from the app and the stored reply, and reports the plan and each step", async () => {
    const seen: StepsRead[] = [];
    const { model } = fakeModel([planned(`\n<p>${"Notes go here.\n".repeat(80)}</p>`)]);
    const result = await runTurn(request(draftOf("focus"), "A tally counter", model, { steps: (r) => seen.push(r) }));
    expect(result.status).toBe("done");
    const app = result.draft.app;
    expect(app?.html).not.toContain("@@STEP");
    expect(app?.lastReply).toBeDefined();
    expect(app?.lastReply).not.toContain("@@STEP");
    expect(app?.lastReply).toContain("@@SAY Made a tally.");
    expect(app?.turns[0].say).toBe("Made a tally.");

    const withPlan = seen.filter((r) => r.plan);
    expect(withPlan.length).toBeGreaterThan(0);
    expect(withPlan[0].plan).toMatchObject({ name: "Tally", icon: "check", steps: ["Lay out the counter", "Make the button count"] });
    const ats = seen.map((r) => r.at);
    expect(ats).toContain(0);
    expect(ats.at(-1)).toBe(1);
    for (let i = 1; i < ats.length; i++) expect(ats[i]).toBeGreaterThanOrEqual(ats[i - 1]);
    // Ink grows between markers, reported in steps of at least 400 characters (or a change of step).
    expect(seen.some((r) => r.at === 0 && r.ink >= 400)).toBe(true);
  });

  it("still builds when the reply has no steps line, and says there is no plan", async () => {
    const seen: StepsRead[] = [];
    const { model } = fakeModel([plain]);
    const result = await runTurn(request(draftOf("focus"), "A tally counter", model, { steps: (r) => seen.push(r) }));
    expect(result.status).toBe("done");
    expect(result.draft.app?.header.name).toBe("Tally");
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((r) => r.plan === null && r.at === -1)).toBe(true);
  });

  it("never feeds a repair turn to the press", async () => {
    const draft = await created();
    const seen: StepsRead[] = [];
    const miss = `@@STEPS {"steps":["Rename it","Tidy up"]}\n@@STEP 1\n${edit("<h1>Counter</h1>", "<h1>Score</h1>")}`;
    const fix = `@@STEP 2\n${edit("<h1>Tally</h1>", "<h1>Score</h1>")}`;
    const { model, calls } = fakeModel([miss, fix]);
    const result = await runTurn(request(draft, "Call it Score", model, { steps: (r) => seen.push(r) }));
    expect(calls).toHaveLength(2);
    expect(result.status).toBe("done");
    expect(result.draft.app?.html).toContain("<h1>Score</h1>");
    expect(result.draft.app?.lastReply).not.toContain("@@STEP");
    expect(seen.every((r) => r.at <= 0)).toBe(true);
  });
});
