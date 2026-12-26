// Gaps a security read of the new capabilities found, each pinned here: consent is asked again after an undo, no pasted
// text pushes a prompt past its budget, call forms the derivation cannot see are refused, and an app cannot open a window.
import type { ModelChunk } from "@mini/sdk";
import { describe, expect, it, vi } from "vitest";
import { draftOf } from "../src/core/blueprints";
import { checkApp } from "../src/core/app/check";
import { useProblems } from "../src/core/app/crossApp";
import { runTurn, type TurnRequest } from "../src/core/app/engine";
import { deriveCaps } from "../src/core/app/permissions";
import { ASK_MAX_TOKENS, BUILD_PROMPT_TOKEN_BUDGET, briefMessages, createMessages, estimateTokens, fitAsk, type PromptMessage } from "../src/core/app/prompt";
import { appBootSource } from "../src/core/app/runtime";

const HEADER = { name: "Tally", description: "Count things.", icon: "check", permissions: [] as never[] };
const page = (script: string, attrs = "") => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Tally</title><style>body{margin:0}</style></head>
<body><button id="add">Add</button><p id="n">0</p>
<script${attrs}>
${script}
</script></body></html>`;
const BASE = 'const n = document.getElementById("n");\ndocument.getElementById("add").addEventListener("click", () => { n.textContent = String(Number(n.textContent) + 1); });';
const APP = `@@APP\n${JSON.stringify(HEADER)}\n@@END\n${page(BASE)}`;
const codes = (script: string, attrs = "") => checkApp(page(script, attrs), HEADER, []).filter((p) => p.severity === "error").map((p) => p.code);

function model(replies: readonly string[]) {
  let n = 0;
  return async function* (_messages: PromptMessage[]): AsyncIterable<ModelChunk> {
    const reply = replies[n++];
    if (reply === undefined) throw new Error("No reply scripted");
    yield { type: "text", text: reply };
    yield { type: "done" };
  };
}
const turn = (extra: Partial<TurnRequest> & Pick<TurnRequest, "model">): TurnRequest => ({ draft: draftOf("focus"), ask: "A tally counter", signal: new AbortController().signal, emit: () => {}, ...extra });

describe("consent follows the file, not the header", () => {
  it("asks again when a permission the file no longer uses is added back", async () => {
    const made = await runTurn(turn({ model: model([APP]) }));
    const app = made.draft.app!;
    // As after an undo of a turn that used the model: the header still remembers it, the file does not use it.
    const stale = { ...made.draft, app: { ...app, header: { ...app.header, permissions: ["model"] as never[] } } };
    const approve = vi.fn(async () => false);
    const edit = `<<<<<<< SEARCH\nconst n = document.getElementById("n");\n=======\nconst n = document.getElementById("n");\nasync function tip() { try { n.title = await mini.ask("A tip"); } catch (e) { n.title = "No tip"; } }\nn.addEventListener("click", tip);\n>>>>>>> REPLACE`;
    const result = await runTurn(turn({ draft: stale, ask: "Add a tip", model: model([edit]), approve }));
    expect(approve).toHaveBeenCalledWith(["model"], []);
    expect(result).toMatchObject({ status: "stopped", committed: false });
  });
});

describe("the person's words inside the budget", () => {
  it("cuts a pasted document, and says so", () => {
    const long = "word ".repeat(12000);
    expect(estimateTokens(fitAsk(long))).toBeLessThanOrEqual(ASK_MAX_TOKENS);
    expect(fitAsk(long)).toContain("too long to send");
    expect(fitAsk("A tally counter")).toBe("A tally counter");
    for (const messages of [createMessages(long, undefined, "APP: Tally\n".repeat(400)), briefMessages(long)]) {
      expect(messages.reduce((n, m) => n + estimateTokens(m.content), 0)).toBeLessThanOrEqual(BUILD_PROMPT_TOKEN_BUDGET);
    }
  });
});

describe("calls the derivation cannot read are refused", () => {
  it.each([
    'mini?.fetch("https://api.open-meteo.com/v1")',
    'mini.fetch?.("https://api.open-meteo.com/v1")',
    'mini["fetch"]("https://api.open-meteo.com/v1")',
    "const f = mini.fetch;",
    "const ask = mini.ask.bind(mini);",
    'mini?.ask("hi")',
  ])("%s", (line) => {
    expect(codes(`${BASE}\n${line}`)).toContain("html.mini-call");
  });

  it("leaves the plain guarded call alone", () => {
    expect(codes(`${BASE}\nif (typeof mini !== "undefined" && mini.notify) mini.notify("Hi");`)).not.toContain("html.mini-call");
    expect(codes(`${BASE}\nasync function go() { if (typeof mini !== "undefined" && mini.fetch) { try { await mini.fetch("https://api.open-meteo.com/v1"); } catch (e) {} } }\ngo();`)).not.toContain("html.mini-call");
  });
});

describe("one way to read a script's type", () => {
  it("a type hidden inside another attribute does not make a running script a data block", () => {
    const attrs = ' data-x=" type=text/plain"';
    expect(codes('fetch("/x");', attrs)).toContain("html.network");
    expect(deriveCaps(page('localStorage.setItem("app:a", "1");', attrs), [], []).caps).toContain("storage.kv");
  });
});

describe("an app stays on its one screen", () => {
  it.each(['window["open"]("https://example.com")', 'self.open("https://example.com")', 'globalThis.open("https://example.com")'])("%s is refused", (line) => {
    expect(codes(`${BASE}\n${line}`)).toContain("html.navigate");
  });

  it("the runtime locks window.open", () => {
    const opened: unknown[] = [];
    const win = { open: (...a: unknown[]) => { opened.push(a); return {}; }, addEventListener() {}, document: { addEventListener() {}, readyState: "complete", visibilityState: "visible" }, parent: { postMessage() {} } } as unknown as Window;
    new Function("window", appBootSource())(win);
    expect((win as unknown as { open: (u: string) => unknown }).open("https://example.com")).toBeNull();
    expect(opened).toHaveLength(0);
    expect(() => { (win as { open: unknown }).open = () => 1; }).toThrow();
  });
});

describe("an app that already reads another app", () => {
  it("keeps what it read before while the list of actions cannot be read", () => {
    const html = page('async function go() { try { await mini.use("notes.list.v1", {}); } catch (e) {} }\ngo();');
    expect(useProblems(html, undefined).map((p) => p.code)).toContain("use.unknown");
    expect(useProblems(html, undefined, html)).toEqual([]);
    expect(useProblems(page('mini.use("tasks.list.v1", {});'), undefined, html).map((p) => p.code)).toContain("use.unknown");
  });
});
