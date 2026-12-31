// One open document: bytes -> pdf.js -> reading model, plus the position the person is at. A plain observable class, so the
// view subscribes to it and the agent's action handlers (handlers.ts) read the same state without going through the UI tree.
import { mini } from "@mini/sdk";
import type { Context } from "@mini/types";
import { activeContext, api, explain, sameWorkspace } from "./api";
import { cleanRotation, type Rotation } from "./core";
import { FilePlaces, fingerprint, pathId, type PlaceKv } from "./filePlace";
import { openPdf, pageItemsOf, PdfPasswordError, type PageItems, type PdfDocument } from "./pdf";
import { CopySourceError, heldOpenLine, refusedAccess, type TakenBy } from "./accessTaken";
import { FolderGate } from "./folderGate";
import { hostRead, openWorkspaceBytes, SLICE_BYTES, type RangeSource } from "./ranged";
import { extractModel, loadInfo, loadOutline } from "./reading/extract";
import type { ReadingModel } from "./reading/model";
import { buildOutline, guessTitle, usableTitle, type OutlineItem } from "./reading/queries";
import { keptRecord } from "./shelf/keep";
import { notOpened } from "./notOpened";
import { basename, hostPath, requirePdfPath } from "./policy";
import { asideOf, docOf, FIRST_PAGES } from "./home/another";
import { readPrint } from "./home/home";
import { docProperties, type DocProperties } from "./view/docinfo";
import { findInItems, type FindOptions } from "./view/find";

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
  /** Page rotation in degrees, remembered per document. */
  rotation: Rotation;
  /** Reading model: null while it is being built, or when there is no selectable text (`textless`). */
  model: ReadingModel | null;
  /** While a long book is still being read: the pages near the reader, for the reading view only (`model.partial`). */
  preview: ReadingModel | null;
  /** How the bytes arrive: the whole file at once, or in `host.fs` slices as pdf.js asks (big workspace files). */
  transfer: "whole" | "ranged";
  extracted: number;
  textless: boolean;
  /** Extraction stopped; the reader may still have a partial, display-only preview. */
  textFailed?: boolean;
  outline: OutlineItem[];
  /** An unfinished or failed read of the current PDF’s bookmarks, independent of its text. */
  outlineRead?: "pending" | "unavailable";
  error: string;
  passwordRetry: boolean;
  /** The document that comes with the Reader (sample/): no file of the person's, so no path. */
  sample?: boolean;
  /** Bumps on every new document so views can drop stale work. */
  generation: number;
}

/** Most progress updates the view gets while one book is read (a notification re-renders the whole view, page list included). */
const PROGRESS_STEPS = 50;

/** One find match in the document: its page, its place among that page's matches, and a line to list it by. */
export interface PageHit { page: number; ordinal: number; snippet: string }
/** Most hits `findInPages` returns; beyond it the answer only says it was cut short. */
export const MAX_PAGE_HITS = 500;

/** How `bytes()` reports how far it got, and how it is stopped. */
export interface ReadAllOptions { onProgress?: (done: number, total: number) => void; signal?: AbortSignal }

/** A scanned page's part of a find: how many matches it has, and those of them that could still be returned. */
interface PageScan { count: number; hits: PageHit[] }
const NO_MATCHES: PageScan = { count: 0, hits: [] };
/** What earlier calls with the same question already know, so a page is scanned once per document, query and options. */
interface FindMemo { generation: number; query: string; matchCase: boolean; wholeWord: boolean; pages: Map<number, PageScan> }

const whyNot = (name: string, input: Uint8Array | RangeSource | null): string => {
  const bytes = input instanceof Uint8Array ? input : input?.initial ?? new Uint8Array();
  return notOpened(name, input?.length ?? 0, bytes);
};
/** The longest a new document waits for an old one to close (or an old load to end) before going ahead and saying so. */
const CLOSE_WAIT_MS = 4000;
const EMPTY: DocState = { sample: false, status: "idle", path: "", name: "", title: "", author: "", pages: 0, page: 1, rotation: 0, model: null, preview: null, transfer: "whole", extracted: 0, textless: false, textFailed: false, outline: [], error: "", passwordRetry: false, generation: 0 };

const openPage = (page: number | undefined): number | undefined =>
  typeof page === "number" && Number.isFinite(page) && page >= 1 ? Math.floor(page) : undefined;

type FileStamp = { size: number; mtime: number };
type PendingPosition = { page: number; pages: number; rotation?: Rotation; stamp: FileStamp };
const positionKey = (path: string, context?: Context) =>
  JSON.stringify([context?.workspace, context?.project, context?.account, context?.org, path]);

/** A workspace PDF the person opened while the folder was taken back: not read, and named in the banner (accessTaken.ts). */
export interface HeldOpen { path: string; name: string }

