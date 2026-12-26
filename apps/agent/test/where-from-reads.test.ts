// What a run read, gathered from its steps, the store and the chat (ui/whereFromReads.ts).
import { describe, expect, it, vi } from "vitest";
import { userContent } from "../src/core/vision";
import type { ContextAttachment, Run, Step } from "../src/core/types";
import { claimMarkdown } from "../src/ui/notesFromChat";
import { attachedReads, gatherReads, hasReads, isReadStep, parseCut, placesOf, textsOf } from "../src/ui/whereFromReads";

const step = (action: string, output: unknown, o: Partial<Step> = {}): Step => ({ id: action, kind: "tool", action, title: `Step ${action}`, status: "ok", risk: "read", startedAt: 1, endedAt: 2, output, ...o }) as Step;
const run = (steps: Step[], o: Partial<Run> = {}): Run => ({ id: "r", conversationId: "c", title: "", prompt: "", status: "done", startedAt: 1, mode: "ask", research: false, maxSteps: 5, steps, segments: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "ui", ...o }) as Run;
const from = (o: Partial<Parameters<typeof gatherReads>[1]> = {}) => ({ getRun: async () => undefined, ...o });
const WEB = { url: "https://a.example/x?utm_source=y", title: "Quays", text: "A quay wall holds back the ground.", links: [{ text: "Other", href: "https://b.example" }] };

describe("the texts in a result", () => {
  const of = (s: Step) => textsOf(s, s.output, true);
  it("reads a page, each page of a PDF, a search in one, and notes, each with its place", () => {
    expect(of(step("browser.read.v1", WEB))).toEqual([{ name: "Quays · a.example", text: WEB.text, whole: true, ref: { kind: "page", url: "https://a.example/x", title: "Quays" } }]);
    const pdf = { path: "papers/t.pdf", title: "Tides" };
    expect(of(step("reader.text.v1", { ...pdf, pages: [{ page: 1, text: "One" }, { page: 2, text: "Two" }] })).map((r) => [r.name, r.text, r.ref])).toEqual([["Tides, p. 1", "One", { kind: "document", path: "papers/t.pdf", page: 1, title: "Tides" }], ["Tides, p. 2", "Two", { kind: "document", path: "papers/t.pdf", page: 2, title: "Tides" }]]);
    expect(of(step("reader.search.v1", { ...pdf, hits: [{ page: 7, snippet: "…the tide…" }] }))[0]).toMatchObject({ text: "…the tide…", ref: { page: 7 } });
    expect(of(step("notes.get.v1", { note: { id: "n1", title: "Costs", text: "Rent is 900." } }))[0]).toMatchObject({ name: "Costs", text: "Rent is 900.", ref: { kind: "note", id: "n1" } });
  });
  it("marks a search result as only found, and names a file", () => {
    expect(of(step("browser.search.v1", { url: "https://search.example", results: [{ title: "A", url: "https://a.example", snippet: "Tide is high" }] }))).toMatchObject([{ found: true, text: "A\nTide is high", ref: { url: "https://a.example/" } }]);
    expect(of(step("files.read.v1", "service,cost\nreports,61300", { input: { path: "in/bill.csv" } }))).toEqual([{ name: "bill.csv", text: "service,cost\nreports,61300", whole: true, file: "in/bill.csv" }]);
    expect(of(step("platform.web.fetch.v1", { status: 200, body: "<!doctype html><script>x()</script><p>The tide</p>" }, { input: { url: "https://a.example" } }))[0]?.text.trim()).toBe("The tide");
  });
});

describe("which steps count", () => {
  it("never what the run wrote, only simulated, or failed", () => {
    expect(isReadStep(step("browser.read.v1", WEB))).toBe(true);
    for (const s of [step("notes.create.v1", { text: "x" }, { risk: "write_local" }), step("editor.write.v1", { text: "x" }), step("agent.todo.v1", "x"), step("browser.read.v1", WEB, { status: "error" }), step("browser.read.v1", WEB, { simulated: true }), step("browser.read.v1", undefined)]) expect(isReadStep(s)).toBe(false);
    expect(hasReads(run([step("notes.create.v1", { text: "x" })]))).toBe(false);
    expect(hasReads(run([], { sources: [{ url: "https://a.example", how: "linked" }] }))).toBe(false);
    expect(hasReads(run([], { sources: [{ url: "https://a.example", how: "read", attached: true }] }))).toBe(true);
  });
});

