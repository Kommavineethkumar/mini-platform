// @vitest-environment happy-dom
import { createHash } from "node:crypto";
import type { PdfDocument } from "../src/pdf";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { READING_LINE } from "../src/Reflow";
import { hostPath } from "../src/policy";
import type { Note, RevisionPages, ReviewView } from "../src/review";
import { synthPdf } from "./synth-pdf";

const fx = vi.hoisted(() => ({
  context: { account: "fixture", workspace: "fixture/work" } as { account: string; workspace: string; org?: string; project?: string },
  request: vi.fn(),
  freshRequest: vi.fn(),
  workspacePdf: "",
  modelHold: undefined as Promise<void> | undefined,
  modelStarted: vi.fn(),
  modelFinished: vi.fn(),
  commands: new Map<string, (data: { name: string; args: unknown }) => void>(),
}));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: fx.context,
    theme: "light", view: { params: {}, slot: "full-page" },
    on: (name: string, cb: (data: { name: string; args: unknown }) => void) => {
      fx.commands.set(name, cb);
      return () => { fx.commands.delete(name); };
    },
    handle: () => () => {},
    ui: { setTitle: () => {}, toast: () => {} },
    portal: { request: fx.request },
    request: fx.freshRequest,
    intents: { initial: () => null },
    fs: {
      stat: async (path: string) => {
        if (path !== hostPath("replacement.pdf") || !fx.workspacePdf) throw new Error("Unknown fixture PDF");
        return { kind: "file", size: Buffer.from(fx.workspacePdf, "base64").length, mtime: 1 };
      },
      read: async (path: string) => {
        if (path !== hostPath("replacement.pdf") || !fx.workspacePdf) throw new Error("Unknown fixture PDF");
        return fx.workspacePdf;
      },
    },
    typed: () => ({ call: async (name: string) => {
      if (fx.workspacePdf && name === "reader.library.list.v1") return { documents: [] };
      if (fx.workspacePdf && name === "reader.progress.save.v1") return {};
      return new Promise(() => {});
    } }),
  },
}));
vi.mock("../src/session", async (load) => {
  const actual = await load<typeof import("../src/session")>();
  class HeldReaderSession extends actual.ReaderSession {
    override async ensureModel() {
      const hold = fx.modelHold;
      if (!hold) return super.ensureModel();
      fx.modelStarted();
      await hold;
      const model = await super.ensureModel();
      fx.modelFinished();
      return model;
    }
  }
  return { ...actual, ReaderSession: HeldReaderSession };
});
vi.mock("../src/view/PageScroller", () => ({
  PageScroller: () => <div class="pages"><p class="page" data-page="1">Confirm the date.</p></div>,
}));
vi.mock("../src/pdf", async (load) => {
  const actual = await load<typeof import("../src/pdf")>();
  const [{ pathToFileURL }, { resolve }, vendor] = await Promise.all([import("node:url"), import("node:path"), import("../vendor/pdfjs/pdf.min.mjs")]);
  const pdf = vendor as unknown as { getDocument(o: Record<string, unknown>): { promise: Promise<PdfDocument> }; GlobalWorkerOptions: { workerSrc: string } };
  pdf.GlobalWorkerOptions.workerSrc = pathToFileURL(resolve(import.meta.dirname, "../vendor/pdfjs/pdf.worker.min.mjs")).href;
  return { ...actual, openPdf: (bytes: Uint8Array) => pdf.getDocument({ data: bytes.slice(), isEvalSupported: false, useSystemFonts: false, verbosity: 0, useWorkerFetch: false, disableFontFace: true }).promise };
});

