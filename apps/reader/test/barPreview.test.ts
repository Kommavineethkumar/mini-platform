// The bar knows the pane, the Reader's dry run (CONTRACT § 5): worked out only from what the view holds, it says where a go to
// would land and what is there, what opening another PDF puts away, how many matches a search has, what switching the view
// or saving preferences keeps, and what forgetting a recent PDF really does, and it never names a document or path in the
// sentence that goes to the shell.
import { describe, expect, it } from "vitest";
import { checkActionPreview } from "@mini/types";
import manifest from "../manifest.json";
import { prefChanges, readerDryRun, type ReaderDryContext } from "../src/barPreview";
import { DEFAULT_PREFS, type DocRecord } from "../src/core";
import { buildModel, type PageInput, type TextRun } from "../src/reading/model";
import { buildOutline } from "../src/reading/queries";

const run = (str: string, x: number, y: number, h = 12): TextRun => ({ str, transform: [h, 0, 0, h, x, y], width: str.length * h * 0.5, fontName: "Times-Roman" });
function book(pages = 6) {
  const input: PageInput[] = Array.from({ length: pages }, (_, i): PageInput => ({
    pageNumber: i + 1, width: 612, height: 792,
    items: [
      ...(i % 3 === 0 ? [run(`Chapter ${i / 3 + 1} Ring buffers`, 72, 680, 24)] : []),
      run(`Page ${i + 1} body text about the ring and its writers.`, 72, 600),
      run(`Second paragraph for page ${i + 1} is further down.`, 72, 540),
    ],
  }));
  return buildModel(input);
}
const model = book();
const recent: DocRecord[] = [
  { path: "papers/queues.pdf", title: "Durable queues", page: 4, pages: 20, progress: 0.2, updatedAt: 1 },
  { path: "papers/ring.pdf", title: "Ring buffers in practice", page: 2, pages: 6, progress: 0.33, updatedAt: 2 },
];
const ctx = (over: Partial<ReaderDryContext> = {}): ReaderDryContext => ({
  status: "ready", path: "papers/ring.pdf", name: "ring.pdf", title: "Ring buffers in practice", pages: 6, page: 2, model,
  textless: false, extracted: 6, outline: buildOutline(model), view: "page", prefs: DEFAULT_PREFS, recent, ...over,
});
const dry = (action: string, input: Record<string, string | number | boolean> = {}, c = ctx()) => {
  const r = readerDryRun({ action, input }, c);
  if (!r) throw new Error("expected a dry run");
  return r;
};
/** The sentence for the shell never carries a title or a path. */
const private_ = (label: string) => {
  for (const s of ["Ring buffers in practice", "Durable queues", "ring.pdf", "queues.pdf", "papers/"]) expect(label).not.toContain(s);
};

describe("which actions", () => {
  it("dry-runs the Reader's actions that change something, not its reads, picker or find bar", () => {
    for (const id of ["reader.info.v1", "reader.text.v1", "reader.outline.v1", "reader.open.picker.v1", "reader.find.open.v1", "reader.cite.v1", "reader.progress.save.v1"]) {
      expect(readerDryRun({ action: id, input: {} }, ctx())).toBeNull();
    }
  });
  it("declares a valid preview on exactly the actions it draws, so the shell asks for them", () => {
    const drawn = ["reader.goto.v1", "reader.open.v1", "reader.search.v1", "reader.reflow.toggle.v1", "reader.forget.v1", "reader.prefs.save.v1"];
    const withPreview = manifest.actions.filter((a) => "preview" in a);
    expect(withPreview.map((a) => a.id).sort()).toEqual([...drawn].sort());
    for (const a of withPreview) {
      expect(checkActionPreview((a as { preview: unknown }).preview, a.input).ok).toBe(true);
      expect(["none", "local"]).toContain(a.sideEffect);
    }
  });
});

