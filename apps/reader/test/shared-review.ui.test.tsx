// @vitest-environment happy-dom
// A review as an item Mini's team features know: named only in its own project, never a PDF of one's own, and opened by the key
// a teammate's link brings.
import { createHash } from "node:crypto";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { PdfDocument } from "../src/pdf";
import type { RevisionPages, ReviewView } from "../src/review";
import { discussWords, useSharedReview } from "../src/live/useSharedReview";
import { makeHub, scopeOf } from "./live-kit";
import { synthPdf } from "./synth-pdf";

const must = <T,>(v: T | undefined | null, what = "value"): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};
const fx = vi.hoisted(() => ({
  context: {} as Record<string, string | undefined>,
  collab: undefined as unknown,
  request: vi.fn(),
  freshRequest: vi.fn(),
  on: new Map<string, (data: unknown) => void>(),
  shown: [] as unknown[],
  openers: new Set<(key: string) => unknown>(),
  infos: new Set<(info: unknown) => void>(),
  discuss: vi.fn(),
  did: vi.fn(),
  waiting: undefined as string | undefined,
}));
vi.mock("@mini/sdk", async (load) => ({
  MiniApiError: (await load<typeof import("@mini/sdk")>()).MiniApiError,
  mini: {
    context: fx.context, theme: "light", view: { params: {}, slot: "full-page" },
    get collab() { return fx.collab; },
    shared: {
      show: (item: unknown) => { if (JSON.stringify(item) !== JSON.stringify(fx.shown.at(-1) ?? null)) fx.shown.push(item); },
      onOpen: (fn: (key: string) => unknown) => {
        fx.openers.add(fn);
        if (fx.waiting !== undefined) { const key = fx.waiting; fx.waiting = undefined; void fn(key); }
        return () => { fx.openers.delete(fn); };
      },
      onInfo: (cb: (info: unknown) => void) => { fx.infos.add(cb); return () => { fx.infos.delete(cb); }; },
      discuss: fx.discuss,
      did: (words: string) => fx.did(words, fx.shown.at(-1)),
    },
    on: (name: string, cb: (data: unknown) => void) => { fx.on.set(name, cb); return () => { fx.on.delete(name); }; },
    handle: () => () => {},
    ui: { setTitle: () => {}, toast: () => {} },
    portal: { request: fx.request },
    request: fx.freshRequest,
    intents: { initial: () => null },
    typed: () => ({ call: () => new Promise(() => {}) }),
  },
}));
vi.mock("../src/view/PageScroller", () => ({ PageScroller: () => <div class="pages"><p class="page" data-page="1">Page</p></div> }));
vi.mock("../src/pdf", async (load) => {
  const actual = await load<typeof import("../src/pdf")>();
  const [{ pathToFileURL }, { resolve }, vendor] = await Promise.all([import("node:url"), import("node:path"), import("../vendor/pdfjs/pdf.min.mjs")]);
  const pdf = vendor as unknown as { getDocument(o: Record<string, unknown>): { promise: Promise<PdfDocument> }; GlobalWorkerOptions: { workerSrc: string } };
  pdf.GlobalWorkerOptions.workerSrc = pathToFileURL(resolve(import.meta.dirname, "../vendor/pdfjs/pdf.worker.min.mjs")).href;
  return { ...actual, openPdf: (bytes: Uint8Array) => pdf.getDocument({ data: bytes.slice(), isEvalSupported: false, useSystemFonts: false, verbosity: 0, useWorkerFetch: false, disableFontFace: true }).promise };
});

const fixture = (revision: number): RevisionPages => {
  const pages = [1, 2].map((page) => ({ page, text: `Fixture revision ${revision}, page ${page}.`, hasText: true }));
  const bytes = synthPdf(pages.map((page) => ({ lines: [page.text] })));
  return {
    revision: { revision, fileName: `plan-${revision}.pdf`, sha256: createHash("sha256").update(bytes).digest("hex"), bytes: bytes.byteLength, pages: 2, textPages: 2, readable: true, createdAt: 0, createdBy: { id: "ravi", name: "Ravi" } },
    pages, textLayer: true, pdf: Buffer.from(bytes).toString("base64"),
  };
};
const first = fixture(1), second = fixture(2);
const HOME = { account: "acct_fixture", workspace: "acct_fixture/ws_fixture", org: "org_fixture", project: "prj_fixture" };
const ITEM = { key: "review", title: "Fixture plan" };
const GONE = "This review does not exist, or you do not have access to its project.";
let portal: ReviewView, mine: ReturnType<ReturnType<typeof makeHub>["collab"]>;
const host = document.createElement("div");