const host = document.createElement("div");
const fixture = (revision: number, count = 1): RevisionPages => {
  const pages = Array.from({ length: count }, (_, i) => ({
    page: i + 1, text: count === 1 ? `Fixture text for revision ${revision}. It deliberately differs from the other revision.` : `Fixture revision ${revision}, page ${i + 1}.`, hasText: true,
  }));
  const bytes = synthPdf(pages.map(page => ({ lines: [page.text] })));
  return {
    revision: { revision, fileName: `revision-${revision}.pdf`, sha256: createHash("sha256").update(bytes).digest("hex"),
      bytes: bytes.byteLength, pages: count, textPages: count, readable: true, createdAt: 0, createdBy: { id: "fixture-author", name: "Fixture author" } },
    pages, textLayer: true, pdf: Buffer.from(bytes).toString("base64"),
  };
};
const first = fixture(1), second = fixture(2);
const view: ReviewView = {
  review: { id: "review", title: "Fixture review", projectId: "project", latestRevision: 2, canRevise: false },
  revisions: [first.revision, second.revision], comments: [],
};

const commentsScope = { orgId: "org_fixture", workspaceId: "ws_fixture" };
const hostReviewPath = "/api/v1/portal/acct_fixture/document-reviews/review";
const reviewed = fixture(1, 2);
const sourceNote: Note = {
  id: "source-note", revision: 1, contentHash: reviewed.revision.sha256, body: "Original teammate comment",
  author: { id: "fixture-author", name: "Fixture author" }, createdAt: 1,
  anchor: { kind:"page", page:1, quote:null, prefix:null, suffix:null },
  outdated: false, onLatest: { revision: 1, state: "current", pages: [1] },
  cites: { revision: 1, contentHash: reviewed.revision.sha256, page: 1, quote: null, text: "Original page" },
  reference: { reviewId: "review", revision: 1, page: 1 }, replies: [],
};