describe("going to a page", () => {
  it("says where it lands, its chapter and how the page starts, from the model on hand", () => {
    const r = dry("reader.goto.v1", { page: 4 });
    expect(r.run).toMatchObject({ kind: "goto", refused: false, page: 4, caption: "Would go to page 4 of 6" });
    expect(r.run.detail).toEqual(["From page 2. Your place moves with it.", "In “Chapter 2 Ring buffers”.", expect.stringMatching(/^It starts: “Chapter 2 Ring buffers Page 4 body/)]);
    expect(r.label).toBe("Would go to page 4 of 6, from page 2");
    private_(r.label);
  });
  it.each([40, 0, -3, 1.5])("says page %s would be refused, instead of previewing a clamped jump", (page) => {
    for (const action of ["reader.goto.v1", "reader.open.v1"]) {
      const r = dry(action, { page });
      expect(r.run).toMatchObject({ refused: true, page: null });
      expect(r.label).toMatch(/reader would refuse/i);
    }
  });
  it("refuses an out-of-range page even when a valid passage id was supplied", () => {
    const block = model.blocks.find((b) => b.page === 5);
    if (!block) throw new Error("Expected a valid passage on page 5");
    expect(dry("reader.goto.v1", { page: 40, blockId: block.id }).run).toMatchObject({ refused: true, page: null });
  });
  it("the page you are on says so", () => {
    expect(dry("reader.goto.v1", { page: 2 }).run.caption).toBe("You are already on page 2");
  });
  it("a passage id finds its page, and an unknown one is refused as the handler would", () => {
    const block = model.blocks.find((b) => b.page === 5);
    expect(dry("reader.goto.v1", { blockId: block?.id ?? "" }).run.page).toBe(5);
    expect(dry("reader.goto.v1", { blockId: "nope" }).run).toMatchObject({ refused: true, detail: ["That passage id is not in this PDF. Use one from a search."] });
  });
  it("can't place a passage while the text is still being read", () => {
    const r = dry("reader.goto.v1", { blockId: "b1" }, ctx({ model: null, extracted: 2 }));
    expect(r.run.refused).toBe(true);
    expect(r.run.detail[0]).toBe("It has read 2 of 6 pages, so it can't tell where that passage is yet.");
  });
  it("needs a page or passage, and an open PDF", () => {
    expect(dry("reader.goto.v1").label).toBe("Give a page or a passage to go to");
    expect(dry("reader.goto.v1", { page: 3 }, ctx({ status: "idle", path: "", pages: 0, page: 0 })).run).toMatchObject({ refused: true, caption: "No PDF is open" });
  });
  it("another PDF's path says it opens that one first and puts this one away", () => {
    const r = dry("reader.goto.v1", { path: "papers/queues.pdf", page: 9 });
    expect(r.run.caption).toBe("Would open “Durable queues”, then go to page 9");
    expect(r.run.detail).toEqual(["You were on page 4 of 20 there.", "“Ring buffers in practice” would be put away. Your place in it is kept."]);
    private_(r.label);
  });
  it("refuses a path the Reader would refuse, with its own words", () => {
    const r = dry("reader.goto.v1", { path: "notes/todo.txt", page: 1 });
    expect(r.run).toMatchObject({ refused: true, detail: ["todo.txt is not a PDF. The Reader opens .pdf files."] });
    expect(dry("reader.goto.v1", { path: "../outside.pdf", page: 1 }).run.refused).toBe(true);
  });
});

describe("opening a PDF", () => {
  it("another PDF opens where you left off, from the recent list", () => {
    const r = dry("reader.open.v1", { path: "papers/queues.pdf" });
    expect(r.run.caption).toBe("Would open “Durable queues” where you left off, page 4");
    expect(r.label).toBe("Would open another PDF where you left off, page 4");
  });
  it("one it has not seen opens at the first page", () => {
    expect(dry("reader.open.v1", { path: "new/spec.pdf" }).run.caption).toBe("Would open “spec.pdf” at the first page");
  });
  it("the open one with no page changes nothing, and with a page goes there", () => {
    expect(dry("reader.open.v1", { path: "papers/ring.pdf" }).run).toMatchObject({ refused: true, caption: "“Ring buffers in practice” is already open" });
    expect(dry("reader.open.v1", { page: 5 }).run).toMatchObject({ kind: "open", page: 5 });
  });
});

describe("searching", () => {
  it("counts matches and pages from the model and lists the first three, moving nothing", () => {
    const r = dry("reader.search.v1", { query: "RING" });
    expect(r.run.caption).toBe("8 matches for “RING” on 6 pages");
    expect(r.run.hits).toHaveLength(3);
    expect(r.run.hits[0]).toMatchObject({ page: 1 });
    expect(r.run.detail).toEqual(["Nothing moves: the answer lists them.", "5 more matches after these."]);
    expect(r.label).toBe("8 matches for “RING” on 6 pages");
  });
  it("says when nothing matches, or there is nothing to search yet", () => {
    expect(dry("reader.search.v1", { query: "zebra" }).run.caption).toBe("No matches for “zebra”");
    expect(dry("reader.search.v1", { query: "  " }).run.refused).toBe(true);
    expect(dry("reader.search.v1", { query: "ring" }, ctx({ model: null, textless: true })).label).toBe("This PDF has no selectable text, so a search finds nothing");
    expect(dry("reader.search.v1", { query: "ring" }, ctx({ model: null, extracted: 3 })).run.detail[0]).toBe("It has read 3 of 6 pages. The search waits for the rest.");
  });
  it("another PDF can't be counted before it is read", () => {
    const r = dry("reader.search.v1", { query: "ring", path: "papers/queues.pdf" });
    expect(r.run.detail[0]).toBe("The Reader can't count its matches until it has read it.");
    private_(r.label);
  });
});

