// What a note says about passages of one PDF (about/echoes.ts), and who hears it: the Reader acting for the person, and no
// other caller of `notes.about.v1`.
import { afterEach, describe, expect, it, vi } from "vitest";
import { ECHO_LIMITS, echoesOf, readsEchoes } from "../src/about/echoes";
import { createInput, parseCapture } from "../src/capture/capture";
import { KEY_PREFIX, type Note } from "../src/core";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const PDF = "papers/attention.pdf", OTHER = "papers/other.pdf";
const source = (path = PDF, page: number | null = 3, title = "Attention") => `> — Source: ${title} · ${path}${page ? `, page ${page}` : ""} · via Reader`;
afterEach(() => { vi.unstubAllGlobals(); });

describe("echoesOf", () => {
  it("reads back what the Reader's own hand-off saved, with the line written in Notes' sheet", () => {
    const capture = parseCapture({ intent: "share.text", from: "dev.mini.reader", data: { text: "The dominant models\nare based on recurrent networks.", title: "Attention", sourceTitle: "Attention", app: "Reader", path: PDF, page: 3 } });
    if (!capture) throw new Error("no capture");
    expect(echoesOf(createInput(capture, "clip", "Is this **still** true?").text, PDF)).toEqual([{ text: "The dominant models are based on recurrent networks.", page: 3, around: "Is this still true?" }]);
    expect(echoesOf(createInput(capture, "clip", "").text, PDF)).toEqual([{ text: "The dominant models are based on recurrent networks.", page: 3 }]);
  });
  it("gives each of several quotes its own thought, whether it is written over the quote or under it", () => {
    const over = `Attention\n\nFirst thought\n\n> one two three\n\n${source()}\n\nSecond thought\n\n> four five six\n\n${source(PDF, 5)}`;
    expect(echoesOf(over, PDF)).toEqual([{ text: "one two three", page: 3, around: "First thought" }, { text: "four five six", page: 5, around: "Second thought" }]);
    const under = `Attention\n\n> one two three\n>\n${source()}\n\nFirst thought\n\n> four five six\n>\n${source(PDF, 5)}\n\nSecond thought\nin two lines`;
    expect(echoesOf(under, PDF)).toEqual([{ text: "one two three", page: 3, around: "First thought" }, { text: "four five six", page: 5, around: "Second thought in two lines" }]);
  });
  it("shares one source line among the quotes over it", () => {
    expect(echoesOf(`T\n\nMine\n\n> one\n\n> two\n\n${source()}\n\nAfter`, PDF)).toEqual([{ text: "one", page: 3, around: "Mine" }, { text: "two", page: 3, around: "After" }]);
  });
  it("never gives a quote or a thought that belongs to another source, also where the runtime has no URL", () => {
    vi.stubGlobal("URL", undefined); // as in the host's worker runtime
    const web = "> from the web\n>\n> [Title · example.com](https://example.com/a)";
    const text = `T\n\n${web}\n\n> ours\n\n${source()}\n\n> theirs\n\n${source(OTHER, 1)}\n\n## A page\nhttps://example.com/b\n\n> also theirs`;
    expect(echoesOf(text, PDF)).toEqual([{ text: "ours", page: 3 }]);
    expect(echoesOf(text, "attention.pdf")).toEqual([]);
    expect(echoesOf(`T\n\n${web}\n\n${source()}`, PDF)).toEqual([]);
  });
  it("names the page alone for a thought about a page, and nothing for a PDF named with no page or in passing", () => {
    expect(echoesOf(`Attention\n\nFigure 2 is upside down\n\n${source()}`, PDF)).toEqual([{ page: 3, around: "Figure 2 is upside down" }]);
    expect(echoesOf(`Figure 2\n\n${source()}`, PDF)).toEqual([{ page: 3 }]);
    expect(echoesOf(`Attention\n\n${source(PDF, null)}`, PDF)).toEqual([]);
    expect(echoesOf(`Read ${PDF} tonight\n\nSomething private`, PDF)).toEqual([]);
  });
  it("leaves out headings, code and pictures beside a quote, and cuts long words", () => {
    expect(echoesOf(`T\n\n## Method\n\n> one\n\n${source()}`, PDF)).toEqual([{ text: "one", page: 3 }]);
    expect(echoesOf(`T\n\n\`\`\`\nsecret\n\`\`\`\n\n> one\n\n${source()}`, PDF)).toEqual([{ text: "one", page: 3 }]);
    const [long] = echoesOf(`T\n\n${"w".repeat(900)}\n\n> ${"q".repeat(2000)}\n\n${source()}`, PDF);
    expect(long?.around).toHaveLength(ECHO_LIMITS.around);
    expect(long?.text).toHaveLength(ECHO_LIMITS.quote);
    expect(echoesOf(Array.from({ length: 60 }, (_, i) => `> q${i}\n>\n${source()}`).join("\n\n"), PDF)).toHaveLength(ECHO_LIMITS.note);
  });
});

