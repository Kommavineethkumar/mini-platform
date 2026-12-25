// @vitest-environment happy-dom
import { createHash } from "node:crypto";
import { createMini, type Mini } from "../../../sdk/js/src/mini";
import { FakeWS, fakeRoot, makeFetch, makeShell } from "../../../sdk/js/test/harness";
import type { PdfDocument } from "../src/pdf";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { READING_LINE } from "../src/Reflow";
import { hostPath } from "../src/policy";
import { reviewTarget, type Note, type RevisionPages, type ReviewView } from "../src/review";
import { synthPdf } from "./synth-pdf";

const must = <T,>(v: T | undefined | null, what = "value"): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};

const fx = vi.hoisted(() => ({
  context: { account: "fixture", workspace: "fixture/work" } as { account: string; workspace: string; org?: string; project?: string },
  request: vi.fn(),
  freshRequest: vi.fn(),
  actions: vi.fn(),
  deliverySdk: undefined as Mini | undefined,
  historyKv: undefined as { get: ReturnType<typeof vi.fn>; compareExchange: ReturnType<typeof vi.fn> } | undefined,
  workspacePdf: "",
  modelHold: undefined as Promise<void> | undefined,
  modelStarted: vi.fn(),
  modelFinished: vi.fn(),
  commands: new Map<string, (data: { name: string; args: unknown }) => void>(),
}));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: fx.context,
    theme: "light",
    get view() { return fx.deliverySdk?.view ?? { params: {}, slot: "full-page" }; },
    on: (name: string, cb: (data: { name: string; args: unknown }) => void) => {
      if (fx.deliverySdk && (name === "intent" || name === "params" || name === "command")) {
        return fx.deliverySdk.on(name, event => cb(event as unknown as Parameters<typeof cb>[0]));
      }
      fx.commands.set(name, cb);
      return () => { fx.commands.delete(name); };
    },
    handle: () => () => {},
    ui: { setTitle: () => {}, toast: () => {} },
    portal: { request: fx.request },
    request: fx.freshRequest,
    get kv() { return fx.historyKv; },
    get intents() { return fx.deliverySdk?.intents ?? { initial: () => null }; },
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
      fx.actions(name);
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
let deliveryShell: ReturnType<typeof makeShell> | undefined;
const fixture = (revision: number, count = 1, textAt?: (page: number) => string): RevisionPages => {
  const pages = Array.from({ length: count }, (_, i) => ({
    page: i + 1, text: textAt?.(i + 1) ?? (count === 1 ? `Fixture text for revision ${revision}. It deliberately differs from the other revision.` : `Fixture revision ${revision}, page ${i + 1}.`), hasText: true,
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

async function bootDelivery(params: Record<string, unknown>) {
  const shell = makeShell({ init: { view: { id: "main", instance: "fixture-reader", slot: "full-page", params } } });
  deliveryShell = shell;
  const mini = createMini({ bridge: shell.bridge, fetch: makeFetch(() => ({ json: {} })).fetch, root: fakeRoot(), WebSocket: FakeWS as unknown as typeof WebSocket });
  await mini.ready();
  fx.deliverySdk = mini;
  return { mini, shell };
}
const coldReview = { reviewId: "review", revision: 1, page: 2 };
const coldIntent = { intent: "open.review", data: { review: coldReview }, from: "dev.mini.portal" };
const reviewReads = (revision: number) => [
  ["fixture", "GET", `/document-reviews/review/revisions/${revision}?pdf=1`],
  ["fixture", "GET", "/document-reviews/review"],
];
const calledReview = () => fx.request.mock.calls.filter(([, , path]) => typeof path === "string" && path.startsWith("/document-reviews/"));
const reviewPage = () => host.querySelector<HTMLInputElement>(".pageno input")?.value;

it.each(["intent", "direct"] as const)("loads a cold Reader review once and honors a subsequent deliberate open (%s)", async delivery => {
  const doc = fixture(1, 2);
  const review = { ...view, revisions: [doc.revision], review: { ...view.review, latestRevision: 1 } };
  const { mini, shell } = await bootDelivery(delivery === "intent" ? coldIntent : { review: coldReview });
  if (delivery === "intent") expect(mini.intents.initial()).toEqual(coldIntent);
  else expect(mini.intents.initial()).toBeNull();
  let release!: () => void;
  const held = new Promise<void>(r => { release = r; });
  fx.request.mockImplementation(async (_account, _method, path: string) => {
    await held;
    return path.endsWith("?pdf=1") ? doc : review;
  });
  await act(() => render(<App />, host));
  try { expect(calledReview()).toEqual(reviewReads(1)); } finally { release(); }
  await vi.waitFor(() => expect(host.querySelector(".rev-line")?.textContent).toContain("Revision 1 of 1"), { timeout: 8_000 });
  expect(reviewPage()).toBe("2");
  const firstReview = host.querySelector(".rev-line");
  await vi.waitFor(() => expect(host.querySelector('.sr[role="status"]')?.textContent).toBe("Opened revision 1, page 2"));
  fx.request.mockClear();

  shell.send({ type: "command", name: "view.params", id: "again", args: delivery === "intent" ? { params: coldIntent } : { review: coldReview } });
  await vi.waitFor(() => {
    const reopened = host.querySelector(".rev-line");
    expect(reopened?.textContent).toContain("Revision 1 of 1");
    expect(reopened).not.toBe(firstReview);
    expect(reviewPage()).toBe("2");
    expect(calledReview()).toEqual(reviewReads(1));
  }, { timeout: 8_000 });
});

it("opens newer raw params queued before Reader mounts instead of replaying its older initial intent", async () => {
  const { mini, shell } = await bootDelivery(coldIntent);
  const newer = { review: { ...coldReview, revision: 2, page: 1 } };
  shell.send({ type: "command", name: "view.params", id: "waiting", args: { params: newer } });
  await vi.waitFor(() => expect(mini.view.params).toEqual(newer));
  const firstDoc = fixture(1, 2);
  const review = { ...view, revisions: [firstDoc.revision, second.revision] };
  fx.request.mockImplementation(async (_account, _method, path: string) => {
    if (path.includes("/revisions/1")) return firstDoc;
    return path.includes("/revisions/2") ? second : review;
  });
  await act(() => render(<App />, host));
  expect(calledReview()).toEqual(reviewReads(2));
  await vi.waitFor(() => expect(host.querySelector(".rev-line")?.textContent).toContain("Revision 2 of 2"), { timeout: 8_000 });
  expect(reviewPage()).toBe("1");
  fx.request.mockClear();

  // A modern command can include other top-level fields; only its canonical nested params designate the open.
  shell.send({ type: "command", name: "view.params", id: "wrapped", args: { params: coldIntent, review: newer.review } });
  await vi.waitFor(() => expect(calledReview()).toEqual(reviewReads(1)), { timeout: 8_000 });
  await vi.waitFor(() => expect(host.querySelector(".rev-line")?.textContent).toContain("Revision 1 of 2"), { timeout: 8_000 });
  expect(reviewPage()).toBe("2");
});

it("keeps a newer held raw PDF path instead of opening a cold review behind it", async () => {
  const { mini, shell } = await bootDelivery(coldIntent);
  fx.workspacePdf = must(fixture(1, 2).pdf);
  const newer = { path: "replacement.pdf", page: 2 };
  shell.send({ type: "command", name: "view.params", id: "file", args: { params: newer } });
  await vi.waitFor(() => expect(mini.view.params).toEqual(newer));
  await act(() => render(<App />, host));
  await vi.waitFor(() => expect(reviewPage()).toBe("2"), { timeout: 8_000 });
  expect(host.querySelector(".rev-line")).toBeNull();
  expect(calledReview()).toEqual([]);
});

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

it.each(["current", "different project", "different signed-in account", "changed hash", "denied", "denied discard", "foreign workspace prefix", "wrong owning workspace", "prefixed Portal workspace"] as const)("refreshes only authorized comments for the exact open Reader review (%s)", async scenario => {
  const denied = scenario === "denied" || scenario === "denied discard";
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
    throw new Error(`Unexpected Reader read: ${path}`);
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
  fx.actions.mockClear();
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
      if (denied) refuse(Object.assign(new Error("Document review not found."), { status: 404, code: "not_found" }));
      else complete(scenario === "changed hash" ? { ...updated, revisions: [{ ...first.revision, sha256: second.revision.sha256 }, second.revision] } : updated);
      await refreshed.catch(() => {});
    });
    await vi.waitFor(() => expect(refresh.disabled).toBe(false));
    if (scenario === "current") {
      expect(host.textContent).toContain("Teammate follow-up now available");
      expect(host.querySelector(".rev-line")?.textContent).toContain("Revision 1 of 2");
    } else expect(host.textContent).not.toContain("Teammate follow-up now available");
    if (denied) {
      expect(host.textContent).not.toContain("Original teammate comment");
      expect(host.textContent).toContain("Review comments are no longer available");
    } else if (scenario !== "different signed-in account") {
      expect(host.querySelector("#note-body")).toBe(note);
      expect(note.value).toBe("Unsent private draft");
    }
    expect(pageField()?.value).toBe("2");
    expect(fx.freshRequest).toHaveBeenCalledTimes(1);
    expect(fx.request).not.toHaveBeenCalled();
    if (denied) {
      const control = (label: string) => [...host.querySelectorAll("button")].find(button => button.textContent?.trim() === label);
      const close = host.querySelector<HTMLButtonElement>('button[aria-label="Close review"]');
      if (!close) throw new Error("Missing Reader close review control");
      await act(() => { close.focus(); close.click(); });
      expect(control("Keep editing")).toBeDefined();
      const discard = control("Discard and close");
      expect(discard).toBeDefined();
      expect(host.querySelector("#note-body")).toBeNull();
      expect(host.textContent).not.toContain("Original teammate comment");
      expect(fx.freshRequest).toHaveBeenCalledTimes(1);
      expect(fx.request).not.toHaveBeenCalled();
      expect(fx.actions).not.toHaveBeenCalled();
      if (scenario === "denied discard") {
        await act(() => discard?.click());
        expect(host.querySelector('aside[aria-label="Review"]')).toBeNull();
        expect(fx.freshRequest).toHaveBeenCalledTimes(1);
        return;
      }
      await act(() => control("Keep editing")?.click());
      expect(control("Discard and close")).toBeUndefined();
      expect(host.querySelector("#note-body")).toBeNull();
      expect(fx.freshRequest).toHaveBeenCalledTimes(1);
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

it.each(["older", "current"] as const)("keeps a confirmed Reader comment separate from its %s post-send review snapshot", async outcome => {
  const original = { ...fx.context };
  const account = "acct_fixture", workspace = "acct_fixture/ws_fixture", project = "prj_fixture";
  Object.assign(fx.context, { account, workspace, org: commentsScope.orgId, project });
  const device = new Map<string, unknown>();
  fx.historyKv = {
    get: vi.fn(async (key: string, scope: string) => {
      expect(scope).toBe(workspace);
      return device.get(key);
    }),
    compareExchange: vi.fn(async (key: string, before: unknown, after: unknown, scope: string) => {
      expect(scope).toBe(workspace);
      if (JSON.stringify(device.get(key)) !== JSON.stringify(before)) return false;
      if (after === undefined) device.delete(key); else device.set(key, after);
      return true;
    }),
  };
  const noteBody = "Fictional comment on page two";
  const submitted: Note = { ...sourceNote, id: "submitted-note", body: noteBody,
    anchor: { ...sourceNote.anchor, page: 2 }, cites: { ...sourceNote.cites, page: 2, text: "Revision 1, page 2" },
    reference: { ...sourceNote.reference, page: 2 } };
  const metadataPath = "/document-reviews/review";
  const writePath = `${metadataPath}/comments`;
  const initial: ReviewView = { ...view, review: { ...view.review, ...commentsScope, projectId: project },
    revisions: [reviewed.revision, second.revision], comments: [sourceNote], commentReceipts: 1 };
  const fresh: ReviewView = { ...initial, comments: [sourceNote, submitted] };
  const older: ReviewView = { ...initial, review: { ...initial.review, latestRevision: 1 }, revisions: [reviewed.revision], comments: [] };
  let finish!: (value: ReviewView) => void;
  const readback = new Promise<ReviewView>(resolve => { finish = resolve; });
  let read = 0;
  fx.request.mockImplementation(async (acct: string, method: string, path: string, body?: { requestId?: string }) => {
    expect(acct).toBe(account);
    if (method === "GET" && path === metadataPath) return read++ === 0 ? initial : readback;
    if (method === "GET" && path === `${metadataPath}/revisions/1?pdf=1`) return reviewed;
    if (method === "POST" && path === writePath) {
      expect(body?.requestId).toEqual(expect.any(String));
      return { requestId: body?.requestId, comment: submitted };
    }
    throw new Error(`Unexpected Reader fixture call: ${method} ${path}`);
  });
  const revision = () => host.querySelector(".rev-line")?.textContent;
  const receipt = "Comment added.";

  try {
    await act(async () => { render(<App />, host); });
    await open(1, 2);
    await vi.waitFor(() => expect(revision()).toContain("Revision 1 of 2"), { timeout: 8000 });
    const pdf = host.querySelector("main.stage .pages");
    const field = host.querySelector<HTMLTextAreaElement>("#note-body");
    if (!pdf || !field?.form) throw new Error("Missing the open Reader fixture or comment form");
    const form = field.form;
    expect(reviewPage()).toBe("2");
    fx.request.mockClear();
    await act(() => { field.value = noteBody; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await vi.waitFor(() => expect(fx.request.mock.calls.map(([, m, path]) => [m, path])).toEqual([["POST", writePath], ["GET", metadataPath]]));
    expect(fx.request.mock.calls[0]?.[3]).toMatchObject({ body: noteBody, revision: 1, page: 2, contentHash: reviewed.revision.sha256 });
    expect(host.textContent).toContain(receipt);
    expect(fx.freshRequest).not.toHaveBeenCalled();

    await act(async () => { finish(outcome === "older" ? older : fresh); await readback; });
    await vi.waitFor(() => expect(field.readOnly).toBe(false));
    expect(revision()).toContain("Revision 1 of 2");
    expect(host.textContent).toContain(sourceNote.body);
    expect(host.textContent).toContain(receipt);
    expect(host.querySelector("main.stage .pages")).toBe(pdf);
    expect(reviewPage()).toBe("2");
    expect(field.value).toBe("");
    expect(device.size).toBe(0);

    if (outcome === "older") {
      expect(host.textContent).not.toContain(noteBody);
      const refresh = [...host.querySelectorAll("button")].find(button => button.textContent?.trim() === "Refresh comments");
      if (!refresh) throw new Error("Missing the existing authorized readback control");
      fx.freshRequest.mockResolvedValueOnce(fresh);
      await act(async () => { refresh.click(); });
      await vi.waitFor(() => expect(host.textContent).toContain(noteBody));
      expect(fx.freshRequest).toHaveBeenCalledExactlyOnceWith("GET", hostReviewPath, undefined, { cache: "no-store" });
    } else {
      expect(host.textContent).toContain(noteBody);
      expect(fx.freshRequest).not.toHaveBeenCalled();
    }
    expect(host.querySelector("main.stage .pages")).toBe(pdf);
    expect(reviewPage()).toBe("2");
    expect(fx.request.mock.calls.map(([, m, path]) => [m, path])).toEqual([["POST", writePath], ["GET", metadataPath]]);
  } finally {
    finish(initial);
    Object.assign(fx.context, original);
  }
});

// The first review link cold-loads the lazily imported review panel and pdf.js's 1.3 MB worker module (~0.7s alone, several
// times that on a loaded machine), which would otherwise land inside the first test's 1s vi.waitFor: load both once here.
beforeAll(async () => {
  await import("../src/ReviewPanel");
  const { openPdf } = await import("../src/pdf");
  await (await openPdf(synthPdf([{ lines: ["Warm-up."] }]))).destroy();
}, 30_000);
beforeEach(() => { document.body.append(host); fx.request.mockReset(); fx.freshRequest.mockReset(); fx.actions.mockClear(); fx.workspacePdf = ""; });
afterEach(async () => {
  await act(async () => { render(null, host); });
  host.remove(); fx.commands.clear();
  deliveryShell?.close(); deliveryShell = undefined; fx.deliverySdk = undefined;
  delete fx.context.org; delete fx.context.project; fx.historyKv = undefined;
});

async function open(revision: number, page = 1) {
  await act(async () => {
    const command = fx.commands.get("command");
    if (!command) throw new Error("Reader not listening for review links");
    command({ name: "view.params", args: { review: { reviewId: "review", revision, page } } });
  });
}


it.each(["Escape", "the close button", "focus already outside"] as const)(
  "moves focus out of a loaded Reader review on %s without moving it away from another control", async how => {
    fx.request.mockImplementation(async (_account, method: string, path: string) => {
      expect(method).toBe("GET");
      return path.endsWith("?pdf=1") ? first : view;
    });
    await act(() => render(<App />, host));
    await open(1);
    await vi.waitFor(() => expect(host.querySelector(".rev-line")?.textContent).toContain("Revision 1 of 2"), { timeout: 8000 });
    const close = must(host.querySelector<HTMLButtonElement>('aside.review button[aria-label="Close review"]'));
    const toolbar = must(host.querySelector<HTMLButtonElement>('button[aria-label="More"]'));
    const pageField = must(host.querySelector<HTMLInputElement>(".pageno input"));
    const reads = fx.request.mock.calls.slice();
    await act(() => {
      (how === "focus already outside" ? pageField : close).focus();
      if (how === "Escape") close.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      else close.click();
    });
    expect(host.querySelector("aside.review")).toBeNull();
    expect(document.activeElement).toBe(how === "focus already outside" ? pageField : toolbar);
    expect(reviewPage()).toBe("1");
    expect(fx.request.mock.calls).toEqual(reads);
  },
);

const movedText = "Confirm the date.";
const olderReviewed = fixture(1, 2, page => page === 2 ? movedText : "Earlier introduction.");
const laterReviewed = fixture(2, 3, page => page === 3 ? `${movedText} ${movedText}` : `Revised introduction ${page}`);
const earlierFeedback: Note = {
  ...sourceNote, contentHash: olderReviewed.revision.sha256, body: "Teammate feedback on the earlier copy",
  anchor: { kind: "passage", page: 2, quote: movedText, prefix: null, suffix: null },
  outdated: true, onLatest: { revision: 2, state: "moved", pages: [3] },
  cites: { revision: 1, contentHash: olderReviewed.revision.sha256, page: 2, quote: movedText, text: "Original citation, revision 1 page 2" },
  reference: { reviewId: "review", revision: 1, page: 2, quote: movedText },
};
const expectedMatch = "View matching page 3 in this revision";
const matchingLinks = () => [...host.querySelectorAll("button")].filter(button => button.textContent?.trim().startsWith("View matching page "));
const pageNumber = () => host.querySelector<HTMLInputElement>(".pageno input")?.value;
const mappedFixture: ReviewView = {
  ...view, review: { ...view.review, ...commentsScope, projectId: "prj_fixture" },
  revisions: [olderReviewed.revision, laterReviewed.revision], comments: [earlierFeedback],
};

async function withMappedReview(run: () => Promise<void>, result = mappedFixture) {
  const context = { ...fx.context };
  Object.assign(fx.context, { account: "acct_fixture", workspace: "acct_fixture/ws_fixture", org: "org_fixture", project: "prj_fixture" });
  fx.request.mockImplementation(async (account: string, method: string, path: string) => {
    expect(account).toBe("acct_fixture");
    expect(method).toBe("GET");
    if (path === "/document-reviews/review") return result;
    if (path === "/document-reviews/review/revisions/2?pdf=1") return laterReviewed;
    throw new Error(`Unexpected Reader request: ${path}`);
  });
  try {
    await act(async () => { render(<App />, host); });
    await open(2);
    await vi.waitFor(() => expect(host.querySelector(".rev-line")?.textContent).toContain("Revision 2 of 2"), { timeout: 8000 });
    expect(host.textContent).toContain(earlierFeedback.body);
    expect(pageNumber()).toBe("1");
    fx.request.mockClear();
    fx.actions.mockClear();
    await run();
  } finally { Object.assign(fx.context, context); }
}

it("follows the one matching page in the already open revision and keeps the original citation and private drafts", async () => {
  const pane = () => host.querySelector<HTMLElement>("main.stage");
  const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const page = Number(this.dataset.page);
    return new DOMRect(0, page ? 100 + (page - 1) * 600 - (pane()?.scrollTop ?? 0) : 0, 800, 500);
  });
  try {
    await withMappedReview(async () => {
      await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "r", bubbles: true, cancelable: true })); });
      await vi.waitFor(() => { expect(host.querySelector('.rpage[data-page="1"]')).not.toBeNull(); expect(pane()?.scrollTop).toBe(0); }, { timeout: 8000 });
      const draft = host.querySelector<HTMLTextAreaElement>("#note-body");
      const citation = host.querySelector<HTMLButtonElement>(`button[aria-label="Go to ${earlierFeedback.cites.text}"]`);
      const reply = citation?.closest("li")?.querySelector<HTMLInputElement>('input[name="reply"]');
      if (!draft || !citation || !reply) throw new Error("The review draft and the original citation must both be in this visit");
      await act(() => {
        draft.value = "My unsent comment on page one";
        draft.dispatchEvent(new Event("input", { bubbles: true }));
        reply.value = "My unsent reply to the earlier note";
        reply.dispatchEvent(new Event("input", { bubbles: true }));
      });
      const links = matchingLinks();
      expect(links.map(link => link.textContent?.trim())).toEqual([expectedMatch]);
      await act(() => { must(links[0]).click(); });

      expect(pageNumber()).toBe("3");
      await vi.waitFor(() => expect(pane()?.scrollTop).toBe(1300 - READING_LINE));
      expect(host.querySelector(".rev-line")?.textContent).toContain("Revision 2 of 2");
      expect(host.textContent).toContain("Draft is on revision 2, page 1. Return there before sending.");
      expect(host.querySelector("#note-body")).toBe(draft);
      expect(draft.value).toBe("My unsent comment on page one");
      expect(reply.value).toBe("My unsent reply to the earlier note");
      expect(citation.isConnected).toBe(true);
      expect(citation.textContent).toBe(earlierFeedback.cites.text);
      expect(host.querySelector(".fallback")).toBeNull();
      expect(fx.request).not.toHaveBeenCalled();
      expect(fx.freshRequest).not.toHaveBeenCalled();
      expect(fx.actions).not.toHaveBeenCalled();
    });
  } finally { rect.mockRestore(); }
}, 20_000);

