// @vitest-environment happy-dom
// The review panel rendered with a fake Portal client: a comment quotes the passage picked before focus moved to the box,
// a scan's page shows the text fallback, sharing waits for the text and lists what leaves.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { ReviewPanel, type ActiveReview } from "../src/ReviewPanel";
import { ReviewClient, type PortalApi, type ReviewView } from "../src/review";

const host = document.createElement("div");
document.body.append(host);
afterEach(() => render(null, host));

const meta = { revision: 1, fileName: "plan.pdf", sha256: "abc", bytes: 10, pages: 2, textPages: 2, readable: true, createdAt: 1, createdBy: { id: "u1", name: "Rahul" } };
const view: ReviewView = { review: { id: "drv_1", title: "Plan", projectId: "prj_1", latestRevision: 2, canRevise: false }, revisions: [meta, { ...meta, revision: 2, sha256: "def" }], comments: [] };
const active = (over: Partial<ActiveReview> = {}): ActiveReview => ({ view, revision: 1, pages: [{ page: 1, text: "Intro", hasText: true }, { page: 2, text: "The error rate fell to two percent after the fix.", hasText: true }], textLayer: true, inexact: null, generation: 1, ...over });

function client() {
  const request = vi.fn(async (_a: string, method: string, path: string, _body?: unknown) => (method === "GET" ? (path.includes("document-reviews?") || path.endsWith("document-reviews") ? { reviews: [] } : view) : { comment: {} }));
  return { request, c: new ReviewClient({ request } as unknown as PortalApi, "acct") };
}
const base = { unavailable: "no portal", page: 2, local: null, projects: async () => [{ projectId: "prj_1", label: "Mini 1.4" }], onOpen: vi.fn(), onGoto: vi.fn(), onChanged: vi.fn(), onClose: vi.fn() };
const type = async (el: HTMLTextAreaElement | HTMLInputElement, v: string) => { await act(async () => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const submit = async (form: HTMLFormElement) => { await act(async () => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 0)); }); };

describe("review panel", () => {
  it("quotes the passage picked in the document, tied to the revision and hash on screen", async () => {
    const { c, request } = client();
    await act(async () => { render(<ReviewPanel {...base} client={c} active={active()} selection={() => "two percent"} />, host); });
    expect(host.textContent).toContain("Revision 1 of 2");
    expect(host.textContent).toContain("A newer revision exists");
    expect(host.querySelector(".note-quote")?.textContent).toBe("“two percent”");
    await type(host.querySelector("textarea")!, "Which build?");
    await submit(host.querySelector<HTMLFormElement>(".note-form")!);
    const post = request.mock.calls.find((x) => x[1] === "POST")!;
    expect(post[2]).toBe("/document-reviews/drv_1/comments");
    expect(post[3]).toMatchObject({ revision: 1, contentHash: "abc", page: 2, body: "Which build?", quote: "two percent" });
  });

  it("a selection that is not on the page's text becomes a page note and says so", async () => {
    const { c } = client();
    await act(async () => { render(<ReviewPanel {...base} client={c} active={active()} selection={() => "words from another page"} />, host); });
    expect(host.querySelector("label")?.textContent).toBe("Comment on page 2");
    expect(host.textContent).toContain("applies to the whole page");
  });

  it("a page without a text layer shows the text fallback in place of a passage", async () => {
    const { c } = client();
    await act(async () => { render(<ReviewPanel {...base} client={c} active={active({ textLayer: false, pages: [{ page: 1, text: "", hasText: false }, { page: 2, text: "", hasText: false }] })} selection={() => ""} />, host); });
    expect(host.querySelector('[aria-label="Text of page 2"]')?.textContent).toMatch(/no text layer/);
  });

  it("waits for the text before sharing, then lists exactly what leaves", async () => {
    const { c } = client();
    const local = { name: "plan.pdf", bytes: new Uint8Array([37, 80, 68, 70]), texts: ["Intro", "Results"], title: "Plan" };
    await act(async () => { render(<ReviewPanel {...base} client={c} active={null} selection={() => ""} local={{ ...local, textReady: false }} />, host); });
    expect(host.textContent).toContain("Reading the PDF's text first");
    expect(host.querySelector("form.share")).toBeNull();
    await act(async () => { render(<ReviewPanel {...base} client={c} active={null} selection={() => ""} local={{ ...local, textReady: true }} />, host); await new Promise((r) => setTimeout(r, 0)); });
    const leaves = host.querySelector('[aria-label="What leaves this device"]')!.textContent!;
    expect(leaves).toContain("plan.pdf");
    expect(leaves).toContain("Not its folder, and no other file");
  });

  it("without a Portal, explains that reading still works", async () => {
    await act(async () => { render(<ReviewPanel {...base} client={null} unavailable="Reading PDFs works without either." active={null} selection={() => ""} />, host); });
    expect(host.textContent).toContain("Reading PDFs works without either.");
  });
});
