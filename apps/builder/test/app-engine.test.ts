import { failedWords } from "../src/core/app/failedWords";
import type { ModelChunk } from "@mini/sdk";
import { describe, expect, it } from "vitest";
import { draftOf } from "../src/core/blueprints";
import {
  MAX_POLISH_ROUNDS,
  MAX_PROBLEM_REPAIRS,
  ModelAccessError,
  type ModelOptions,
  POLISH_MIN_SCORE,
  PROGRESS,
  runTurn,
  type SmokeProblem,
  type TurnRequest,
} from "../src/core/app/engine";
import { applyHand, pageOf } from "../src/core/hand";
import { estimateTokens, maxTokens, POLISH_INSTRUCTION, type PromptMessage, REQUEST_OPTIONS, SMALL_MEMORY_NOTE } from "../src/core/app/prompt";
import { undo } from "../src/core/app/history";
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
    expect(calls[0].options.maxTokens).toBe(22000);
    expect(result.draft.app?.html).toContain("<h1>My tally</h1>");
    expect(result.draft.app?.turns).toHaveLength(2);
  });

  it("renames the app and changes its icon when the reply says so, and the heading follows by itself", async () => {
    const draft = { ...(await created()), name: "Tally" };
    const { model, calls } = fakeModel(["@@SAY Renamed it.\n@@NAME “Score keeper”\n@@ICON calendar"]);
    const result = await runTurn(request(draft, "Call it Score keeper, with a calendar icon", model).req);
    expect(calls).toHaveLength(1);
    expect(result.status).toBe("done");
    expect(result.draft.name).toBe("Score keeper");
    expect(result.draft.app?.header).toMatchObject({ name: "Score keeper", icon: "cal" });
    expect(result.draft.app?.html).toContain("<h1>Score keeper</h1>");
    expect(result.draft.app?.turns.at(-1)?.naming?.from.name).toBe("Tally");
  });

  it("tells the model the name and icon the person sees, and a change that says nothing of them keeps both", async () => {
    const draft = { ...(await created()), name: "My scores", icon: { glyph: "truck", colour: "#0b7069" } };
    const { model, calls } = fakeModel([edit("<h1>Tally</h1>", "<h1>Total</h1>"), `@@ICON star\n${edit("<h1>Total</h1>", "<h1>Sum</h1>")}`]);
    const first = await runTurn(request(draft, "Say Total", model).req);
    expect(JSON.stringify(calls[0].messages)).toContain('name\\":\\"My scores');
    expect(first.draft).toMatchObject({ name: "My scores", icon: draft.icon });
    expect(first.draft.app?.turns.at(-1)?.naming).toBeUndefined();
    // A new symbol by asking takes the place of the one chosen by hand; the colour chosen by hand stays.
    const second = await runTurn(request(first.draft, "Use a star icon", model).req);
    expect(second.draft).toMatchObject({ name: "My scores", icon: { glyph: "star", colour: "#0b7069" } });
  });

  it("keeps what was changed by hand when the model leaves it out, and tells it of that", async () => {
    const draft = await created(), app = draft.app as NonNullable<typeof draft.app>, page = pageOf(app.html);
    const { html } = applyHand(page, [{ k: "look", at: { src: page.indexOf("<h1"), rel: "" }, name: "Heading: Tally", look: { size: 40 }, shape: {} }]);
    const tag = /<h1[^>]*>Tally<\/h1>/.exec(html)?.[0] as string;
    const { model, calls } = fakeModel([edit(tag, "<h1>Total</h1>")]);
    const { draft: next } = await runTurn(request({ ...draft, app: { ...app, html } }, "Say Total", model).req);
    expect(JSON.stringify(calls[0].messages)).toContain("MADE BY HAND");
    expect(next.app?.html).toMatch(/<h1 data-hand="[^"]+">Total<\/h1>/);
    expect(next.app?.html).toContain("font-size: 40px");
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
    expect(lines.filter((line) => line === "Fixing a problem: The app ran into an error when it was tried")).toHaveLength(MAX_PROBLEM_REPAIRS);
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

  describe("a reply that can't be used", () => {
    const change = edit('<button id="add">Add</button>', '<button id="add">Add one</button>');

    it("asks once more by itself: a change answered with nothing, with words alone, or cut off", async () => {
      const draft = await created();
      for (const [first, told] of [["", null], ["Sure, the button says Add one now.", "no edits"], [change.slice(0, change.indexOf("Add one")), "stops before its REPLACE"]] as const) {
        const never: string[] = first && told !== "no edits" ? [""] : [];
        const { model, calls } = fakeModel([first, ...never, change]);
        const { req, lines } = request(draft, "Say Add one on the button", model);
        const result = await runTurn(req);
        expect(result, String(told)).toMatchObject({ status: "done", committed: true });
        expect(result.draft.app?.html).toContain("Add one</button>");
        expect(lines).toContain(PROGRESS.askingAgain);
        const again = calls.at(-1)?.messages ?? [];
        // No empty words of the model are sent back to it: some services refuse those.
        expect(again.every((m) => m.content.trim() !== "")).toBe(true);
        if (told) expect(again.at(-1)?.content).toContain(told);
        else expect(again).toEqual(calls[0].messages);
      }
    });

    it("asks once more when the edits put back what was there, and says that nothing changed when they do again", async () => {
      const draft = await created();
      const same = `@@SAY Made the button blue.\n${edit('<button id="add">Add</button>', '<button id="add">Add</button>')}`;
      const { model, calls } = fakeModel([same, change]);
      const { req, lines } = request(draft, "Say Add one on the button", model);
      expect(await runTurn(req)).toMatchObject({ status: "done", committed: true });
      expect(lines).toContain(PROGRESS.askingAgain);
      expect(calls[1].messages.at(-1)?.content).toContain("leave the file exactly as it was");
      const twice = await runTurn(request(draft, "Make the button blue", fakeModel([same, same]).model).req);
      expect(twice).toMatchObject({ status: "failed", committed: false });
      expect(twice.draft.app?.turns).toHaveLength(1);
      expect(failedWords(twice.problems[0], true)).toContain("changed nothing in your app");
      // An answer to a question that comes with such an edit is an answer.
      expect(await runTurn(request(draft, "What does this button count?", fakeModel([same]).model).req)).toMatchObject({ status: "done", committed: true });
    });

    it("asks no change of a question that was answered in words", async () => {
      const draft = await created();
      const { model, calls } = fakeModel(["It counts how often the button was pressed.", change]);
      const result = await runTurn(request(draft, "What does this button count?", model).req);
      expect(calls).toHaveLength(1);
      expect(result.draft.app?.html).toBe(draft.app?.html);
      expect(await runTurn(request(draft, "Can you say Add one on the button?", fakeModel(["Sure, it does now.", change]).model).req)).toMatchObject({ status: "done", committed: true });
    });

    it("asks once more for a new app too, and no more than once", async () => {
      const { model, calls } = fakeModel(["", fullReply()]);
      expect(await runTurn(request(draftOf("focus"), "A tally counter", model).req)).toMatchObject({ status: "done", committed: true });
      expect(calls).toHaveLength(2);
      const draft = await created();
      const still = fakeModel(["", "Done!", change]);
      const result = await runTurn(request(draft, "Say Add one on the button", still.model).req);
      expect(still.calls).toHaveLength(2);
      expect(result).toMatchObject({ status: "failed", committed: false, ask: "Say Add one on the button" });
      expect(result.draft.app?.html).toBe(draft.app?.html);
    });
  });

  describe("a reply that is cut off", () => {
    const whole = fullReply();
    /** The reply up to the end of `mark`, and the rest of it. */
    const cutAfter = (mark: string, from = whole): [string, string] => {
      const at = from.indexOf(mark) + mark.length;
      return [from.slice(0, at), from.slice(at)];
    };
    const build = async (replies: Parameters<typeof fakeModel>[0], extra: Partial<TurnRequest> = {}) => {
      const { model, calls } = fakeModel(replies);
      const seen: string[] = [];
      const { req, lines } = request(draftOf("focus"), "A tally counter", model, { onReply: (text) => seen.push(text), ...extra });
      return { result: await runTurn(req), calls, seen, lines };
    };
    let html = "";
    it("(what it makes in one go)", async () => {
      const { result } = await build([whole]);
      html = result.draft.app!.html;
      expect(html).toContain("addEventListener");
    });

    it("goes on from the exact place, in the script and inside a line", async () => {
      for (const mark of ['getElementById("count");\n', "out.textContent = Str", "</script>\n"]) {
        const [first, rest] = cutAfter(mark);
        const { result, calls, seen } = await build([first, rest]);
        expect(calls).toHaveLength(2);
        expect(calls[1].messages.at(-2)).toEqual({ role: "assistant", content: first });
        expect(calls[1].messages.at(-1)?.content).toContain("Go on from the exact next character");
        expect(calls[1].messages.at(-1)?.content.endsWith(first.slice(-100))).toBe(true);
        expect(result).toMatchObject({ status: "done", committed: true });
        expect(result.draft.app?.html).toBe(html);
        expect(result.draft.app?.turns[0]).toMatchObject({ say: "Made a tally.", fixes: 0 });
        // Watch it work sees one reply that grows, not a second one.
        expect(seen.at(-1)).toBe(whole);
      }
    });

    it("goes on twice, and takes lines said again once", async () => {
      const [first, rest] = cutAfter("const out = doc");
      const [second, third] = cutAfter("=> {\n", rest);
      const { result, calls } = await build([first, `const out = doc${second}`, `document.getElementById("add").addEventListener("click", () => {\n${third}`]);
      expect(calls).toHaveLength(3);
      expect(result.status).toBe("done");
      expect(result.draft.app?.html).toBe(html);
    });

    it("uses a complete file when the model starts over", async () => {
      const [first] = cutAfter("const out = doc");
      for (const again of [whole, page("Add")]) {
        const { result, calls } = await build([first, again]);
        expect(calls).toHaveLength(2);
        expect(result.draft.app?.html).toBe(html);
        expect(result.draft.app?.header.name).toBe("Tally");
      }
    });

    it("asks for the whole file, shorter, when it never ends, and keeps nothing when that is cut off too", async () => {
      const [first] = cutAfter("const out = doc");
      const { result, calls } = await build([first, "ument;\nfoo();\n", "bar();\n", whole]);
      expect(calls).toHaveLength(4);
      expect(calls[3].messages.at(-1)?.content).toContain("Reply again with the whole file, shorter");
      expect(calls[3].messages.at(-2)?.content).toBe(first);
      expect(result.status).toBe("done");
      const never = await build([first, "ument;\nfoo();\n", "bar();\n", first]);
      expect(never.calls).toHaveLength(4);
      expect(never.result).toMatchObject({ status: "failed", committed: false, ask: "A tally counter" });
    });

    it("does not go on where the rest cannot fit: a small memory, a full window, a file at its limit", async () => {
      const [first] = cutAfter("const out = doc");
      const big = `${whole.slice(0, whole.indexOf("</main>"))}${"<p>More</p>\n".repeat(8150)}`;
      for (const [cut, extra] of [[first, { contextWindow: 8192 }], [big, { contextWindow: 40000 }], [big, {}]] as const) {
        const { result, calls } = await build([cut, whole], extra);
        expect(calls).toHaveLength(2);
        expect(calls[1].messages.at(-1)?.content).toContain("Reply again with the whole file, shorter");
        expect(result.status).toBe("done");
      }
    });

    it("asks for no more than the file may still hold", async () => {
      const big = `${whole.slice(0, whole.indexOf("</main>"))}${"<p>More</p>\n".repeat(7000)}`;
      const { calls, result } = await build([big, "</main>\n<script>\ndocument.title = \"Tally\";\n</script>\n</body>\n</html>"]);
      expect(calls).toHaveLength(2);
      expect(calls[1].options.maxTokens).toBeLessThan(8000);
      expect(calls[1].messages.reduce((n, m) => n + estimateTokens(m.content), 0)).toBeLessThanOrEqual(48000);
      expect(calls[1].messages.at(-1)?.content).toMatch(/End the file within \d+ KB more\./);
      expect(result.status).toBe("done");
    });

    it("believes the host that it was cut off, when the page has </html> in its own script", async () => {
      const own = whole.replace("const out =", 'const report = "<html><body>" + document.title + "</body></html>";\nconst out =');
      const [first, rest] = cutAfter("out.textContent = Str", own);
      const cut: ModelChunk[] = [{ type: "text", text: first }, { type: "done", stopReason: "length" }];
      const { result, calls } = await build([cut, rest]);
      expect(calls).toHaveLength(2);
      expect(result.status).toBe("done");
      expect(result.draft.app?.html).toContain("Number(out.textContent) + 1");
      // With no end after going on, the whole file is asked for, not edits to half of it.
      const half: ModelChunk[] = [{ type: "text", text: "ing(1);\n" }, { type: "done", stopReason: "length" }];
      const never = await build([cut, half, half, whole]);
      expect(never.calls[3].messages.at(-1)?.content).toContain("Reply again with the whole file, shorter");
      expect(never.result.status).toBe("done");
      // One that ends where it should is whole, whatever the reason says.
      expect((await build([[{ type: "text", text: whole }, { type: "done", stopReason: "length" }]])).calls).toHaveLength(1);
    });

    it("goes on with the edits of a change", async () => {
      const draft = await created();
      const edits = `${edit("<h1>Tally</h1>", "<h1>My tally</h1>")}\n${edit('<p id="count">0</p>', '<p id="count">0</p>\n<p>Press Add for each one.</p>')}`;
      const at = edits.indexOf("<p>Press");
      const last = edits.lastIndexOf("<<<<<<< SEARCH");
      // The rest of the block, or that block started again.
      for (const more of [edits.slice(at), edits.slice(last)]) {
        const { model, calls } = fakeModel([edits.slice(0, at), more]);
        const result = await runTurn(request(draft, "Say what to press", model).req);
        expect(calls).toHaveLength(2);
        expect(result.status).toBe("done");
        expect(result.draft.app?.html).toContain("<h1>My tally</h1>");
        expect(result.draft.app?.html).toContain("Press Add for each one.");
      }
    });
  });

  it("says it is writing when the writing request goes out, not at its first word", async () => {
    const { req, lines } = request(draftOf("focus"), "A tally counter", async function* (): AsyncIterable<ModelChunk> {
      expect(lines.at(-1)).toBe(PROGRESS.writing);
      yield { type: "text", text: fullReply() };
    });
    expect((await runTurn(req)).status).toBe("done");
    expect(lines.filter((line) => line === PROGRESS.writing)).toHaveLength(1);
  });

  it("changes what the app says it is for when the reply says so, and Undo takes it back", async () => {
    const draft = await created();
    const { model } = fakeModel([`@@ABOUT Count anything, one press at a time.\n${edit("<h1>Tally</h1>", "<h1>Counter</h1>")}`, "@@ABOUT Only this."]);
    const first = await runTurn(request(draft, "Call it counting everywhere", model).req);
    expect(first.draft.app?.header).toMatchObject({ description: "Count anything, one press at a time." });
    expect(undo(first.draft.app!).header.description).toBe("Count things.");
    const second = await runTurn(request(first.draft, "Say it shorter", model).req);
    expect(second.draft.app?.header.description).toBe("Only this.");
    expect(second.draft.app?.html).toBe(first.draft.app?.html);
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

    // One that grew with a roomy model: not sent to a model that could not hold it and answer.
    const grown = { ...small.draft, app: small.draft.app && { ...small.draft.app, html: small.draft.app.html + " ".repeat(100 * 1024) } };
    const tight = await runTurn(request(grown, "Add a reset", never.model, { contextWindow: 65536 }).req);
    expect(never.calls).toHaveLength(0);
    expect(tight.problems[0]?.message).toContain("larger than your AI model can take in at once");
    const roomy = fakeModel(["@@OK", "@@OK", "@@OK"]);
    await runTurn(request(grown, "Add a reset", roomy.model, { contextWindow: 200_000 }).req);
    expect(roomy.calls[0]?.messages.at(-1)?.content).toMatch(/SIZE: the file is 1\d\d KB and may be up to 160 KB/);
  });
});

