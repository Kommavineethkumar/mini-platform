// @vitest-environment happy-dom
// The Portal's "Document reviews" section as a reviewer meets it: a review with no notes yet is still openable in Reader
// (the latest revision, page 1), and with no Reader installed the page text is shown instead.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({ sent: [] as unknown[], reader: true }));

vi.mock("@mini/sdk", async (orig) => ({
  ...(await orig<typeof import("@mini/sdk")>()),
  mini: { intents: { send: async (req: unknown) => { world.sent.push(req); if (!world.reader) throw new Error("no app"); return { ok: true }; } } },
}));
vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  orMissing: async (p: Promise<unknown>) => p,
  documentReviews: async () => [{ id: "drv_1", title: "Vendor plan", latestRevision: 2, comments: 0, onOlderRevisions: 0 }],
  documentReview: async () => ({ review: { id: "drv_1", title: "Vendor plan", latestRevision: 2 }, comments: [] }),
  documentRevisionText: async () => ({ revision: { revision: 2, fileName: "plan.pdf" }, textLayer: true, pages: [{ page: 1, text: "Launch plan. Budget revised.", hasText: true }] }),
}));

const root = document.createElement("div");
afterEach(() => { render(null, root); world.sent.length = 0; world.reader = true; });

async function open() {
  const { DocumentReviews } = await import("./sections/DocumentReviews");
  await act(async () => { render(h(DocumentReviews, { projectId: "p1" }), root); });
  await vi.waitFor(() => expect(root.textContent).toContain("Vendor plan"));
  await act(async () => { (root.querySelector("button.portal-rowbtn") as HTMLButtonElement).click(); });
  await vi.waitFor(() => expect(root.innerHTML).toContain("Open in Reader"), { timeout: 800 }).catch((e) => { throw new Error(root.innerHTML.slice(0, 1500) + e.message); });
  // The review-level button comes first; its accessible name is its visible text (no aria-label that hides it).
  const button = [...root.querySelectorAll("button")].find((b) => b.textContent === "Open in Reader") as HTMLButtonElement;
  expect(button.hasAttribute("aria-label")).toBe(false);
  return button;
}

describe("a review with no notes yet", () => {
  it("opens in Reader at the latest revision, page 1", async () => {
    const button = await open();
    expect(root.textContent).toContain("No notes yet.");
    await act(async () => { button.click(); });
    expect(world.sent).toEqual([{ intent: "open.review", data: { review: { reviewId: "drv_1", revision: 2, page: 1 } } }]);
  });

  it("with no Reader installed, shows the latest revision's page 1 text", async () => {
    world.reader = false;
    const button = await open();
    await act(async () => { button.click(); });
    await vi.waitFor(() => expect(root.textContent).toContain("Launch plan. Budget revised."));
    expect(root.textContent).toContain("Reader is not installed, so here is the text of revision 2, page 1.");
  });
});