it.each(["current", "different project", "different signed-in account", "changed hash", "denied", "foreign workspace prefix", "wrong owning workspace", "prefixed Portal workspace"] as const)("refreshes only authorized comments for the exact open Reader review (%s)", async scenario => {
  const unavailableHere = scenario === "foreign workspace prefix" || scenario === "wrong owning workspace" || scenario === "prefixed Portal workspace";
  fx.context.account = "acct_fixture";
  fx.context.org = commentsScope.orgId;
  fx.context.workspace = scenario === "foreign workspace prefix" ? "acct_someone_else/ws_fixture" : "acct_fixture/ws_fixture";
  fx.context.project = "prj_fixture";
  let complete!: (value: ReviewView) => void, refuse!: (reason: Error) => void;
  const refreshed = new Promise<ReviewView>((resolve, reject) => { complete = resolve; refuse = reject; });
  const owner = { ...commentsScope, projectId: "prj_fixture",
    workspaceId: scenario === "wrong owning workspace" ? "ws_other" : scenario === "prefixed Portal workspace" ? "acct_fixture/ws_fixture" : commentsScope.workspaceId };
  const initial = { ...view, review: { ...view.review, ...owner, latestRevision: 1 }, revisions: [reviewed.revision], comments: [sourceNote] };
  const updated = { ...view, review: { ...view.review, ...owner }, revisions: [reviewed.revision, second.revision], comments: [{ ...sourceNote, replies: [
    { id: "author-reply", body: "Teammate follow-up now available", author: sourceNote.author, createdAt: 2, cites: sourceNote.cites },
  ] }] };
  fx.request.mockImplementation(async (account: string, method: string, path: string) => {
    expect(account).toBe("acct_fixture");
    expect(method).toBe("GET");
    if (path === "/document-reviews/review") return initial;
    if (path === "/document-reviews/review/revisions/1?pdf=1") return reviewed;
    throw new Error("Unexpected Reader read: " + path);
  });
  fx.freshRequest.mockImplementation(() => refreshed);
  await act(async () => { render(<App />, host); });
  await open(1, 2);
  await vi.waitFor(() => expect(host.querySelector(".rev-line")?.textContent).toContain("Revision 1 of 1"), { timeout: 8000 });
  const note = host.querySelector<HTMLTextAreaElement>("#note-body");
  if (!note) throw new Error("Missing private comment field");
  await act(() => { note.value = "Unsent private draft"; note.dispatchEvent(new Event("input", { bubbles: true })); });
  const pageField = () => host.querySelector<HTMLInputElement>(".pageno input");
  expect(pageField()?.value).toBe("2");
  const refresh = [...host.querySelectorAll("button")].find(button => button.textContent?.trim() === "Refresh comments");
  fx.request.mockClear();
  try {
    if (unavailableHere) {
      expect(refresh).toBeUndefined();
      expect(fx.freshRequest).not.toHaveBeenCalled();
      expect(fx.request).not.toHaveBeenCalled();
      return;
    }
    expect(refresh).toBeDefined();
    if (!refresh) throw new Error("No Refresh comments");
    await act(() => { refresh.click(); refresh.click(); });
    expect(fx.freshRequest).toHaveBeenCalledExactlyOnceWith("GET", hostReviewPath, undefined, { cache: "no-store" });
    expect(fx.request).not.toHaveBeenCalled();
    if (scenario === "different project") fx.context.project = "prj_other";
    if (scenario === "different signed-in account") fx.context.account = "acct_other";
    await act(async () => {
      if (scenario === "denied") refuse(Object.assign(new Error("Document review not found."), { status: 404, code: "not_found" }));
      else complete(scenario === "changed hash" ? { ...updated, revisions: [{ ...first.revision, sha256: second.revision.sha256 }, second.revision] } : updated);
      await refreshed.catch(() => {});
    });
    await vi.waitFor(() => expect(refresh.disabled).toBe(false));
    if (scenario === "current") {
      expect(host.textContent).toContain("Teammate follow-up now available");
      expect(host.querySelector(".rev-line")?.textContent).toContain("Revision 1 of 2");
    } else expect(host.textContent).not.toContain("Teammate follow-up now available");
    if (scenario === "denied") {
      expect(host.textContent).not.toContain("Original teammate comment");
      expect(host.textContent).toContain("Review comments are no longer available");
    } else if (scenario !== "different signed-in account") {
      expect(host.querySelector("#note-body")).toBe(note);
      expect(note.value).toBe("Unsent private draft");
    }
    expect(pageField()?.value).toBe("2");
    expect(fx.freshRequest).toHaveBeenCalledTimes(1);
    expect(fx.request).not.toHaveBeenCalled();
    if (scenario === "denied") {
      fx.freshRequest.mockResolvedValueOnce(updated);
      await act(async () => { refresh.click(); });
      await vi.waitFor(() => expect(host.textContent).toContain("Teammate follow-up now available"));
      expect(host.querySelector<HTMLTextAreaElement>("#note-body")?.value).toBe("Unsent private draft");
      expect(fx.freshRequest.mock.calls).toEqual([
        ["GET", hostReviewPath, undefined, { cache: "no-store" }],
        ["GET", hostReviewPath, undefined, { cache: "no-store" }],
      ]);
      expect(fx.request).not.toHaveBeenCalled();
    }
  } finally {
    complete(initial);
    fx.context.account = "fixture";
    fx.context.workspace = "fixture/work";
    delete fx.context.project;
  }
});

// The first review link cold-loads the lazily imported review panel and pdf.js's 1.3 MB worker module (~0.7s alone, several
// times that on a loaded machine), which would otherwise land inside the first test's 1s vi.waitFor: load both once here.
beforeAll(async () => {
  await import("../src/ReviewPanel");
  const { openPdf } = await import("../src/pdf");
  await (await openPdf(synthPdf([{ lines: ["Warm-up."] }]))).destroy();
}, 30_000);
beforeEach(() => { document.body.append(host); fx.request.mockReset(); fx.freshRequest.mockReset(); fx.workspacePdf = ""; });
afterEach(async () => {
  await act(async () => { render(null, host); });
  host.remove(); fx.commands.clear();
  delete fx.context.org; delete fx.context.project;
});

async function open(revision: number, page = 1) {
  await act(async () => {
    const command = fx.commands.get("command");
    if (!command) throw new Error("Reader not listening for review links");
    command({ name: "view.params", args: { review: { reviewId: "review", revision, page } } });
  });
}