export class ReaderSession {
  state: DocState = EMPTY;
  /**
   * What it can touch (accessTaken.ts, round one hundred and fifteen): the gate every slice of a big workspace PDF passes. While
   * the person has the folder taken back, slices wait and nothing is asked of the host; the pages already read stay.
   */
  readonly folder = new FolderGate<Context | undefined>({ context: activeContext, same: sameWorkspace });
  /** The workspace PDF opened while the folder was taken: nothing was read for it. Cleared once the folder is back. */
  heldOpen: HeldOpen | null = null;
  doc: PdfDocument | null = null;
  /** What opened a protected PDF, held in memory while it is open so a filled copy can be locked the same way (fill/save.ts). */
  password = "";
  private whole: Uint8Array | null = null;
  /** Every document being destroyed, and the load before the current one: pdf.js refuses a new document while a worker is being destroyed. */
  private closing: Promise<void> = Promise.resolve();
  private lastLoad: Promise<void> = Promise.resolve();
  private requestedPage: number | undefined;
  /** Where a workspace PDF is now that is not at the path asked for any more (home/useHome.ts); undefined when that is not known. */
  renamedTo?: (path: string) => Promise<string | undefined>;
  /** The path the open PDF was asked for by, when it was found at another one (`renamedTo`). "" otherwise. */
  askedFor = "";
  /** Why the open PDF opened at its page: one was asked for, the library had one, or it was never read before. */
  startedAt: "asked" | "saved" | "first" = "first";
  /** The PDF has another number of pages than when it was left past its first page: it opens at its start, and where the person was is offered. */
  leftAt: { page: number; pages: number } | null = null;
  private failedWorkspaceRead?: { generation: number; correctable: boolean; missing: boolean };
  private source: RangeSource | null = null;
  private listeners = new Set<() => void>();
  private modelWaiters: ((m: ReadingModel | null) => void)[] = [];
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  /** The open document's position has changed since it was last handed to the library. */
  private unsaved = false;
  /**
   * Where the open document's position is kept: the workspace it was opened in (`context` is absent when the SDK named none, and the
   * call then runs in the active one). Null when it has no position to keep: it is not a workspace file, or the workspace changed
   * while it was being read.
   */
  private saveTo: { context?: Context } | null = null;
  /** The file at the open PDF's path is not the one that was read any more (`lookForChange`). */
  changedOutside = false;
  private found: { size: number; mtime: number } | null = null;
  /** The newer file the person did not want to see (`stayAsRead`). */
  private passed: { size: number; mtime: number } | null = null;
  /** The version of this PDF that was open before the person asked for the one there is now (`reopen`): what was begun on it goes on. */
  replaced: { print: string; size: number } | null = null;
  /** The same for a PDF opened from the computer (filePlace.ts); null for every other document. */
  private filePlace: FilePlaces | null = null;
  /** A fingerprint of the bytes of a PDF opened from the computer. */
  private bytesId: Promise<string> | null = null;
  /** Saves leave one after another in the order they were taken, so one still on its way cannot land after a later one. */
  private saving: Promise<void> = Promise.resolve();
  private pendingPositions = new Map<string, PendingPosition>();
  /** True once this document's saved rotation was read, or the person set one: only then does a save carry `rotation`. */
  private rotationKnown = false;
  /** The open document's text items per page, recorded as extraction reads them (in reading order, not 1..n). */
  private pageItems = new Map<number, PageItems>();
  private findMemo: FindMemo | null = null;
  /** The open workspace file's size and modified time when it was read (`fileStamp`). */
  private stamp: FileStamp | null = null;
  private contextVisit = 0;

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  private set(patch: Partial<DocState>) { this.state = { ...this.state, ...patch }; this.notify(); }
  private notify() { for (const fn of this.listeners) fn(); }

  constructor() {
    this.folder.subscribe(() => {
      if (!this.folder.closed) { this.heldOpen = null; this.notify(); return; }
      // Taken while a workspace PDF was still opening: it is put away unread and named, rather than waiting on a spinner.
      if (this.state.status === "loading" && this.state.path) this.holdOpen(this.state.path);
      else this.notify();
    });
  }

  /** True while the person has the workspace folder taken back here (handlers.ts says so to an agent). */
  folderTaken(): boolean { return this.folder.closed; }

  contextChanged() {
    this.contextVisit++;
    this.folder.contextChanged();
  }

  /** How it was taken (the person's word, or a refusal with no word), or null while the Reader may read the folder. */
  folderTakenBy(): TakenBy | null { return this.folder.taken?.by ?? null; }

  /**
   * A look the person caused (the view shown again) while the folder is taken: asks the host once about the PDF open from the
   * folder, or the one opened while it was taken. Allowed, the slices that waited are read. Nothing else asks.
   */
  lookAgain(): Promise<unknown> {
    const path = this.state.path || this.heldOpen?.path;
    if (!this.folder.closed || !path) return Promise.resolve("none");
    return this.folder.lookAgain(() => mini.fs.stat(hostPath(path)));
  }

  /** Nothing is read for `path`; what was opening is put away and the banner names it. */
  private holdOpen(path: string) {
    this.begin("", "");
    this.heldOpen = { path, name: basename(path) };
    this.set({ ...EMPTY, generation: this.state.generation });
  }

  /** Open a workspace PDF. Re-opening the same path is a no-op apart from moving to `page`. */
  async openPath(input: unknown, page?: number): Promise<DocState> {
    const path = requirePdfPath(input);
    const context = activeContext();
    const target = openPage(page);
    if ((this.state.path === path || this.askedFor === path) && this.saveTo && sameWorkspace(this.saveTo.context, context)
        && (this.state.status === "ready" || this.state.status === "loading")) {
      if (target !== undefined) {
        if (this.state.status === "loading") this.requestedPage = target;
        else this.goto(target);
      }
      // Asked for again because it was made anew, perhaps: the person is told, and what they see stays until they say so.
      this.passed = null;
      void this.lookForChange();
      return this.state;
    }
    return this.openNow(path, target, context);
  }