describe("who hears it", () => {
  const READER = { kind: "app", appId: "dev.mini.reader" };
  const put = (store: Map<string, unknown>, id: string, text: string, o: Partial<Note> = {}) => store.set(KEY_PREFIX + id, { id, text, pinned: false, createdAt: 1, updatedAt: 1, ...o } satisfies Note);
  const library = () => {
    const f = fakeCtx();
    put(f.store, "n_a", `Attention\n\nIs this true?\n\n> one two three\n\n${source()}\n\n${"A private paragraph. ".repeat(20)}`, { updatedAt: 3 });
    put(f.store, "n_b", `Reading list\n${PDF}`, { updatedAt: 2 });
    put(f.store, "n_c", `Gone\n\n> one\n\n${source()}`, { trashedAt: 4 });
    put(f.store, "n_d", "About something else");
    return f;
  };
  const ask = (f: ReturnType<typeof library>, actor: unknown, input: unknown = { path: PDF }, task?: string) =>
    worker["notes.about.v1"](input as never, { ...f.ctx, actor, ...(task ? { task } : {}) } as never);

  it("the Reader gets the quotes of the document it asks about, and nothing more of the note", async () => {
    const answer = await ask(library(), READER);
    expect(answer.sections.map((s) => s.notes.map((n) => [n.id, n.quotes]))).toEqual([[["n_a", [{ text: "one two three", page: 3, around: "Is this true?" }]], ["n_b", undefined]]]);
    expect("quotes" in (answer.sections[0]?.notes[1] ?? {})).toBe(false);
  });
  it("every other caller gets exactly what it got before: the Reader's answer without the field", async () => {
    const full = await ask(library(), READER);
    const before = { ...full, sections: full.sections.map((s) => ({ ...s, notes: s.notes.map(({ quotes: _quotes, ...row }) => row) })) };
    expect(JSON.stringify(before)).not.toMatch(/quotes|"around"/);
    for (const actor of [
      { kind: "user" }, { kind: "system" }, { kind: "agent", appId: "dev.mini.agent", runId: "r" }, { kind: "agent", appId: "dev.mini.reader", runId: "r" }, { kind: "external", agentId: "x", name: "x" },
      { kind: "app", appId: "dev.mini.notes" }, { kind: "app", appId: "dev.mini.browser" }, { kind: "app", appId: "dev.mini.reader.evil" }, { kind: "app" }, undefined, null,
    ]) expect(await ask(library(), actor)).toEqual(before);
    // The Reader's own token with an agent run behind the call is that run's question, not the person's.
    expect(await ask(library(), READER, { path: PDF }, "run_1")).toEqual(before);
    expect(readsEchoes(READER, "")).toBe(true);
  });
  it("only for a document: a page or a chat has no quotes, whoever asks", async () => {
    const f = library();
    put(f.store, "n_w", "Page\n\n> words\n\n> — Source: [A page](https://example.com/a)");
    const answer = await ask(f, READER, { url: "https://example.com/a" });
    expect(answer.sections[0]?.notes[0]?.id).toBe("n_w");
    expect(JSON.stringify(answer)).not.toContain("quotes");
  });
  it("holds at most so many quotes in all", async () => {
    const f = fakeCtx();
    for (let i = 0; i < 20; i++) put(f.store, `n_${i}`, Array.from({ length: 15 }, (_, k) => `> q${k}\n>\n${source()}`).join("\n\n"));
    const answer = await ask(f, READER);
    expect(answer.sections[0]?.notes).toHaveLength(20);
    expect(answer.sections[0]?.notes.reduce((n, r) => n + (r.quotes?.length ?? 0), 0)).toBe(ECHO_LIMITS.answer);
  });
});