it("does not offer a matching-page jump for ambiguous, removed, unknown, out-of-bounds, or other revision mappings", async () => {
  const mappings: Note["onLatest"][] = [
    { revision: 2, state: "moved", pages: [2, 3] },
    { revision: 2, state: "moved", pages: [3, 3] },
    { revision: 2, state: "not_found", pages: [] },
    { revision: 2, state: "unknown", pages: [], reason: "revision_unavailable" },
    { revision: 2, state: "moved", pages: [4] },
    { revision: 3, state: "moved", pages: [3] },
  ];
  await withMappedReview(async () => {
    expect(matchingLinks()).toEqual([]);
    expect(pageNumber()).toBe("1");
    expect(host.querySelectorAll('button[aria-label^="Go to Original citation"]')).toHaveLength(mappings.length);
    expect(fx.request).not.toHaveBeenCalled();
    expect(fx.freshRequest).not.toHaveBeenCalled();
    expect(fx.actions).not.toHaveBeenCalled();
  }, { ...mappedFixture, comments: mappings.map((onLatest, i) => ({ ...earlierFeedback, id: `control-${i}`, onLatest })) });
});

it.each(["changed digest", "unreadable revision", "other project", "inconsistent PDF page count"] as const)("hides the matching jump when the open PDF identity is not proved (%s)", async condition => {
  const meta = {
    ...laterReviewed.revision,
    sha256: condition === "changed digest" ? olderReviewed.revision.sha256 : laterReviewed.revision.sha256,
    readable: condition !== "unreadable revision",
    pages: condition === "inconsistent PDF page count" ? 2 : 3,
  };
  const review = { ...mappedFixture.review, ...(condition === "other project" ? { projectId: "prj_other" } : {}) };
  await withMappedReview(async () => {
    expect(matchingLinks()).toEqual([]);
    expect(pageNumber()).toBe("1");
    expect(fx.request).not.toHaveBeenCalled();
    expect(fx.freshRequest).not.toHaveBeenCalled();
  }, { ...mappedFixture, review, revisions: [olderReviewed.revision, meta] });
});

