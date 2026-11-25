// One open document: bytes -> pdf.js -> reading model, plus the position the person is at. A plain observable class, so the
// view subscribes to it and the agent's action handlers (handlers.ts) read the same state without going through the UI tree.
import { mini } from "@mini/sdk";
import { api, explain } from "./api";
import { openPdf, PdfPasswordError, type PdfDocument } from "./pdf";
import { openWorkspaceBytes, type RangeSource } from "./ranged";
import { extractModel, loadInfo, loadOutline } from "./reading/extract";
import type { ReadingModel } from "./reading/model";
import { buildOutline, guessTitle, usableTitle, type OutlineItem, type PdfOutlineNode } from "./reading/queries";
import { basename, hostPath, requirePdfPath } from "./policy";

export type Status = "idle" | "loading" | "password" | "ready" | "error";
export interface DocState {
  status: Status;
  /** Workspace-relative path, or "" for a file picked from the computer. */
  path: string;
  name: string;
  title: string;
  author: string;
  pages: number;
  page: number;
  /** Reading model: null while it is being built, or when there is no selectable text (`textless`). */
  model: ReadingModel | null;
  /** While a long book is still being read: the pages near the reader, for the reading view only (`model.partial`). */
  preview: ReadingModel | null;
  /** How the bytes arrive: the whole file at once, or in `host.fs` slices as pdf.js asks (big workspace files). */
  transfer: "whole" | "ranged";
  extracted: number;
  textless: boolean;
  outline: OutlineItem[];
  error: string;
  passwordRetry: boolean;
  /** Bumps on every new document so views can drop stale work. */
  generation: number;
}

/** Most progress updates the view gets while one book is read (a notification re-renders the whole view, page list included). */
const PROGRESS_STEPS = 50;

/** The longest a new document waits for an old one to close (or an old load to end) before going ahead and saying so. */
const CLOSE_WAIT_MS = 4000;
const EMPTY: DocState = { status: "idle", path: "", name: "", title: "", author: "", pages: 0, page: 1, model: null, preview: null, transfer: "whole", extracted: 0, textless: false, outline: [], error: "", passwordRetry: false, generation: 0 };

export class ReaderSession {
  state: DocState = EMPTY;
  doc: PdfDocument | null = null;
  private bytes: Uint8Array | null = null;
  /** Every document being destroyed, and the load before the current one: pdf.js refuses a new document while a worker is being destroyed. */
  private closing: Promise<void> = Promise.resolve();
  private lastLoad: Promise<void> = Promise.resolve();
  private source: RangeSource | null = null;
  private listeners = new Set<() => void>();
  private modelWaiters: ((m: ReadingModel | null) => void)[] = [];
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private pdfOutline: PdfOutlineNode[] = [];

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  private set(patch: Partial<DocState>) { this.state = { ...this.state, ...patch }; for (const fn of this.listeners) fn(); }

  /** Open a workspace PDF. Re-opening the same path is a no-op apart from moving to `page`. */
  async openPath(input: unknown, page?: number): Promise<DocState> {
    const path = requirePdfPath(input);
    if (this.state.path === path && (this.state.status === "ready" || this.state.status === "loading")) { if (page) this.goto(page); return this.state; }
    this.begin(path, basename(path));
    const generation = this.state.generation;
    try {
      const size = (await mini.fs.stat(hostPath(path))).size;
      const opened = await openWorkspaceBytes(hostPath(path), size);
      if (this.state.generation !== generation) return this.state; // another document was opened while this one was being read
      if (opened.kind === "whole") this.bytes = opened.bytes; else { this.source = opened.source; this.set({ transfer: "ranged" }); }
    } catch (e) { return this.fail(e); }
    return this.load(page);
  }

  /** Open a PDF the person picked from their computer (no size limit but memory). It has no path, so no saved position. */
  async openFile(file: File): Promise<DocState> {
    this.begin("", file.name);
    try { this.bytes = new Uint8Array(await file.arrayBuffer()); } catch (e) { return this.fail(e); }
    return this.load();
  }

  /**
   * Open bytes that came from somewhere other than this device's files: a review revision from the Portal (Prompt 32). It
   * has no workspace path, so no saved position, and `name` is the shared file's base name.
   */
  async openBytes(bytes: Uint8Array, name: string, page?: number): Promise<DocState> {
    this.begin("", name);
    this.bytes = bytes;
    return this.load(page);
  }

  /** The open document's bytes when it was read whole (what sharing for review sends); null for a big file read in slices. */
  wholeBytes(): Uint8Array | null { return this.bytes; }

  async submitPassword(password: string): Promise<DocState> {
    if (!this.bytes && !this.source) return this.state;
    this.set({ status: "loading", error: "" });
    return this.load(this.state.page, password);
  }

  private begin(path: string, name: string) {
    this.release(this.doc);
    this.doc = null; this.bytes = null; this.source = null; this.pdfOutline = [];
    this.flushModelWaiters(null);
    this.set({ ...EMPTY, status: "loading", path, name, title: name.replace(/\.pdf$/i, ""), generation: this.state.generation + 1 });
  }

  private fail(e: unknown): DocState {
    this.set({ status: "error", error: explain(e) });
    this.flushModelWaiters(null);
    return this.state;
  }

  /** The one place a document is destroyed: the next open waits for it (`load`), however it ended. */
  private release(doc: PdfDocument | null | undefined) {
    if (!doc) return;
    const done = Promise.resolve().then(() => doc.destroy()).catch(() => undefined);
    this.closing = Promise.all([this.closing, done]).then(() => undefined);
  }

