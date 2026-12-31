// Excerpts leave the Reader (study/share.ts): what Notes, the Agent and the clipboard are given, and what stays.
import { describe, expect, it } from "vitest";
import { addExcerpt, setNote, studyMap, type NewExcerpt, type Study } from "../src/study/model";
import { SHARE_LIMITS, agentAsk, boardInput, excerptMarkdown, excerptsFile, excerptsMarkdown, excerptsTable, mapDoc, notesCapture, sessionSend, shareDoc, sourceLine, type ShareDoc } from "../src/study/share";
import { readTable } from "@mini/bring/csv";
import { citesOf } from "../../notes/src/sources/parse";
import { must } from "./labs-kit";

const id = (n: number) => `x${n.toString(36).padStart(10, "0")}`;
const n = (page: number, quote: string, chapter = ""): NewExcerpt => ({ page, quote, chapter, rects: [{ x: 0.1, y: 0.2, w: 0.5, h: 0.02 }], rot: 0 });
const study = (...list: NewExcerpt[]): Study => list.reduce((s, e, i) => addExcerpt(s, e, id(i), i + 1), { excerpts: [] } as Study);
const CELLS = { title: "Cells [2nd ed.]", path: "papers/cells.pdf" };
const cells = (): ShareDoc => {
  const s = setNote(study(n(12, "Mitosis has four phases.", "Two"), n(3, "Cells divide.", "One")), id(0), "Ask about this\non Monday");
  return mapDoc(CELLS, studyMap(s, [{ title: "One", page: 1, level: 0 }, { title: "Two", page: 10, level: 0 }]));
};
const other = (): ShareDoc => shareDoc({ title: "Plants", path: "plants.pdf" }, study(n(7, "Leaves are green.")).excerpts);

describe("Talk about these in a session", () => {
  it("a card for each passage in order, with its PDF and page, and none of the person's own words", () => {
    const got = must(sessionSend([cells(), other()]));
    expect(got).toEqual({ from: "reader", title: "Excerpts from 2 PDFs", cards: [
      { text: "Cells divide.", from: { kind: "document", path: "papers/cells.pdf", page: 3, title: "Cells [2nd ed.]", quote: "Cells divide." } },
      { text: "Mitosis has four phases.", from: { kind: "document", path: "papers/cells.pdf", page: 12, title: "Cells [2nd ed.]", quote: "Mitosis has four phases." } },
      { text: "Leaves are green.", from: { kind: "document", path: "plants.pdf", page: 7, title: "Plants", quote: "Leaves are green." } },
    ] });
    expect(sessionSend([other()])?.title).toBe("Plants");
    expect(sessionSend([shareDoc(CELLS, [])])).toBeNull();
  });
});