it.each(["account", "project", "review visit"] as const)("ignores a held matching-page control after the %s changes", async scope => {
  await withMappedReview(async () => {
    const held = matchingLinks()[0];
    expect(held?.textContent?.trim()).toBe(expectedMatch);
    if (!held) throw new Error("No matching-page control");
    if (scope === "account") fx.context.account = "acct_other";
    else if (scope === "project") fx.context.project = "prj_other";
    else await act(() => { host.querySelector<HTMLButtonElement>('button[aria-label="Close review"]')?.click(); });
    await act(() => { held.click(); });
    expect(pageNumber()).toBe("1");
    expect(fx.request).not.toHaveBeenCalled();
    expect(fx.freshRequest).not.toHaveBeenCalled();
    expect(fx.actions).not.toHaveBeenCalled();
  });
});

it("blocks an earlier matching-page control while another PDF revision is opening", async () => {
  await withMappedReview(async () => {
    const held = matchingLinks()[0];
    expect(held?.textContent?.trim()).toBe(expectedMatch);
    if (!held) throw new Error("No matching-page control");
    let finish!: (revision: RevisionPages) => void;
    const download = new Promise<RevisionPages>(resolve => { finish = resolve; });
    fx.request.mockImplementation(async (_account: string, method: string, path: string) => {
      expect(method).toBe("GET");
      if (path.endsWith("/revisions/1?pdf=1")) return download;
      if (path === "/document-reviews/review") return mappedFixture;
      throw new Error(`Unexpected Reader request: ${path}`);
    });
    try {
      await open(1);
      expect(fx.request).toHaveBeenCalledTimes(2);
      expect(host.querySelector(".rev-line")?.textContent).toContain("Revision 2 of 2");
      expect(pageNumber()).toBe("1");
      await act(() => { held.click(); });
      expect(pageNumber()).toBe("1");
      expect(fx.request).toHaveBeenCalledTimes(2);
      expect(fx.freshRequest).not.toHaveBeenCalled();
      expect(fx.actions).not.toHaveBeenCalled();
    } finally {
      await act(async () => { finish(olderReviewed); await download; });
      await vi.waitFor(() => expect(host.querySelector(".rev-line")?.textContent).toContain("Revision 1 of 2"));
    }
  });
});

