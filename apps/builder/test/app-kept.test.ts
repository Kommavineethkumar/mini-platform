/// <reference types="vite/client" />
// A change keeps the rest of the app (docs/design/builder-keeps-the-rest.md): what is noticed when a reply drops something, what is
// left alone when the ask is what took it out, and the one turn that has it put back. The apps are the ready-made ones Builder
// ships; the replies are written here, since no model runs in a test.
import type { ModelChunk } from "@mini/sdk";
import { describe, expect, it } from "vitest";
import { type ModelOptions, PROGRESS, runTurn, type SmokeProblem, type TurnRequest } from "../src/core/app/engine";
import { parseReply } from "../src/core/app/format";
import { commit, reviveApp } from "../src/core/app/history";
import { beforeText, keepText, putBackAsk } from "../src/core/app/keepPrompt";
import { lostBetween, lostForModel, lostForPeople, partsNow } from "../src/core/app/kept";
import { readStyle } from "../src/core/app/look";
import { packApp } from "../src/core/app/pack";
import type { PromptMessage } from "../src/core/app/prompt";
import { draftOf } from "../src/core/blueprints";
import { makeReady, READY } from "../src/core/ready";
import type { Draft } from "../src/core/types";

const made = new Map<string, Awaited<ReturnType<typeof makeReady>>>();
async function ready(id: string) {
  const had = made.get(id) ?? (await makeReady(id));
  made.set(id, had);
  return had;
}
const swap = (html: string, from: string | RegExp, to: string): string => {
  const out = html.replace(from, () => to);
  if (out === html) throw new Error(`Nothing to change: ${from}`);
  return out;
};
const people = (before: string, after: string, said: string) => lostForPeople(lostBetween(before, after, { said }));

describe("what a change lost", () => {
  it("finds nothing in an app that did not change, and names every button that went, in every ready-made app", async () => {
    const quiet: string[] = [];
    for (const { id } of READY) {
      const { html } = await ready(id);
      expect(lostBetween(html, `${html}\n`, { said: "Add a due date" }), id).toEqual([]);
      const script = html.indexOf("<script>");
      for (const m of html.matchAll(/<button\b[^>]*\bid="[^"]+"[^>]*>([^<$`{}]+)<\/button>/g)) {
        if (m.index > script) continue;
        const lost = lostBetween(html, html.slice(0, m.index) + html.slice(m.index + m[0].length), { said: "Add a due date" });
        if (!lost.some((l) => l.what.includes(m[1].trim()))) quiet.push(`${id}: ${m[0]}`);
      }
    }
    expect(quiet).toEqual([]);
  }, 30_000); // every ready-made app is made and read

  it("leaves out what the ask takes out, and only that", async () => {
    const { html } = await ready("split");
    const noCopy = swap(html, /<button[^>]*id="copy">Copy as text<\/button>/, "");
    expect(people(html, noCopy, "Add a note to each cost")).toEqual(["the “Copy as text” button"]);
    expect(people(html, noCopy, "Remove the copy as text button")).toEqual([]);
    expect(people(html, noCopy, "Remove the New button")).toEqual(["the “Copy as text” button"]);
    expect(people(html, noCopy, "Add a note, but keep the copy as text button")).toEqual(["the “Copy as text” button"]);
    expect(people(html, noCopy, "Start over with something simpler")).toEqual([]);
  });

  it("names a view, and not each thing that was in it", async () => {
    const { html } = await ready("split");
    const after = swap(swap(html, /<section data-tab="people"[\s\S]*?<\/section>/, ""), /<button[^>]*data-view="people"[^>]*>People<\/button>/, "");
    const lost = lostBetween(html, after, { said: "Show the date on each cost" });
    expect(lostForPeople(lost)[0]).toBe("the people view");
    expect(lost.filter((l) => l.told.includes("Remove this one"))).toEqual([]);
    expect(people(html, after, "Drop the people view")).toEqual([]);
  });

  it("says when a button is there and does nothing any more", async () => {
    const { html } = await ready("split");
    const after = swap(html, /\$\("drop"\)\.addEventListener\("click"/, '$("gone")?.addEventListener("click"');
    expect(people(html, after, "Show the date on each cost")).toEqual(["what the “Remove this one” button does"]);
  });

  it("does not call other words a loss, nor a part the script makes now", () => {
    const page = (body: string, script = "") => `<html><body><main>${body}</main><script>${script}</script></body></html>`;
    const was = page('<h1>Tally</h1><button type="button">Submit</button><p>0</p>');
    expect(lostBetween(was, page('<h1>Tally</h1><button type="button">Add one</button><p>0</p>'), { said: "Say what the button adds" })).toEqual([]);
    expect(lostBetween(was, page('<h1>Score</h1><button type="button">Submit</button><p>0</p>'), { said: "It counts scores" })).toEqual([]);
    expect(lostBetween(page('<button id="go">Go</button>', 'q("go")'), page("", 'make("<button id=\\"go\\">Go</button>")'), { said: "Add a list" })).toEqual([]);
  });

  it("says when saved words would no longer be read", () => {
    const page = (fields: string) => `<html><body><main></main><script type="application/json" data-mini-tables>{"plants":{"one":"plant","title":"name","fields":{${fields}}}}</script><script>const plants = mini.table("plants");</script></body></html>`;
    const was = page('"name":"text!","light":"text"'), after = page('"name":"text!"');
    expect(lostBetween(was, after, { said: "Add a photo" }).map((l) => l.kind)).toEqual(["saved"]);
    expect(lostBetween(was, after, { said: "Remove the light field and what I put in it" })).toEqual([]);
  });

  it("sees the app's own styles go, unless its look is what the ask is about", async () => {
    const { html } = await ready("split");
    const at = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].at(-1);
    const after = swap(html, at?.[1] ?? "", "\n.page { margin: 0 auto; }\n");
    expect(lostBetween(html, after, { said: "Add a note to each cost" }).map((l) => l.kind)).toEqual(["look"]);
    expect(lostBetween(html, after, { said: "Make it look calmer" })).toEqual([]);
    expect(lostBetween(html, after, { said: "Another layout", restyled: true })).toEqual([]);
  });

  it("tells the person of a few things, and only what can be seen once the model says it has to be so", () => {
    const lost = ["One", "Two", "Three", "Four", "Five"].map((t) => ({ kind: "control" as const, what: `the “${t}” button`, told: t }));
    expect(lostForPeople(lost)).toEqual(["the “One” button", "the “Two” button", "the “Three” button", "2 more things"]);
    expect(lostForPeople([{ kind: "look", what: "the look of some parts", told: "x" }, lost[0]], true)).toEqual(["the “One” button"]);
    expect(lostForModel(Array.from({ length: 25 }, (_, i) => ({ ...lost[0], told: `t${i}` })))).toContain("and 5 more");
  });
});