  /** Waits for `p`, but never longer than CLOSE_WAIT_MS: a destroy or a read that hangs must not freeze Reader. */
  private async within(p: Promise<unknown>, what: string) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<true>((r) => { timer = setTimeout(() => r(true), CLOSE_WAIT_MS); });
    const timedOut = await Promise.race([p.then(() => false), late]);
    clearTimeout(timer);
    if (timedOut) console.warn(`Reader: the previous document did not ${what} within ${CLOSE_WAIT_MS / 1000} s; opening the next one anyway.`);
    return timedOut;
  }

  /** Loads run one after another, each after the documents before it have closed. */
  private load(page?: number, password?: string): Promise<DocState> {
    const before = this.lastLoad;
    const run = (async () => {
      await this.within(before, "finish loading");
      // A destroy that never answers is given up on once: later opens must not wait for it again.
      if (await this.within(this.closing, "close")) this.closing = Promise.resolve();
      return this.loadNow(page, password);
    })();
    this.lastLoad = run.then(() => undefined, () => undefined);
    return run;
  }

  private async loadNow(page?: number, password?: string): Promise<DocState> {
    const generation = this.state.generation;
    const stale = () => this.state.generation !== generation;
    if (stale()) return this.state;
    let doc: PdfDocument;
    try { doc = await openPdf(this.source ?? this.bytes!, password, (e) => { if (!stale()) { this.release(this.doc); this.doc = null; this.fail(e); } }); }
    catch (e) {
      if (stale()) return this.state;
      if (e instanceof PdfPasswordError) { this.set({ status: "password", passwordRetry: e.retry }); return this.state; }
      return this.fail(new Error("This file could not be opened as a PDF. It may be damaged or not a PDF."));
    }
    if (stale()) { this.release(doc); return this.state; }
    this.doc = doc;
    const info = await loadInfo(doc);
    if (stale()) return this.state;
    // Resume where the person stopped, unless the caller asked for a page.
    let start = page && page >= 1 ? page : 1;
    if (!page && this.state.path) {
      try { const rec = (await api.library(30)).documents.find((d) => d.path === this.state.path); if (rec && rec.pages === doc.numPages) start = rec.page; } catch { /* no library: start at 1 */ }
    }
    this.set({ status: "ready", pages: doc.numPages, page: Math.min(Math.max(1, start), doc.numPages), title: usableTitle(info.title) || this.state.title, author: info.author, passwordRetry: false });
    if (this.state.path) this.scheduleSave(0);
    void this.extract(doc, generation, this.state.page);
    return this.state;
  }

  /** Text, outline and structure: built in the background so the first page is on screen at once. */
  private async extract(doc: PdfDocument, generation: number, startPage: number) {
    const stale = () => this.state.generation !== generation;
    // Tell the view about the first page, every `step` pages after it and the last one; the final `set` below always carries the exact count.
    const step = Math.max(1, Math.ceil(doc.numPages / PROGRESS_STEPS));
    let shown = 0;
    const onProgress = (done: number, total: number) => {
      if (stale() || (done !== 1 && done !== total && done - shown < step)) return;
      shown = done;
      this.set({ extracted: done });
    };
    try {
      this.pdfOutline = await loadOutline(doc);
      const model = await extractModel(doc, { isCancelled: stale, startPage, onPreview: (preview) => { if (!stale()) this.set({ preview }); }, onProgress });
      if (stale() || !model) return;
      const textless = model.textLength < 20;
      // Metadata gave no usable title (it is still the file name): use the first heading.
      const title = this.state.title === this.state.name.replace(/\.pdf$/i, "") ? guessTitle(model, this.state.title) : this.state.title;
      this.set({ model: textless ? null : model, preview: null, textless, extracted: doc.numPages, outline: buildOutline(textless ? null : model, this.pdfOutline), title });
      this.flushModelWaiters(textless ? null : model);
    } catch (e) {
      if (!stale()) { this.set({ textless: true, extracted: doc.numPages }); this.flushModelWaiters(null); }
      console.warn("reader: text extraction failed", e);
    }
  }

  /** Resolves with the reading model once it exists; null when the PDF has no text or the document changed. */
  ensureModel(): Promise<ReadingModel | null> {
    if (this.state.model) return Promise.resolve(this.state.model);
    if (this.state.status !== "ready" || this.state.textless) return Promise.resolve(null);
    return new Promise((resolve) => this.modelWaiters.push(resolve));
  }
  private flushModelWaiters(m: ReadingModel | null) { const w = this.modelWaiters; this.modelWaiters = []; for (const fn of w) fn(m); }

  goto(page: number) {
    const p = Math.min(Math.max(1, Math.floor(page) || 1), Math.max(1, this.state.pages));
    if (p === this.state.page) { this.bumpGoto(); return; }
    this.set({ page: p });
    this.bumpGoto();
    if (this.state.path) this.scheduleSave();
  }
  /** Where the view is scrolled to now (does not ask the view to scroll). */
  observe(page: number) {
    if (page === this.state.page || page < 1 || page > this.state.pages) return;
    this.set({ page });
    if (this.state.path) this.scheduleSave();
  }
  /** The view listens to this to scroll: `goto` counts, `observe` does not. */
  gotoSeq = 0;
  private bumpGoto() { this.gotoSeq++; for (const fn of this.listeners) fn(); }

  private scheduleSave(wait = 1200) {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      const s = this.state;
      if (s.status === "ready" && s.path) void api.saveProgress(s.path, s.page, s.pages, s.title).catch(() => {});
    }, wait);
  }

  close() { clearTimeout(this.saveTimer); this.begin("", ""); this.set({ ...EMPTY, generation: this.state.generation }); }
}