async function mountWithSlowFirst(openLatest = true) {
  let resolve = (_value: RevisionPages) => {};
  let reject = (_error: unknown) => {};
  const one = new Promise<RevisionPages>((ok, no) => { resolve = ok; reject = no; });
  fx.request.mockImplementation(async (_account: string, method: string, path: string) => {
    if (method !== "GET") throw new Error("Fixture only supports reads");
    if (path === "/document-reviews/review") return view;
    if (path.endsWith("/revisions/1?pdf=1")) return one;
    if (path.endsWith("/revisions/2?pdf=1")) return second;
    throw new Error(`Unexpected route ${path}`);
  });
  await act(async () => { render(<App />, host); });
  await open(1);
  if (openLatest) {
    await open(2);
    await vi.waitFor(() => expect(host.querySelector(".rev-line")?.textContent).toContain("Revision 2 of 2"), { timeout: 8000 });
  }
  return { resolve, reject };
}

it("lands on a new workspace PDF's requested page when already in reading view", async () => {
  const pane = () => host.querySelector<HTMLElement>("main.stage");
  const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const page = Number(this.dataset.page);
    return new DOMRect(0, page ? 100 + (page - 1) * 600 - (pane()?.scrollTop ?? 0) : 0, 800, 500);
  });
  try {
    const held = await mountWithSlowFirst(false);
    await act(async () => { held.resolve(first); });
    await vi.waitFor(() => expect(host.querySelector(".reader")?.getAttribute("data-status")).toBe("ready"), { timeout: 8000 });
    await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "r", bubbles: true, cancelable: true })); });
    await vi.waitFor(() => expect(pane()?.scrollTop).toBe(100 - READING_LINE), { timeout: 8000 });
    const shared = pane();
    if (!shared) throw new Error("Missing shared Reader pane");
    shared.scrollTop = 0; // browser clamped the old scroll position when the old article was removed
    fx.workspacePdf = Buffer.from(synthPdf(Array.from({ length: 3 }, (_, i) => ({ lines: [`Fixture page ${i + 1} has readable text.`] })))).toString("base64");
    await act(() => {
      const command = fx.commands.get("command");
      if (!command) throw new Error("Reader not listening for file links");
      command({ name: "view.params", args: { path: "replacement.pdf", page: 3 } });
    });
    await vi.waitFor(() => expect(host.querySelector('.rpage[data-page="3"]')).not.toBeNull(), { timeout: 8000 });
    expect(host.querySelector(".reader")?.getAttribute("data-view")).toBe("reflow");
    expect(pane()).toBe(shared);
    await vi.waitFor(() => expect(shared.scrollTop).toBe(1300 - READING_LINE), { timeout: 1500 });
  } finally { rect.mockRestore(); }
}, 25_000);

it("does not quote the previous page's selection in a new review comment", async () => {
  const words = "Confirm the date.";
  const bytes = synthPdf([{ lines: [words] }, { lines: [words] }]);
  const revision: RevisionPages = {
    ...second,
    revision: { ...second.revision, bytes: bytes.byteLength, pages: 2, textPages: 2, sha256: createHash("sha256").update(bytes).digest("hex") },
    pages: [1, 2].map(page => ({ page, text: words, hasText: true })),
    pdf: Buffer.from(bytes).toString("base64"),
  };
  fx.request.mockImplementation(async (_account: string, method: string, path: string) => {
    if (method !== "GET") throw new Error("Fixture only supports reads");
    if (path === "/document-reviews/review") return { ...view, revisions: [first.revision, revision.revision] };
    if (path.endsWith("/revisions/2?pdf=1")) return revision;
    throw new Error(`Unexpected route ${path}`);
  });
  await act(async () => { render(<App />, host); });
  await open(2);
  await vi.waitFor(() => expect(host.querySelector(".note-form label")?.textContent).toBe("Comment on page 1"), { timeout: 8000 });
  const text = host.querySelector(".pages .page")?.firstChild;
  if (!text) throw new Error("Missing page 1 fixture text");
  const selection = vi.spyOn(window, "getSelection").mockReturnValue({
    anchorNode: text, focusNode: text, toString: () => words,
  } as unknown as Selection);
  try {
    await act(() => { document.dispatchEvent(new Event("selectionchange")); });
    await vi.waitFor(() => expect(host.querySelector(".note-form label")?.textContent).toBe("Comment on the selected passage"));
    await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "n", bubbles: true, cancelable: true })); });
    expect(host.querySelector(".note-form label")?.textContent).toBe("Comment on page 2");
    expect(host.querySelector(".note-form .note-quote")).toBeNull();
  } finally { selection.mockRestore(); }
});

