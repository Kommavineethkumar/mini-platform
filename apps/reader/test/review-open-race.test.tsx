// @vitest-environment happy-dom
import { createHash } from "node:crypto";
import type { PdfDocument } from "../src/pdf";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { RevisionPages, ReviewView } from "../src/review";
import { synthPdf } from "./synth-pdf";

const fx = vi.hoisted(() => ({
  context: { account: "fixture", workspace: "fixture/work" },
  request: vi.fn(),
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
    intents: { initial: () => null },
    typed: () => ({ call: () => new Promise(() => {}) }),
  },
}));
vi.mock("../src/view/PageScroller", () => ({ PageScroller: () => <div class="pages" /> }));
vi.mock("../src/pdf", async (load) => {
  const actual = await load<typeof import("../src/pdf")>();
  const [{ pathToFileURL }, { resolve }, vendor] = await Promise.all([import("node:url"), import("node:path"), import("../vendor/pdfjs/pdf.min.mjs")]);
  const pdf = vendor as unknown as { getDocument(o: Record<string, unknown>): { promise: Promise<PdfDocument> }; GlobalWorkerOptions: { workerSrc: string } };
  pdf.GlobalWorkerOptions.workerSrc = pathToFileURL(resolve(import.meta.dirname, "../vendor/pdfjs/pdf.worker.min.mjs")).href;
  return { ...actual, openPdf: (bytes: Uint8Array) => pdf.getDocument({ data: bytes.slice(), isEvalSupported: false, useSystemFonts: false, verbosity: 0, useWorkerFetch: false, disableFontFace: true }).promise };
});

const host = document.createElement("div");
const fixture = (revision: number): RevisionPages => {
  const words = `Fixture text for revision ${revision}. It deliberately differs from the other revision.`;
  const bytes = synthPdf([{ lines: [words] }]);
  return {
    revision: { revision, fileName: `revision-${revision}.pdf`, sha256: createHash("sha256").update(bytes).digest("hex"),
      bytes: bytes.byteLength, pages: 1, textPages: 1, readable: true, createdAt: 0, createdBy: { id: "fixture-author", name: "Fixture author" } },
    pages: [{ page: 1, text: words, hasText: true }], textLayer: true, pdf: Buffer.from(bytes).toString("base64"),
  };
};
const first = fixture(1), second = fixture(2);
const view: ReviewView = {
  review: { id: "review", title: "Fixture review", projectId: "project", latestRevision: 2, canRevise: false },
  revisions: [first.revision, second.revision], comments: [],
};

// The first review link cold-loads the lazily imported review panel and pdf.js's 1.3 MB worker module (~0.7s alone, several
// times that on a loaded machine), which would otherwise land inside the first test's 1s vi.waitFor: load both once here.
beforeAll(async () => {
  await import("../src/ReviewPanel");
  const { openPdf } = await import("../src/pdf");
  await (await openPdf(synthPdf([{ lines: ["Warm-up."] }]))).destroy();
}, 30_000);
beforeEach(() => { document.body.append(host); fx.request.mockReset(); });
afterEach(async () => { await act(async () => { render(null, host); }); host.remove(); fx.commands.clear(); });

async function open(revision: number) {
  await act(async () => {
    const command = fx.commands.get("command");
    if (!command) throw new Error("Reader not listening for review links");
    command({ name: "view.params", args: { review: { reviewId: "review", revision, page: 1 } } });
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

it.each(["document", "account", "workspace", "closed panel", "newer review link", "unchanged"] as const)("handles an acknowledged PDF share after %s", async (changed) => {
  let finish!: (value: ReviewView) => void;
  const held = new Promise<ReviewView>(resolve => { finish = resolve; });
  let finishLink!: (value: RevisionPages) => void;
  const link = new Promise<RevisionPages>(resolve => { finishLink = resolve; });
  fx.request.mockImplementation(async (_account: string, method: string, path: string) => {
    if (method === "POST" && path === "/projects/project/document-reviews") return held;
    if (method === "GET" && path === "/me") return { orgs: [{ name: "Fixture", workspaces: [{ name: "Team", projects: [{ id: "project", name: "Project" }] }] }] };
    if (method === "GET" && path === "/projects/project/document-reviews") return { reviews: [] };
    if (method === "GET" && path === "/document-reviews/review") return view;
    if (method === "GET" && path.endsWith("/revisions/1?pdf=1")) return link;
    if (method === "GET" && path.endsWith("/revisions/2?pdf=1")) return second;
    throw new Error(`Unexpected route ${method} ${path}`);
  });
  const loadPdf = async (name: string) => {
    const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File([new Uint8Array(synthPdf([{ lines: [`Fixture for ${name}.`] }]))], name, { type: "application/pdf" });
    await act(async () => {
      Object.defineProperty(input, "files", { value: [file], configurable: true });
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await vi.waitFor(() => expect(host.querySelector("main.stage")?.getAttribute("aria-label")).toContain(name.replace(/\.pdf$/, "")), { timeout: 8000 });
  };
  const button = (text: string) => [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === text);
  await act(async () => { render(<App />, host); });
  try {
    await loadPdf("original.pdf");
    await act(() => host.querySelector<HTMLButtonElement>('button[aria-label="More"]')!.click());
    await act(() => button("Share for review…")!.click());
    await vi.waitFor(() => expect(button("Share for review")?.disabled).toBe(false), { timeout: 8000 });
    await act(() => button("Share for review")!.click());
    await vi.waitFor(() => expect(fx.request.mock.calls.filter(c => c[1] === "POST")).toHaveLength(1), { timeout: 8000 });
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
    await act(async () => { finish(view); await held; });
    const reads = fx.request.mock.calls.filter(c => c[2] === "/document-reviews/review");
    expect(reads).toHaveLength(changed === "unchanged" || changed === "newer review link" ? 1 : 0);
    if (changed === "unchanged") {
      expect(reads[0]?.[0]).toBe("fixture");
      await vi.waitFor(() => expect(host.querySelector(".rev-line")?.textContent).toContain("Revision 2 of 2"), { timeout: 8000 });
    } else if (changed === "newer review link") {
      expect(fx.request.mock.calls.some(c => String(c[2]).endsWith("/revisions/2?pdf=1"))).toBe(false);
      await act(async () => { finishLink(first); await link; });
      await vi.waitFor(() => expect(host.querySelector(".rev-line")?.textContent).toContain("Revision 1 of 2"), { timeout: 8000 });
    } else {
      expect(host.querySelector("main.stage")?.getAttribute("aria-label")).toContain(changed === "document" ? "replacement" : "original");
      if (changed === "closed panel") expect(host.querySelector("aside.review")).toBeNull();
    }
    expect(fx.request.mock.calls.filter(c => c[1] === "POST")).toHaveLength(1);
  } finally {
    finish(view);
    finishLink(first);
    fx.context.account = "fixture";
    fx.context.workspace = "fixture/work";
  }
});
