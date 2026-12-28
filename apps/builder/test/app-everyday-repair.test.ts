import type { ModelChunk } from "@mini/sdk";
import { describe, expect, it } from "vitest";
import { MAX_EVERYDAY_REPAIRS, runTurn, type SmokeProblem, type TurnRequest } from "../src/core/app/engine";
import { reviveApp } from "../src/core/app/history";
import type { PromptMessage } from "../src/core/app/prompt";
import { problemWords } from "../src/core/app/problemWords";
import { draftOf } from "../src/core/blueprints";
import type { Draft } from "../src/core/types";

// A made app that starts but does not work when it is used: the engine has it fixed, tries it again, and says what is left.

const HEADER = '@@APP\n{"name":"Tally","description":"Count things.","icon":"check","permissions":[]}\n@@END';
const page = (mark: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Tally</title>
</head>
<body>
<main>
<h1>Tally</h1>
<button id="add">Add</button>
<p id="count">${mark}</p>
</main>
<script>
const out = document.getElementById("count");
document.getElementById("add").addEventListener("click", () => {
  out.textContent = String(Number(out.textContent) + 1);
});
</script>
</body>
</html>`;
const made = (mark: string) => `@@SAY Made a tally.\n${HEADER}\n${page(mark)}`;
const to = (from: string, mark: string) => `<<<<<<< SEARCH\n<p id="count">${from}</p>\n=======\n<p id="count">${mark}</p>\n>>>>>>> REPLACE`;
const has = (html: string, mark: string) => html.includes(`<p id="count">${mark}</p>`);

const KEEP: SmokeProblem = { code: "everyday.keep", severity: "warn", message: "What a person adds is lost: it is gone after the app is opened again." };
const EDIT: SmokeProblem = { code: "everyday.edit", severity: "warn", message: "Changing an item does not work: the old words are still shown." };
const SYNTAX: SmokeProblem = { code: "js.syntax", severity: "error", message: "The script has a mistake on line 16: Unexpected token '='." };
const CRASH: SmokeProblem = { code: "js.error", severity: "error", message: "The app hit an error: x is not defined." };

function fake(replies: readonly string[]) {
  const calls: PromptMessage[][] = [];
  const model = async function* (messages: PromptMessage[]): AsyncIterable<ModelChunk> {
    const reply = replies[calls.length];
    calls.push(messages);
    if (reply === undefined) throw new Error(`No reply scripted for call ${calls.length}`);
    yield { type: "text", text: reply };
    yield { type: "done" };
  };
  return { model, calls };
}

/** One turn; `seen` maps the page's mark to what using it finds. */
async function turn(draft: Draft, ask: string, replies: readonly string[], seen: Record<string, SmokeProblem[]>) {
  const { model, calls } = fake(replies);
  const lines: string[] = [], runs: string[] = [], asides: string[] = [];
  const smoke: TurnRequest["smoke"] = async (html, _signal, aside) => {
    const mark = Object.keys(seen).find((m) => has(html, m)) ?? "?";
    (aside ? asides : runs).push(mark);
    if (html.includes("= = ;")) return [SYNTAX];
    return seen[mark] ?? [];
  };
  const result = await runTurn({ draft, ask, model, signal: new AbortController().signal, emit: (l) => lines.push(l), smoke });
  const app = result.draft.app;
  return { result, app, last: app?.turns[app.head], calls, lines, runs, asides };
}
const said = (messages: PromptMessage[]) => messages.map((m) => m.content).join("\n");

describe("a made app that does not work when it is used", () => {
  it("is fixed and used again before it is handed over", async () => {
    const t = await turn(draftOf("focus"), "A tally", [made("0"), to("0", "1")], { 0: [KEEP], 1: [] });
    expect(t.result.status).toBe("done");
    expect(t.calls).toHaveLength(2);
    expect(said(t.calls[1])).toContain(KEEP.message);
    expect(t.lines).toContain("Fixing a problem: What you add is gone when the app is opened again");
    expect(t.runs).toEqual(["0", "1"]);
    expect(has(t.app?.html ?? "", "1")).toBe(true);
    expect(t.last).toMatchObject({ status: "done", fixes: 1 });
    expect(t.last?.left).toBeUndefined();
  });

  it("says what is left after the most tries, and the note outlives a restart", async () => {
    const t = await turn(draftOf("focus"), "A tally", [made("0"), to("0", "1"), to("0", "2")], { 0: [KEEP], 1: [KEEP], 2: [KEEP] });
    expect(t.calls).toHaveLength(1 + MAX_EVERYDAY_REPAIRS);
    expect(said(t.calls[2])).toContain("The last fix did not put this right");
    // Neither fix helped, so the app stays as it was made.
    expect(has(t.app?.html ?? "", "0")).toBe(true);
    expect(t.last).toMatchObject({ status: "done", fixes: 0, left: [{ code: "everyday.keep", message: KEEP.message }] });
    const back = reviveApp(JSON.parse(JSON.stringify(t.app)));
    expect(back?.turns[0].left).toEqual(t.last?.left);
  });

  it("keeps a fix that leaves fewer faults, and drops one that breaks something else", async () => {
    const fewer = await turn(draftOf("focus"), "A tally", [made("0"), to("0", "1"), to("1", "2")], { 0: [KEEP, EDIT], 1: [EDIT], 2: [CRASH] });
    expect(has(fewer.app?.html ?? "", "1")).toBe(true);
    expect(fewer.last).toMatchObject({ status: "done", fixes: 1, left: [{ code: "everyday.edit" }] });
    const swapped = await turn(draftOf("focus"), "A tally", [made("0"), to("0", "1"), to("0", "2")], { 0: [KEEP, EDIT], 1: [{ ...KEEP, code: "everyday.search" }], 2: [KEEP, EDIT] });
    expect(has(swapped.app?.html ?? "", "0")).toBe(true);
    expect(swapped.last?.left).toHaveLength(2);
  });

  it("keeps the app when the model does not answer the fix", async () => {
    const t = await turn(draftOf("focus"), "A tally", [made("0")], { 0: [KEEP] });
    expect(t.result.status).toBe("done");
    expect(t.last?.left).toHaveLength(1);
  });

  it("on a change, mends what the change broke and leaves what never worked", async () => {
    const first = await turn(draftOf("focus"), "A tally", [made("0")], { 0: [] });
    const draft = first.result.draft;
    const old = await turn(draft, "Start at 1", [to("0", "1")], { 0: [EDIT], 1: [EDIT] });
    expect(old.calls).toHaveLength(1);
    expect(old.asides).toEqual(["0"]);
    expect(old.last?.left).toBeUndefined();
    const broke = await turn(draft, "Start at 1", [to("0", "1"), to("1", "2")], { 0: [EDIT], 1: [EDIT, KEEP], 2: [EDIT] });
    expect(said(broke.calls[1])).toContain(KEEP.message);
    expect(said(broke.calls[1])).not.toContain(EDIT.message);
    expect(has(broke.app?.html ?? "", "2")).toBe(true);
    expect(broke.last?.left).toBeUndefined();
  });

  it("a later change is told what is still wrong, and mends it", async () => {
    const first = await turn(draftOf("focus"), "A tally", [made("0"), to("0", "1"), to("0", "2")], { 0: [KEEP], 1: [KEEP], 2: [KEEP] });
    const next = await turn(first.result.draft, "Fix what doesn't work yet", [to("0", "3")], { 0: [KEEP], 3: [] });
    expect(said(next.calls[0])).toContain("KNOWN FAULTS");
    expect(said(next.calls[0])).toContain(KEEP.message);
    expect(next.asides).toEqual([]);
    expect(next.last?.left).toBeUndefined();
  });

  it("does not trade an app that starts for one the checks refuse", async () => {
    const broken = "<<<<<<< SEARCH\nconst out = document.getElementById(\"count\");\n=======\nconst out = = ;\n>>>>>>> REPLACE";
    const t = await turn(draftOf("focus"), "A tally", [made("0"), broken, broken, broken], { 0: [CRASH] });
    expect(t.last?.status).toBe("failed");
    expect(t.app?.html).not.toContain("= = ;");
    expect(t.result.problems?.map((p) => p.code)).toEqual(["js.error"]);
  });

  it("puts every fault in everyday words", () => {
    expect(problemWords(KEEP)).toBe("What you add is gone when the app is opened again.");
    expect(problemWords({ message: "x", code: "everyday.undo" })).toBe("Something removed can't be brought back.");
  });
});