describe("a result that was cut", () => {
  it("is read as far as it goes", () => {
    const json = JSON.stringify({ ...WEB, text: "Line one \"quoted\"\nline two" });
    expect(parseCut(json.slice(0, json.indexOf("line two") + 4))).toMatchObject({ url: WEB.url, text: "Line one \"quoted\"\nline" });
    expect(parseCut(json.slice(0, json.indexOf("\\\"quoted") + 1))).toMatchObject({ text: "Line one " });
    expect(parseCut('{"pages":[{"page":1,"text":"One"},{"page":2,"te')).toEqual({ pages: [{ page: 1, text: "One" }, { page: 2 }] });
    expect(parseCut("nothing like it")).toBeUndefined();
  });
  it("comes whole from the store when it is there, and says so when it is not", async () => {
    const long = { ...WEB, text: `${"word ".repeat(3000)}the end` };
    const cut = { _truncated: true, preview: JSON.stringify(long).slice(0, 8000) };
    const s = step("browser.read.v1", cut, { outputRef: "out:r:s", outputChars: 20_000 });
    const get = vi.fn(async (k: string) => (k === "out:r:s" ? { v: 1, action: "x", text: JSON.stringify(long, null, 1), chars: 20_000 } : undefined));
    const kept = await gatherReads(run([s]), from({ kv: { get } as never }));
    expect([kept.reads[0]?.text.endsWith("the end"), kept.reads[0]?.whole]).toEqual([true, true]);
    for (const kv of [undefined, { get: async () => undefined }, { get: async () => { throw new Error("offline"); } }]) {
      const lost = await gatherReads(run([s]), from({ kv: kv as never }));
      expect([lost.reads[0]?.text.startsWith("word word"), lost.reads[0]?.whole, lost.reads[0]?.ref?.kind]).toEqual([true, false, "page"]);
    }
  });
});

describe("what the message brought", () => {
  const att: ContextAttachment[] = [
    { kind: "page", label: "Quays", text: "A quay wall holds back the ground.", from: { kind: "page", url: "https://a.example/x", title: "Quays" } },
    { kind: "doc", label: "Tides \"2026\"", text: "The spring tide.", from: { kind: "document", path: "t.pdf", page: 4 } },
    { kind: "skill", label: "Tone", text: "Be kind" },
  ];
  const chat = (history: unknown[]) => ({ history, items: [{ kind: "user", id: "u", at: 1, text: "Is it high?", attachments: att.map(({ text: _t, ...a }) => a) }, { kind: "run", id: "i", at: 2, runId: "r" }] }) as never;
  it("is read from the chat's history, without Mini's own words round it", () => {
    const got = attachedReads(chat([{ role: "user", content: userContent("Is it high?", att) }]), "r");
    expect(got.map((r) => [r.text, r.whole, r.ref?.kind])).toEqual([["A quay wall holds back the ground.", true, "page"], ["The spring tide.", true, "document"]]);
  });
  it("is named, not whole, once the older messages were summarised", () => {
    expect(attachedReads(chat([]), "r").map((r) => [r.name, r.text, r.whole])).toEqual([["Quays · a.example", "", false], ["t.pdf, p. 4", "", false]]);
    expect(attachedReads(chat([]), "another")).toEqual([]);
  });
});

describe("all of it", () => {
  it("counts what its helpers read, and says when one is gone", async () => {
    const lead = run([step("agent.delegate", undefined, { virtual: "delegate", subRunId: "h1" }), step("agent.delegate", undefined, { virtual: "delegate", children: [{ subRunId: "h2" }] as never })]);
    const got = await gatherReads(lead, from({ getRun: async (id) => (id === "h1" ? run([step("browser.read.v1", WEB)], { id }) : undefined) }));
    expect(hasReads(lead)).toBe(true);
    expect(got.reads.map((r) => [r.name, r.whole])).toEqual([["Quays · a.example", true], ["A helper's work", false]]);
  });
  it("keeps no way to open anything when a private tab was used", async () => {
    const got = await gatherReads(run([step("browser.read.v1", { ...WEB, private: true }), step("notes.get.v1", { note: { id: "n", title: "T", text: "x" } })]), from());
    expect(got.wasPrivate).toBe(true);
    expect(got.reads.map((r) => "ref" in r)).toEqual([false, false]);
  });
  it("lists a PDF once, whatever its pages", async () => {
    const got = await gatherReads(run([step("reader.text.v1", { path: "t.pdf", title: "Tides", pages: [{ page: 1, text: "a" }, { page: 2, text: "b" }] }), step("browser.read.v1", WEB)]), from());
    expect(placesOf(got.reads).map((p) => p.read.name)).toEqual(["Tides", "Quays · a.example"]);
  });
});

describe("kept in Notes", () => {
  it("is the words, the passage as a quote, and a source line Notes can open", () => {
    expect(claimMarkdown("It is high.", "The tide\nis high.", { kind: "page", url: "https://a.example/x", title: "Quays [1]" })).toBe("It is high.\n\n> The tide\n> is high.\n\n> — Source: [Quays (1)](https://a.example/x) · via Browser");
    expect(claimMarkdown("It is high.", "Tide.", { kind: "document", path: "papers/t.pdf", page: 3, title: "Tides" })).toMatch(/> — Source: Tides · papers\/t\.pdf, page 3 · via Reader$/);
    expect(claimMarkdown("It is high.", "Tide.", "bill.csv")).toMatch(/> — Source: bill\.csv$/);
  });
});