it.each(["newer revision", "denied readback"] as const)("retires the matching page when comment refresh reports a %s", async result => {
  await withMappedReview(async () => {
    const held = matchingLinks()[0];
    const refresh = [...host.querySelectorAll("button")].find(button => button.textContent?.trim() === "Refresh comments");
    expect(held?.textContent?.trim()).toBe(expectedMatch);
    if (!held || !refresh) throw new Error("The current review controls are missing");
    if (result === "denied readback") fx.freshRequest.mockRejectedValueOnce(Object.assign(new Error("Document review not found."), { status: 404 }));
    else fx.freshRequest.mockResolvedValueOnce({
      ...mappedFixture, review: { ...mappedFixture.review, latestRevision: 3 },
      revisions: [...mappedFixture.revisions, fixture(3).revision],
      comments: [{ ...earlierFeedback, onLatest: { revision: 3, state: "moved", pages: [1] } }],
    });
    await act(async () => { refresh.click(); });
    await vi.waitFor(() => expect(host.textContent).toContain(result === "denied readback" ? "Review comments are no longer available" : "Revision 2 of 3"));
    expect(matchingLinks()).toEqual([]);
    await act(() => { held.click(); });
    expect(pageNumber()).toBe("1");
    expect(fx.request).not.toHaveBeenCalled();
    expect(fx.freshRequest).toHaveBeenCalledExactlyOnceWith("GET", hostReviewPath, undefined, { cache: "no-store" });
    expect(fx.actions).not.toHaveBeenCalled();
  });
});