  private async openNow(path: string, target: number | undefined, context: Context | undefined): Promise<DocState> {
    // While the person has the folder taken back, nothing is asked of it: what is on screen stays, and the banner says why.
    if (this.folder.closed) { this.heldOpen = { path, name: basename(path) }; this.notify(); return this.state; }
    // This document's position is read from and saved to the workspace that opened it.
    this.begin(path, basename(path), target);
    this.saveTo = context ? { context } : {};
    const generation = this.state.generation;
    const seq = this.folder.seq;
    try {
      await this.readWorkspace(path, generation, context);
    } catch (first) {
      if (this.state.generation !== generation) return this.state;
      let e: unknown = first;
      // Not there any more: it may have been renamed or moved, and still be known by its new path.
      const to = (e as { code?: unknown } | null)?.code === "not_found" ? await this.renamedTo?.(path).catch(() => undefined) : undefined;
      if (this.state.generation !== generation) return this.state;
      if (to && to !== path) {
        this.askedFor = path;
        this.set({ path: to, name: basename(to), title: basename(to).replace(/\.pdf$/i, "") });
        try { await this.readWorkspace(to, generation, context); return this.state.generation === generation ? this.load() : this.state; }
        catch (again) {
          e = again;
          if (this.state.generation !== generation) return this.state;
          // The PDF asked for is the one that could not be opened.
          this.askedFor = "";
          this.set({ path, name: basename(path), title: basename(path).replace(/\.pdf$/i, "") });
        }
      }
      // Refused for want of a grant (taken back with no word, or never allowed): said calmly in the banner, not as an error.
      if (refusedAccess(e)) {
        this.folder.refused(seq);
        if (this.folder.closed) { this.holdOpen(path); return this.state; }
      }
      const code = (e as { code?: unknown } | null)?.code;
      this.failedWorkspaceRead = { generation, correctable: code === "not_found" || code === "timeout", missing: code === "not_found" };
      return this.fail(e);
    }
    if (this.state.generation !== generation) return this.state;
    return this.load();
  }

  /** Asks the host once whether another program has replaced the open workspace PDF. A file that was only touched, or cannot be read just now, has not changed. */
  async lookForChange(): Promise<boolean> {
    const { generation, path } = this.state, { stamp } = this, same = () => this.state.generation === generation;
    if (this.changedOutside || !stamp || !path || this.folder.closed || !this.fileStamp()) return this.changedOutside;
    try {
      const at = hostPath(path), now = await mini.fs.stat(at);
      if (!same() || now.kind !== "file" || now.exists === false || !(now.size > 0)) return false;
      const mtime = Number.isFinite(now.mtime) ? Math.floor(now.mtime) : 0;
      if (this.passed?.size === now.size && this.passed.mtime === mtime) return false;
      if (now.size === stamp.size) {
        if (!mtime || !stamp.mtime || mtime === stamp.mtime) return false;
        const read = hostRead(at), [was, is] = await Promise.all([this.fingerprint(), readPrint(now.size, (a, b) => read(a, b - a).then((got) => (got.length === b - a ? got : got.subarray(a, b))))]);
        if (!same() || !was || was === is) return false;
      }
      if (!same()) return false;
      this.changedOutside = true; this.found = { size: now.size, mtime };
      this.notify();
      return true;
    } catch { return false; }
  }
  /** The person goes on with what they have open. They are told again when the file changes once more, or when they ask for it anew. */
  stayAsRead(): void { this.passed = this.found; this.changedOutside = false; this.notify(); }
  /** The open workspace PDF again, as its file is now, at the page the person is on. */
  async reopen(): Promise<DocState> {
    const { path, page } = this.state, was = { print: this.doc?.fingerprints[0] ?? "", size: this.size() ?? 0 };
    if (!this.inThisWorkspace()) return this.state;
    const opening = this.openNow(path, page, activeContext());
    this.replaced = was; // after the new opening has let go of the old one
    return opening;
  }

  /** The bytes of the workspace PDF at `path`, for the open named by `generation`; nothing is kept once another PDF was opened. */
  private async readWorkspace(path: string, generation: number, context: Context | undefined): Promise<void> {
    if (asideOf(path)) throw Object.assign(new Error("Another PDF has its place now."), { code: "not_found" });
    const st = await mini.fs.stat(hostPath(path));
    if (this.state.generation !== generation) return;
    const size = st.size;
    this.stamp = { size, mtime: Number.isFinite(st.mtime) ? Math.max(0, Math.floor(st.mtime)) : 0 };
    // Every slice passes the folder's gate; one that waited for a PDF no longer open reads nothing.
    const read = this.folder.hold(hostRead(hostPath(path)), () => this.state.generation === generation);
    const opened = await openWorkspaceBytes(hostPath(path), size, read);
    if (this.state.generation !== generation) return; // another document was opened while this one was being read
    // The host resolves the path when it is read: after a change of workspace these bytes may be either one's, so no position is kept.
    if (!sameWorkspace(context, activeContext())) this.saveTo = null;
    if (opened.kind === "whole") this.whole = opened.bytes; else { this.source = opened.source; this.set({ transfer: "ranged" }); }
  }