describe("the prompt of a change", () => {
  it("lists what is there in few words, with the look as one line to change", async () => {
    for (const { id } of READY) {
      const { html } = await ready(id);
      expect(partsNow(html).length, id).toBeLessThan(2600);
    }
    const { html } = await ready("split"), text = keepText(html, { layout: "focus", accent: "teal", density: "regular", display: "sans" });
    expect(text).toContain("Copy as text");
    expect(text).toContain("@@STYLE focus teal regular sans is how it is now");
    expect(keepText(html)).not.toContain("@@STYLE");
  });

  it("brings the lines an earlier change took out when they are asked back, and nothing otherwise", () => {
    const now = "<h1>A</h1>\n<p>x</p>", before = "<h1>A</h1>\n<button id=\"csv\">Export</button>\n<p>x</p>", older = "<h1>A</h1>\n<button id=\"copy\">Copy</button>\n<p>x</p>";
    expect(beforeText("Put the export back", [before, older], now)).toContain('<button id="csv">Export</button>');
    expect(beforeText("Bring back Copy", [before, older], now)).toContain('id="copy"');
    expect(beforeText(putBackAsk(["the “Export” button"]), [before, older], now)).toContain('id="csv"');
    expect(beforeText("Add a search box", [before], now)).toBe("");
    expect(beforeText("Put it back", [], now)).toBe("");
  });
});

describe("a new look in one line", () => {
  it("is read from a change, and can be the whole reply", () => {
    expect(parseReply("@@SAY Teal now.\n@@STYLE focus teal regular sans")).toMatchObject({ kind: "edits", blocks: [], style: "focus teal regular sans" });
  });
});

// ---- through the engine ------------------------------------------------------------------------------

const edit = (search: string, replace: string) => `<<<<<<< SEARCH\n${search}\n=======\n${replace}\n>>>>>>> REPLACE`;

function scripted(replies: readonly string[]) {
  const calls: { messages: PromptMessage[]; options: ModelOptions }[] = [];
  const model = async function* (messages: PromptMessage[], options: ModelOptions): AsyncIterable<ModelChunk> {
    const text = replies[calls.length];
    calls.push({ messages, options });
    if (text === undefined) throw new Error(`No reply for call ${calls.length}`);
    yield { type: "text", text };
    yield { type: "done" };
  };
  return { model, calls };
}