const historySource = fixture(3, 2, page => `Current revision page ${page}`);
const historyTarget = fixture(2, 2, page => `Uncommented earlier revision page ${page}`);
const historyRecord: ReviewView = {
  ...mappedFixture,
  review: { ...mappedFixture.review, latestRevision: 3 },
  revisions: [{ ...olderReviewed.revision, readable: false }, historyTarget.revision, historySource.revision],
  comments: [earlierFeedback],
};
const historyFiles = (target = historyTarget) => ({ ...target, review: { id: "review", projectId: "prj_fixture" } });
const historyPdfPath = `${hostReviewPath}/revisions/2?pdf=1`;
const historyChoice = () => [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Open revision 2");
const historyDetails = () => host.querySelector<HTMLDetailsElement>('[aria-label="Earlier revisions"]');
const historyDraft = () => must(host.querySelector<HTMLTextAreaElement>("#note-body"));

async function withEarlierReview(run: () => Promise<void>, record = historyRecord) {
  const context = { ...fx.context };
  Object.assign(fx.context, { account: "acct_fixture", workspace: "acct_fixture/ws_fixture", org: "org_fixture", project: "prj_fixture" });
  fx.historyKv = { get: vi.fn().mockResolvedValue(undefined), compareExchange: vi.fn(async () => { throw new Error("An earlier-revision read should not persist a draft."); }) };
  fx.request.mockImplementation(async (account: string, method: string, path: string) => {
    expect(account).toBe("acct_fixture");
    expect(method).toBe("GET");
    if (path === "/document-reviews/review") return record;
    if (path === "/document-reviews/review/revisions/3?pdf=1") return historySource;
    throw new Error(`Unexpected ordinary review read: ${path}`);
  });
  try {
    await act(async () => { render(<App />, host); });
    await open(3, 2);
    await vi.waitFor(() => expect(host.querySelector(".rev-line")?.textContent).toContain("Revision 3 of 3"), { timeout: 8000 });
    expect(pageNumber()).toBe("2");
    fx.request.mockClear();
    fx.freshRequest.mockClear();
    fx.actions.mockClear();
    await run();
  } finally { Object.assign(fx.context, context); }
}

const expandEarlier = async () => {
  const details = historyDetails();
  expect(details?.querySelector("summary")?.textContent?.trim()).toBe("Earlier revisions");
  expect(details?.open).toBe(false);
  await act(() => { if (details) details.open = true; });
  expect(fx.request).not.toHaveBeenCalled();
  expect(fx.freshRequest).not.toHaveBeenCalled();
};
const chooseEarlier = async () => {
  const choice = historyChoice();
  expect(choice?.disabled).toBe(false);
  if (!choice) throw new Error("No exact historical revision control");
  await act(async () => { choice.click(); choice.click(); });
};
const earlierReplies = (revision: RevisionPages | Promise<RevisionPages> = historyTarget, record = historyRecord) => {
  fx.freshRequest.mockImplementation(async (method: string, path: string, body: unknown, options: RequestInit) => {
    expect([method, body, options]).toEqual(["GET", undefined, { cache: "no-store" }]);
    if (path === historyPdfPath) return historyFiles(await revision);
    if (path === hostReviewPath) return record;
    throw new Error(`Unexpected fresh review read: ${path}`);
  });
};
const checkEarlierCalls = () => {
  expect(fx.freshRequest.mock.calls.map((call: unknown[]) => call[1]).sort()).toEqual([hostReviewPath, historyPdfPath].sort());
  expect(fx.request).not.toHaveBeenCalled();
  expect(fx.actions).not.toHaveBeenCalled();
  expect(fx.historyKv?.compareExchange).not.toHaveBeenCalled();
};


it.each(["current project", "different project", "outside focus"] as const)("returns to a private draft on the already-open PDF only for its %s", async scope => {
  await withEarlierReview(async () => {
    const draft = historyDraft();
    await act(() => {
      draft.value = "Private wording from page two";
      draft.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "p", bubbles: true, cancelable: true })); });
    expect(pageNumber()).toBe("1");
    expect(draft.readOnly).toBe(true);
    const back = [...host.querySelectorAll("button")].find(button => button.textContent?.trim() === "Return to draft page");
    if (!back) throw new Error("No exact draft page control in this review");
    const outside = host.querySelector<HTMLButtonElement>('button[aria-label="More"]');
    if (!outside) throw new Error("No separate Reader control");
    const focused = scope === "outside focus" ? outside : back;
    focused.focus();
    expect(document.activeElement).toBe(focused);
    // This is still the visual state of the old pane, but a change of project precedes the delayed click.
    if (scope === "different project") fx.context.project = "other-fixture-project";
    // A temporary Portal outage must not prevent local movement inside the same PDF.
    fx.request.mockRejectedValue(new Error("Fixture Portal unavailable"));
    await act(async () => { back.click(); });
    expect(fx.request).not.toHaveBeenCalled();
    expect(fx.freshRequest).not.toHaveBeenCalled();
    expect(fx.actions).not.toHaveBeenCalled();
    expect(fx.historyKv?.compareExchange).not.toHaveBeenCalled();
    expect(pageNumber()).toBe(scope === "different project" ? "1" : "2");
    expect(host.querySelector(".rev-line")?.textContent).toContain("Revision 3 of 3");
    expect(historyDraft()).toBe(draft);
    expect(draft.value).toBe("Private wording from page two");
    expect(draft.readOnly).toBe(scope === "different project");
    expect(back.isConnected).toBe(scope === "different project");
    expect(document.activeElement).toBe(scope === "current project" ? draft : focused);
  });
});