  canRetryWorkspaceRead(generation: number): boolean {
    return this.state.status === "error" && this.state.generation === generation && this.failedWorkspaceRead?.generation === generation &&
      !!this.saveTo && sameWorkspace(this.saveTo.context, activeContext());
  }

  /** The PDF asked for is not in the folder any more, so there is nothing to come back to (useOpenPdfs.ts). */
  fileMissing(): boolean {
    return this.canRetryWorkspaceRead(this.state.generation) && this.failedWorkspaceRead?.missing === true;
  }

  /** The document is a file of the workspace the person is in now: not one from the computer, a review, or another workspace's. */
  inThisWorkspace(): boolean {
    return !!this.state.path && !!this.saveTo && sameWorkspace(this.saveTo.context, activeContext());
  }

  /** Offer to correct the typed path after a missing file or timeout, not a refusal or parser/password failure. */
  canCorrectWorkspacePath(generation: number): boolean {
    return this.canRetryWorkspaceRead(generation) && this.failedWorkspaceRead?.correctable === true;
  }

  /** Retry only the current workspace read, retaining the page requested for it. */
  retryWorkspaceRead(generation: number) {
    if (this.canRetryWorkspaceRead(generation)) return this.openPath(this.state.path, this.requestedPage);
  }

  /** Open a PDF the person picked from their computer (no size limit but memory). It has no path: its place is kept by its bytes. */
  async openFile(file: File): Promise<DocState> {
    this.begin("", file.name);
    const generation = this.state.generation, workspace = activeContext()?.workspace;
    try {
      const bytes = await file.arrayBuffer();
      if (this.state.generation !== generation) return this.state;
      this.whole = new Uint8Array(bytes);
      // Taken before pdf.js has the bytes: it may move them to its worker.
      this.bytesId = fingerprint(this.whole);
      if (workspace) this.filePlace = new FilePlaces((mini as { kv?: PlaceKv }).kv ?? null, workspace, this.bytesId);
    } catch (e) { return this.state.generation === generation ? this.fail(e) : this.state; }
    return this.load();
  }

  /**
   * Open bytes that came from somewhere other than this device's files: a review revision from the Portal (Prompt 32). It
   * has no workspace path, so no saved position, and `name` is the shared file's base name.
   */
  async openBytes(bytes: Uint8Array, name: string, page?: number): Promise<DocState> {
    this.begin("", name, openPage(page));
    this.whole = bytes;
    return this.load();
  }

  /** Open the document that comes with the Reader, as any PDF with no path of its own. */
  async openSample(bytes: Uint8Array, name: string): Promise<DocState> {
    this.begin("", name);
    this.set({ sample: true });
    this.whole = bytes;
    return this.load();
  }

  /**
   * The open workspace file as it was when it was read (its size and modified time, 0 when the host gives none), for a pinned
   * PDF's place (place.ts) to tell a changed document. Null for a file from the computer or a review, which are not places,
   * and when the workspace changed while it was being read.
   */
  fileStamp(): FileStamp | null {
    return this.state.status === "ready" && this.inThisWorkspace() ? this.stamp : null;
  }

  /** For a PDF from the computer: the page it opens at when it is opened again, or 0 when that is the first. No list can show it, as it has no path. */
  comesBackAt(): number {
    return this.filePlace && this.state.status === "ready" && this.state.page > 1 ? this.state.page : 0;
  }

  /** What the open PDF is known by in this device's storage, without its name: its place in this workspace, or for one from the
   *  computer its bytes. "" for a review, another workspace's PDF, or where the browser cannot say. */
  fileId(): Promise<string> {
    if (this.bytesId) return this.bytesId;
    return this.inThisWorkspace() ? pathId(this.state.path) : Promise.resolve("");
  }

  /** The open workspace file's fingerprint (home/home.ts), or null when it has none to give: its two ends are read, never a big file whole. */
  async fingerprint(): Promise<string | null> {
    const { generation } = this.state, whole = this.whole, source = this.source;
    if (this.state.status !== "ready" || !this.inThisWorkspace()) return null;
    const size = whole?.length ?? source?.length ?? 0;
    if (!size) return null;
    try {
      const print = await readPrint(size, whole ? async (a, b) => whole.subarray(a, b) : (a, b) => source?.read(a, b) ?? Promise.reject(new Error("closed")));
      return this.state.generation === generation ? print : null;
    } catch { return null; }
  }

  /** Which document the open PDF is (home/another.ts), or null when that cannot be said. One with a password is known by its id and pages alone. */
  async document(): Promise<string | null> {
    const { doc } = this, { generation } = this.state, id = doc?.fingerprints[0];
    if (!doc || !id || this.state.status !== "ready") return null;
    let text = "";
    if (!this.locked) for (let n = 1; n <= Math.min(FIRST_PAGES, doc.numPages); n++) {
      const items = this.pageItems.get(n) ?? pageItemsOf(await (await doc.getPage(n)).getTextContent());
      if (this.state.generation !== generation) return null;
      text += items.strs.join("");
    }
    return docOf(id, doc.numPages, text);
  }

  /** The open document's bytes when it was read whole (what sharing for review sends); null for a big file read in slices. */
  wholeBytes(): Uint8Array | null { return this.whole; }

  /** The open file's size in bytes, or null when no document is open. */
  size(): number | null {
    return this.doc ? (this.source?.length ?? this.whole?.length ?? null) : null;
  }

