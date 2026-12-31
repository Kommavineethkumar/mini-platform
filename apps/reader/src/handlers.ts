// The `handler: "ui"` actions: what the Agent (and Notes, through the agent) can do with a PDF the Reader has open.
// They are answered by the Reader view; when it is not open the shell mounts it hidden to answer (CONTRACT § 4), so an
// agent run does not need the person to open anything first. Every handler reads the same reading model the person sees.
import type { UiHandlerCtx } from "@mini/sdk";
import { buildOutline, chapterAt, citation, readingMinutes, searchModel, textSlice } from "./reading/queries";
import type { DocState } from "./session";
import { requirePdfPath } from "./policy";
import { agentHeld, agentPagesHeld, type TakenBy } from "./accessTaken";

/** The slice of the session the handlers use; the real `ReaderSession` satisfies it, and tests pass a fake. */
export interface SessionLike {
  state: DocState;
  gotoSeq: number;
  openPath(path: unknown, page?: number): Promise<DocState>;
  ensureModel(): ReturnType<import("./session").ReaderSession["ensureModel"]>;
  goto(page: number): void;
  /** True while the person has the workspace folder taken back (accessTaken.ts); absent in fakes that never take it. */
  folderTaken?(): boolean;
  /** The open PDF was replaced by another program since it was read, and a way to read it again; absent in fakes. */
  lookForChange?(): Promise<boolean>;
  reopen?(): Promise<DocState>;
  /** How the folder was taken (the person's word, or a refusal with no word); absent in fakes, where a taken one reads as the word. */
  folderTakenBy?(): TakenBy | null;
  /** Told when the session's state changes, the folder taken back included; absent in fakes that never change while waiting. */
  subscribe?(fn: () => void): () => void;
}
export interface Ui {
  pickFile(): void;
  focusFind(): void;
  toggleReflow(): void;
  /** Notes beside the open PDF (notebook/); false when none is open, or it is not in the workspace. */
  takeNotes?(): boolean;
  selectionText(): string;
  /** Block id to scroll to in the reflow view, or null if not rendered. */
  gotoBlock(id: string): boolean;
  /** The person is about to be taken to `page`: keep the way back to where they are. Absent in fakes that only answer. */
  leaving?(page: number): void;
  view(): "page" | "reflow";
  mode(): string;
  /** A form is being filled in: its PDF stays as it is. */
  filling?(): boolean;
  /** The comments of the review in front, as far as the person sees them. */
  reviewComments?(ask: { from?: unknown; limit?: unknown; open?: unknown }): Promise<unknown>;
}

const intOr = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? Math.floor(v) : fallback);

/** What was asked for is wrong, or is not there: with a code, so that the one who asked can tell it from a PDF that could not be read. */
const wrong = (message: string, code: "invalid_input" | "not_found" = "invalid_input") => Object.assign(new Error(message), { code });

/** A page number the agent named, refused with the page count when the PDF has no such page, so a citation or a jump is
 *  never quietly moved to a different page. */
function pageIn(page: number, total: number): number {
  if (!Number.isInteger(page) || page < 1 || page > total) throw wrong(`This PDF has ${total} page${total === 1 ? "" : "s"}; page ${page} is not one of them. Give a page from 1 to ${total}.`, Number.isInteger(page) ? "not_found" : "invalid_input");
  return page;
}

/** Most of a selection, and of a page beside it, in one answer. What is cut is said. */
export const MOST_OF_ONE = 20_000;
const startOf = (t: string): string => (t.length <= MOST_OF_ONE ? t : t.slice(0, MOST_OF_ONE).replace(/[\ud800-\udbff]$/, ""));

