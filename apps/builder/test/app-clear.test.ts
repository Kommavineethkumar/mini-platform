// The empty, waiting and failed screens of made apps (docs/design/builder-clear-screens.md): what the look at them finds in careless
// apps, how it reaches the repair, and what a page says by itself. `node tools/builder-eval/ease.mjs --clear apps/builder/test/clear/*.html`
// looks at the same apps in a real browser.
import { readFileSync } from "node:fs";
import type { ModelChunk } from "@mini/sdk";
import { Window } from "happy-dom";
import { describe, expect, it, vi } from "vitest";
import { CLEAR_KINDS, CLEAR_PASS, type ClearMode, clearMessage, clearParts } from "../src/core/app/clear";
import { type EaseFinding, easeProblems, readEase } from "../src/core/app/ease";
import { CLEAR_TEXT, easeMessages } from "../src/core/app/easeFix";
import { type ModelOptions, PROGRESS, runTurn } from "../src/core/app/engine";
import { needsMarks } from "../src/core/app/needs";
import type { PromptMessage } from "../src/core/app/prompt";
import { reachBootSource, SLOW_FETCH_MESSAGE } from "../src/core/app/reach";
import { lookClear, runSmoke, type SmokePass } from "../src/core/app/smoke";
import { draftOf } from "../src/core/blueprints";
import { problemFindings } from "../src/core/testRun";
import { runApp } from "./smokeRun";

const app = (name: string) => readFileSync(new URL(`./clear/${name}.html`, import.meta.url), "utf8");
const finding = (kind: EaseFinding["kind"], more: Partial<EaseFinding> = {}): EaseFinding => ({ kind, what: "Get ideas", where: "", tag: "", ...more });

describe("the look at the empty, waiting and failed screens", () => {
  const found = async (name: string) => {
    const html = app(name);
    const { findings } = await lookClear(clearParts(html), (seed, mode) => runApp(html, seed, undefined, mode));
    return findings.map((f) => f.kind).sort();
  };
  it.each([
    ["tasks", ["none", "raw"]],
    ["contacts", ["start", "wrong"]],
    ["rates", ["failed", "wait"]],
    ["ideas", ["failed"]],
    ["leads", ["barred"]],
    ["good", []],
  ])("finds in %s what a person would trip over", async (name, kinds) => { expect(await found(name)).toEqual(kinds); }, 20_000);

  it("opens an app only in the situations it can meet", () => {
    expect(clearParts("<p>Hi</p>")).toEqual(["fresh"]);
    expect(clearParts('<input type="search"><script>mini.table("a"); await mini.fetch("https://a.example")</script>')).toEqual(["fresh", "search", "slow", "look"]);
  });

  it("hands the words of the full screens to the look at the empty ones, and leaves out a frame that did not finish", async () => {
    const modes: ClearMode[] = [];
    const pass = (ease: SmokePass["ease"]) => ({ errors: [], warnings: [], pressed: [], skipped: [], filled: 0, saved: {}, ease }) as unknown as SmokePass;
    const got = await lookClear(["fresh", "search", "slow"], async (_seed, mode) => {
      modes.push(mode);
      if (mode.part === "slow") return "timeout";
      return pass({ findings: [finding("raw", { what: "null" })], screens: 1, controls: 0, pressed: 0, texts: 0, ...(mode.part === "search" ? { said: ["|Milk"] } : {}) });
    });
    expect(modes.find((m) => m.part === "fresh")?.known).toEqual(["|Milk"]);
    expect(got.done).toEqual(["fresh", "search"]);
    expect(got.findings).toHaveLength(1);
  });

  it("is a step of the checks that fails nothing, and its findings go to the repair and to Test and fix", async () => {
    const pass = (over: Partial<SmokePass> = {}) => ({ errors: [], warnings: [], pressed: [], skipped: [], filled: 0, saved: {}, ...over }) as SmokePass;
    const result = await runSmoke(async (_seed, _signal, mode) => pass(mode?.kind === "clear" && mode.part === "slow" ? { ease: { findings: [finding("failed")], screens: 1, controls: 0, pressed: 1, texts: 0 } } : mode?.kind === "clear" ? { ease: { findings: [], screens: 1, controls: 0, pressed: 0, texts: 0 } } : {}), { signal: new AbortController().signal, clear: app("ideas") });
    expect(result.run.passed).toBe(true);
    expect(result.run.steps.find((s) => s.action === CLEAR_PASS)).toBeDefined();
    expect(result.problems.map((p) => [p.code, p.severity])).toEqual([["clear.failed", "warn"]]);
    expect(problemFindings(result.problems)[0]?.title).toBe("“Get ideas” does not say well that it failed");
  });

  it("says each thing in plain words, with what puts it right, and has a title for each in Test and fix", () => {
    for (const kind of CLEAR_KINDS) {
      expect(clearMessage(finding(kind)).length, kind).toBeGreaterThan(60);
      expect(problemFindings(easeProblems({ findings: [finding(kind)] })), kind).toHaveLength(1);
    }
  });

  it("reads its report as one from a page that may say anything", () => {
    const read = readEase({ findings: [{ kind: "failed", what: "x".repeat(500), tag: "<b>" }], screens: 1, said: ["|Milk", 5, "", "y".repeat(999), ...Array.from({ length: 900 }, (_, i) => `|${i}`)] });
    expect(read?.said?.[0]).toBe("|Milk");
    expect(read?.said?.length).toBeLessThanOrEqual(400);
    expect(Math.max(...(read?.said ?? []).map((s) => s.length))).toBeLessThanOrEqual(120);
  });
});

