import { describe, expect, it, vi } from "vitest";
import { answerProblems } from "@mini/sdk/testing";
import manifest from "../manifest.json";
import { makeHandlers, type SessionLike, type Ui } from "../src/handlers";
import type { DocState } from "../src/session";
import { buildOutline } from "../src/reading/queries";
import { fixtureModel } from "./pdf-node";
import type { ReadingModel } from "../src/reading/model";

function fake(model: ReadingModel | null, over: Partial<DocState> = {}) {
  const state: DocState = { status: "ready", path: "papers/x.pdf", name: "x.pdf", title: "X Paper", author: "A. Author", pages: model?.pages.length ?? 1, page: 1, rotation: 0, model, preview: null, transfer: "whole", extracted: 1, textless: !model, outline: buildOutline(model), error: "", passwordRetry: false, generation: 1, ...over };
  const calls: unknown[] = [];
  const session: SessionLike = {
    state, gotoSeq: 0,
    openPath: vi.fn(async (p: unknown, page?: number) => { calls.push(["open", p, page]); state.path = String(p); state.status = "ready"; return state; }),
    ensureModel: async () => state.model,
    goto: (n: number) => { state.page = n; calls.push(["goto", n]); },
  };
  const ui: Ui = { pickFile: vi.fn(), focusFind: vi.fn(), toggleReflow: vi.fn(), selectionText: () => "chosen words", gotoBlock: vi.fn(() => true), view: () => "reflow", mode: () => "dark" };
  return { session, ui, state, calls, h: makeHandlers(session, ui) };
}

