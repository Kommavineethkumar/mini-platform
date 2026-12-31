// @vitest-environment happy-dom
// "Words and snippets" (src/words): what is kept, the list as a file, who gets it, and the page itself.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import { DEFAULT_STYLES } from "@mini/sdk/dictation";
import { FIXES_KEY } from "../src/core/wordFixes";
import { ChangedLine } from "../src/words/ChangedLine";
import { fileOf, fileProblem, merged, readList, toCsv } from "../src/words/file";
import { speechHint } from "../src/words/host";
import { changeWords, NOTHING, readTaught, SNIPPETS_MAX, snippetProblem, WORDS_KEY, withSnippet, withTerm } from "../src/words/lexicon";
import { make, readMade, UNTAUGHT } from "../src/words/made";
import { shareWords } from "../src/words/share";
import { WordsPage } from "../src/words/WordsPage";

const sdk = vi.hoisted(() => ({ context: { workspace: "local:mine" }, kv: new Map<string, unknown>(), broken: false, unread: false }));
vi.mock("@mini/sdk", () => ({ mini: {
  get context() { return sdk.context; }, on: () => () => {},
  kv: { get: async (k: string) => { if (sdk.unread) throw new Error("closed"); return sdk.kv.get(k); }, set: async (k: string, v: unknown) => { if (sdk.broken) throw new Error("full"); sdk.kv.set(k, v); }, delete: async (k: string) => { sdk.kv.delete(k); } },
} }));

const HOME = { say: "my home address", text: "12 Lake Road\nPune" };
const words = { ...UNTAUGHT, fixes: [{ from: "Pria", to: "Priya" }], terms: ["GitHub"], snippets: [HOME] };

describe("what is kept", () => {
  it("reads a damaged list as far as it can, and starts with nothing sent to the speech service", () => {
    expect(readTaught(undefined)).toEqual(NOTHING); expect(NOTHING.hint).toBe(false);
    expect(readTaught({ terms: ["GitHub", 4, "github", " "], snippets: [HOME, { say: "x" }], styles: { notes: "casual", board: "loud" }, hint: "yes" })).toEqual({ terms: ["GitHub"], snippets: [HOME], styles: { ...DEFAULT_STYLES, notes: "casual" }, hint: false });
  });
  it("says why a phrase cannot stand for a text", () => {
    expect(snippetProblem([], { say: "address", text: "x" })).toMatch(/two words/);
    expect(snippetProblem([], { say: "my address", text: " " })).toMatch(/text/);
    expect(snippetProblem([HOME], { say: "My home  address", text: "x" })).toMatch(/already/);
    expect(snippetProblem([HOME], { say: "my home address", text: "x" }, HOME.say)).toBe("");
    expect(snippetProblem([], { say: "literal thing", text: "x" })).toMatch(/Literal/);
    expect(snippetProblem(Array.from({ length: SNIPPETS_MAX }, (_, i) => ({ say: `phrase number ${i}`, text: "x" })), HOME)).toMatch(/Remove one/);
  });
  it("keeps the place of a changed snippet, and one spelling of a term", () => {
    expect(withSnippet([{ say: "a b", text: "1" }, HOME], { say: "home place", text: "2" }, HOME.say)?.map((s) => s.say)).toEqual(["a b", "home place"]);
    expect(withTerm(["Github"], "GitHub")).toEqual(["GitHub"]);
  });
  it("makes two changes at once one after the other, and leaves what it cannot read", async () => {
    const kv = new Map<string, unknown>([["w", { terms: [{ future: 1 }] }]]);
    const store = { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => { kv.set(k, v); }, delete: async (k: string) => { kv.delete(k); } } as never;
    await Promise.all([changeWords(store, "w", (n) => ({ terms: ["A", ...n.terms] })), changeWords(store, "w", (n) => ({ terms: ["B", ...n.terms] }))]);
    expect(kv.get("w")).toMatchObject({ terms: ["B", "A", { future: 1 }] });
  });
});

describe("the list as a file", () => {
  it("comes back as it went, with commas, quotes, lines and a cell that looks like a formula", () => {
    const all = { fixes: [{ from: "a, b", to: 'say "hi"' }], terms: ["=SUM", "GitHub"], snippets: [HOME] };
    expect(toCsv(all)).toContain("'=SUM");
    expect(readList(toCsv(all))).toEqual({ ...all, odd: 0 });
    // As it is saved a spreadsheet knows that it is UTF-8, and it comes back the same.
    expect(fileOf(all).charCodeAt(0)).toBe(0xfeff);
    expect(readList(fileOf(all))).toEqual({ ...all, odd: 0 });
  });
  it("does not teach letters that a spreadsheet saved in another alphabet", async () => {
    const read = await new Blob([new Uint8Array([0x4a, 0x6f, 0x73, 0xe9])]).text();
    expect(fileProblem(read)).toContain("Save it again as “CSV UTF-8”");
    expect([fileProblem("José"), fileProblem("a\u0000b")]).toEqual(["", "That is not a text or CSV file."]);
  });
  it("reads a pasted list, and adds without taking anything out", () => {
    const file = readList("Priya Sharma\nmini max -> MiniMax\n\nPria → Preeya\n");
    expect(file).toEqual({ fixes: [{ from: "mini max", to: "MiniMax" }, { from: "Pria", to: "Preeya" }], terms: ["Priya Sharma"], snippets: [], odd: 0 });
    const m = merged({ fixes: [{ from: "Pria", to: "Priya" }], terms: ["GitHub"], snippets: [HOME] }, file);
    expect(m).toMatchObject({ added: 2, changed: 1, same: 0, left: 0, terms: ["Priya Sharma", "GitHub"], snippets: [HOME] });
    expect(m.fixes).toHaveLength(2);
  });
});