  /**
   * Every byte of the open file. Rejects when no document is open, with an AbortError when `signal` aborts or the document
   * changes, and with the read's error when a slice cannot be read. The result must not be changed.
   * A file read whole answers with the bytes it holds; one read in slices is read again through its range source, one slice
   * at a time and in order, so progress can be shown and a stop takes effect after the slice in hand.
   */
  async bytes(opts: ReadAllOptions = {}): Promise<Uint8Array> {
    const { onProgress, signal } = opts;
    if (!this.doc) throw new Error("No document is open.");
    const ask = this.askedOf();
    const check = () => {
      if (signal?.aborted) throw Object.assign(new Error("The copy was cancelled."), { name: "AbortError" });
      ask.check();
    };
    check();
    const whole = this.whole, source = this.source;
    if (whole) { onProgress?.(whole.length, whole.length); return whole; }
    if (!source) throw new Error("No document is open.");
    // The rest of a big PDF waits for the folder: say so now rather than wait with a progress strip.
    if (this.folder.closed) throw new CopySourceError("held");
    const context = this.saveTo?.context, stamp = this.fileStamp();
    if (!context || !stamp) throw new CopySourceError("unknown");
    const path = hostPath(this.state.path), visit = this.contextVisit, access = this.folder.seq;
    const checkRange = () => {
      check();
      if (visit !== this.contextVisit || !sameWorkspace(context, activeContext())) {
        throw Object.assign(new Error("The workspace changed."), { name: "AbortError" });
      }
      if (this.folder.closed) throw new CopySourceError("held");
      if (this.folder.seq !== access) throw Object.assign(new Error("Folder access changed."), { name: "AbortError" });
    };
    // A ranged source can reuse old cached slices. A file stamp can detect a change here, not prove an atomic snapshot.
    const verifySource = async () => {
      checkRange();
      const current = await mini.fs.stat(path).catch(() => undefined);
      checkRange();
      if (current?.kind !== "file" || current.exists === false || !Number.isSafeInteger(current.size) ||
        current.size < 0 || (current.size === 0 && current.exists !== true)) throw new CopySourceError("unknown");
      const mtime = Number.isFinite(current.mtime) ? Math.floor(current.mtime) : 0;
      if (current.size !== stamp.size || (stamp.mtime > 0 && mtime > 0 && mtime !== stamp.mtime)) {
        // The notice with the button for it comes with this, also when it was put away before.
        this.passed = null;
        this.changedOutside = true; this.found = { size: current.size, mtime };
        this.notify();
        throw new CopySourceError("changed");
      }
      if (stamp.mtime <= 0 || mtime <= 0) throw new CopySourceError("unknown");
    };
    await verifySource();
    const total = source.length;
    const out = new Uint8Array(total);
    let done = 0;
    onProgress?.(0, total);
    while (done < total) {
      checkRange();
      const end = Math.min(total, done + SLICE_BYTES);
      const part = await source.read(done, end);
      checkRange();
      if (part.length !== end - done) throw new Error(`The file could not be read in full: ${done + part.length} of ${total} bytes.`);
      out.set(part, done);
      done = end;
      onProgress?.(done, total);
    }
    await verifySource();
    checkRange();
    return out;
  }

  /** The open document's properties. Absent metadata is empty; a failed read is reported separately. */
  async properties(): Promise<DocProperties> {
    const doc = this.doc;
    if (!doc) throw new Error("No document is open.");
    const ask = this.askedOf();
    try { return docProperties((await doc.getMetadata()).info); }
    finally { ask.check(); }
  }

  /** Page `n`'s size in points as the PDF defines it (its own /Rotate applied, the reader's turn not). Null when the page cannot be read. */
  async pageSize(n: number): Promise<{ w: number; h: number } | null> {
    const doc = this.doc;
    if (!doc) return null;
    const ask = this.askedOf();
    let size: { w: number; h: number } | null = null;
    try { const v = (await doc.getPage(n)).getViewport({ scale: 1 }); size = { w: v.width, h: v.height }; } catch { /* an unreadable page has no size */ }
    ask.check();
    return size;
  }

  /** Ties an answer to the document open when it was asked for: `check` throws an AbortError once another one opened or the PDF closed. */
  private askedOf() {
    const generation = this.state.generation;
    return { check: () => { if (this.state.generation !== generation) throw Object.assign(new Error("Another document was opened."), { name: "AbortError" }); } };
  }

  /** Open with a password: nothing of what is in it is shown or kept where no password is asked for. */
  get locked(): boolean { return this.password !== ""; }
  async submitPassword(password: string): Promise<DocState> {
    if (this.state.status !== "password" || (!this.whole && !this.source)) return this.state;
    this.set({ status: "loading", error: "" });
    this.password = password;
    return this.load(password);
  }

  private begin(path: string, name: string, page?: number) {
    this.flushSave(); // first: the state is still the document being left
    this.heldOpen = null;
    this.changedOutside = false; this.found = this.passed = null; this.replaced = null;
    this.askedFor = "";
    this.leftAt = null;
    this.requestedPage = page;
    this.saveTo = null;
    this.filePlace = null; this.bytesId = null;
    this.release(this.doc);
    this.doc = null; this.whole = null; this.source = null; this.password = "";
    this.pageItems = new Map(); this.findMemo = null; this.stamp = null;
    this.flushModelWaiters(null);
    this.set({ ...EMPTY, status: "loading", path, name, title: name.replace(/\.pdf$/i, ""), generation: this.state.generation + 1 });
  }