beforeAll(async () => {
  await import("../src/ReviewPanel");
  const { openPdf } = await import("../src/pdf");
  await (await openPdf(synthPdf([{ lines: ["Warm-up."] }]))).destroy();
}, 30_000);
beforeEach(() => {
  Object.assign(fx.context, HOME);
  document.body.append(host);
  mine = makeHub().collab(scopeOf());
  fx.collab = mine;
  fx.shown.length = 0;
  fx.waiting = undefined;
  fx.discuss.mockReset();
  fx.did.mockReset();
  portal = { review: { id: "review", title: "Fixture plan", orgId: "org_fixture", workspaceId: "ws_fixture", projectId: "prj_fixture", latestRevision: 2, canRevise: false }, revisions: [first.revision, second.revision], comments: [] };
  fx.request.mockReset().mockImplementation(async (_account: string, _method: string, path: string) => {
    if (!path.startsWith("/document-reviews/review")) throw Object.assign(new Error("not found"), { status: 404 });
    return path.endsWith("/revisions/1?pdf=1") ? first : path.endsWith("/revisions/2?pdf=1") ? second : portal;
  });
  fx.freshRequest.mockReset().mockImplementation(async () => portal);
});
afterEach(async () => {
  await act(async () => { render(null, host); });
  host.remove();
  fx.on.clear();
});

const start = () => act(async () => { render(<App />, host); });
const send = (name: string, data: unknown) => act(async () => { must(fx.on.get(name), name)(data); });
const link = () => send("command", { name: "view.params", args: { review: { reviewId: "review", revision: 1, page: 1 } } });
const revision = (n: number) => vi.waitFor(() => expect(host.querySelector(".rev-line")?.textContent).toContain(`Revision ${n} of 2`), { timeout: 8000 });
const openKey = (key: string) => act(async () => { for (const fn of [...fx.openers]) void fn(key); });
const info = (over: object) => act(async () => { for (const cb of [...fx.infos]) cb({ available: true, comments: 0, unread: 0, resolved: false, ...over }); });
const button = (name: string) => [...host.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const last = () => fx.shown.at(-1) ?? null;

describe("naming the review in front", () => {
  it("names it in its own project, and nobody's own PDF, nor anything once another PDF is open", async () => {
    await start();
    expect(fx.shown).toEqual([]);
    await link();
    await revision(1);
    await vi.waitFor(() => expect(last()).toEqual(ITEM));
    // Another document in its place, from this device.
    const file = new File([synthPdf([{ lines: ["Salary letter"] }]).slice()], "salary.pdf", { type: "application/pdf" });
    const pane = must(host.querySelector(".reader main"));
    // Preact keeps the prop's casing where the DOM stand-in has no such event.
    const drop = Object.assign(new Event("ondrop" in pane ? "drop" : "Drop", { bubbles: true, cancelable: true }), { dataTransfer: { types: ["Files"], files: [file] } });
    await act(async () => { pane.dispatchEvent(drop); });
    await vi.waitFor(() => expect(host.querySelector(".rev-line")).toBeNull());
    await vi.waitFor(() => expect(last()).toBeNull());
    expect(JSON.stringify(fx.shown)).not.toContain("alary");
  });

  it("says that a revision was shared once that review is the one named, and never of another one", async () => {
    const shared: { current: { id: string; words: string } | undefined } = { current: undefined };
    const Named = ({ view }: { view?: ReviewView }) => { useSharedReview({ view, open: () => {}, shared }); return null; };
    const draw = (view?: ReviewView) => act(async () => { render(<Named view={view} />, host); });
    await draw();
    shared.current = { id: "review", words: "shared a new revision" };
    await draw();
    expect(fx.did).not.toHaveBeenCalled();
    await draw(portal);
    expect(fx.did.mock.calls).toEqual([["shared a new revision", ITEM]]);
    await draw(portal);
    await draw();
    shared.current = { id: "other", words: "shared a new revision" };
    await draw(portal);
    await draw();
    await draw(portal);
    expect(fx.did).toHaveBeenCalledTimes(1);
  });

  it("takes the name back when the workspace in front changes, before anything of it can be seen there", async () => {
    await start();
    await link();
    await revision(1);
    await vi.waitFor(() => expect(last()).toEqual(ITEM));
    fx.context.project = "prj_other";
    await send("context", fx.context);
    expect(last()).toBeNull();
    fx.context.project = HOME.project;
    await send("context", fx.context);
    expect(last()).toEqual(ITEM);
    // The rooms may move first.
    await act(async () => { mine.moveTo(scopeOf({ key: "other", kind: "workspace", projectId: undefined })); });
    expect(last()).toBeNull();
  });

  it.each([
    ["from the whole workspace", { kind: "workspace" as const, projectId: undefined }, { project: undefined }],
    ["from another project", { key: "p2", projectId: "prj_other" }, { project: "prj_other" }],
    ["where this person may not read what the team shares", { capabilities: { canRead: false, canWrite: false, canArrange: false, isPersonal: false } }, {}],
  ])("names nothing %s", async (_what, scope, context) => {
    Object.assign(fx.context, context);
    fx.collab = makeHub().collab(scopeOf(scope));
    await start();
    await link();
    await revision(1);
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(fx.shown).toEqual([]);
    expect(host.querySelector(".whole-doc")).toBeNull();
  });

  it("takes the name back while presenting, and gives it again after", async () => {
    await start();
    await link();
    await revision(1);
    await vi.waitFor(() => expect(last()).toEqual(ITEM));
    const key = (k: string, init: KeyboardEventInit = {}) => act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init })); });
    await key("P", { shiftKey: true });
    await vi.waitFor(() => expect(host.querySelector(".present")).toBeTruthy());
    expect(last()).toBeNull();
    await key("Escape");
    await vi.waitFor(() => expect(last()).toEqual(ITEM));
  });

  it("takes the name back when the Portal refuses the review", async () => {
    await start();
    await link();
    await revision(1);
    await vi.waitFor(() => expect(last()).toEqual(ITEM));
    fx.freshRequest.mockRejectedValue(Object.assign(new Error("gone"), { status: 403 }));
    await act(async () => { must(button("Refresh comments")).click(); });
    await vi.waitFor(() => expect(host.textContent).toContain("Shared comments are hidden."));
    expect(last()).toBeNull();
  });

  it("has one way to talk about the whole document, by the comment field, once Mini can discuss it", async () => {
    await start();
    await link();
    await revision(1);
    await vi.waitFor(() => expect(last()).toEqual(ITEM));
    expect(host.querySelector(".whole-doc")).toBeNull();
    await info({ comments: 2, unread: 1 });
    await act(async () => { must(button("Discuss the whole document (2, 1 new)")).click(); });
    expect(fx.discuss).toHaveBeenCalledOnce();
    await info({ available: false });
    expect(host.querySelector(".whole-doc")).toBeNull();
    expect(discussWords({ comments: 0, unread: 0 })).toBe("Discuss the whole document");
    expect(discussWords({ comments: 3, unread: 0 })).toBe("Discuss the whole document (3)");
  });
});