it.each(["current project", "different project"] as const)("returns to a kept draft page in the open verified PDF only for its %s", async scope => {
  await withEarlierReview(async () => {
    const findButton = (label: string) => [...host.querySelectorAll("button")].find(button => button.textContent?.trim() === label);
    const draft = historyDraft();
    fx.historyKv?.compareExchange.mockResolvedValueOnce(true);
    await act(() => {
      draft.value = "A private device draft from page two";
      draft.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const keep = findButton("Keep draft on device");
    if (!keep) throw new Error("Missing Keep draft on device");
    await act(() => keep.click());
    await vi.waitFor(() => expect(findButton("Restore saved draft")?.disabled).toBe(false));
    expect(fx.historyKv?.compareExchange).toHaveBeenCalledTimes(1);
    await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "p", bubbles: true, cancelable: true })); });
    expect(pageNumber()).toBe("1");
    const back = findButton("Return to saved draft page 2");
    if (!back) throw new Error("Missing saved draft page");
    if (scope === "different project") fx.context.project = "other-fixture-project";
    fx.request.mockRejectedValue(new Error("Fixture Portal unavailable"));
    await act(() => { back.click(); });
    expect(pageNumber()).toBe(scope === "current project" ? "2" : "1");
    expect(fx.request).not.toHaveBeenCalled();
    expect(fx.freshRequest).not.toHaveBeenCalled();
    expect(fx.actions).not.toHaveBeenCalled();
    expect(fx.historyKv?.compareExchange).toHaveBeenCalledTimes(1);
    expect(historyDraft()).toBe(draft);
    expect(draft.value).toBe("");
    if (scope === "current project") expect(findButton("Restore saved draft")?.disabled).toBe(false);
  });
});

it("opens an exact uncommented earlier PDF from a clean review, without any request for disclosure or sending", async () => {
  await withEarlierReview(async () => {
    earlierReplies();
    await expandEarlier();
    expect(historyDetails()?.textContent).toContain("Revision 1 unavailable");
    expect([...historyDetails()?.querySelectorAll("button") ?? []].some(b => b.textContent?.trim() === "Open revision 1")).toBe(false);
    expect(historyRecord.comments.some(n => n.revision === 2)).toBe(false);
    await chooseEarlier();
    await vi.waitFor(() => expect(host.querySelector(".rev-line")?.textContent).toContain("Revision 2 of 3"), { timeout: 8000 });
    expect(pageNumber()).toBe("1");
    checkEarlierCalls();
  });
});

it.each(["comment", "reply", "unfinished composition"] as const)("keeps an open %s in the current PDF without starting a historical read", async draftType => {
  await withEarlierReview(async () => {
    await expandEarlier();
    const field = draftType === "reply" ? must(host.querySelector<HTMLInputElement>('input[name="reply"]')) : historyDraft();
    if (draftType === "unfinished composition") await act(() => { field.dispatchEvent(new Event("compositionstart", { bubbles: true })); });
    else await act(() => { field.value = "Private work"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    const choice = historyChoice();
    expect(choice).toBeDefined();
    if (draftType !== "unfinished composition") expect(choice?.disabled).toBe(true);
    await act(() => { choice?.click(); });
    expect(pageNumber()).toBe("2");
    if (draftType !== "unfinished composition") expect(field.value).toBe("Private work");
    expect(fx.request).not.toHaveBeenCalled();
    expect(fx.freshRequest).not.toHaveBeenCalled();
    expect(fx.historyKv?.compareExchange).not.toHaveBeenCalled();
  });
});

it("can open an earlier revision after an empty composition ends, without inventing a draft", async () => {
  await withEarlierReview(async () => {
    await expandEarlier();
    earlierReplies();
    const field = historyDraft();
    const choice = historyChoice();
    if (!choice) throw new Error("No clean historical revision control");
    await act(() => {
      field.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      field.dispatchEvent(new Event("compositionend", { bubbles: true }));
      choice.click();
    });
    await vi.waitFor(() => expect(host.querySelector(".rev-line")?.textContent).toContain("Revision 2 of 3"), { timeout: 8000 });
    checkEarlierCalls();
  });
});

it("does not replace the current PDF when a private draft is typed during the earlier read", async () => {
  await withEarlierReview(async () => {
    let finish!: (v: RevisionPages) => void;
    const deferred = new Promise<RevisionPages>(resolve => { finish = resolve; });
    earlierReplies(deferred);
    await expandEarlier();
    await chooseEarlier();
    expect(pageNumber()).toBe("2");
    const note = historyDraft();
    await act(() => { note.value = "My new private draft"; note.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { finish(historyTarget); await deferred; });
    await vi.waitFor(() => expect(host.textContent).toContain("The earlier revision was not opened."));
    expect(pageNumber()).toBe("2");
    expect(historyDraft()).toBe(note);
    expect(note.value).toBe("My new private draft");
    expect(host.querySelector(".rev-line")?.textContent).toContain("Revision 3 of 3");
    checkEarlierCalls();
  });
});

it.each(["payload digest", "changed bytes", "withdrawn metadata", "wrong account project"] as const)("keeps the current PDF when the exact earlier read fails (%s)", async issue => {
  await withEarlierReview(async () => {
    const target = issue === "payload digest" ? { ...historyTarget, revision: { ...historyTarget.revision, sha256: historySource.revision.sha256 } }
      : issue === "changed bytes" ? { ...historyTarget, pdf: historySource.pdf } : historyTarget;
    const result = issue === "wrong account project" ? { ...historyRecord, review: { ...historyRecord.review, projectId: "other" } }
      : issue === "withdrawn metadata" ? { ...historyRecord, revisions: historyRecord.revisions.map(r => r.revision === 2 ? { ...r, readable: false } : r) }
      : historyRecord;
    earlierReplies(target, result);
    await expandEarlier();
    await chooseEarlier();
    await vi.waitFor(() => expect(host.textContent).toContain("Could not open that exact revision."));
    expect(host.querySelector(".rev-line")?.textContent).toContain("Revision 3 of 3");
    expect(pageNumber()).toBe("2");
    checkEarlierCalls();
  });
});

it("uses normal clean-document error recovery if matching historical bytes cannot render as a PDF", async () => {
  const bytes = Buffer.from("%PDF-1.7\nAn incomplete synthetic document.");
  const revision = { ...historyTarget.revision, bytes: bytes.byteLength, sha256: createHash("sha256").update(bytes).digest("hex") };
  const cleanRecord = { ...historyRecord, revisions: historyRecord.revisions.map(r => r.revision === 2 ? revision : r) };
  await withEarlierReview(async () => {
    earlierReplies({ ...historyTarget, revision, pdf: bytes.toString("base64") }, cleanRecord);
    await expandEarlier();
    await chooseEarlier();
    await vi.waitFor(() => expect(host.querySelector(".reader")?.getAttribute("data-status")).toBe("error"), { timeout: 8000 });
    expect(host.textContent).toContain("This PDF could not be opened.");
    const back = [...host.querySelectorAll("button")].find(button => button.textContent?.trim() === "Back");
    if (!back) throw new Error("Normal Reader error recovery is missing");
    expect(host.textContent).not.toContain("Opened revision 2");
    await act(() => { back.click(); });
    expect(host.querySelector(".reader")?.getAttribute("data-status")).toBe("idle");
    checkEarlierCalls();
  }, cleanRecord);
});

it.each(["project switch", "closed panel", "manual page move"] as const)("drops a held earlier PDF result on %s", async change => {
  await withEarlierReview(async () => {
    let finish!: (v: RevisionPages) => void;
    const deferred = new Promise<RevisionPages>(resolve => { finish = resolve; });
    earlierReplies(deferred);
    await expandEarlier();
    await chooseEarlier();
    if (change === "project switch") fx.context.project = "other";
    else if (change === "closed panel") await act(() => { host.querySelector<HTMLButtonElement>('button[aria-label="Close review"]')?.click(); });
    else await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "p", bubbles: true, cancelable: true })); });
    await act(async () => { finish(historyTarget); await deferred; });
    expect(host.querySelector(".rev-line")?.textContent ?? "").not.toContain("Revision 2 of 3");
    expect(pageNumber()).toBe(change === "manual page move" ? "1" : "2");
    checkEarlierCalls();
  });
});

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

