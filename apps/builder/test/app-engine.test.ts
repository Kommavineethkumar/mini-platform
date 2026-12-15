import type { ModelChunk } from "@mini/sdk";
import { describe, expect, it } from "vitest";
import { draftOf } from "../src/core/blueprints";
import { MAX_PROBLEM_REPAIRS, ModelAccessError, type ModelOptions, PROGRESS, runTurn, type SmokeProblem, type TurnRequest } from "../src/core/app/engine";
import { maxTokens, type PromptMessage, REQUEST_OPTIONS, SMALL_MEMORY_NOTE } from "../src/core/app/prompt";
import type { Draft } from "../src/core/types";

const HEADER = '@@APP\n{"name":"Tally","description":"Count things.","icon":"check","permissions":[]}\n@@END';
const page = (label: string, pad = "") => `<!doctype html>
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
<button id="add">${label}</button>
<p id="count">0</p>${pad}
</main>
<script>
const out = document.getElementById("count");
document.getElementById("add").addEventListener("click", () => {
  out.textContent = String(Number(out.textContent) + 1);
});
</script>
</body>
</html>`;
const fullReply = (pad = "") => `@@SAY Made a tally.\n${HEADER}\n${page("Add", pad)}`;
const edit = (search: string, replace: string) => `<<<<<<< SEARCH\n${search}\n=======\n${replace}\n>>>>>>> REPLACE`;

interface Call {
  messages: PromptMessage[];
  options: ModelOptions;
}

/** A fake model: each call yields the next reply in chunks of `size` characters. */
function fakeModel(replies: readonly (string | ModelChunk[])[], size = 500) {
  const calls: Call[] = [];
  const model = async function* (messages: PromptMessage[], options: ModelOptions): AsyncIterable<ModelChunk> {
    const reply = replies[calls.length];
    calls.push({ messages, options });
    if (reply === undefined) throw new Error(`No reply scripted for call ${calls.length}`);
    if (typeof reply !== "string") {
      yield* reply;
      return;
    }
    for (let i = 0; i < reply.length; i += size) yield { type: "text", text: reply.slice(i, i + size) };
    yield { type: "done" };
  };
  return { model, calls };
}

function request(draft: Draft, ask: string, model: TurnRequest["model"], extra: Partial<TurnRequest> = {}) {
  const lines: string[] = [];
  const req: TurnRequest = { draft, ask, model, signal: new AbortController().signal, emit: (line) => lines.push(line), ...extra };
  return { req, lines };
}

async function created(): Promise<Draft> {
  const { model } = fakeModel([fullReply()]);
  const { req } = request(draftOf("focus"), "A tally counter", model);
  const result = await runTurn(req);
  expect(result.status).toBe("done");
  return result.draft;
}