describe("a teammate's link", () => {
  it("opens the newest copy of the review, by the path of a review link", async () => {
    await start();
    await openKey("review");
    await revision(2);
    expect(fx.request.mock.calls.map((c) => c[2])).toEqual(expect.arrayContaining(["/document-reviews/review", "/document-reviews/review/revisions/2?pdf=1"]));
    await vi.waitFor(() => expect(last()).toEqual(ITEM));
  });

  it("opens it when Reader was started by it", async () => {
    fx.waiting = "review";
    await start();
    await revision(2);
  });

  it("leaves the review that is already in front as it is, with what is being written", async () => {
    await start();
    await link();
    await revision(1);
    const field = must(host.querySelector<HTMLTextAreaElement>("#note-body"));
    await act(() => { field.value = "Half a comment"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    const asked = fx.request.mock.calls.length;
    await openKey("review");
    expect(fx.request.mock.calls).toHaveLength(asked);
    expect(host.querySelector<HTMLTextAreaElement>("#note-body")).toBe(field);
    expect(field.value).toBe("Half a comment");
    await revision(1);
  });

  it("says one plain line when it is gone or not theirs, and leaves what is open alone", async () => {
    await start();
    await link();
    await revision(1);
    await openKey("review_gone");
    await vi.waitFor(() => expect(host.textContent).toContain(GONE));
    await revision(1);
    expect(last()).toEqual(ITEM);
  });

  it.each(["../me", "review?pdf=1", "a b", "", "x".repeat(81), "<img src=x onerror=alert(1)>"])("asks nobody about %j, which is no review", async (key) => {
    await start();
    await openKey(key);
    expect(host.textContent).toContain(GONE);
    expect(fx.request).not.toHaveBeenCalled();
    expect(host.querySelector("img")).toBeNull();
  });

  it("does not open an answer for another review, or one that came after a switch of workspace", async () => {
    await start();
    portal = { ...portal, review: { ...portal.review, id: "another" } };
    await openKey("review");
    await vi.waitFor(() => expect(host.textContent).toContain(GONE));
    let answer = (_: ReviewView) => {};
    fx.request.mockImplementation(() => new Promise<ReviewView>((done) => { answer = done; }));
    await openKey("review");
    const asked = fx.request.mock.calls.length;
    fx.context.workspace = "acct_fixture/ws_other";
    await send("context", fx.context);
    await act(async () => { answer({ ...portal, review: { ...portal.review, id: "review" } }); });
    expect(fx.request.mock.calls).toHaveLength(asked);
    expect(host.querySelector(".rev-line")).toBeNull();
  });
});