describe("agent actions on a real PDF", async () => {
  const { model } = await fixtureModel("two-column-fixture.pdf");
  const structured = (await fixtureModel("structured-fixture.pdf")).model!;

  it("answers what the manifest says, which other apps and Mini's agent read", async () => {
    for (const f of [fake(model), fake(null)]) {
      for (const [id, input] of [["reader.open.v1", { path: "papers/x.pdf" }], ["reader.info.v1", {}]] as const) {
        expect(answerProblems(manifest.actions.find((a) => a.id === id)?.output, await f.h[id](input)), id).toEqual([]);
      }
    }
  });

  it("reader.text.v1 returns the page text in reading order with metadata", async () => {
    const { h } = fake(model);
    const r = await h["reader.text.v1"]({});
    expect(r).toMatchObject({ path: "papers/x.pdf", title: "X Paper", pageCount: 1, totalPages: 1, truncated: false });
    expect(r.pages[0].text.indexOf("Left column sentence 8")).toBeLessThan(r.pages[0].text.indexOf("Right column sentence 1"));
  });

  it("reader.search.v1 returns block ids the agent can pass to reader.goto.v1", async () => {
    const { h, calls, ui } = fake(structured);
    const r = await h["reader.search.v1"]({ query: "monospace" });
    expect(r.total).toBeGreaterThan(0);
    const hit = r.hits[0];
    expect(hit.blockType).toBe("table");
    const g = await h["reader.goto.v1"]({ blockId: hit.blockId });
    expect(g.page).toBe(1);
    expect(calls).toContainEqual(["goto", 1]);
    expect(ui.gotoBlock).toHaveBeenCalledWith(hit.blockId);
  });

  it("reader.cite.v1 builds a citation and a deep link back to the page", async () => {
    const { h } = fake(structured);
    const c = await h["reader.cite.v1"]({ page: 1, quote: "E = mc^2" });
    expect(c.text).toBe("[X Paper, p. 1] “E = mc^2”");
    expect(c.open).toEqual({ app: "dev.mini.reader", view: "main", params: { path: "papers/x.pdf", page: 1 } });
  });

  it("reader.selection.v1 gives the page text and the person's selection", async () => {
    const { h } = fake(structured);
    const r = await h["reader.selection.v1"]({});
    expect(r).toMatchObject({ page: 1, selection: "chosen words", view: "reflow" });
    expect(r.pageText).toContain("Structured Reflow Fixture");
  });

  it("reader.selection.v1 gives a long selection and a long page as far as they go in one answer, and says what is left out", async () => {
    const first = structured.pages[0];
    if (!first) throw new Error("Expected a fixture page");
    const ask = async (chosen: number, page: number) => { const long = { ...structured, pages: [{ ...first, text: "p".repeat(page) }] }, { h, ui } = fake(long); ui.selectionText = () => "s".repeat(chosen); return h["reader.selection.v1"]({}); };
    const whole = await ask(9000, 15_000);
    expect([whole.selection?.length, whole.pageText.length, whole.truncated, "left" in whole]).toEqual([9000, 15_000, false, false]);
    const cut = await ask(25_000, 50_000);
    expect([cut.selection?.length, cut.pageText.length, cut.truncated]).toEqual([20_000, 20_000, true]);
    expect(cut).toMatchObject({ left: expect.stringMatching(/first 20000 of the selection's 25000 characters.*first 20000 of the page's 50000 characters: reader\.text\.v1/) });
  });

  it("pairs the live selection with its current page after waiting for Reader text", async () => {
    const first = structured.pages[0];
    if (!first) throw new Error("Expected a fixture page");
    const second = { ...first, pageNumber: 2, label: "ii", text: "The selected passage belongs here." };
    const twoPages = { ...structured, pages: [first, second] };
    const { h, session, state, ui } = fake(twoPages);
    session.ensureModel = async () => {
      await Promise.resolve();
      session.state = { ...state, page: 2, outline: [
        { page: 1, level: 1, title: "First chapter", source: "pdf" },
        { page: 2, level: 1, title: "Second chapter", source: "pdf" },
      ] };
      return twoPages;
    };
    ui.selectionText = () => "selected passage";
    expect(await h["reader.selection.v1"]({})).toMatchObject({
      page: 2, label: "ii", chapter: "Second chapter", selection: "selected passage", pageText: second.text,
    });
  });

  it("reader.info.v1 and reader.outline.v1 describe the document", async () => {
    const { h } = fake(structured);
    const info = await h["reader.info.v1"]({});
    expect(info).toMatchObject({ title: "X Paper", author: "A. Author", hasText: true, mode: "dark", textlessReason: null, chapter: "Structured Reflow Fixture" });
    const outline = await h["reader.outline.v1"]({});
    expect(outline.source).toBe("inferred");
    expect(outline.entries[0]).toMatchObject({ title: "Structured Reflow Fixture", page: 1 });
  });

  it("answers with the title as it is when the answer is made, not as it was before waiting for the text", async () => {
    const f = fake(structured, { title: "x" });
    f.session.ensureModel = async () => { f.state.title = "Structured Reflow Fixture"; return structured; }; // the title becomes known while waiting
    expect((await f.h["reader.open.v1"]({})).title).toBe("Structured Reflow Fixture");
  });

  it("resumes a previously read PDF when Open does not name a page", async () => {
    const { h, session, state } = fake(structured, { pages: 12 });
    // Model ReaderSession's choice between an explicit starting page and remembered progress.
    const open = vi.mocked(session.openPath);
    open.mockImplementation(async (path, page) => {
      state.path = String(path);
      state.page = page ?? 7;
      return state;
    });
    const path = "papers/previously-read.pdf";
    expect(await h["reader.open.v1"]({ path })).toMatchObject({ path, page: 7 });
    expect(open).toHaveBeenCalledWith(path, undefined);
    expect(await h["reader.open.v1"]({ path, page: 1 })).toMatchObject({ path, page: 1 });
  });

  it("says with a code whether the input was wrong or is not there, and never answers about another PDF than was meant", async () => {
    const { h, calls } = fake(model), code = (p: Promise<unknown>) => p.then(() => "none", (e: { code?: string }) => e.code);
    expect(await Promise.all([
      code(h["reader.search.v1"]({ query: " " })), code(h["reader.goto.v1"]({})), code(h["reader.cite.v1"]({} as never)), code(h["reader.text.v1"]({ path: 7 as never })),
      code(h["reader.goto.v1"]({ page: 1.5 })), code(h["reader.goto.v1"]({ page: 999 })), code(h["reader.goto.v1"]({ blockId: "nope" })),
    ])).toEqual(["invalid_input", "invalid_input", "invalid_input", "invalid_input", "invalid_input", "not_found", "not_found"]);
    expect(calls).toEqual([]);
  });

  it("opens the named PDF first when it is not the open one, and rejects non-PDF or escaping paths", async () => {
    const { h, calls } = fake(structured);
    await h["reader.info.v1"]({ path: "other/y.pdf" });
    expect(calls[0]).toEqual(["open", "other/y.pdf", undefined]);
    await expect(h["reader.text.v1"]({ path: "notes.txt" })).rejects.toThrow(/not a PDF/);
    await expect(h["reader.text.v1"]({ path: "../secret.pdf" })).rejects.toThrow(/leaves the active workspace/);
    await expect(h["reader.text.v1"]({ path: "/etc/passwd.pdf" })).rejects.toThrow(/inside the active workspace/);
    await expect(h["reader.text.v1"]({ path: ".ssh/key.pdf" })).rejects.toThrow(/Credential/);
  });

  it("refuses to answer for a different PDF when the requested open is superseded", async () => {
    const f = fake(structured);
    f.session.openPath = async (path) => {
      f.session.state = { ...f.state, path: String(path), status: "loading", generation: 2 };
      await Promise.resolve();
      f.session.state = { ...f.state, path: "replacement.pdf", generation: 3 };
      return f.session.state;
    };
    await expect(f.h["reader.open.v1"]({ path: "requested.pdf", page: 1 })).rejects.toThrow(/open PDF changed/i);
    expect(f.calls).toEqual([]);
  });

  it("does not mix a citation's source and deep link with the replacement PDF's metadata", async () => {
    const f = fake(structured);
    f.session.ensureModel = async () => {
      f.session.state = { ...f.state, path: "replacement.pdf", title: "Replacement", generation: 2 };
      return structured;
    };
    await expect(f.h["reader.cite.v1"]({ path: f.state.path, page: 1 })).rejects.toThrow(/open PDF changed/i);
  });

  it("does not move the currently open PDF to a passage in a replaced PDF", async () => {
    const f = fake(structured);
    f.session.ensureModel = async () => {
      f.session.state = { ...f.state, generation: 2 }; // even reopening the same path makes a new PDF instance
      return structured;
    };
    const [block] = structured.blocks;
    if (!block) throw new Error("Expected a passage in the structured PDF");
    await expect(f.h["reader.goto.v1"]({ blockId: block.id })).rejects.toThrow(/open PDF changed/i);
    expect(f.calls).toEqual([]);
    expect(f.ui.gotoBlock).not.toHaveBeenCalled();
  });

  it("explains a scanned PDF instead of returning empty text", async () => {
    const { h } = fake(null);
    await expect(h["reader.text.v1"]({})).rejects.toThrow(/no selectable text/);
    const info = await h["reader.info.v1"]({});
    expect(info).toMatchObject({ hasText: false, textlessReason: "scanned-or-image-only" });
  });

  it("distinguishes failed Reader text preparation from a scanned PDF in Agent actions", async () => {
    const { h, session, state } = fake(null, { textless: false });
    session.ensureModel = async () => {
      await Promise.resolve();
      session.state = { ...state, textFailed: true, textless: true };
      return null;
    };
    await expect(h["reader.info.v1"]({})).resolves.toMatchObject({ hasText: false, textlessReason: "extraction-failed" });
    await expect(h["reader.search.v1"]({ query: "passage" })).rejects.toThrow(/couldn't prepare the text.*Page view/);
  });

  it("reports password and error states in words an agent can act on", async () => {
    await expect(fake(null, { status: "password" }).h["reader.text.v1"]({})).rejects.toThrow(/password/);
    await expect(fake(null, { status: "error", error: "broken file" }).h["reader.info.v1"]({})).rejects.toThrow(/broken file/);
    await expect(fake(null, { status: "idle", path: "" }).h["reader.info.v1"]({})).rejects.toThrow(/No PDF is open/);
  });

  it("validates input", async () => {
    const { h } = fake(structured);
    await expect(h["reader.search.v1"]({ query: "  " })).rejects.toThrow(/word or phrase/);
    await expect(h["reader.goto.v1"]({})).rejects.toThrow(/page.*blockId/);
    await expect(h["reader.goto.v1"]({ blockId: "nope" })).rejects.toThrow(/not in this PDF/);
  });

  it("refuses a page the PDF does not have, saying how many it has, instead of moving to another page", async () => {
    const { h, calls } = fake(structured);
    const n = structured.pages.length;
    await expect(h["reader.goto.v1"]({ page: n + 1 })).rejects.toThrow(new RegExp(`has ${n} page.*page ${n + 1} is not one of them`));
    await expect(h["reader.goto.v1"]({ page: 0 })).rejects.toThrow(/page 0 is not one of them/);
    await expect(h["reader.cite.v1"]({ page: n + 5 })).rejects.toThrow(/is not one of them/);
    await expect(h["reader.open.v1"]({ path: "other/y.pdf", page: n + 1 })).rejects.toThrow(/is not one of them/);
    expect(calls).toContainEqual(["open", "other/y.pdf", undefined]);
    await expect(h["reader.text.v1"]({ fromPage: n + 1 })).rejects.toThrow(/is not one of them/);
    await expect(h["reader.text.v1"]({ toPage: n + 1 })).rejects.toThrow(/is not one of them/);
    expect(calls.filter((c) => (c as unknown[])[0] === "goto")).toEqual([]);
    const three = { ...structured, pages: [...structured.pages, ...structured.pages, ...structured.pages] };
    await expect(fake(three).h["reader.text.v1"]({ fromPage: 3, toPage: 2 })).rejects.toThrow(/`toPage` \(2\) comes before `fromPage` \(3\)/);
  });

  it("opens the note beside the PDF, and says what is missing when there is none to take notes on", async () => {
    const { h, ui } = fake(structured);
    await expect(h["reader.notes.beside.v1"]()).rejects.toThrow("Open a PDF from your workspace first.");
    ui.takeNotes = vi.fn(() => true);
    expect(await h["reader.notes.beside.v1"]()).toEqual({ opened: true });
    await expect(h["reader.notes.beside.v1"]({}, { actor: { kind: "agent", appId: "dev.mini.agent" } } as never)).rejects.toThrow("Only you can run this");
    expect(ui.takeNotes).toHaveBeenCalledOnce();
  });

  it("the topbar actions drive the view", async () => {
    const { h, ui } = fake(structured);
    await h["reader.open.picker.v1"](); await h["reader.find.open.v1"](); await h["reader.reflow.toggle.v1"]();
    expect(ui.pickFile).toHaveBeenCalled(); expect(ui.focusFind).toHaveBeenCalled(); expect(ui.toggleReflow).toHaveBeenCalled();
  });
});