export function makeHandlers(session: SessionLike, ui: Ui) {
  const requireDocument = (generation: number) => {
    const s = session.state;
    if (s.generation !== generation) throw new Error("The open PDF changed while Reader was working. Reopen the intended PDF and try again.");
    return s;
  };
  /** Waits for the PDF that is opening: two actions often come at once, and the second would hear that none is open. */
  function opened(): Promise<void> {
    const { generation } = session.state, waits = () => session.state.status === "loading" && session.state.generation === generation;
    if (!waits() || !session.subscribe) return Promise.resolve();
    return new Promise((resolve) => { const off = session.subscribe?.(() => { if (!waits()) { off?.(); resolve(); } }); });
  }
  /** The document an action is about: the one named by `path` (opened first if need be) or the open one. */
  async function target(path: unknown): Promise<DocState> {
    // Something else than a path would otherwise be answered about whichever PDF happens to be open.
    if (path !== undefined && path !== null && typeof path !== "string") throw wrong("`path` is the PDF's place in the workspace folder, like papers/report.pdf. Leave it out for the PDF that is open.");
    if (typeof path === "string" && path.trim()) {
      const wanted = requirePdfPath(path);
      if (session.state.path !== wanted || session.state.status === "error" || session.state.status === "idle") {
        // The folder taken back: nothing is asked of it, and the agent hears why in plain words, not the host's refusal.
        if (session.folderTaken?.()) throw new Error(agentHeld());
        const opening = session.openPath(wanted, undefined);
        // openPath starts its new generation synchronously before reading bytes.
        const generation = session.state.generation;
        await opening;
        requireDocument(generation);
      }
    }
    await opened();
    // What another program, or the agent itself, made of the file since is what is read, not what was there before.
    if (session.state.status === "ready" && await session.lookForChange?.()) {
      if (ui.filling?.()) throw new Error("This PDF was changed by another program while the person fills it in. Ask them to finish, or to press “Show it as it is now” in the Reader.");
      if (session.state.status === "ready") await session.reopen?.();
      await opened();
    }
    const s = session.state;
    if (s.status === "password") throw new Error("This PDF is password protected. Ask the person to open it in the Reader and enter the password.");
    if (s.status === "error") throw new Error(s.error || "The PDF could not be opened.");
    if (s.status !== "ready") throw new Error("No PDF is open. Pass a workspace-relative `path` to a .pdf file.");
    return s;
  }
  /**
   * Round one hundred and twenty-four: the open PDF's text still needs slices of a big file read in slices (its reading model
   * is not built yet) while the person has the folder taken back. Those slices wait at the gate until the put-back, so an
   * action that needs them is told why at once, in plain words, rather than waiting. A PDF read whole needs nothing more of
   * the folder and is waited for as before.
   */
  const pagesHeld = (): string | null => {
    const by = session.folderTakenBy?.() ?? (session.folderTaken?.() ? "word" : null);
    const s = session.state;
    if (!by || s.status !== "ready" || s.model || s.textless || s.transfer !== "ranged") return null;
    return agentPagesHeld(s.name, by);
  };
  /** `wait`, unless the folder is (or comes to be) taken back while it needs slices not read yet: then the plain words above. */
  function heldOr<T>(wait: Promise<T>): Promise<T> {
    const now = pagesHeld();
    if (now) return Promise.reject(new Error(now));
    const subscribe = session.subscribe;
    if (!subscribe) return wait;
    return new Promise<T>((resolve, reject) => {
      let off = () => {};
      let done = false;
      const end = () => { done = true; off(); };
      off = subscribe.call(session, () => {
        if (done) return;
        const held = pagesHeld();
        if (held) { end(); reject(new Error(held)); }
      });
      wait.then((v) => { if (!done) { end(); resolve(v); } }, (e: unknown) => { if (!done) { end(); reject(e); } });
    });
  }
  async function modelIn(s: DocState) {
    requireDocument(s.generation);
    const model = await heldOr(session.ensureModel());
    requireDocument(s.generation);
    return model;
  }
  async function modelFor(path: unknown) {
    const s = await target(path);
    const model = await modelIn(s);
    if (!model) {
      const current = requireDocument(s.generation);
      if (current.textFailed) throw new Error("Reader couldn't prepare the text for this PDF. The person can still open Page view to read it.");
      throw new Error(`${current.name} has no selectable text; it looks like a scanned image, and the Reader does not run OCR. Ask the person to view it, or use a text-based copy.`);
    }
    return { s, model };
  }
  /** Read at answer time, not before waiting for the text: the title is only known once the first headings are (a stale copy
   *  would hand the agent the file name). `pageCount`, not `pages`: `reader.text.v1` returns its own `pages` array of page texts. */
  const meta = (early: DocState) => { const s = requireDocument(early.generation); return { path: s.path || null, title: s.title, name: s.name, pageCount: s.pages }; };

  return {
    async "reader.open.v1"(input: { path?: string; page?: number }) {
      // Resume first. An unvalidated page must not replace the saved place during open.
      const s = await target(input?.path);
      requireDocument(s.generation);
      if (input?.page !== undefined) session.goto(pageIn(input.page, s.pages));
      const model = await modelIn(s);
      return { ...meta(s), page: session.state.page, author: s.author || null, hasText: !!model, textChars: model?.textLength ?? 0, minutes: model ? readingMinutes(model.textLength) : null, outlineEntries: session.state.outline.length };
    },

    async "reader.info.v1"(input: { path?: string }) {
      const s = await target(input?.path);
      const model = await modelIn(s);
      const current = requireDocument(s.generation);
      const textlessReason = model ? null : current.textFailed ? "extraction-failed" : current.textless ? "scanned-or-image-only" : "still-reading";
      return { ...meta(s), author: s.author || null, page: s.page, view: ui.view(), mode: ui.mode(), hasText: !!model, textChars: model?.textLength ?? 0, minutes: model ? readingMinutes(model.textLength) : null, chapter: chapterAt(session.state.outline, s.page)?.title ?? null, textlessReason };
    },

    async "reader.outline.v1"(input: { path?: string }) {
      const s = await target(input?.path);
      await modelIn(s);
      const outline = session.state.outline.length ? session.state.outline : buildOutline(session.state.model);
      return { ...meta(s), source: outline[0]?.source ?? "none", entries: outline };
    },

    async "reader.text.v1"(input: { path?: string; fromPage?: number; toPage?: number; maxChars?: number }) {
      const { s, model } = await modelFor(input?.path);
      const from = input?.fromPage === undefined ? 1 : pageIn(input.fromPage, model.pages.length);
      const to = input?.toPage === undefined ? model.pages.length : pageIn(input.toPage, model.pages.length);
      if (to < from) throw wrong(`\`toPage\` (${to}) comes before \`fromPage\` (${from}). Give a range that runs forward.`);
      const slice = textSlice(model, from, to, intOr(input?.maxChars, 20_000));
      return { ...meta(s), ...slice };
    },

    async "reader.search.v1"(input: { path?: string; query: string; limit?: number }) {
      if (typeof input?.query !== "string" || !input.query.trim()) throw wrong("Give a word or phrase to search for.");
      const { s, model } = await modelFor(input.path);
      return { ...meta(s), query: input.query.trim(), ...searchModel(model, input.query, Math.min(200, Math.max(1, intOr(input.limit, 50)))) };
    },

    async "reader.selection.v1"(input: { path?: string }) {
      const { s, model } = await modelFor(input?.path);
      // Read the page alongside the live selection, not from before waiting for text extraction.
      const current = requireDocument(s.generation);
      const page = model.pages[current.page - 1];
      const selected = ui.selectionText().trim(), text = page?.text ?? "", given = startOf(selected), onPage = startOf(text);
      const left = [given === selected ? "" : `The first ${given.length} of the selection's ${selected.length} characters.`, onPage === text ? "" : `The first ${onPage.length} of the page's ${text.length} characters: reader.text.v1 gives the rest, with fromPage and toPage ${current.page} and a larger maxChars.`];
      return { ...meta(current), page: current.page, label: page?.label ?? String(current.page), chapter: chapterAt(current.outline, current.page)?.title ?? null, view: ui.view(), selection: given || null, pageText: onPage, truncated: left.some(Boolean), ...(left.some(Boolean) ? { left: left.filter(Boolean).join(" ") } : {}) };
    },

    async "reader.cite.v1"(input: { path?: string; page: number; quote?: string }) {
      const { s, model } = await modelFor(input?.path);
      if (typeof input?.page !== "number") throw wrong("`page` is required.");
      const page = pageIn(input.page, model.pages.length);
      return { ...meta(s), ...citation(s.title, model, page, input.quote), open: s.path ? { app: "dev.mini.reader", view: "main", params: { path: s.path, page } } : null };
    },

    async "reader.review.comments.v1"(input: { from?: number; limit?: number; open?: boolean }) {
      if (!ui.reviewComments) throw new Error("Reader cannot show reviews here.");
      return ui.reviewComments({ from: input?.from, limit: input?.limit, open: input?.open });
    },

    async "reader.goto.v1"(input: { path?: string; page?: number; blockId?: string }) {
      const s = await target(input?.path);
      let page = input?.page === undefined ? 0 : pageIn(input.page, s.pages);
      if (typeof input?.blockId === "string" && input.blockId) {
        const model = await modelIn(s);
        const block = model?.blocks.find((b) => b.id === input.blockId);
        if (!block) throw wrong("That passage id is not in this PDF. Use an id from reader.search.v1.", "not_found");
        page = block.page;
      }
      if (!page) throw wrong("Give a `page` or a `blockId`.");
      requireDocument(s.generation);
      ui.leaving?.(page);
      session.goto(page);
      if (input?.blockId) ui.gotoBlock(input.blockId);
      return { ...meta(s), page: session.state.page };
    },

    async "reader.open.picker.v1"() { ui.pickFile(); return { opened: true }; },
    async "reader.find.open.v1"() { ui.focusFind(); return { focused: true }; },
    async "reader.notes.beside.v1"(_input?: unknown, ctx?: UiHandlerCtx) {
      // It opens another app beside the person, and may make a note: only their own press does.
      if (ctx && (ctx.actor?.kind !== "user" || ctx.task)) throw new Error("Only you can run this from the command bar.");
      if (!ui.takeNotes?.()) throw new Error("Open a PDF from your workspace first.");
      return { opened: true };
    },
    async "reader.reflow.toggle.v1"() { ui.toggleReflow(); return { view: ui.view() }; },
  };
}
export type ReaderHandlers = ReturnType<typeof makeHandlers>;