describe("one thing said", () => {
  it("is made for every place, with the exact words kept, and survives the link", () => {
    const m = make("um, ask pria to come. my home address", { ...words, styles: { agent: "said", notes: "tidy", board: "short", messages: "tidy" } }, "en");
    expect(m.as.agent.text).toContain("Priya"); expect(m.as.agent.text).toContain("12 Lake Road"); expect(m.as.agent.text).toMatch(/^um/);
    expect(m.as.notes.text).toMatch(/^Ask Priya/);
    expect(m.heard).toBe("um, ask pria to come. my home address");
    expect(readMade(JSON.parse(JSON.stringify(m)))).toEqual(m);
    expect(readMade({})).toBeNull(); expect(readMade(undefined)).toBeNull();
  });
});

describe("who gets the words", () => {
  const source = { fixes: async () => words.fixes, team: async () => [{ from: "x", to: "y", by: "someone" } as never], taught: async () => ({ ...NOTHING, terms: ["GitHub"], snippets: [HOME] }) };
  it("only the Agent, only when it asks, and what is published has no words in it", async () => {
    let o!: { onCall(n: string, a: unknown, who: { appId: string }): Promise<unknown>; onOpen(w: { appId: string }): boolean }; const out: unknown[] = [];
    shareWords({ on: () => () => {}, context: {}, collab: {} } as never, (_l, opt) => { o = opt as never; return { publish: (d: unknown) => out.push(d), signal() {}, close() {} } as never; }, source as never);
    expect(out).toEqual([{ v: 1, n: 1 }]);
    expect(await o.onCall("get", null, { appId: "dev.mini.agent" })).toEqual({ fixes: words.fixes, team: [{ from: "x", to: "y" }], terms: ["GitHub"], snippets: [HOME], style: "said" });
    for (const appId of ["dev.mini.notes", "toString", "evil"]) { expect(o.onOpen({ appId })).toBe(false); await expect(o.onCall("get", null, { appId })).rejects.toThrow(); }
    await expect(o.onCall("set", null, { appId: "dev.mini.agent" })).rejects.toThrow();
  });
  it("the speech service only after a yes, and never a snippet", async () => {
    const kv = new Map<string, unknown>([[FIXES_KEY, words.fixes], [WORDS_KEY, { terms: ["GitHub"], snippets: [HOME] }]]);
    const mini = { context: { workspace: "local:mine" }, on: () => () => {}, kv: { get: async (k: string) => kv.get(k) } } as unknown as Mini;
    expect(await speechHint(mini)).toBe("");
    kv.set(WORDS_KEY, { terms: ["GitHub"], snippets: [HOME], hint: true });
    const said = await speechHint(mini);
    expect(said).toContain("GitHub"); expect(said).toContain("Priya"); expect(said).not.toContain("Lake");
  });
});