async function opened(id: string, plan?: string): Promise<Draft> {
  const { html, header } = await ready(id);
  return { ...draftOf("focus"), name: header.name, app: await commit(undefined, { html, header, ask: "Shared costs", status: "done", ...(plan ? { plan } : {}) }) };
}
async function change(draft: Draft, ask: string, replies: readonly string[], extra: Partial<TurnRequest> = {}) {
  const lines: string[] = [], { model, calls } = scripted(replies);
  const result = await runTurn({ draft, ask, model, signal: new AbortController().signal, emit: (l) => lines.push(l), approve: async () => true, ...extra });
  return { result, calls, lines, app: result.draft.app, turn: result.draft.app?.turns.at(-1) };
}
const COPY = '<button class="button" type="button" id="copy">Copy as text</button>';
const NOTE = '<p class="sub">Everyone sees the same numbers.</p>';

describe("the turn that puts it back", () => {
  it("asks once for what went, keeps the change, and says nothing when all of it is back", async () => {
    const draft = await opened("split");
    const { result, calls, lines, app, turn } = await change(draft, "Say that everyone sees the same numbers", [edit(COPY, NOTE), edit(NOTE, `${NOTE}${COPY}`)]);
    expect(result.status).toBe("done");
    expect(calls).toHaveLength(2);
    expect(lines).toContain(PROGRESS.keeping);
    expect(calls[0].messages.at(-1)?.content).toContain("THE REST OF THE APP STAYS");
    expect(calls[1].messages.at(-1)?.content).toContain('The button "Copy as text" (id "copy") is gone');
    expect(app?.html).toContain(NOTE + COPY);
    expect(turn?.gone).toBeUndefined();
  });

  it("does not ask when the person asked for it to go, or when nothing went", async () => {
    const draft = await opened("split");
    expect((await change(draft, "Remove the copy as text button", [edit(COPY, "")])).calls).toHaveLength(1);
    expect((await change(draft, "Say that everyone sees the same numbers", [edit(COPY, NOTE + COPY)])).calls).toHaveLength(1);
  });

  it("tells the person when it stays out, through storage too", async () => {
    const draft = await opened("split");
    for (const answer of ["@@OK", "I cannot.", edit("not in the file", "x")]) {
      const { result, calls, turn, app } = await change(draft, "Say that everyone sees the same numbers", [edit(COPY, NOTE), answer]);
      expect(result.status).toBe("done");
      expect(calls).toHaveLength(2);
      expect(turn?.gone).toEqual(["the “Copy as text” button"]);
      expect(app?.html).toContain(NOTE);
      expect(reviveApp(JSON.parse(JSON.stringify(packApp(app!))))?.turns.at(-1)?.gone).toEqual(turn?.gone);
    }
  });

  it("asks the model back with the lines that went when the person wants them again", async () => {
    const draft = await opened("split");
    const first = await change(draft, "Say that everyone sees the same numbers", [edit(COPY, NOTE), "@@OK"]);
    const ask = putBackAsk(first.turn?.gone ?? []);
    const second = await change(first.result.draft, ask, [edit(NOTE, `${NOTE}${COPY}`)]);
    expect(second.calls[0].messages.at(-1)?.content).toContain('id="copy">Copy as text</button>');
    expect(second.app?.html).toContain(COPY);
    expect(second.turn?.gone).toBeUndefined();
  });

  it("keeps the change as it was when the repair breaks something or brings nothing back", async () => {
    const draft = await opened("split");
    const broken: SmokeProblem = { code: "smoke.error", message: "x is not defined", severity: "error" } as SmokeProblem;
    const { app, turn } = await change(draft, "Say that everyone sees the same numbers", [edit(COPY, NOTE), edit(NOTE, `${NOTE}${COPY}<i>bad</i>`)], { smoke: async (html) => (html.includes("<i>bad</i>") ? [broken] : []) });
    expect(app?.html).not.toContain("<i>bad</i>");
    expect(turn?.gone).toEqual(["the “Copy as text” button"]);
  });

  it("is left out for a model with little memory, and the person is still told", async () => {
    const html = `<!doctype html><html lang="en"><head><title>Tally</title></head><body><main><h1>Tally</h1><p id="count">0</p>${COPY}</main><script>document.getElementById("copy").onclick = () => {};</script></body></html>`;
    const draft: Draft = { ...draftOf("focus"), name: "Tally", app: await commit(undefined, { html, header: { name: "Tally", description: "Count.", icon: "check", permissions: [] }, ask: "Tally", status: "done" }) };
    const small = await change(draft, "Say that everyone sees the same numbers", [edit(COPY, NOTE)], { contextWindow: 8192 });
    expect(small.calls).toHaveLength(1);
    expect(small.calls[0].messages.at(-1)?.content).not.toContain("THE REST OF THE APP STAYS");
    expect(small.turn?.gone).toEqual(["the “Copy as text” button"]);
  });

  const TRY = 'APP: Shared costs\nTRY:\npress "Copy as text"\nexpect "Copy this text"\n';
  const failed: SmokeProblem = { code: "try.failed", message: 'After pressing "Copy as text" the page does not show "Copy this text".', severity: "warn" } as SmokeProblem;
  it("holds a change to the example the app was made with, when the app passed it before", async () => {
    const draft = await opened("split", TRY);
    const smoke = async (html: string) => (html.includes(NOTE) && !html.includes("mended") ? [failed] : []);
    const { calls, app } = await change(draft, "Say that everyone sees the same numbers", [edit(COPY, NOTE + COPY), edit(NOTE, NOTE.replace("Everyone", '<b id="mended">Everyone</b>'))], { smoke });
    expect(calls).toHaveLength(2);
    expect(calls[1].messages.at(-1)?.content).toContain("came out right before the change");
    expect(app?.html).toContain("mended");
    // One that did not pass before is not held against the change.
    const never = await change(draft, "Say that everyone sees the same numbers", [edit(COPY, NOTE + COPY)], { smoke: async () => [failed] });
    expect(never.calls).toHaveLength(1);
  });
});