it("shows and clears the passage fallback for comments opened in the current review revision", async () => {
  const note = (id: string, quote: string | null): Note => ({
    id, revision: 2, contentHash: second.revision.sha256, author: second.revision.createdBy, body: id,
    createdAt: 0, outdated: false, onLatest: { revision: 2, state: "current", pages: [1] },
    anchor: { kind: quote ? "passage" : "page", page: 1, quote, prefix: null, suffix: null },
    cites: { revision: 2, contentHash: second.revision.sha256, page: 1, quote, text: id },
    reference: { reviewId: "review", revision: 2, page: 1, ...(quote ? { quote } : {}) }, replies: [],
  });
  const comments = [note("Missing passage", "No longer in the locally extracted text."), note("Whole page", null)];
  fx.request.mockImplementation(async (_account: string, method: string, path: string) => {
    if (method !== "GET") throw new Error("Fixture only supports reads");
    if (path === "/document-reviews/review") return { ...view, comments };
    if (path.endsWith("/revisions/2?pdf=1")) return second;
    throw new Error(`Unexpected route ${path}`);
  });
  await act(async () => { render(<App />, host); });
  await open(2);
  const goTo = (title: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="Go to ${title}"]`);
  await vi.waitFor(() => expect(goTo("Missing passage")).not.toBeNull(), { timeout: 8000 });
  expect(host.querySelector(".fallback")).toBeNull();
  const count = fx.request.mock.calls.length;
  await act(() => { goTo("Missing passage")?.click(); });
  expect(host.querySelector(".fallback-text")?.textContent).toBe(second.pages[0]?.text);
  await act(() => { goTo("Whole page")?.click(); });
  expect(host.querySelector(".fallback")).toBeNull();
  expect(fx.request).toHaveBeenCalledTimes(count);
});

it("keeps the last requested revision open when the first download arrives late", async () => {
  const held = await mountWithSlowFirst();
  await act(async () => { held.resolve(first); await new Promise((r) => setTimeout(r, 80)); });
  expect(host.querySelector(".rev-line")?.textContent).toContain("Revision 2 of 2");
  expect(host.querySelector(".rev-line")?.textContent).toContain("revision-2.pdf");
  expect(host.textContent).not.toContain("Revision 1 of 2");
});

it("does not report an error for a review link superseded by a later one", async () => {
  const held = await mountWithSlowFirst();
  await act(async () => { held.reject(new Error("The earlier download failed")); await new Promise((r) => setTimeout(r, 0)); });
  expect(host.querySelector(".rev-line")?.textContent).toContain("Revision 2 of 2");
  expect(host.textContent).not.toContain("The earlier download failed");
});

it("keeps a newly opened local PDF when a previous review fetch completes", async () => {
  const held = await mountWithSlowFirst(false);
  const input = host.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error("Missing Reader file input");
  const local = new File([new Uint8Array(synthPdf([{ lines: ["Local fixture with no Portal review."] }]))], "local-fixture.pdf", { type: "application/pdf" });
  await act(async () => {
    Object.defineProperty(input, "files", { value: [local], configurable: true });
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await vi.waitFor(() => expect(host.querySelector('main.stage')?.getAttribute("aria-label")).toContain("local-fixture"), { timeout: 8000 });
  await act(async () => { held.resolve(first); await new Promise((r) => setTimeout(r, 80)); });
  expect(host.querySelector('main.stage')?.getAttribute("aria-label")).toContain("local-fixture");
  expect(host.querySelector(".rev-line")).toBeNull();
});

it.each(["document", "account", "workspace", "closed panel", "newer review link", "wrong first revision", "unchanged"] as const)("handles an acknowledged PDF share after %s", async (changed) => {
  const submitPath = "/projects/project/document-reviews";
  const createdPath = "/document-reviews/shared-fixture";
  const fileName = "original.pdf";
  const title = "Original fixture review";
  const text = "Fixture for original.pdf.";
  const uploaded = synthPdf([{ lines: [text] }]);
  const shared: RevisionPages = {
    revision: { ...first.revision, fileName, sha256: createHash("sha256").update(uploaded).digest("hex"), bytes: uploaded.byteLength },
    pages: [{ page: 1, text, hasText: true }], textLayer: true, pdf: Buffer.from(uploaded).toString("base64"),
  };
  const created: ReviewView = {
    review: { ...view.review, id: "shared-fixture", title, latestRevision: 1, canRevise: true },
    revisions: [shared.revision], comments: [],
  };
  let finish!: (value: ReviewView) => void;
  const held = new Promise<ReviewView>(resolve => { finish = resolve; });
  let finishLink!: (value: RevisionPages) => void;
  const link = new Promise<RevisionPages>(resolve => { finishLink = resolve; });
  fx.request.mockImplementation(async (_account: string, method: string, path: string) => {
    if (method === "POST" && path === submitPath) return held;
    if (method === "GET" && path === "/me") return { orgs: [{ name: "Fixture", workspaces: [{ name: "Team", projects: [{ id: "project", name: "Project" }] }] }] };
    if (method === "GET" && path === submitPath) return { reviews: [] };
    if (method === "GET" && path === createdPath) return created;
    if (method === "GET" && path === createdPath + "/revisions/1?pdf=1") return shared;
    if (method === "GET" && path === "/document-reviews/review") return view;
    if (method === "GET" && path === "/document-reviews/review/revisions/1?pdf=1") return link;
    if (method === "GET" && path === "/document-reviews/review/revisions/2?pdf=1") return second;
    throw new Error("Unexpected route " + method + " " + path);
  });
  const loadPdf = async (name: string, bytes = synthPdf([{ lines: [name] }])) => {
    const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File([new Uint8Array(bytes)], name, { type: "application/pdf" });
    await act(async () => {
      Object.defineProperty(input, "files", { value: [file], configurable: true });
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await vi.waitFor(() => expect(host.querySelector("main.stage")?.getAttribute("aria-label")).toContain(name.replace(/\.pdf$/, "")), { timeout: 8000 });
  };
  const button = (label: string) => [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  const posts = () => fx.request.mock.calls.filter(c => c[1] === "POST");
  const createdReads = () => fx.request.mock.calls.filter(([, method, path]) =>
    method === "GET" && (path === createdPath || String(path).startsWith(createdPath + "/")));
  await act(async () => { render(<App />, host); });
  try {
    await loadPdf(fileName, uploaded);
    await act(() => host.querySelector<HTMLButtonElement>('button[aria-label="More"]')!.click());
    await act(() => button("Share for review…")!.click());
    await vi.waitFor(() => expect(button("Share for review")?.disabled).toBe(false), { timeout: 8000 });
    await act(() => {
      const input = host.querySelector<HTMLInputElement>("#share-title")!;
      input.value = title;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(() => button("Share for review")!.click());
    await vi.waitFor(() => expect(posts()).toHaveLength(1), { timeout: 8000 });
    expect(posts()).toEqual([["fixture", "POST", submitPath, {
      fileName, title, pdf: shared.pdf, pages: [{ text }],
    }]]);
    expect(createdReads()).toEqual([]);
    if (changed === "document") await loadPdf("replacement.pdf");
    if (changed === "closed panel") {
      await act(() => host.querySelector<HTMLButtonElement>('button[aria-label="Close review"]')!.click());
      expect(host.querySelector("aside.review")).toBeNull();
    }
    if (changed === "newer review link") {
      await open(1);
      await vi.waitFor(() => expect(fx.request).toHaveBeenCalledWith("fixture", "GET", "/document-reviews/review/revisions/1?pdf=1"), { timeout: 8000 });
    }
    if (changed === "account") fx.context.account = "replacement-account";
    if (changed === "workspace") fx.context.workspace = "replacement/work";
    const receipt = changed === "wrong first revision"
      ? { ...created, review: { ...created.review, latestRevision: 2 }, revisions: [shared.revision, second.revision] }
      : created;
    await act(async () => { finish(receipt); await held; });
    const reads = createdReads();
    expect(reads).toHaveLength(changed === "unchanged" ? 2 : 0);
    expect(fx.request.mock.calls.filter(c => c[2] === "/document-reviews/review")).toHaveLength(changed === "newer review link" ? 1 : 0);
    if (changed === "unchanged") {
      expect(reads).toEqual(expect.arrayContaining([
        ["fixture", "GET", createdPath],
        ["fixture", "GET", createdPath + "/revisions/1?pdf=1"],
      ]));
      await vi.waitFor(() => expect(host.querySelector(".rev-line")?.textContent).toContain("Revision 1 of 1"), { timeout: 8000 });
      expect(host.querySelector(".rev-line")?.textContent).toContain(fileName);
      expect(host.querySelector(".review-title")?.textContent).toBe(title);
    } else if (changed === "newer review link") {
      expect(fx.request.mock.calls.some(c => c[2] === "/document-reviews/review/revisions/2?pdf=1")).toBe(false);
      await act(async () => { finishLink(first); await link; });
      await vi.waitFor(() => expect(host.querySelector(".rev-line")?.textContent).toContain("Revision 1 of 2"), { timeout: 8000 });
      expect(host.querySelector(".rev-line")?.textContent).toContain(first.revision.fileName);
    } else {
      expect(host.querySelector("main.stage")?.getAttribute("aria-label")).toContain(changed === "document" ? "replacement" : "original");
      if (changed === "closed panel") expect(host.querySelector("aside.review")).toBeNull();
      if (changed === "wrong first revision") {
        await vi.waitFor(() => expect(host.textContent).toContain("Reader could not confirm this share."));
        expect(createdReads()).toEqual([]);
        expect(host.querySelector(".rev-line")).toBeNull();
      }
    }
    expect(posts()).toHaveLength(1);
  } finally {
    finish(created);
    finishLink(first);
    fx.context.account = "fixture";
    fx.context.workspace = "fixture/work";
  }
});


it("keeps the reader on a newer page when the review passage finishes preparing", async () => {
  const pages = [1, 2].map(page => ({ page, text: `Synthetic text from page ${page} of a shared review PDF.`, hasText: true }));
  const bytes = synthPdf(pages.map(page => ({ lines: [page.text] })));
  const revision = { ...first.revision, pages: 2, textPages: 2, bytes: bytes.byteLength, sha256: createHash("sha256").update(bytes).digest("hex") };
  const shared: RevisionPages = { revision, pages, textLayer: true, pdf: Buffer.from(bytes).toString("base64") };
  fx.request.mockImplementation(async (_account, _method, path) => {
    if (path === "/document-reviews/review") return { ...view, revisions: [revision, second.revision] };
    if (path.endsWith("/revisions/1?pdf=1")) return shared;
    throw new Error(`Unexpected route ${path}`);
  });
  let release: () => void = () => { throw new Error("missing extraction hold"); };
  fx.modelHold = new Promise(resolve => { release = resolve; });
  fx.modelStarted.mockClear();
  fx.modelFinished.mockClear();
  const number = () => host.querySelector<HTMLInputElement>('input[aria-label="Page, of 2"]')?.value;
  try {
    await act(async () => { render(<App />, host); });
    await open(1);
    await vi.waitFor(() => expect(fx.modelStarted).toHaveBeenCalledOnce(), { timeout: 8000 });
    expect(number()).toBe("1");
    const next = host.querySelector<HTMLButtonElement>('button[aria-label="Next page"]');
    if (!next) throw new Error("missing next page control");
    await act(() => next.click());
    expect(number()).toBe("2");

    release();
    await vi.waitFor(() => expect(fx.modelFinished).toHaveBeenCalledOnce());
    await act(async () => { await Promise.resolve(); });
    expect(number()).toBe("2");
  } finally {
    release();
    fx.modelHold = undefined;
  }
});