describe("before an app is handed over", () => {
  const APP = '@@SAY Made it.\n@@APP\n{"name":"Ideas","description":"Ideas.","icon":"check","permissions":[]}\n@@END\n<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>Ideas</title></head>\n<body><h1>Ideas</h1><button id="go">Get ideas</button><p id="out"></p>\n<script>\ndocument.getElementById("go").addEventListener("click", () => { document.getElementById("out").textContent = "Loading"; });\n</script></body></html>';
  it("asks once for clear screens, says so, and keeps the answer only when it is better", async () => {
    const calls: PromptMessage[][] = [], lines: string[] = [];
    const replies = [APP, '<<<<<<< SEARCH\n<p id="out"></p>\n=======\n<p id="out"></p><p id="why">You are not connected.</p>\n>>>>>>> REPLACE'];
    const model = async function* (messages: PromptMessage[], _o: ModelOptions): AsyncIterable<ModelChunk> { yield { type: "text", text: replies[calls.push(messages) - 1] ?? "@@OK" }; yield { type: "done" }; };
    const smoke = async (html: string) => ({ problems: [], ease: { findings: html.includes('id="why"') ? [] : [finding("failed")], screens: 1, controls: 1, pressed: 1, texts: 1 } });
    const done = await runTurn({ draft: draftOf("focus"), ask: "Ideas", model, signal: new AbortController().signal, emit: (l) => lines.push(l), smoke });
    expect(done).toMatchObject({ status: "done", committed: true });
    expect(done.draft.app?.html).toContain('id="why"');
    expect(calls).toHaveLength(2);
    expect(calls[1]?.[1]?.content).toContain('"Try again" button');
    expect(lines).toContain(PROGRESS.clearFix);
    expect(lines).not.toContain(PROGRESS.easeFix);
  });
  it("keeps the words about these screens out of a repair that is about something else", () => {
    const text = (kind: EaseFinding["kind"]) => (easeMessages("<p>Hi</p>", [finding(kind)]) ?? []).map((m) => m.content).join("\n");
    expect(text("failed")).toContain(CLEAR_TEXT);
    expect(text("reach")).not.toContain(CLEAR_TEXT);
  });
});

describe("what a page says by itself", () => {
  it("tells somebody who may not add what happens there, not what to add", async () => {
    const win = new Window({ url: "http://localhost:7561/" });
    win.document.write('<!doctype html><html><body><button data-mini-needs="add leads">New lead</button><div class="empty"><h2>No leads yet</h2><p>Add your first lead.</p></div><div class="empty"><p id="own">Leads from the form show here.</p></div></body></html>');
    vi.stubGlobal("MutationObserver", win.MutationObserver);
    let may = false, again = () => {};
    needsMarks(win.document as never, () => may, (fn) => { again = fn; });
    vi.unstubAllGlobals();
    const says = () => [...win.document.querySelectorAll(".empty p")].map((p) => p.textContent);
    expect(says()).toEqual(["You can look here, but not add. What others add shows up by itself.", "Leads from the form show here."]);
    may = true;
    again();
    expect(says()).toEqual(["Add your first lead.", "Leads from the form show here."]);
    await win.happyDOM.abort();
  });

  it.each([
    ["Could not reach https://a.example/v1?key=1: dns error", true, "Could not reach a.example. Check your internet connection, then try again."],
    ["a.example did not answer within 30 seconds", true, "a.example is taking too long to answer. Try again in a moment."],
    ["Could not reach a.example", false, SLOW_FETCH_MESSAGE],
    ["You did not allow this site.", true, "You did not allow this site."],
  ])("says %s in words an app can show", async (host, onLine, words) => {
    const win = new Window({ url: "http://127.0.0.1:7561/" });
    Object.defineProperty(win.navigator, "onLine", { configurable: true, value: onLine });
    new Function("window", reachBootSource())(win);
    const cap = async () => { throw Object.assign(new Error(host), { code: "E_NET" }); };
    const mini = (win as unknown as { __mbReach(host: unknown, opts: unknown): Record<string, unknown> }).__mbReach({ cap }, { sites: ["a.example"], ask: false, live: true });
    const got = await (mini.fetch as (u: string) => Promise<unknown>)("https://a.example/v1").catch((e: unknown) => e as Error & { code?: string });
    expect(got).toMatchObject({ message: words, code: "E_NET" });
  });
});