describe("another look", () => {
  it("is taken from a line of its own or from the style element, and every other change leaves it", async () => {
    const draft = await opened("tracker"), html = draft.app?.html ?? "", was = readStyle(html), tag = /<style data-mini-style="[^"]*"/.exec(html)?.[0] ?? "", css = html.slice(html.indexOf(tag)), accent = /--accent:#[0-9a-f]{6}/i.exec(css)?.[0] ?? "";
    const line = css.split("\n").find((l) => l.includes(accent)) ?? "";
    for (const reply of [`@@STYLE board #2f7a55 regular sans`, edit(line, line.replaceAll(accent, "--accent:#2f7a55"))]) {
      const { app, turn, calls } = await change(draft, "Use green", [reply]);
      expect(readStyle(app?.html ?? "")).toEqual({ ...was, accent: "#2f7a55" });
      expect(turn?.gone).toBeUndefined();
      expect(calls).toHaveLength(1);
    }
    // Written there by a change that is about something else, it is code's again.
    expect(readStyle((await change(draft, "Rename the app", [edit(line, line.replaceAll(accent, "--accent:#2f7a55"))])).app?.html ?? "")).toEqual(was);
    // The layout needs another page, so a line alone does not move it.
    expect(readStyle((await change(draft, "Use green", ["@@STYLE focus #2f7a55 regular sans"])).app?.html ?? "")?.layout).toBe("board");
    const title = /<h1[^>]*>[^<]*<\/h1>/.exec(html)?.[0] ?? "";
    expect(readStyle((await change(draft, "Add a line", [edit(title, `${title}<p>Hello</p>`)])).app?.html ?? "")).toEqual(was);
  });
});

describe("several changes, one after another", () => {
  it("adds, restyles and removes, and every other part is there at the end", async () => {
    let draft = await opened("split");
    const style = readStyle(draft.app?.html ?? "");
    const run = async (ask: string, replies: string[]) => {
      const r = await change(draft, ask, replies);
      expect(r.result.status, ask).toBe("done");
      draft = r.result.draft;
      return r;
    };
    const start = draft.app?.html ?? "";
    await run("Add a place to each cost", [edit('<p class="form-error" id="error" role="alert" hidden></p>', '<label class="label">Place<input class="field" id="place" maxlength="40"></label>\n          <p class="form-error" id="error" role="alert" hidden></p>')]);
    // This reply forgets the button on its way.
    await run("Say that everyone sees the same numbers", [edit(COPY, NOTE), edit(NOTE, `${NOTE}${COPY}`)]);
    const look = await run("Make it teal", [`@@SAY It is teal now.\n@@STYLE ${style?.layout} teal regular sans`]);
    expect(readStyle(look.app?.html ?? "")).toMatchObject({ layout: style?.layout, accent: "teal" });
    expect(look.calls).toHaveLength(1);
    const last = await run("Remove the New button", [edit('<button class="button" type="button" id="new-group">New</button>', "")]);
    expect(last.calls).toHaveLength(1);
    expect(last.turn?.gone).toBeUndefined();
    const end = draft.app?.html ?? "";
    expect(lostForPeople(lostBetween(start, end, { said: "Remove the New button" }))).toEqual([]);
    expect(end).toContain('id="place"');
    expect(end).not.toContain('id="new-group"');
  });
});