describe("a look the model writes itself", () => {
  const ownLook = '<style data-mini-look="layout=focus">:root { --page: #001133; --text: #ffffff; }</style>';

  it("is removed on an edit of an app that has no look", async () => {
    const draft = await created();
    const { model } = fakeModel([`@@SAY Made it dark blue.\n${edit("<head>", `<head>\n${ownLook}`)}`]);
    const result = await runTurn(request(draft, "make it dark blue", model).req);
    expect(result.status).toBe("done");
    expect(result.draft.app?.html).not.toContain("data-mini-look");
    expect(result.draft.app?.html).not.toContain("#001133");
  });

  it("is removed from a new app built without a plan, even with no closing tag", async () => {
    const reply = `@@SAY Made a tally.\n${HEADER}\n${page("Add").replace("<head>", `<head>\n${ownLook}\n<style data-mini-look>:root{--accent:#ff0000}`)}`;
    const { model } = fakeModel([reply]);
    const result = await runTurn(request(draftOf("focus"), "A tally counter", model).req);
    expect(result.status).toBe("done");
    expect(result.draft.app?.html).not.toContain("data-mini-look");
    expect(result.draft.app?.html).not.toContain("#001133");
  });
});

describe("polish", () => {
  const overlap: SmokeProblem = { code: "layout.overlap", message: 'Text overlaps other text: "Tally" and "0".', severity: "warn" };
  const tidy = edit("<h1>Tally</h1>", "<h1>Tidy</h1>");

  it("makes one polish turn for a new app whose smoke run finds text on text, and keeps it when the score drops", async () => {
    expect(MAX_POLISH_ROUNDS).toBe(1);
    const { model, calls } = fakeModel([fullReply(), tidy]);
    const smoke = async (html: string) => (html.includes("<h1>Tidy</h1>") ? [] : [overlap]);
    const { req, lines } = request(draftOf("focus"), "A tally counter", model, { smoke });
    const result = await runTurn(req);

    expect(calls).toHaveLength(2);
    expect(lines).toContain(PROGRESS.polishing);
    // A fresh conversation: the build prompt, the current file and the findings.
    expect(calls[1].messages).toHaveLength(2);
    expect(calls[1].messages[1].content).toContain(POLISH_INSTRUCTION);
    expect(calls[1].messages[1].content).toContain(`- ${overlap.message}`);
    expect(result.status).toBe("done");
    expect(result.draft.app?.html).toContain("<h1>Tidy</h1>");
    expect(result.draft.app?.turns[0].fixes).toBe(1);
  });

  it("drops the polish when the score does not drop or the polish adds an error", async () => {
    for (const after of [[overlap], [{ code: "js.error", message: "out is null" }]] as SmokeProblem[][]) {
      const { model, calls } = fakeModel([fullReply(), tidy]);
      const smoke = async (html: string) => (html.includes("<h1>Tidy</h1>") ? after : [overlap]);
      const result = await runTurn(request(draftOf("focus"), "A tally counter", model, { smoke }).req);
      expect(calls).toHaveLength(2);
      expect(result.status).toBe("done");
      expect(result.draft.app?.html).toContain("<h1>Tally</h1>");
      expect(result.draft.app?.turns[0].fixes).toBe(0);
    }
  });

  it("waits while the smoke run finds something only a script change clears, and never polishes for it alone", async () => {
    // A worked example that fails, an empty first screen or a chart with no marks goes to the review turn, not to polish; while
    // one is open, polish does not run even for heavy layout warnings.
    for (const code of ["try.failed", "layout.blank", "layout.nomarks", "layout.plot"]) {
      const open: SmokeProblem = { code, message: "Needs the script.", severity: "warn" };
      for (const found of [[open], [overlap, open]]) {
        const { model, calls } = fakeModel([fullReply(), tidy]);
        const result = await runTurn(request(draftOf("focus"), "A tally counter", model, { smoke: async () => found }).req);
        expect(calls).toHaveLength(1);
        expect(result.status).toBe("done");
      }
    }
  });

  it("drops a polish after which the smoke run finds something new for the review turn", async () => {
    const failed: SmokeProblem = { code: "try.failed", message: 'The worked example did not show "1".', severity: "warn" };
    const { model, calls } = fakeModel([fullReply(), tidy]);
    const smoke = async (html: string) => (html.includes("<h1>Tidy</h1>") ? [failed] : [overlap]);
    const result = await runTurn(request(draftOf("focus"), "A tally counter", model, { smoke }).req);
    expect(calls).toHaveLength(2);
    expect(result.draft.app?.html).toContain("<h1>Tally</h1>");
  });

  it("is skipped under the minimum score, without a smoke run, and on an edit", async () => {
    expect(POLISH_MIN_SCORE).toBe(2);
    const small: SmokeProblem = { code: "layout.small", message: "A button is too small.", severity: "warn" };
    const quiet = fakeModel([fullReply()]);
    await runTurn(request(draftOf("focus"), "A tally counter", quiet.model, { smoke: async () => [small] }).req);
    expect(quiet.calls).toHaveLength(1);

    // An alert() needs a script change, so it never starts a polish turn (the review turn gets it).
    const alerting = `@@SAY Made a tally.\n${HEADER}\n${page("Add").replace("<script>", '<script>\nalert("Hi");')}`;
    const unsmoked = fakeModel([alerting]);
    const made = await runTurn(request(draftOf("focus"), "A tally counter", unsmoked.model).req);
    expect(unsmoked.calls).toHaveLength(1);
    expect(made.status).toBe("done");

    const draft = await created();
    const edited = fakeModel([edit("<h1>Tally</h1>", "<h1>Count</h1>"), tidy]);
    await runTurn(request(draft, "Call it Count", edited.model, { smoke: async () => [overlap] }).req);
    expect(edited.calls).toHaveLength(1);
  });
});

describe("the context window", () => {
  it("clamps the reply limit so the prompt and the reply fit, with room to spare", async () => {
    const { model, calls } = fakeModel([fullReply()]);
    await runTurn(request(draftOf("focus"), "A tally counter", model, { contextWindow: 20000 }).req);
    const prompt = estimateTokens(calls[0].messages.map((m) => m.content).join("\n"));
    expect(calls[0].options.maxTokens).toBe(Math.max(1024, Math.min(maxTokens(""), 20000 - prompt - 512)));
    expect(calls[0].options.maxTokens).toBeLessThan(maxTokens(""));

    const roomy = fakeModel([fullReply()]);
    await runTurn(request(draftOf("focus"), "A tally counter", roomy.model, { contextWindow: 65536 }).req);
    expect(roomy.calls[0].options.maxTokens).toBe(maxTokens(""));
  });
});

describe("runTurn: the kit helpers", () => {
  const helperReply = `@@SAY Made a list.\n${HEADER}\n${page("Add")
    .replace("<script>\n", '<script>\nconst items = load("app:items", demo([{ name: "Rent" }]));\nsave("items", real(items));\nwindow.made = uid();\n')}`;
  const scriptOf = (html: string) => /<script>([\s\S]*?)<\/script>/.exec(html)?.[1] ?? "";

  it("keeps a new app with the helpers its script calls, once, and they run", async () => {
    const { model } = fakeModel([helperReply]);
    const result = await runTurn(request(draftOf("focus"), "A list", model, { smoke: async () => [] }).req);
    expect(result.status).toBe("done");
    const html = result.draft.app?.html ?? "";
    for (const name of ["uid", "load", "save", "demo", "real"]) expect(html.match(new RegExp(`function ${name}\\(`, "g"))).toHaveLength(1);
    expect(html).not.toContain("function days(");

    const store = new Map<string, string>();
    const shim = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    const win: { made?: string } = {};
    const el = { textContent: "0", addEventListener: () => undefined };
    new Function("localStorage", "window", "document", scriptOf(html))(shim, win, { getElementById: () => el });
    expect(typeof win.made).toBe("string");
    expect([...store.keys()]).toEqual(["app:items"]);

    const { model: editor } = fakeModel([edit("<h1>Tally</h1>", "<h1>My list</h1>")]);
    const edited = await runTurn(request(result.draft, "Rename the heading", editor).req);
    expect(edited.status).toBe("done");
    expect(edited.draft.app?.html.match(/function uid\(/g)).toHaveLength(1);
  });
});