describe("the page", () => {
  let root: HTMLDivElement;
  const flush = async (n = 120) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
  const settle = () => act(async () => { await flush(); await new Promise((r) => setTimeout(r, 20)); await flush(); });
  const button = (name: string) => [...document.querySelectorAll<HTMLElement>("button,[role=menuitem],[role=tab],[role=radio]")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === name);
  const press = async (name: string) => { const b = button(name); if (!b) throw new Error(`no ${name}: ${[...document.querySelectorAll("button")].map((x) => x.getAttribute("aria-label") ?? x.textContent).join(" | ")}`); await act(async () => { b.click(); }); await settle(); };
  const box = (label: string) => { const el = [...document.querySelectorAll<HTMLInputElement>("input,textarea")].find((x) => (x.getAttribute("aria-label") ?? document.querySelector(`label[for="${x.id}"]`)?.textContent ?? "").trim() === label); if (!el) throw new Error(`no box ${label}`); return el; };
  const type = async (label: string, v: string) => { const el = box(label); await act(async () => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
  const taught = () => sdk.kv.get(WORDS_KEY) as { terms: string[]; snippets: unknown[]; styles: Record<string, string>; hint: boolean };
  const open = async (props: Partial<Parameters<typeof WordsPage>[0]> = {}) => { await act(async () => { render(<WordsPage lang="en" service="" onDone={() => {}} {...props} />, root); }); await settle(); };
  beforeEach(() => { sdk.kv.clear(); sdk.broken = false; sdk.unread = false; sdk.context = { workspace: "local:mine" }; root = document.createElement("div"); root.className = "voice"; document.body.append(root); });
  afterEach(() => { render(null, root); root.remove(); });

  it("adds a term, changes it to a correction, removes it and puts it back", async () => {
    await open();
    await type("Write this instead", "Kubernetes"); await press("Add");
    expect(taught().terms).toEqual(["Kubernetes"]);
    await press("Change “Kubernetes”"); await type("When Voice hears", "cooper netties"); await press("Save");
    expect(sdk.kv.get(FIXES_KEY)).toEqual([{ from: "cooper netties", to: "Kubernetes" }]); expect(taught().terms).toEqual([]);
    await press("Remove “cooper netties”"); expect(root.textContent).toContain("Removed “cooper netties”.");
    await press("Undo"); expect(sdk.kv.get(FIXES_KEY)).toEqual([{ from: "cooper netties", to: "Kubernetes" }]);
  });
  it("adds a snippet, refuses a phrase of one word, and shows it at work", async () => {
    await open(); await press("Snippets"); await press("New snippet");
    await type("When you say", "address"); await type("Voice writes", "12 Lake Road"); await press("Save");
    expect(root.querySelector('[role="alert"]')?.textContent).toMatch(/two words/);
    await type("When you say", "my home address"); await press("Save");
    expect(taught().snippets).toEqual([{ say: "my home address", text: "12 Lake Road" }]);
    await press("Remove “my home address”"); expect(taught().snippets).toEqual([]);
    await press("Undo"); expect(taught().snippets).toHaveLength(1);
  });
  it("teaches from what was just said", async () => {
    await open({ said: "Ask Pria about it." });
    await press("Pria"); await press("Write “Pria” another way");
    expect(box("When Voice hears").value).toBe("Pria");
    await type("Write this instead", "Priya"); await press("Add");
    expect(sdk.kv.get(FIXES_KEY)).toEqual([{ from: "Pria", to: "Priya" }]);
  });
  it("tells what a search finds, among the words and among the snippets, while the keyboard stays in the field", async () => {
    const terms = Array.from({ length: 8 }, (_, i) => `Kubernetes ${i}`), snippets = Array.from({ length: 8 }, (_, i) => ({ say: `my link ${i}`, text: "x" }));
    sdk.kv.set(WORDS_KEY, { terms, snippets, styles: {}, hint: false });
    await open();
    const told = () => [...root.querySelectorAll('.sr-only[role="status"]')].map((e) => e.textContent).filter((t) => /found|None|No snippet/.test(t ?? ""));
    expect(told()).toEqual([]);
    await type("Search your words", "kubernetes 7"); expect(told()).toEqual(["1 word found"]);
    await type("Search your words", "boats"); expect(told()).toEqual(["None of your words has “boats”."]);
    await press("Snippets");
    await type("Search your snippets", "link 7"); expect(told()).toEqual(["1 snippet found"]);
    await type("Search your snippets", "boats"); expect(told()).toEqual(["No snippet has “boats”."]);
  });
  it("says a change that could not be kept, and a list that could not be read", async () => {
    await open(); sdk.broken = true;
    await type("Write this instead", "Kubernetes"); await press("Add");
    expect(root.textContent).toContain("could not be saved"); expect(box("Write this instead").value).toBe("Kubernetes");
    render(null, root); sdk.unread = true; await open();
    expect(root.textContent).toContain("could not be read");
    sdk.unread = false; await press("Try again"); expect(root.textContent).toContain("Names and terms");
  });
  it("offers the speech service the names only when there is one, off until asked", async () => {
    sdk.kv.set(WORDS_KEY, { terms: ["GitHub"] });
    await open(); expect(root.querySelector(".wx-hint")).toBeNull();
    await open({ service: "OpenAI" }); expect(root.querySelector(".wx-hint")?.textContent).toContain("Tell OpenAI these words");
    await act(async () => { root.querySelector<HTMLElement>('.wx-hint [role="switch"], .wx-hint input')?.click(); }); await settle();
    expect(taught().hint).toBe(true);
  });
  it("brings a pasted list in, and takes it back", async () => {
    sdk.kv.set(WORDS_KEY, { terms: ["GitHub"] });
    await open(); await press("More"); await press("Bring in a list…");
    await type("Paste it here", "Priya Sharma\nmini max -> MiniMax"); expect(document.body.textContent).toContain("2 are new");
    await press("Add 2");
    expect(taught().terms).toEqual(["Priya Sharma", "GitHub"]); expect(sdk.kv.get(FIXES_KEY)).toEqual([{ from: "mini max", to: "MiniMax" }]);
    await press("Undo"); expect(taught().terms).toEqual(["GitHub"]); expect(sdk.kv.get(FIXES_KEY) ?? []).toEqual([]);
  });
  it("shows what was changed in what was said, and goes back to the exact words", async () => {
    const undo = vi.fn(), made = make("ask pria", words, "en").as.agent;
    await act(async () => { render(<ChangedLine made={made} onUndo={undo} />, root); });
    expect(root.textContent).toMatch(/1 word/);
    await press("Undo"); expect(undo).toHaveBeenCalledOnce();
  });
});