describe("switching the view", () => {
  it("says the switch, that an automatic view stops following the pane, and the text size", () => {
    const r = dry("reader.reflow.toggle.v1");
    expect(r.run.caption).toBe("Would switch to the reading view");
    expect(r.run.detail).toEqual(["The view stops following the pane's width and stays this way for every PDF.", "Text at 19px, on page 2."]);
  });
  it("warns that a scan has nothing to reflow, and switches back to pages from the reading view", () => {
    expect(dry("reader.reflow.toggle.v1", {}, ctx({ model: null, textless: true })).run.detail).toContain("This PDF has no selectable text, so the reading view would have nothing to show.");
    expect(dry("reader.reflow.toggle.v1", {}, ctx({ view: "reflow", prefs: { ...DEFAULT_PREFS, view: "reflow" } })).run).toMatchObject({ caption: "Would switch back to the pages", detail: ["It is saved, so every PDF opens this way.", "Pages fit to the width, on page 2."] });
  });
});

describe("forgetting a recent PDF", () => {
  it("removes it and its place, never the file", () => {
    const r = dry("reader.forget.v1", { path: "papers/queues.pdf" });
    expect(r.run.caption).toBe("Would remove “Durable queues” from your recent PDFs");
    expect(r.run.detail).toEqual(["Its place, page 4 of 20, is forgotten too. The file itself stays where it is."]);
    expect(r.label).toBe("Would remove one PDF from your recent list; the file stays");
  });
  it("the open PDF comes back as soon as a page turns", () => {
    const r = dry("reader.forget.v1", { path: "papers/ring.pdf" });
    expect(r.run.detail[1]).toBe("It is open now, so turning a page brings it back to the list.");
    expect(r.label).toBe("Would forget the open PDF until you turn a page");
  });
  it("one not in the list changes nothing", () => {
    expect(dry("reader.forget.v1", { path: "other.pdf" }).run).toMatchObject({ refused: true, caption: "“other.pdf” is not in your recent PDFs" });
    expect(dry("reader.forget.v1").run.refused).toBe(true);
  });
});

describe("saving preferences", () => {
  it("lists what would change in words, and that the open pane keeps its look", () => {
    const r = dry("reader.prefs.save.v1", { mode: "sepia", fontPx: 22, view: "reflow" });
    expect(r.run.caption).toBe("Would save 3 reading preferences");
    expect(r.run.detail[0]).toBe("Reading mode: sepia. View: reading view. Text size: 22px.");
    expect(r.run.detail.at(-1)).toMatch(/this pane keeps its look until the Reader opens again, and a change made here first puts the old ones back/);
    expect(r.label).toBe("Would save: Reading mode: sepia, View: reading view, Text size: 22px");
  });
  it("says when a number would be kept in range, and when nothing changes", () => {
    const r = dry("reader.prefs.save.v1", { fontPx: 99 });
    expect(r.run.detail[0]).toBe("Text size: 40px.");
    expect(r.run.detail[1]).toBe("A number out of range is kept to the nearest one the Reader allows.");
    expect(dry("reader.prefs.save.v1", { mode: "auto", zoom: 1 }).run).toMatchObject({ refused: true, caption: "Nothing would change" });
  });
  it("words every preference", () => {
    const to = { mode: "dark", hdr: true, view: "page", fontPx: 20, lineHeight: 2, zoom: 1.5, fit: "page", scroll: "page", spread: "two", tool: "hand" } as const;
    expect(prefChanges(DEFAULT_PREFS, to)).toEqual(["Reading mode: dark", "Extra contrast: on", "View: pages", "Text size: 20px", "Line spacing: 2", "Zoom: 150%", "Size: fit the page", "Scroll: one page at a time", "Spread: two pages", "Tool: hand"]);
  });
});