  private fail(e: unknown): DocState {
    this.set({ status: "error", error: explain(e) });
    this.flushModelWaiters(null);
    return this.state;
  }

  /** A slice of the open PDF could not be read: its file was changed, moved or deleted under it. The page is kept, and it can be opened again there. */
  private lost(e: unknown) {
    const { status, generation, page, name } = this.state, missing = (e as { code?: unknown } | null)?.code === "not_found", open = status === "ready";
    if (open) {
      this.flushSave(); // the state is still the open document
      this.requestedPage = page;
      this.failedWorkspaceRead = { generation, correctable: false, missing };
    }
    this.release(this.doc);
    this.doc = null;
    this.fail(open && !missing ? new Error(`Part of ${name} could not be read. Another program may have changed it. Open it again to go on at page ${page}.`) : e);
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
  private load(password?: string): Promise<DocState> {
    const generation = this.state.generation;
    const before = this.lastLoad;
    const run = (async () => {
      await this.within(before, "finish loading");
      if (this.state.generation !== generation) return this.state;
      // A destroy that never answers is given up on once: later opens must not wait for it again.
      if (await this.within(this.closing, "close")) this.closing = Promise.resolve();
      return this.loadNow(generation, password);
    })();
    this.lastLoad = run.then(() => undefined, () => undefined);
    return run;
  }

  private async loadNow(generation: number, password?: string): Promise<DocState> {
    const stale = () => this.state.generation !== generation;
    if (stale()) return this.state;
    let doc: PdfDocument;
    try { doc = await openPdf(this.source ?? this.whole!, password, (e) => { if (!stale()) this.lost(e); }); }
    catch (e) {
      if (stale()) return this.state;
      if (e instanceof PdfPasswordError) { this.set({ status: "password", passwordRetry: e.retry }); return this.state; }
      // Once a better copy is in its place, the same file can be tried again.
      if (this.saveTo) this.failedWorkspaceRead = { generation, correctable: false, missing: false };
      return this.fail(new Error(whyNot(this.state.name, this.source ?? this.whole)));
    }
    if (stale()) { this.release(doc); return this.state; }
    this.doc = doc;
    const info = await loadInfo(doc);
    if (stale()) return this.state;
    let savedPage = 1;
    let rotation: Rotation = 0;
    let positionKnown = false, read = false, left: { page: number; pages: number } | null = null;
    this.rotationKnown = false;
    const saveTo = this.saveTo;
    if (this.state.path && saveTo) {
      // Capture before reading storage: this write may finish while an older library response is still on its way.
      const pending = this.pendingPositions.get(positionKey(this.state.path, saveTo.context));
      try {
        const path = this.state.path;
        // One of a project's PDFs keeps its place after it has left the recents (shelf/keep.ts).
        const rec = (await api.library(30, saveTo.context)).documents.find((d) => d.path === path) ?? await keptRecord(path, saveTo.context?.workspace);
        if (stale()) return this.state;
        // A malformed position is not evidence that beginning at page one is a new reading place.
        const readablePosition = !rec || (Number.isSafeInteger(rec.page) && Number.isSafeInteger(rec.pages) &&
          rec.page >= 1 && rec.page <= rec.pages);
        if (readablePosition) {
          positionKnown = true;
          this.rotationKnown = true;
          read = !!rec;
          if (rec && rec.pages === doc.numPages) { savedPage = rec.page; rotation = cleanRotation(rec.rotation); }
          else if (rec && rec.page > 1) left = { page: rec.page, pages: rec.pages };
        }
      } catch { /* no library: use defaults unless this session still has the same file's pending position */ }
      if (stale()) return this.state;
      if (pending && this.stamp && pending.pages === doc.numPages
          && pending.stamp.size === this.stamp.size && pending.stamp.mtime === this.stamp.mtime) {
        positionKnown = true;
        savedPage = pending.page;
        if (pending.rotation !== undefined) { rotation = pending.rotation; this.rotationKnown = true; }
      }
    }
    if (this.filePlace) {
      const kept = await this.filePlace.read(doc.numPages);
      if (kept) { savedPage = kept.page; rotation = kept.rotation; }
    }
    if (stale()) return this.state;
    // A page requested while the parse or library lookup was pending wins over the saved position.
    const requested = this.requestedPage;
    const start = requested ?? savedPage;
    this.startedAt = requested !== undefined ? "asked" : read || !positionKnown ? "saved" : "first";
    this.requestedPage = undefined;
    this.leftAt = start === 1 && requested === undefined ? left : null;
    // Opening a document is a new scroll placement even if the reader stayed in the same view.
    this.gotoSeq++;
    // What a PDF with a password says of itself stays behind it: its title would stand on the start screen, in widgets and in the log.
    const named = this.locked ? "" : usableTitle(info.title);
    this.set({ status: "ready", outlineRead: "pending", pages: doc.numPages, page: Math.min(Math.max(1, start), doc.numPages), rotation, title: named || this.state.title, author: info.author, passwordRetry: false });
    // A fallback page after a failed read is not a new reading position.
    if (this.state.path && (positionKnown || requested !== undefined)) this.scheduleSave(0);
    void this.extract(doc, generation, this.state.page, !!named);
    return this.state;
  }

  /** Text, outline and structure: built in the background so the first page is on screen at once. */
  private async extract(doc: PdfDocument, generation: number, startPage: number, named: boolean) {
    const stale = () => this.state.generation !== generation;
    // Tell the view about the first page, every `step` pages after it and the last one; the final `set` below always carries the exact count.
    const step = Math.max(1, Math.ceil(doc.numPages / PROGRESS_STEPS));
    let shown = 0;
    const onProgress = (done: number, total: number) => {
      if (stale() || (done !== 1 && done !== total && done - shown < step)) return;
      shown = done;
      this.set({ extracted: done });
    };
    // The outline and page text can be ready in either order. Neither should hold back the other.
    let pdfOutline: Awaited<ReturnType<typeof loadOutline>> = [];
    void loadOutline(doc).then((outline) => {
      if (stale()) return;
      pdfOutline = outline;
      this.set({ outlineRead: undefined, outline: outline.length ? buildOutline(this.state.model, outline) : this.state.outline });
    }).catch(() => { if (!stale()) this.set({ outlineRead: "unavailable" }); });
    try {
      const model = await extractModel(doc, { isCancelled: stale, startPage, onPreview: (preview) => { if (!stale()) this.set({ preview }); }, onItems: (page, items) => { if (!stale()) this.pageItems.set(page, items); }, onProgress });
      if (stale() || !model) return;
      const textless = model.textLength < 20;
      // Metadata gave no usable title and it is still the file name: use the first heading. A title of its own can read just like the file name.
      const title = !this.locked && !named && this.state.title === this.state.name.replace(/\.pdf$/i, "") ? guessTitle(model, this.state.title) : this.state.title;
      this.set({ model: textless ? null : model, preview: null, textless, extracted: doc.numPages, outline: buildOutline(textless ? null : model, pdfOutline), title });
      this.flushModelWaiters(textless ? null : model);
    } catch (e) {
      if (!stale()) { this.set({ textless: true, textFailed: true, extracted: doc.numPages }); this.flushModelWaiters(null); }
      console.warn("reader: text extraction failed", e);
    }
  }

  /** Resolves with the reading model once it exists; null when the PDF has no text or the document changed. */
  ensureModel(): Promise<ReadingModel | null> {
    if (this.state.model) return Promise.resolve(this.state.model);
    if (this.state.status !== "ready" || this.state.textless) return Promise.resolve(null);
    return new Promise((resolve) => this.modelWaiters.push(resolve));
  }
  /**
   * Compare with another version (Labs): the reading model of another PDF, read beside the open one and closed again. It has its
   * own pdf.js document, never becomes the open one, and keeps no position. Null when it has no text. It takes its turn in the
   * same line as opening does, because pdf.js refuses a new document while one that shares its worker is being closed; opening
   * another PDF meanwhile ends it (an AbortError), as do `isCancelled` and, for a path, a change of workspace: the host resolves
   * the path at each read, so the same one would then be another file.
   */
  async readAside(from: { path: string } | { file: File }, opts: { isCancelled?: () => boolean; onProgress?: (done: number, total: number) => void } = {}): Promise<ReadingModel | null> {
    const model = await this.aside(from, (doc, stale) => extractModel(doc, { isCancelled: stale, onProgress: opts.onProgress }), opts.isCancelled);
    return model && model.textLength >= 20 ? model : null;
  }
  /** What `use` makes of another PDF, opened and closed again as `readAside` says. `use` stops when `stale` says so; what it made then is not given. */
  async aside<T>(from: { path: string } | { file: File }, use: (doc: PdfDocument, stale: () => boolean) => Promise<T>, isCancelled?: () => boolean): Promise<T> {
    const ask = this.askedOf(), context = activeContext();
    const stale = () => { try { ask.check(); } catch { return true; } return ("path" in from && !sameWorkspace(context, activeContext())) || isCancelled?.() === true; };
    const check = () => { if (stale()) throw Object.assign(new Error("The PDF was put away."), { name: "AbortError" }); };
    let input: Uint8Array | RangeSource;
    if ("file" in from) input = new Uint8Array(await from.file.arrayBuffer());
    else {
      if (this.folder.closed) throw new Error(heldOpenLine(basename(from.path)));
      const path = hostPath(requirePdfPath(from.path));
      const { size } = await mini.fs.stat(path);
      check();
      const opened = await openWorkspaceBytes(path, size, this.folder.hold(hostRead(path), () => !stale()));
      input = opened.kind === "whole" ? opened.bytes : opened.source;
    }
    check();
    const before = this.lastLoad;
    const run = (async () => {
      await this.within(before, "finish loading");
      check();
      if (await this.within(this.closing, "close")) this.closing = Promise.resolve();
      check();
      let doc: PdfDocument;
      try { doc = await openPdf(input); }
      catch (e) { throw e instanceof PdfPasswordError ? e : new Error(whyNot("path" in from ? basename(from.path) : from.file.name, input)); }
      try {
        check();
        const made = await use(doc, stale);
        check();
        return made;
      } finally {
        this.release(doc);
        await this.within(this.closing, "close");
      }
    })();
    this.lastLoad = run.then(() => undefined, () => undefined);
    return run;
  }

  /**
   * Find `query` in the pages read so far. `hits` are in page order, then in each page's order, at most
   * `MAX_PAGE_HITS`; `truncated` is true exactly when the recorded pages hold more matches than that. `searched` is how
   * many pages have their text recorded and `total` how many the document has (0 with none open). The query is the
   * reader's typing and the pages come from the PDF: this never throws.
   *
   * Asked again with the same query and options (as find is while pages keep arriving), a page already scanned is not
   * scanned again; only newly recorded pages are, and their hits take their place in page order. The scan stops once
   * `MAX_PAGE_HITS + 1` matches are known, and what is kept between calls stops there too, each page holding no more
   * hits than could ever be returned from it.
   */
  findInPages(query: string, opts: FindOptions): { hits: PageHit[]; searched: number; total: number; truncated: boolean } {
    const out = { hits: [] as PageHit[], searched: this.pageItems.size, total: this.state.pages, truncated: false };
    try {
      if (typeof query !== "string" || !query.trim()) return out;
      const matchCase = opts?.matchCase === true, wholeWord = opts?.wholeWord === true;
      const generation = this.state.generation;
      let memo = this.findMemo;
      if (!memo || memo.generation !== generation || memo.query !== query || memo.matchCase !== matchCase || memo.wholeWord !== wholeWord) {
        memo = this.findMemo = { generation, query, matchCase, wholeWord, pages: new Map() };
      }
      const kept = new Map<number, PageScan>();
      let count = 0;
      for (const page of [...this.pageItems.keys()].sort((a, b) => a - b)) {
        const room = MAX_PAGE_HITS - count;
        let scan = memo.pages.get(page);
        if (!scan) {
          const matches = findInItems(this.pageItems.get(page)!, query, { matchCase, wholeWord });
          scan = matches.length ? { count: matches.length, hits: matches.slice(0, room).map((m) => ({ page, ordinal: m.ordinal, snippet: m.snippet })) } : NO_MATCHES;
        } else if (scan.hits.length > room) {
          scan = { count: scan.count, hits: scan.hits.slice(0, room) }; // pages before it gained matches: it can return fewer now
        }
        kept.set(page, scan);
        out.hits.push(...scan.hits);
        count += scan.count;
        if (count > MAX_PAGE_HITS) { out.truncated = true; break; }
      }
      memo.pages = kept;
      return out;
    } catch {
      this.findMemo = null;
      return { ...out, hits: [], truncated: false };
    }
  }

  /** Page `n`'s text items once they have been read, for looking for a quoted passage (passageSeek.ts). */
  itemsOf(n: number): PageItems | undefined { return this.pageItems.get(n); }

  private flushModelWaiters(m: ReadingModel | null) { const w = this.modelWaiters; this.modelWaiters = []; for (const fn of w) fn(m); }

  goto(page: number) {
    const p = Math.min(Math.max(1, Math.floor(page) || 1), Math.max(1, this.state.pages));
    if (p === this.state.page) { this.bumpGoto(); return; }
    this.set({ page: p });
    this.bumpGoto();
    if (this.state.path || this.filePlace) this.scheduleSave();
  }
  /** Turn the pages; saved with the position, so it comes back with the document. */
  setRotation(r: Rotation) {
    const rotation = cleanRotation(r);
    if (rotation === this.state.rotation) return;
    this.rotationKnown = true;
    this.set({ rotation });
    if (this.state.path || this.filePlace) this.scheduleSave();
  }
  /** Where the view is scrolled to now (does not ask the view to scroll). */
  observe(page: number) {
    if (page === this.state.page || page < 1 || page > this.state.pages) return;
    this.set({ page });
    if (this.state.path || this.filePlace) this.scheduleSave();
  }
  /** The view listens to this to scroll: `goto` counts, `observe` does not. */
  gotoSeq = 0;
  private bumpGoto() { this.gotoSeq++; for (const fn of this.listeners) fn(); }

  private scheduleSave(wait = 1200) {
    clearTimeout(this.saveTimer);
    this.unsaved = true;
    this.saveTimer = setTimeout(() => this.flushSave(), wait);
  }

  /**
   * Hands the library the open document's position if a save is waiting: once, as this document's own page, turn and title, in the
   * workspace it was opened in. Run by the timer, before leaving the document, and when the view hides. A save the host refuses
   * (that workspace is gone) is dropped, never sent again to whichever workspace is active.
   */
  flushSave() {
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    if (!this.unsaved) return;
    this.unsaved = false;
    const { status, path, page, pages, title } = this.state;
    if (status === "ready" && this.filePlace) { void this.filePlace.save({ page, pages, rotation: this.state.rotation }); return; }
    const saveTo = this.saveTo;
    if (status !== "ready" || !path || !saveTo) return;
    const rotation = this.rotationKnown ? this.state.rotation : undefined;
    // Everything the write needs is taken now: by the time it is sent the session may hold another document.
    const key = positionKey(path, saveTo.context), stamp = this.stamp;
    const pending = stamp && { page, pages, rotation, stamp };
    if (pending) this.pendingPositions.set(key, pending);
    this.saving = this.saving.then(async () => {
      try { await api.saveProgress(path, page, pages, title, rotation, saveTo.context); } catch { /* the position is a convenience: reading goes on */ }
      finally { if (pending && this.pendingPositions.get(key) === pending) this.pendingPositions.delete(key); }
    });
  }

  close() {
    this.begin("", "");
    const progressSettled = this.saving;
    this.set({ ...EMPTY, generation: this.state.generation });
    return progressSettled;
  }
}