it.each(["no PDF", "a workspace PDF"] as const)(
  "leaves %s unchanged when a review link receives the wrong numbered revision", async initial => {
    const status = () => host.querySelector(".reader")?.getAttribute("data-status");
    let wrong = true;
    fx.request.mockImplementation(async (_account: string, method: string, path: string) => {
      if (method !== "GET") throw new Error("This review fixture only reads");
      if (path === "/me") return { orgs: [] };
      if (path === "/document-reviews/review") return { ...view, revisions: [olderReviewed.revision, second.revision] };
      if (path === "/document-reviews/review/revisions/1?pdf=1") return wrong ? second : olderReviewed;
      throw new Error(`Unexpected fixture route ${path}`);
    });
    await act(async () => { render(<App />, host); });
    if (initial === "a workspace PDF") {
      fx.workspacePdf = fixture(1, 3).pdf!;
      await act(() => {
        fx.commands.get("command")?.({ name: "view.params", args: { path: "replacement.pdf", page: 3 } });
      });
      await vi.waitFor(() => expect(status()).toBe("ready"), { timeout: 8000 });
      expect(pageNumber()).toBe("3");
    } else if (status() !== "idle") {
      // Reader's shared session can still hold the synthetic PDF from the preceding test.
      await act(() => host.querySelector<HTMLButtonElement>('button[aria-label="More"]')?.click());
      const close = [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Close PDF");
      if (!close) throw new Error("Missing PDF close control");
      await act(() => close.click());
      expect(status()).toBe("idle");
    }
    await open(1, 2);
    const retry = await vi.waitFor(() => {
      expect(host.textContent).toContain("The Portal returned a different revision. Reader did not open it.");
      return [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry opening review");
    });
    if (!retry) throw new Error("Missing exact review Retry");
    expect(status()).toBe(initial === "a workspace PDF" ? "ready" : "idle");
    expect(pageNumber()).toBe(initial === "a workspace PDF" ? "3" : undefined);
    expect(calledReview()).toEqual(reviewReads(1));
    wrong = false;
    await act(() => { retry.click(); retry.click(); });
    await vi.waitFor(() => expect(host.querySelector(".rev-line")?.textContent).toContain("Revision 1 of 2"), { timeout: 8000 });
    expect(pageNumber()).toBe("2");
    expect(calledReview()).toEqual([...reviewReads(1), ...reviewReads(1)]);
    expect(fx.request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
  },
);

it.each(["same workspace", "different workspace"] as const)("retries the exact review link after a temporary opening failure only in its %s", async scope => {
  const failed = "Review link temporarily unavailable";
  const attempt = await mountWithSlowFirst(false);
  await act(async () => attempt.reject(new Error(failed)));
  await vi.waitFor(() => expect(host.textContent).toContain(failed));
  const retry = [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry opening review");
  expect(retry).toBeDefined();
  const before = fx.request.mock.calls.length;
  fx.request.mockImplementation(async (_account: string, method: string, path: string) => {
    if (method !== "GET") throw new Error("This retry must be read-only");
    if (path === "/me") return { orgs: [] };
    if (path === "/document-reviews/review") return view;
    if (path === "/document-reviews/review/revisions/1?pdf=1") return olderReviewed;
    throw new Error(`Unexpected retry route ${path}`);
  });
  if (scope === "different workspace") {
    const previous = fx.context.workspace;
    try {
      fx.context.workspace = "other-fixture-workspace";
      await act(() => { retry?.click(); });
      expect(fx.request.mock.calls).toHaveLength(before);
    } finally { fx.context.workspace = previous; }
    return;
  }
  await act(() => { retry?.click(); retry?.click(); });
  await vi.waitFor(() => expect(host.querySelector(".rev-line")?.textContent).toContain("Revision 1 of 2"));
  expect(pageNumber()).toBe("1");
  expect(host.textContent).not.toContain(failed);
  const resumed = fx.request.mock.calls.slice(before);
  expect(resumed.every(([, method]) => method === "GET")).toBe(true);
  expect(resumed.filter(([, , path]) => path !== "/me").map(([, method, path]) => [method, path])).toEqual([
    ["GET", "/document-reviews/review/revisions/1?pdf=1"], ["GET", "/document-reviews/review"],
  ]);
  expect(fx.freshRequest).not.toHaveBeenCalled();
});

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
    await vi.waitFor(() => { expect(host.querySelector('.rpage[data-page="1"]')).not.toBeNull(); expect(pane()?.scrollTop).toBe(0); }, { timeout: 8000 });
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
    if (method === "GET" && path === `${createdPath}/revisions/1?pdf=1`) return shared;
    if (method === "GET" && path === "/document-reviews/review") return view;
    if (method === "GET" && path === "/document-reviews/review/revisions/1?pdf=1") return link;
    if (method === "GET" && path === "/document-reviews/review/revisions/2?pdf=1") return second;
    throw new Error(`Unexpected route ${method} ${path}`);
  });
  const loadPdf = async (name: string, bytes = synthPdf([{ lines: [name] }])) => {
    const input = must(host.querySelector<HTMLInputElement>('input[type="file"]'));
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
    method === "GET" && (path === createdPath || String(path).startsWith(`${createdPath}/`)));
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
        ["fixture", "GET", `${createdPath}/revisions/1?pdf=1`],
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


it.each(["second", "missing", "duplicate"] as const)("continues a named same-page Portal note into Reader (%s)", async (answer) => {
  Object.assign(fx.context, { account: "acct_fixture", workspace: "acct_fixture/ws_fixture", org: "org_fixture", project: "prj_fixture" });
  const mk = (id: string, name: string, body: string): Note => ({
    ...sourceNote, id, body, author: { id: `author_${id}`, name },
    reference: { ...sourceNote.reference, commentId: id },
  });
  const firstNote = mk("note_1", "Nia", "Check the chart captions");
  const secondNote = mk("note_2", "Theo", "Review the specific legend");
  const review: ReviewView = { ...view, review: { ...view.review, ...commentsScope, projectId: "prj_fixture", latestRevision: 1 },
    revisions: [reviewed.revision], comments: [firstNote, secondNote] };
  let current = review;
  fx.request.mockImplementation(async (account: string, method: string, path: string) => {
    expect(account).toBe("acct_fixture"); expect(method).toBe("GET");
    if (path === "/document-reviews/review") return current;
    if (path === "/document-reviews/review/revisions/1?pdf=1") return reviewed;
    throw new Error(`Unexpected Reader operation: ${path}`);
  });
  const boot = { intent: "open.review", data: { review: { reviewId: "review", revision: 1, page: 1 } }, from: "dev.mini.portal" };
  const { shell } = await bootDelivery(boot);
  await act(() => render(<App />, host));
  const rows = () => [...host.querySelectorAll<HTMLElement>("ul.notes li")];
  const privateReply = () => rows().find(row => row.textContent?.includes(firstNote.body))?.querySelector<HTMLInputElement>('input[name="reply"]');
  await vi.waitFor(() => expect(rows()).toHaveLength(2), { timeout: 8_000 });
  const held = must(privateReply(), "first note's reply");
  const unsent = "Private wording not yet sent";
  await act(() => { held.value = unsent; held.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(privateReply()?.value).toBe(unsent);
  expect(host.textContent).not.toContain("Linked review note");
  current = { ...review, comments: answer === "missing" ? [firstNote] :
    answer === "duplicate" ? [firstNote, secondNote, { ...secondNote, body: "Duplicated record" }] : review.comments };
  // This is the same nested params shape the existing Portal note button sends, delivered through the real SDK listener.
  fx.request.mockClear();
  const marked = () => rows().filter(row => row.textContent?.includes("Linked review note"));
  await act(() => shell.send({ type: "command", id: "note", name: "view.params", args: {
    params: { ...boot, data: { review: secondNote.reference } },
  } }));
  await vi.waitFor(() => {
    expect(rows()).toHaveLength(current.comments.length);
    expect(calledReview()).toEqual([
      ["acct_fixture", "GET", "/document-reviews/review/revisions/1?pdf=1"],
      ["acct_fixture", "GET", "/document-reviews/review"],
    ]);
    expect(reviewPage()).toBe("1");
    expect(privateReply()?.value).toBe(unsent);
    if (answer === "second") {
      expect(marked()).toHaveLength(1);
      expect(marked()[0]?.textContent).toContain(secondNote.body);
      expect(marked()[0]?.textContent).not.toContain(firstNote.body);
    } else {
      expect(marked()).toHaveLength(0);
      expect(host.textContent).toContain("Reader couldn’t confirm the linked note in this review.");
    }
  }, { timeout: 8_000 });
  const reveal = [...host.querySelectorAll("button")].find(button => button.textContent?.trim() === "Show linked note");
  if (answer === "second") {
    const row = must(marked()[0], "linked row");
    const focusedReply = must(privateReply(), "existing unsent reply");
    const scrolled = vi.spyOn(row, "scrollIntoView");
    focusedReply.focus();
    focusedReply.setSelectionRange(2, 7, "backward");
    await act(() => must(reveal, "Show linked note").click());
    expect(scrolled).toHaveBeenCalledExactlyOnceWith({ block: "nearest", inline: "nearest" });
    expect(document.activeElement).toBe(focusedReply);
    expect([focusedReply.value, focusedReply.selectionStart, focusedReply.selectionEnd, focusedReply.selectionDirection]).toEqual([unsent, 2, 7, "backward"]);
    const close = must(host.querySelector<HTMLButtonElement>('button[aria-label="Close review"]'));
    await act(() => close.click());
    const keep = [...host.querySelectorAll("button")].find(button => button.textContent?.trim() === "Keep editing");
    await act(() => must(keep, "Keep editing").click());
    expect(privateReply()?.value).toBe(unsent);
    const pageButton = (label: string) => must(host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`), label);
    await act(() => pageButton("Next page").click());
    await vi.waitFor(() => expect(reviewPage()).toBe("2"));
    await act(() => pageButton("Previous page").click());
    await vi.waitFor(() => expect(reviewPage()).toBe("1"));
    expect(marked()).toHaveLength(0);
    expect(privateReply()?.value).toBe(unsent);
    scrolled.mockRestore();
  } else expect(reveal).toBeUndefined();
  expect(fx.request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
});


it("uses the complete Portal comment ID or falls back to the ordinary PDF without a note cue", () => {
  const pdf = { reviewId: "review", revision: 1, page: 1 };
  const legacy = `drc_${"a".repeat(32)}`;
  const keyed = `drc_r_${"b".repeat(64)}`;
  const max = "x".repeat(80);
  for (const commentId of [legacy, keyed, max]) {
    expect(reviewTarget({ data: { review: { ...pdf, commentId } } })).toEqual({ ...pdf, commentId });
  }
  for (const commentId of [`${max}x`, "", ` ${legacy}`, `${legacy} `, "not/an/id", 123]) {
    expect(reviewTarget({ data: { review: { ...pdf, commentId } } })).toEqual(pdf);
  }
});
