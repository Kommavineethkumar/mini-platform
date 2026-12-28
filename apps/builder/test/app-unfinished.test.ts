// Work that was cut off (docs/design/builder-go-on.md): what a turn keeps as it goes, and how the next one goes on from it.
import type { ModelChunk } from "@mini/sdk";
import { describe, expect, it } from "vitest";
import { draftOf } from "../src/core/blueprints";
import { DONE, foundWords } from "../src/core/app/doneWords";
import { ModelAccessError, type ModelOptions, PROGRESS, runTurn, type TurnRequest } from "../src/core/app/engine";
import type { PromptMessage, RepairProblem } from "../src/core/app/prompt";
import { cutWords, keepable, type KeptWork, keptWords, readKept, toKeep, type Unfinished } from "../src/core/app/unfinished";

const HEADER = '@@APP {"name":"Tally","description":"Count things","icon":"box","permissions":[]}';
const pad = Array.from({ length: 60 }, (_, i) => `<p>Line ${i} of the page, with a few words in it.</p>`).join("\n");
const page = (label = "Add") => `<!doctype html>\n<html lang="en">\n<head><title>Tally</title></head>\n<body>\n<main>\n<h1>Tally</h1>\n<button id="add">${label}</button>\n<p id="count">0</p>\n${pad}\n</main>\n<script>\nconst out = document.getElementById("count");\ndocument.getElementById("add").addEventListener("click", () => {\n  out.textContent = String(Number(out.textContent) + 1);\n});\n</script>\n</body>\n</html>`;
const REPLY = `@@SAY Made a tally.\n${HEADER}\n${page()}`;
const PLAN = "APP: Tally - counts things\nFOR: people who count\nDATA: one number\nSCREEN: a big number and Add\nDONE WHEN:\n- Pressing Add shows 1";
const edit = (search: string, replace: string) => `<<<<<<< SEARCH\n${search}\n=======\n${replace}\n>>>>>>> REPLACE`;

type Reply = string | { text: string; end: Error };
function fake(replies: readonly Reply[]) {
  const calls: PromptMessage[][] = [];
  const model = async function* (messages: PromptMessage[], _o: ModelOptions): AsyncIterable<ModelChunk> {
    const r = replies[calls.length];
    calls.push(messages);
    if (r === undefined) throw new Error(`No reply for call ${calls.length}`);
    const text = typeof r === "string" ? r : r.text;
    for (let i = 0; i < text.length; i += 400) yield { type: "text", text: text.slice(i, i + 400) };
    if (typeof r !== "string") throw r.end;
    yield { type: "done" };
  };
  return { model, calls };
}
const gone = () => Object.assign(new Error("The model is busy."), { code: "upstream_error", detail: { attempts: 4 } });

/** One turn with what it kept, did and said. */
async function turn(replies: readonly Reply[], more: Partial<TurnRequest> = {}) {
  const { model, calls } = fake(replies);
  const lines: string[] = [], did: string[] = [];
  let work: KeptWork = {};
  const req: TurnRequest = { draft: draftOf("focus"), ask: "A tally counter", model, signal: new AbortController().signal, emit: (l) => lines.push(l), onDone: (l) => did.push(l), onKeep: (w) => { work = w; }, ...more };
  const out = await runTurn(req).then((result) => ({ result, error: undefined }), (error: unknown) => ({ result: undefined, error }));
  return { ...out, calls, lines, did, work: () => work };
}
const problem: RepairProblem = { code: "js.error", message: "The app hit an error: x is not defined", severity: "error" } as RepairProblem;

describe("a turn that is cut off", () => {
  it("keeps the plan, then what is written, and the next one writes the rest of it", async () => {
    const at = Math.floor(REPLY.length * 0.6);
    const first = await turn([PLAN, { text: REPLY.slice(0, at), end: new Error("The connection was lost.") }], { plan: true });
    expect(first.error).toBeInstanceOf(Error);
    expect(first.work().plan).toContain("APP: Tally");
    expect(first.work().reply).toBe(REPLY.slice(0, at));
    expect(first.did).toEqual([DONE.planned]);

    const next = await turn([REPLY.slice(at)], { plan: true, resume: keepable(first.work()) ?? undefined });
    expect(next.calls).toHaveLength(1);
    expect(next.calls[0]?.at(-1)?.content).toContain("Go on from the exact next character");
    expect(next.lines).toContain(PROGRESS.writingOn);
    expect(next.lines).not.toContain(PROGRESS.planning);
    expect(next.result?.status).toBe("done");
    expect(next.result?.draft.app?.html).toContain("Line 59 of the page");
    expect(next.result?.draft.app?.turns[0]?.plan).toContain("APP: Tally");
  });

  it("writes it again from the plan when the rest does not come", async () => {
    const next = await turn(["", REPLY], { plan: true, resume: { plan: PLAN, reply: REPLY.slice(0, 900) } });
    expect(next.result?.status).toBe("done");
    expect(next.calls.length).toBeGreaterThan(1);
  });

  it("starts with the checks when a version was there", async () => {
    let runs = 0;
    const smoke = async (html: string) => { runs++; return html.includes("fixed()") ? [] : [problem]; };
    const first = await turn([PLAN, REPLY, { text: "", end: gone() }], { plan: true, smoke });
    expect(first.error).toBeInstanceOf(Error);
    expect(first.did).toEqual([DONE.planned, DONE.wrote, foundWords([problem])]);
    const kept = keepable(first.work());
    expect(kept?.version?.header.name).toBe("Tally");
    expect(kept?.works).toBeUndefined();
    expect(kept?.reply).toBeUndefined();

    runs = 0;
    const next = await turn([edit("<h1>Tally</h1>", "<h1>Tally</h1><!-- fixed() -->")], { plan: true, smoke, resume: JSON.parse(JSON.stringify(kept)) });
    expect(runs).toBeGreaterThan(0);
    expect(next.result?.status).toBe("done");
    expect(next.result?.draft.app?.turns[0]).toMatchObject({ say: "Made a tally.", status: "done" });
    expect(next.did).toEqual([DONE.planned, foundWords([problem]), DONE.starts]);
  });

  it("goes on with a change the same way, and leaves the app as it was until it is ready", async () => {
    const made = await turn([REPLY]);
    const draft = made.result?.draft;
    if (!draft) throw new Error("no app");
    const change = `@@SAY Renamed it.\n${edit("<h1>Tally</h1>", `<h1>Counter</h1>\n${pad}`)}`;
    const cut = change.slice(0, change.length - 40);
    const next = await turn([change.slice(change.length - 40)], { draft, ask: "Call it Counter", resume: { reply: cut } });
    expect(next.result?.draft.app?.html).toContain("<h1>Counter</h1>");
    expect(next.did).toEqual([DONE.wroteChange, DONE.checked]);
  });
});