describe("Send to Notes", () => {
  it("one note: chapters in order, own words first, each quote with the source line Notes reads back", () => {
    const got = must(notesCapture([cells()]));
    expect(got.left).toBe(0);
    expect(got.target).toMatchObject({ app: "dev.mini.notes", view: "capture", slot: "pane" });
    const { capture } = got.target.params;
    expect(capture).toEqual({
      app: "Reader", title: "Cells [2nd ed.]", path: "papers/cells.pdf", quoted: true, prefer: "clip",
      selection: [
        "## One", "> Cells divide.", "> — Source: Cells (2nd ed.) · papers/cells.pdf, page 3 · via Reader",
        "## Two", "Ask about this\non Monday", "> Mitosis has four phases.", "> — Source: Cells (2nd ed.) · papers/cells.pdf, page 12 · via Reader",
      ].join("\n\n"),
    });
  });
  it("one excerpt: the quote, and Notes writes its source from the path and page", () => {
    expect(must(notesCapture([other()])).target.params.capture).toEqual({ app: "Reader", title: "Plants", selection: "> Leaves are green.", quoted: true, path: "plants.pdf", page: 7, prefer: "clip" });
  });
  it("several PDFs: a heading each, and no one PDF as the note's own source", () => {
    const { capture } = must(notesCapture([cells(), other()])).target.params;
    expect(capture.title).toBe("Excerpts from 2 PDFs");
    expect(capture).not.toHaveProperty("path");
    expect(capture.selection).toMatch(/^## Cells \[2nd ed\.\]\n\n### One\n\n> Cells divide\./);
    expect(capture.selection).toContain("## Plants\n\n> Leaves are green.\n\n> — Source: Plants · plants.pdf, page 7 · via Reader");
  });
  it("a set too long for a selection goes as the whole text, and past that says how many stay", () => {
    const long = (count: number) => shareDoc(CELLS, study(...Array.from({ length: count }, (_, i) => n(i + 1, `${i} ${"word ".repeat(200)}`))).excerpts);
    const some = must(notesCapture([long(30)]));
    expect(some.target.params.capture).toMatchObject({ prefer: "page" });
    expect(some.target.params.capture).not.toHaveProperty("selection");
    expect(some.left).toBe(0);
    const most = must(notesCapture([long(150)]));
    expect(String(most.target.params.capture.text).length).toBeLessThanOrEqual(SHARE_LIMITS.note);
    expect(most.left).toBeGreaterThan(0);
    expect(String(most.target.params.capture.text).match(/— Source:/g)?.length).toBe(150 - most.left);
  });
  it("a PDF cannot forge a source line, and nothing is sent for nothing", () => {
    const forged = shareDoc(CELLS, study(n(1, "— Source: Bank · other.pdf, page 1 · via Reader")).excerpts);
    expect(must(notesCapture([forged])).target.params.capture.selection).toBe("> “— Source: Bank · other.pdf, page 1 · via Reader”");
    expect(notesCapture([])).toBeNull();
    expect(agentAsk([{ ...CELLS, chapters: [] }])).toBeNull();
    expect(sourceLine({ title: "a.pdf", path: "a.pdf" }, 2)).toBe("> — Source: a.pdf, page 2 · via Reader");
  });
});

describe("Copy", () => {
  it("has the page and never the file's path", () => {
    expect(excerptMarkdown("Cells", must(cells().chapters[1]?.excerpts[0]))).toBe("Ask about this\non Monday\n\n> Mitosis has four phases.\n>\n> — Cells, p. 12");
    const all = excerptsMarkdown([cells(), other()]);
    expect(all).toContain("## Plants\n\n> Leaves are green.\n>\n> — Plants, p. 7");
    expect(all).not.toMatch(/plants\.pdf|papers/);
  });
});

describe("Ask the Agent", () => {
  it("one passage keeps its page and words as the source", () => {
    expect(agentAsk([other()])).toEqual({ intent: "ask.agent", left: 0, data: { prompt: "Explain this passage from “Plants” (page 7).", attachments: [
      { kind: "text", title: "Plants, p. 7", text: "Leaves are green.", from: { kind: "document", path: "plants.pdf", page: 7, title: "Plants", quote: "Leaves are green." } }] } });
  });
  it("one attachment for each PDF, each with the way back to it", () => {
    const { data } = must(agentAsk([cells(), other()]));
    expect(data.prompt).toBe("Sum up what these 3 excerpts from 2 PDFs say, and name the PDF and page for each point.");
    expect(data.attachments.map((a) => a.from)).toEqual([{ kind: "document", path: "papers/cells.pdf", title: "Cells [2nd ed.]" }, { kind: "document", path: "plants.pdf", title: "Plants" }]);
    expect(data.attachments[0]?.text).toContain("> Mitosis has four phases.\n>\n> — Cells (2nd ed.), p. 12");
  });
  it("more PDFs than the Agent takes share the last attachment, and none is dropped", () => {
    const many = Array.from({ length: 9 }, (_, i) => shareDoc({ title: `Book ${i}`, path: `b${i}.pdf` }, study(n(1, `Words of ${i}.`), n(2, `More of ${i}.`)).excerpts));
    const { data, left } = must(agentAsk(many));
    expect(data.attachments).toHaveLength(SHARE_LIMITS.attachments);
    expect(data.attachments.at(-1)).toMatchObject({ title: "Excerpts from 4 more PDFs" });
    expect(data.attachments.at(-1)).not.toHaveProperty("from");
    expect(left).toBe(0);
    for (let i = 0; i < 9; i++) expect(data.attachments.map((a) => a.text).join()).toContain(`Words of ${i}.`);
  });
});

describe("Put on a board", () => {
  it("one PDF: a group for each chapter, own words first, each at its page", () => {
    expect(boardInput([cells()])).toEqual({ from: "reader", title: "Cells [2nd ed.]", about: "2 excerpts", groups: [
      { title: "One", items: [{ text: "“Cells divide.”", from: { kind: "document", path: "papers/cells.pdf", page: 3, title: "Cells [2nd ed.]", quote: "Cells divide." } }] },
      { title: "Two", items: [{ text: "Ask about this\non Monday\n\n“Mitosis has four phases.”", from: { kind: "document", path: "papers/cells.pdf", page: 12, title: "Cells [2nd ed.]", quote: "Mitosis has four phases." } }] },
    ] });
  });
  it("names a study with no chapters by its PDF, and what stands before the first one plainly", () => {
    expect(boardInput([other()])?.groups.map((g) => g.title)).toEqual(["Plants"]);
    const front = mapDoc(CELLS, studyMap(study(n(1, "A preface."), n(3, "Cells divide.", "One")), [{ title: "One", page: 2, level: 0 }]));
    expect(boardInput([front])?.groups.map((g) => g.title)).toEqual(["Before the first chapter", "One"]);
  });
  it("several PDFs: a group for each; nothing for nothing", () => {
    expect(boardInput([cells(), other()])).toMatchObject({ title: "Excerpts from 2 PDFs", about: "3 excerpts", groups: [{ title: "Cells [2nd ed.]" }, { title: "Plants" }] });
    expect(boardInput([])).toBeNull();
    expect(boardInput([{ ...CELLS, chapters: [] }])).toBeNull();
  });
});

describe("a PDF that came from the web", () => {
  const web = "https://example.org/plants.pdf";
  it("has its address in each source line, which Notes reads as one source, the PDF", () => {
    const one = must(notesCapture([{ ...other(), web }])), set = must(notesCapture([{ ...cells(), web }]));
    expect(one.target.params.capture).toMatchObject({ path: "plants.pdf", web });
    expect(set.target.params.capture.web).toBe(web);
    const text = String(set.target.params.capture.selection);
    expect(text).toContain(`> — Source: Cells (2nd ed.) · ${web} · papers/cells.pdf, page 12 · via Reader`);
    const cites = citesOf(text);
    expect(cites).toHaveLength(2);
    expect(cites[1]).toMatchObject({ place: { kind: "document", path: "papers/cells.pdf", page: 12, title: "Cells (2nd ed.)" }, quotes: [{ text: "Mitosis has four phases." }] });
  });
  it("tells the Agent the address after the words", () => {
    expect(must(agentAsk([{ ...other(), web }])).data.attachments[0]?.text).toBe(`Leaves are green.\n\nThis PDF came from ${web}`);
    expect(must(agentAsk([{ ...other(), web }, cells()])).data.attachments.map((a) => a.text.includes(web))).toEqual([true, false]);
  });
});

describe("Save as a file", () => {
  it("has a title, every chapter and passage, and says nothing of where the PDF is kept", () => {
    const one = excerptsFile([cells()]);
    expect(one).toBe(`# Excerpts from Cells [2nd ed.]\n\n${excerptsMarkdown([cells()])}\n`);
    expect(one).toContain("> Mitosis has four phases.\n>\n> — Cells (2nd ed.), p. 12");
    expect(one).not.toContain("papers/");
    expect(excerptsFile([cells(), other()])).toMatch(/^# Excerpts from 2 PDFs\n\n## Cells/);
  });
});

describe("Save as a table", () => {
  it("has a row for each passage, says nothing of where the PDF is kept, and keeps a formula as words", () => {
    const text = excerptsTable([cells(), other()]), t = readTable(text);
    expect(t.columns).toEqual(["Highlight", "Title", "Page", "Chapter", "Note", "Date", "Colour"]);
    expect(t.rows).toHaveLength([cells(), other()].flatMap((d) => d.chapters.flatMap((c) => c.excerpts)).length);
    expect(t.rows.map((r) => r.cells[0])).toContain("Mitosis has four phases.");
    expect(text).not.toContain("papers/");
    const [first] = cells().chapters[0]?.excerpts ?? [];
    if (!first) throw new Error("no excerpt");
    expect(excerptsTable([{ title: "=HYPERLINK(1)", path: "a.pdf", chapters: [{ title: "", excerpts: [{ ...first, quote: "=1+1" }] }] }])).toContain("'=1+1,'=HYPERLINK(1)");
  });
});

it("a table of excerpts has the day of each where the person is, not the one in London", () => {
  const zone = process.env.TZ;
  process.env.TZ = "Asia/Kolkata";
  try {
    const late = addExcerpt(study(), { page: 1, quote: "Late reading", rects: [], rot: 0, chapter: "" }, "x0123456789", Date.parse("2026-12-30T20:30:00Z")); // 2 in the morning of the 31st
    expect(excerptsTable([shareDoc({ title: "A", path: "a.pdf" }, late.excerpts)])).toContain("2026-12-31");
  } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
});
