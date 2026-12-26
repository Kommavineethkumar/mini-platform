// "Ask about these" in Notes, without a view: what each list hands over, and an answer of the Agent as the note keeps it.
import { describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ request: vi.fn(async (): Promise<unknown> => [{ id: "dev.mini.agent" }]), ui: { openView: vi.fn(), toast: vi.fn(), toastError: vi.fn() } }));
vi.mock("@mini/sdk", async (real) => ({ ...(await real<typeof import("@mini/sdk")>()), mini: mocks }));
import type { SourceRef } from "@mini/sdk";
import { answerBlock, ANSWER_LASTS, readAnswer, withAnswer } from "../src/askset/answer";
import { askAbout, fromGathered, fromListed } from "../src/askset/ask";
import { MAX_TEXT } from "../src/core";
import type { Gathered } from "../src/gather/model";
import { listSources } from "../src/sources/list";
import { citesOf } from "../src/sources/parse";

const NOTE = "Quay\n\n> one\n\n> two\n\n> — Source: [Ring buffers](https://docs.example/ring) · via Browser\n\nmine\n\n> the passage\n\n> — Source: Attention · papers/attention.pdf, page 3 · via Reader";
const PAGE: SourceRef = { kind: "page", url: "https://docs.example/ring", title: "Ring buffers" }, PDF: SourceRef = { kind: "document", path: "papers/attention.pdf", page: 3, title: "Attention" };
const params = (o: object = {}, kinFrom: unknown = { id: "c_1", appId: "dev.mini.agent" }) => ({ noteId: "n_1", kinFrom, answer: { v: 1, id: "abcdefgh12345678", at: 1000, text: "Both agree.", sources: [PAGE, PDF], ...o } });

describe("asking", () => {
  it("hands over each source of the note with its quotes, and none of the person's own words", async () => {
    expect(await askAbout(async () => ({ id: "n_1", title: "Quay" }), fromListed(listSources(citesOf(NOTE))))).toBe(true);
    const o = mocks.ui.openView.mock.calls[0]?.[0];
    expect([o.app, o.view, o.slot, o.params.askedIn]).toEqual(["dev.mini.agent", "panel", "sidebar-panel", { app: "notes", id: "n_1", title: "Quay" }]);
    expect(o.params.attachments.map((a: { title: string; text: string; part: string }) => [a.title, a.text, a.part])).toEqual([["Ring buffers", "“one”\n\n“two”", "quotes"], ["Attention", "[Page 3]\n“the passage”", "quote"]]);
    expect(JSON.stringify(o)).not.toContain("mine");
    expect(o.params).not.toHaveProperty("send");
  });
  it("hands over ticked rows, a cut one marked, and words one app keeps under its name", () => {
    const row = (o: Partial<Gathered>): Gathered => ({ key: "k", kind: "web", words: "w", cut: false, title: "T", place: PAGE, via: "Browser", at: 1, private: false, ...o });
    expect(fromGathered([row({ cut: true }), row({ place: PDF, words: "" }), row({ place: null, title: "Memory", words: "Orion" })])).toEqual([
      { from: PAGE, title: "T", quotes: [{ text: "w…" }] }, { from: PDF, title: "T", quotes: [] }, { from: null, title: "Memory", quotes: [{ text: "Orion" }] },
    ]);
  });
  it("says why it did not open, and opens nothing for a note that is gone", async () => {
    mocks.ui.openView.mockClear();
    const list = fromListed(listSources(citesOf(NOTE)));
    expect(await askAbout(async () => ({ title: "Quay" }), [{ from: PAGE, quotes: [] }])).toBe(false);
    expect(mocks.ui.toast).toHaveBeenLastCalledWith("There are no words from these sources to ask about yet. Quote something from them first.");
    mocks.request.mockResolvedValueOnce([]);
    expect(await askAbout(async () => ({ title: "Quay" }), list)).toBe(false);
    expect(mocks.ui.toastError).toHaveBeenLastCalledWith("The Agent is not installed here. Install it from the Library, then try again.");
    expect(await askAbout(async () => null, list)).toBe(false);
    expect(mocks.ui.openView).not.toHaveBeenCalled();
  });
});

describe("an answer coming back", () => {
  it("is read only from the Agent, as Mini stamped it, and only fresh", () => {
    expect(readAnswer(params(), 1500)).toEqual({ ok: true, answer: { id: "abcdefgh12345678", text: "Both agree.", sources: [PAGE, PDF] } });
    for (const from of [null, "c_1", { id: "c_1", appId: "dev.mini.browser" }, { id: "c_1" }]) expect(readAnswer(params({}, from), 1500)).toBeNull();
    expect(readAnswer(params(), 1000 + ANSWER_LASTS + 1)).toBeNull();
    expect(readAnswer({ noteId: "n_1" }, 1500)).toBeNull();
    for (const bad of [{ v: 2 }, { id: "x" }, { text: "  " }]) expect(readAnswer(params(bad), 1500)?.ok).toBe(false);
    const read = readAnswer(params({ sources: [{ kind: "chat", id: "c" }, PAGE, { ...PAGE, title: "Again" }, { kind: "document", path: "../x.pdf" }] }), 1500);
    expect(read?.ok && read.answer.sources).toEqual([{ ...PAGE, title: "Again" }]);
  });
  it("keeps each source on a line Notes reads back; a note other people read has no path in it", () => {
    const own = answerBlock({ text: "Both agree.", sources: [PAGE, PDF] }, false);
    expect(own).toBe("Both agree.\n\n> — Source: [Ring buffers](https://docs.example/ring) · via Browser\n>\n> — Source: Attention · papers/attention.pdf, page 3 · via Reader");
    expect(citesOf(own).map((c) => c.place)).toEqual([PAGE, PDF]);
    expect(answerBlock({ text: "x", sources: [PDF] }, true)).toBe("x\n\n> — Source: Attention, page 3 · via Reader");
    const file: SourceRef = { kind: "file", path: "data/costs.csv", title: "Costs" };
    expect([false, true].map((shared) => answerBlock({ text: "x", sources: [file] }, shared).split("\n").at(-1))).toEqual(["> — Source: Costs · data/costs.csv · via Files", "> — Source: Costs · via Files"]);
  });
  it("goes after the paragraph the caret is in, never between a quote and its source, else before the closing source list", () => {
    const at = (words: string) => NOTE.indexOf(words) + 1;
    expect(withAnswer(NOTE, at("mine"), "ANSWER")?.draft).toContain("mine\n\nANSWER\n\n> the passage");
    expect(withAnswer(NOTE, at("the passage"), "ANSWER")?.draft.trimEnd().endsWith("page 3 · via Reader\n\nANSWER")).toBe(true);
    const listed = "Quay\n\nmine\n\n## Sources\n\n1. [Ring](https://docs.example/ring) · docs.example";
    expect(withAnswer(listed, listed.length, "ANSWER")?.draft).toBe("Quay\n\nmine\n\nANSWER\n\n## Sources\n\n1. [Ring](https://docs.example/ring) · docs.example");
    expect(withAnswer("x", 1, "y".repeat(MAX_TEXT))).toBeNull();
  });
});