describe("runTurn", () => {
  it("creates an app, emitting progress in order and ending with Done", async () => {
    const reply = fullReply(`\n<p>${"Notes go here.\n".repeat(300)}</p>`);
    const { model, calls } = fakeModel([reply]);
    const { req, lines } = request(draftOf("focus"), "A tally counter", model);
    const result = await runTurn(req);

    expect(result.status).toBe("done");
    expect(result.committed).toBe(true);
    expect(result.ask).toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(lines[0]).toBe(PROGRESS.reading);
    expect(lines[1]).toBe(PROGRESS.writing);
    const counted = lines.slice(2, -1);
    expect(counted.length).toBeGreaterThanOrEqual(2);
    for (const line of counted) expect(line).toMatch(/^Writing the app… \(\d+ lines\)$/);
    expect(lines.at(-1)).toBe(PROGRESS.done);

    const app = result.draft.app;
    expect(app?.turns).toHaveLength(1);
    expect(app?.turns[0]).toMatchObject({ ask: "A tally counter", say: "Made a tally.", status: "done", fixes: 0 });
    expect(app?.header.name).toBe("Tally");
    expect(app?.html).toContain('data-mini-bridge');
  });

  it("passes maxTokens per §1.4 and the request options", async () => {
    const draft = await created();
    const source = draft.app?.html ?? "";
    const { model, calls } = fakeModel([edit("<h1>Tally</h1>", "<h1>My tally</h1>")]);
    const { req } = request(draft, "Rename the heading", model);
    const result = await runTurn(req);

    expect(result.status).toBe("done");
    expect(calls[0].options).toMatchObject({ ...REQUEST_OPTIONS, maxTokens: maxTokens(source) });
    expect(calls[0].options.maxTokens).toBe(9000);
    expect(result.draft.app?.html).toContain("<h1>My tally</h1>");
    expect(result.draft.app?.turns).toHaveLength(2);
  });

  it("makes exactly one repair turn when an edit misses", async () => {
    const draft = await created();
    const miss = edit("<h1>Counter</h1>", "<h1>Score</h1>");
    const { model, calls } = fakeModel([miss, edit("<h1>Tally</h1>", "<h1>Score</h1>")]);
    const { req, lines } = request(draft, "Call it Score", model);
    const result = await runTurn(req);

    expect(calls).toHaveLength(2);
    expect(lines).toContain(PROGRESS.editMiss);
    expect(calls[1].messages.at(-1)?.content).toContain("Some edit blocks did not match");
    expect(result.status).toBe("done");
    expect(result.draft.app?.html).toContain("<h1>Score</h1>");
    expect(result.draft.app?.turns.at(-1)?.fixes).toBe(1);

    const twice = fakeModel([miss, miss, miss]);
    const again = await runTurn(request(draft, "Call it Score", twice.model).req);
    expect(twice.calls).toHaveLength(2);
    expect(again).toMatchObject({ status: "failed", committed: false, ask: "Call it Score" });
    expect(again.draft).toBe(draft);
  });

  it("makes at most two repair turns for smoke errors, then keeps what works as failed", async () => {
    const draft = await created();
    const { model, calls } = fakeModel([
      edit("<h1>Tally</h1>", "<h1>Count</h1>"),
      edit("<h1>Count</h1>", "<h1>Count!</h1>"),
      edit("<h1>Count!</h1>", "<h1>Count!!</h1>"),
      edit("<h1>Count!!</h1>", "<h1>never asked</h1>"),
    ]);
    const problem: SmokeProblem = { code: "js.error", message: "out is null", after: "Add" };
    let smokes = 0;
    const smoke = async () => {
      smokes += 1;
      return [problem, { code: "layout.small", message: "A button is too small.", severity: "warn" as const }];
    };
    const { req, lines } = request(draft, "Rename it Count", model, { smoke });
    const result = await runTurn(req);

    expect(calls).toHaveLength(1 + MAX_PROBLEM_REPAIRS);
    expect(smokes).toBe(1 + MAX_PROBLEM_REPAIRS);
    expect(lines.filter((line) => line === "Fixing a problem: out is null")).toHaveLength(MAX_PROBLEM_REPAIRS);
    expect(calls[1].messages.at(-1)?.content).toContain('js.error: out is null (after clicking "Add")');
    expect(result.status).toBe("failed");
    expect(result.committed).toBe(true);
    expect(result.problems).toEqual([{ code: "js.error", message: "out is null", after: "Add" }]);
    expect(result.draft.app?.turns.at(-1)).toMatchObject({ status: "failed", fixes: MAX_PROBLEM_REPAIRS });
    expect(result.draft.app?.html).toContain("<h1>Count!!</h1>");
    expect(lines.at(-1)).toBe(PROGRESS.done);
  });

  it("stops on abort: status stopped, nothing committed, the ask handed back", async () => {
    const draft = await created();
    const controller = new AbortController();
    const model = async function* (): AsyncIterable<ModelChunk> {
      yield { type: "text", text: "@@SAY Working on it\n" };
      controller.abort();
      yield { type: "text", text: "<<<<<<< SEARCH\n" };
    };
    const { req } = request(draft, "Add a reset button", model, { signal: controller.signal });
    const result = await runTurn(req);

    expect(result).toMatchObject({ status: "stopped", committed: false, ask: "Add a reset button" });
    expect(result.draft).toBe(draft);
    expect(result.draft.app?.turns).toHaveLength(1);
  });

  it("raises ModelAccessError for the access error codes, with the host's message", async () => {
    for (const code of ["capability_not_granted", "capability_not_declared", "denied_by_rule"]) {
      const { model } = fakeModel([[{ type: "error", error: { code, message: "Builder may not use models." } }]]);
      const run = runTurn(request(draftOf("focus"), "A tally counter", model).req);
      await expect(run).rejects.toBeInstanceOf(ModelAccessError);
      await expect(run).rejects.toMatchObject({ code, message: "Builder may not use models." });
    }
    const thrown = async function* (): AsyncIterable<ModelChunk> {
      yield { type: "text", text: "" };
      throw Object.assign(new Error("Not granted."), { code: "capability_not_granted" });
    };
    await expect(runTurn(request(draftOf("focus"), "A tally", thrown).req)).rejects.toBeInstanceOf(ModelAccessError);

    const upstream = fakeModel([[{ type: "error", error: { code: "upstream_error", message: "The provider is down." } }]]);
    const failed = runTurn(request(draftOf("focus"), "A tally", upstream.model).req);
    await expect(failed).rejects.not.toBeInstanceOf(ModelAccessError);
    await expect(failed).rejects.toThrow("The provider is down.");
  });

  it("retries a cut-off first reply once with the truncated repair", async () => {
    const cut = fullReply().replace("</html>", "");
    const { model, calls } = fakeModel([cut, fullReply()]);
    const result = await runTurn(request(draftOf("focus"), "A tally counter", model).req);

    expect(calls).toHaveLength(2);
    expect(calls[1].messages.at(-1)?.content).toContain("Your reply was cut off");
    expect(result.status).toBe("done");
  });

  it("derives capabilities from the code and asks before an edit adds one", async () => {
    const draft = await created();
    const save = edit('const out = document.getElementById("count");', 'const out = document.getElementById("count");\nlocalStorage.setItem("seen", "1");');
    const asked: string[][] = [];
    const declined = await runTurn(
      request(draft, "Remember it", fakeModel([save]).model, {
        approve: async (added) => {
          asked.push([...added]);
          return false;
        },
      }).req,
    );
    expect(asked).toEqual([["storage.kv"]]);
    expect(declined).toMatchObject({ status: "stopped", committed: false, ask: "Remember it" });

    const allowed = await runTurn(request(draft, "Remember it", fakeModel([save]).model, { approve: async () => true }).req);
    expect(allowed.status).toBe("done");
    expect(allowed.draft.app?.header.permissions).toEqual(["storage.kv"]);
    expect(allowed.draft.app?.turns.at(-1)?.added).toEqual(["storage.kv"]);
  });

  it("notes a small-memory model and refuses to send a source over 12 KB to it", async () => {
    const { model } = fakeModel([fullReply()]);
    const small = await runTurn(request(draftOf("focus"), "A tally counter", model, { contextWindow: 8192 }).req);
    expect(small.notes).toContain(SMALL_MEMORY_NOTE);
    expect(small.status).toBe("done");

    const big = { ...small.draft, app: small.draft.app && { ...small.draft.app, html: small.draft.app.html + " ".repeat(13 * 1024) } };
    const never = fakeModel([]);
    const refused = await runTurn(request(big, "Add a reset", never.model, { contextWindow: 8192 }).req);
    expect(never.calls).toHaveLength(0);
    expect(refused).toMatchObject({ status: "failed", committed: false, ask: "Add a reset" });
  });
});