describe("an app that works when the model stops answering", () => {
  const plan = { plan: true, review: true, smoke: async () => [] };
  it("is kept, and says that the last checks were cut short", async () => {
    const t = await turn([PLAN, REPLY, { text: "", end: gone() }], plan);
    expect(t.result?.committed).toBe(true);
    expect(t.result?.status).toBe("done");
    expect(t.result?.cutShort).toBe(true);
    // Nothing more is asked of a model that Mini already asked four times.
    expect(t.calls).toHaveLength(3);
  });
  it("is kept too when the model is refused by then", async () => {
    const t = await turn([PLAN, REPLY, { text: "", end: Object.assign(new Error("Not allowed."), { code: "denied_by_rule" }) }], plan);
    expect(t.result?.committed).toBe(true);
    expect(t.result?.cutShort).toBe(true);
  });
  it("still ends the turn when it is refused before there is one, with the plan kept", async () => {
    const t = await turn([PLAN, { text: "", end: Object.assign(new Error("Not allowed."), { code: "denied_by_rule" }) }], plan);
    expect(t.error).toBeInstanceOf(ModelAccessError);
    expect(keepable(t.work())).toEqual({ plan: t.work().plan });
  });
  it("says nothing of it when every check was made", async () => {
    const t = await turn([PLAN, REPLY, "@@OK"], plan);
    expect(t.result?.cutShort).toBeUndefined();
  });
});

describe("what is kept", () => {
  const now = 1_700_000_000_000;
  const u: Unfinished = { ask: "Lend out bikes", at: now, plan: PLAN, reply: REPLY.slice(0, 900) };
  it("leaves out what cannot be gone on with", () => {
    expect(keepable({ plan: PLAN, reply: "<!doctype" })).toEqual({ plan: PLAN });
    expect(keepable({ plan: PLAN, reply: `<think>${"hm ".repeat(400)}` })).toEqual({ plan: PLAN });
    expect(keepable({ reply: "short" })).toBeNull();
    expect(toKeep({ ask: "x", at: now })).toBeNull();
  });
  it("fits under one key: what is written goes first, the plan stays", () => {
    expect(toKeep({ ...u, reply: "x".repeat(1_000_000) })).toEqual({ ask: u.ask, at: now, plan: PLAN });
  });
  it("is read back only for the version it was made on, and not after a month", () => {
    const back = JSON.parse(JSON.stringify(u));
    expect(readKept(back, undefined, now)).toEqual(u);
    expect(readKept(back, "sha1", now)).toBeNull();
    expect(readKept({ ...back, base: "sha1" }, "sha1", now)?.base).toBe("sha1");
    expect(readKept(back, undefined, now + 31 * 24 * 3_600_000)).toBeNull();
    for (const bad of [null, "x", {}, { ...back, plan: 3 }, { ...back, version: { html: 1 } }]) expect(readKept(bad, undefined, now)).toBeNull();
  });
  it("is said in plain words: what happened, what is there, what Go on does", () => {
    expect(cutWords({ why: "failed", message: "Your AI model didn't answer.", plan: PLAN }, true)).toEqual({ head: "Your app isn't finished yet", body: "Your AI model didn't answer. The plan for the app is ready. Go on starts writing from it." });
    expect(cutWords({ why: "stopped", reply: "a\n".repeat(120) }, false)).toEqual({ head: "You stopped this change", body: "Part of the change is written, about 120 lines. Your app is as it was. Go on writes the rest." });
    expect(cutWords({ works: true, plan: PLAN }, true).head).toBe("Mini closed before the app was ready");
    expect(keptWords({ reply: "x", whole: true }, true)).toBe("The app is written and not tried yet.");
  });
});
