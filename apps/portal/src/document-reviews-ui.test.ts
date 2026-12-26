// @vitest-environment happy-dom
// The Portal's "Document reviews" section as a reviewer meets it: a review with no notes yet is still openable in Reader
// (the latest revision, page 1), and when no handler can open it the available page text is shown instead.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };


const world = vi.hoisted(() => ({ sent: [] as unknown[], list: "reviews" as "reviews" | "empty" | "unsupported" | "failed", listReads: 0, context: { workspace: "review-workspace" }, reader: true, reply: null as Promise<{ ok: boolean; status: string }> | null, fallbackReads: 0, fallbackHasText: true, fallbackHold: null as Promise<void> | null, failFallback: false, latestListed: 2, latestDetail: 2, useDetailCache: false, detailReads: 0, notePage: null as number | null, secondNote: false, detail: { id: "drv_1", projectId: "p1" }, fallback: { id: "drv_1", projectId: "p1", page: 1 } }));

vi.mock("@mini/sdk", async (orig) => ({
  ...(await orig<typeof import("@mini/sdk")>()),
  mini: { context: world.context, portal: { request: async (_account: string, method: string, path: string) => {
    if (method !== "GET" || path !== "/document-reviews/drv_1") throw new Error("Unexpected review fixture request");
    world.detailReads++;
    return { review: { ...world.detail, title: "Vendor plan", latestRevision: world.latestDetail }, comments: [] };
  } }, intents: { send: async (req: unknown) => { world.sent.push(req); if (world.reply) return world.reply; if (!world.reader) return { ok: false, status: "none" }; return { ok: true }; } } },
}));
vi.mock("./portal", async (orig) => {
  const actual = await orig<typeof import("./portal")>();
  return {
  ...actual,
  orMissing: async (p: Promise<unknown>) => p,
  documentReviews: async () => {
    world.listReads++;
    if (world.list === "failed") throw new Error("Fixture review directory unavailable");
    if (world.list === "unsupported") return null;
    return world.list === "empty" ? [] : [{ id: "drv_1", title: "Vendor plan", latestRevision: world.latestListed, comments: 0, onOlderRevisions: 0 }];
  },
  documentReview: async (id: string) => world.useDetailCache ? actual.documentReview(id) : ({ review: { ...world.detail, title: "Vendor plan", latestRevision: world.latestDetail }, comments: world.notePage === null ? [] : Array.from({ length: world.secondNote ? 2 : 1 }, (_, index) => ({
    id: `note_${index + 1}`, revision: 2, body: "Fixture review note", author: { name: "Reviewer" }, outdated: false,
    anchor: { kind: "page", page: 1, quote: null }, onLatest: { revision: 2, state: "current", pages: [1] },
    cites: { text: "rev 2, p. 1" }, reference: { reviewId: "drv_1", revision: 2, page: world.notePage, commentId: `note_${index + 1}` }, replies: [],
  })) }),
  documentRevisionText: async () => {
    world.fallbackReads++;
    if (world.fallbackHold) await world.fallbackHold;
    if (world.failFallback) throw new Error("Page text temporarily unavailable");
    return { review: { id: world.fallback.id, projectId: world.fallback.projectId }, revision: { revision: 2, fileName: "plan.pdf" }, textLayer: world.fallbackHasText, pages: [{ page: world.fallback.page, text: world.fallbackHasText ? "Launch plan. Budget revised." : "", hasText: world.fallbackHasText }] };
  },
}; });

beforeAll(() => import("./sections/DocumentReviews"), 30_000);
const root = document.createElement("div");
afterEach(() => { render(null, root); world.list = "reviews"; world.listReads = 0; world.context.workspace = "review-workspace"; world.sent.length = 0; world.reader = true; world.reply = null; world.fallbackReads = 0; world.fallbackHasText = true; world.fallbackHold = null; world.failFallback = false; world.latestListed = 2; world.latestDetail = 2; world.notePage = null; world.secondNote = false; world.detail = { id: "drv_1", projectId: "p1" }; world.fallback = { id: "drv_1", projectId: "p1", page: 1 }; });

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

  it("shows the latest revision’s page 1 text when no handler is available here", async () => {
    world.reply = Promise.resolve({ ok: false, status: "none" });
    const button = await open();
    await act(async () => { button.click(); });
    const page = () => root.querySelector('section[aria-label="Text of revision 2, page 1"]');
    await vi.waitFor(() => expect(page()?.textContent).toContain("Launch plan. Budget revised."));
    expect(page()?.textContent).toContain("Reader isn’t available here. Revision 2, page 1.");
    expect(page()?.textContent).not.toContain("not installed");
    expect(world.sent).toHaveLength(1);
    expect(world.fallbackReads).toBe(1);
  });

  it("identifies the exact page without promising text or telling the user to install Reader", async () => {
    world.reply = Promise.resolve({ ok: false, status: "no_handler" });
    world.fallbackHasText = false;
    const button = await open();
    await act(async () => { button.click(); });
    const page = () => root.querySelector('section[aria-label="Revision 2, page 1"]');
    await vi.waitFor(() => expect(root.textContent).toContain("This page has no text layer."));
    expect(must(page(), "exact page heading when no text is available").textContent).not.toMatch(/here is the text|not installed|Install Reader/);
    expect(world.sent).toHaveLength(1);
    expect(world.fallbackReads).toBe(1);
  });
});

it.each([
  [{ id: "different", projectId: "p1", page: 1 }, "different document review"],
  [{ id: "drv_1", projectId: "different", page: 1 }, "different document review"],
  [{ id: "drv_1", projectId: "p1", page: 2 }, "did not include page 1"],
] as const)("refuses fallback text when its context does not match the open review (%o)", async (fixture, message) => {
  world.reader = false;
  world.fallback = fixture;
  const button = await open();
  await act(async () => { button.click(); });
  await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent ?? "").toContain(message));
  expect(root.textContent).not.toContain("Launch plan. Budget revised.");
  expect(root.textContent).not.toContain("This page has no text layer.");
});

it.each([{ id: "different", projectId: "p1" }, { id: "drv_1", projectId: "different" }])("refuses notes from a different review or project (%o)", async fixture => {
  world.detail = fixture;
  const { DocumentReviews } = await import("./sections/DocumentReviews");
  await act(async () => { render(h(DocumentReviews, { projectId: "p1" }), root); });
  await vi.waitFor(() => expect(root.textContent).toContain("Vendor plan"));
  await act(async () => { root.querySelector<HTMLButtonElement>("button.portal-rowbtn")?.click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("Portal returned a different document review"));
  expect(root.textContent).not.toContain("No notes yet.");
  expect(root.textContent).not.toContain("Open in Reader");
  expect(world.sent).toEqual([]);
});

it("does not open an older revision when Portal listed a newer document review", async () => {
  world.latestListed = 3;
  const { DocumentReviews } = await import("./sections/DocumentReviews");
  await act(async () => { render(h(DocumentReviews, { projectId: "p1" }), root); });
  await vi.waitFor(() => expect(root.textContent).toContain("Vendor plan · Revision 3"));
  await act(() => root.querySelector<HTMLButtonElement>("button.portal-rowbtn")?.click());
  await vi.waitFor(() => expect(root.textContent).toContain("Portal returned older document review details."));
  expect(root.textContent).not.toContain("Open in Reader");
  expect(world.sent).toEqual([]);

  world.latestDetail = 4;
  const find = (label: string) => [...root.querySelectorAll("button")].find(button => button.textContent?.trim() === label);
  await act(() => find("Try again")?.click());
  await vi.waitFor(() => expect(find("Open in Reader")).toBeDefined());
  await act(() => find("Open in Reader")?.click());
  expect(world.sent).toEqual([{ intent: "open.review", data: { review: { reviewId: "drv_1", revision: 4, page: 1 } } }]);
});

it("retains the newest confirmed review when refreshed detail goes backwards", async () => {
  world.latestListed = 2;
  world.latestDetail = 3;
  const find = (label: string) => [...root.querySelectorAll("button")].find(button => button.textContent?.trim() === label);
  const button = await open();
  await act(() => button.click());
  expect(world.sent).toEqual([{ intent: "open.review", data: { review: { reviewId: "drv_1", revision: 3, page: 1 } } }]);

  world.latestDetail = 2;
  await act(async () => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate")); });
  await vi.waitFor(() => expect(root.textContent).toContain("Portal returned older document review details."));
  await act(() => find("Open in Reader")?.click());
  expect(world.sent).toEqual(Array.from({ length: 2 }, () => ({
    intent: "open.review", data: { review: { reviewId: "drv_1", revision: 3, page: 1 } },
  })));

  world.latestDetail = 4;
  world.notePage = 1;
  const retry = find("Try again");
  if (!retry) throw new Error("Missing review retry");
  await act(async () => retry.click());
  await vi.waitFor(() => expect(root.textContent).toContain("Fixture review note"));
  expect(root.textContent).not.toContain("Portal returned older document review details.");
  await act(() => find("Open in Reader")?.click());
  expect(world.sent.at(-1)).toEqual({ intent: "open.review", data: { review: { reviewId: "drv_1", revision: 4, page: 1 } } });
});

it.each([{ prior: 3, listed: 4 }, { prior: 4, listed: 3 }])(
  "keeps revision floors across a summary refresh (confirmed $prior, newly listed $listed)",
  async ({ prior, listed }) => {
    world.latestDetail = prior;
    const opened = await open();
    await act(() => opened.click());
    expect(world.sent[0]).toMatchObject({ data: { review: { revision: prior } } });

    world.latestListed = listed;
    world.latestDetail = 3;
    await act(async () => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate")); });
    await vi.waitFor(() => expect(root.textContent).toContain(`Vendor plan · Revision ${listed}`));
    await vi.waitFor(() => expect(root.textContent).toContain("Portal returned older document review details."));
    expect(root.textContent).not.toContain("Open in Reader");
    expect(world.sent).toHaveLength(1);

    world.latestDetail = 5;
    const find = (label: string) => [...root.querySelectorAll("button")].find(button => button.textContent?.trim() === label);
    await act(async () => find("Try again")?.click());
    await vi.waitFor(() => expect(find("Open in Reader")).toBeDefined());
    await act(() => find("Open in Reader")?.click());
    expect(world.sent.at(-1)).toMatchObject({ data: { review: { revision: 5 } } });
  },
);

it("names two same-page note actions separately from the document Reader action", async () => {
  world.latestDetail = 3;
  world.latestListed = 3;
  world.notePage = 1;
  world.secondNote = true;
  document.body.append(root);
  try {
    const documentButton = await open();
    expect(documentButton.textContent).toBe("Open in Reader");
    const buttons = [...root.querySelectorAll("button")].filter(b => b.textContent === "Open in Reader");
    expect(buttons.map(b => b.getAttribute("aria-label") ?? b.textContent)).toEqual([
      "Open in Reader", "Open in Reader: note 1, revision 2, page 1", "Open in Reader: note 2, revision 2, page 1",
    ]);
    expect(world.sent).toEqual([]);
    expect(world.fallbackReads).toBe(0);
    const second = must(buttons[2], "second button");
    expect(second.type).toBe("button");
    expect(second.tabIndex).toBe(0);
    second.focus();
    expect(document.activeElement).toBe(second);
    await act(async () => { second.click(); });
    expect(world.sent).toEqual([{ intent: "open.review", data: { review: { reviewId: "drv_1", revision: 2, page: 1, commentId: "note_2" } } }]);
    expect(world.fallbackReads).toBe(0);
  } finally { root.remove(); }
});

it("does not open a Reader link that points away from the note’s displayed page", async () => {
  world.notePage = 2;
  await open();
  const note = () => [...root.querySelectorAll("button")].filter(button => button.textContent === "Open in Reader").at(-1) as HTMLButtonElement;
  await act(async () => { note().click(); });
  expect(world.sent).toEqual([]);
  expect(root.textContent).toContain("This note does not match its Reader link");
  await act(() => render(null, root));
  world.notePage = 1;
  await open();
  await act(async () => { note().click(); });
  expect(world.sent).toEqual([{ intent: "open.review", data: { review: { reviewId: "drv_1", revision: 2, page: 1, commentId: "note_1" } } }]);
});

it("opens a document review once and does not fetch text while Reader is waiting for approval", async () => {
  let finish!: (reply: { ok: boolean; status: string }) => void;
  world.reply = new Promise(resolve => { finish = resolve; });
  const button = await open();
  try {
    act(() => { button.click(); button.click(); });
    expect(world.sent).toHaveLength(1);
    expect(button.disabled).toBe(true);
    expect(root.querySelector('[role="status"]')?.textContent).toBe("Checking Reader…");
    await act(async () => finish({ ok: false, status: "pending" }));
    await vi.waitFor(() => expect(root.textContent).toContain("Reader is waiting for approval in Requests."));
    expect(world.fallbackReads).toBe(0);
    expect(root.textContent).not.toContain("Reader isn’t available here.");
  } finally { finish({ ok: false, status: "cancelled" }); }
});

it("blocks an old Reader click when a review is closed and reopened before repaint", async () => {
  const oldOpen = await open();
  const row = root.querySelector<HTMLButtonElement>("button.portal-rowbtn");
  if (!row) throw new Error("Missing review row");
  await act(async () => { row.click(); row.click(); oldOpen.click(); });
  expect(world.sent).toEqual([]);
  expect(world.fallbackReads).toBe(0);
  await vi.waitFor(() => expect(root.textContent).toContain("Open in Reader"));
  const current = [...root.querySelectorAll("button")].find((b) => b.textContent === "Open in Reader");
  expect(current).toBeTruthy();
  await act(async () => { current?.click(); });
  expect(world.sent).toEqual([{ intent: "open.review", data: { review: { reviewId: "drv_1", revision: 2, page: 1 } } }]);
});

it("does not read fallback text after the document review is closed", async () => {
  let finish!: (reply: { ok: boolean; status: string }) => void;
  world.reply = new Promise(resolve => { finish = resolve; });
  const button = await open();
  try {
    await act(() => button.click());
    const row = root.querySelector<HTMLButtonElement>("button.portal-rowbtn");
    if (!row) throw new Error("Missing review row");
    expect(root.querySelector('[role="status"]')?.textContent).toBe("Checking Reader…");
    await act(() => row.click());
    expect(root.textContent).not.toContain("Checking Reader…");
    await act(async () => { finish({ ok: false, status: "none" }); await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(world.fallbackReads).toBe(0);
    expect(root.textContent).not.toContain("Checking Reader…");
  } finally { finish({ ok: false, status: "cancelled" }); }
});

it("does not forward a stale document-review button after switching workspaces", async () => {
  const button = await open();
  await act(async () => { world.context.workspace = "different-workspace"; button.click(); });
  expect(world.sent).toEqual([]);
  expect(world.fallbackReads).toBe(0);
  world.context.workspace = "review-workspace";
  await act(async () => button.click());
  expect(world.sent).toHaveLength(1);
});

it("does not load fallback text from a Reader reply arriving after switching workspaces", async () => {
  let resolveReader: ((value: { ok: boolean; status: string }) => void) | undefined;
  world.reply = new Promise(resolve => { resolveReader = resolve; });
  const button = await open();
  await act(() => button.click());
  expect(world.sent).toHaveLength(1);
  const finish = resolveReader;
  if (!finish) throw new Error("Missing Reader reply");
  await act(async () => { world.context.workspace = "different-workspace"; finish({ ok: false, status: "none" }); });
  await vi.waitFor(() => expect(button.disabled).toBe(false));
  expect(world.fallbackReads).toBe(0);
  expect(root.textContent).not.toContain("Budget revised");
});

it.each(["empty", "unsupported"] as const)("offers a read-only retry after an earlier %s document-review read", async previous => {
  const { DocumentReviews } = await import("./sections/DocumentReviews");
  world.list = previous;
  await act(async () => { render(h(DocumentReviews, { projectId: "p1" }), root); });
  await vi.waitFor(() => expect(world.listReads).toBe(1));
  await vi.waitFor(() => expect(root.textContent).not.toContain("Document reviews"));
  world.list = "failed";
  await act(async () => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate")); });
  await vi.waitFor(() => expect(world.listReads).toBe(2));
  await vi.waitFor(() => expect(root.textContent).toContain("Fixture review directory unavailable"));
  expect(root.textContent).not.toContain("Vendor plan");
  const retry = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Try again");
  if (!retry) throw new Error("Missing document-review retry");
  world.list = "reviews";
  await act(() => retry.click());
  await vi.waitFor(() => expect(root.textContent).toContain("Vendor plan"));
  expect(world.listReads).toBe(3);
  expect(world.sent).toEqual([]);
  expect(world.fallbackReads).toBe(0);
});

it("opens the latest listed revision without being blocked by cached older details", async () => {
  const { clearPortalGetCache, documentReview, setAccount } = await import("./portal");
  world.useDetailCache = true;
  world.detailReads = 0;
  setAccount("document-review-fixture");
  try {
    expect((await documentReview("drv_1")).review.latestRevision).toBe(2);
    world.latestListed = 3;
    world.latestDetail = 3;
    const button = await open();
    await act(() => button.click());
    expect(world.sent).toEqual([{ intent: "open.review", data: { review: { reviewId: "drv_1", revision: 3, page: 1 } } }]);
    expect(world.detailReads).toBe(2);
  } finally {
    world.useDetailCache = false;
    clearPortalGetCache("document-review-fixture");
    setAccount("");
  }
});


it.each(["success", "repeat failure", "focus moved"] as const)(
  "continues keyboard focus after exact page-text Retry (%s)", async (outcome) => {
    world.reader = false;
    world.failFallback = true;
    document.body.append(root);
    let release = () => {};
    try {
      const initial = await open();
      await act(() => initial.click());
      const getRetry = () => [...root.querySelectorAll("button")].find(button => button.textContent === "Retry page text");
      await vi.waitFor(() => expect(getRetry()).toBeDefined());
      const retry = must(getRetry(), "exact page Retry");
      retry.focus();
      expect(document.activeElement).toBe(retry);
      world.failFallback = outcome === "repeat failure";
      world.fallbackHold = new Promise(resolve => { release = resolve; });
      await act(() => { retry.click(); retry.click(); });
      expect(document.activeElement).toBe(retry);
      expect(retry.getAttribute("aria-disabled")).toBe("true");
      expect(root.querySelector('[role="status"]')?.textContent).toBe("Reading page text…");
      const row = must(root.querySelector<HTMLButtonElement>("button.portal-rowbtn"), "other focused control");
      if (outcome === "focus moved") row.focus();
      await act(() => release());
      if (outcome === "repeat failure") {
        await vi.waitFor(() => expect(root.textContent).toContain("Page text temporarily unavailable"));
        expect(getRetry()).toBe(retry);
        expect(retry.getAttribute("aria-disabled")).toBeNull();
        expect(document.activeElement).toBe(retry);
      } else {
        const page = () => root.querySelector('section[aria-label="Text of revision 2, page 1"]');
        await vi.waitFor(() => expect(page()?.textContent).toContain("Launch plan. Budget revised."));
        expect(getRetry()).toBeUndefined();
        expect(document.activeElement).toBe(outcome === "focus moved" ? row : page());
      }
      expect(world.fallbackReads).toBe(2);
      expect(world.sent).toHaveLength(1);
    } finally {
      release();
      await act(() => render(null, root));
      root.remove();
    }
  },
);

it("retries an unavailable page-text fallback without reopening Reader", async () => {
  world.reader = false;
  world.failFallback = true;
  const initial = await open();
  await act(() => initial.click());
  await vi.waitFor(() => expect(root.textContent).toContain("Page text temporarily unavailable"));
  const retry = must([...root.querySelectorAll("button")].find(button => button.textContent === "Retry page text"), "Retry page text button");
  expect(retry).toBeDefined();
  world.failFallback = false;
  let release!: () => void;
  world.fallbackHold = new Promise(resolve => { release = resolve; });
  await act(() => { retry.click(); retry.click(); });
  expect(root.querySelector('[role="status"]')?.textContent).toBe("Reading page text…");
  expect(world.sent).toHaveLength(1);
  await act(async () => { release(); });
  await vi.waitFor(() => expect(root.textContent).toContain("Launch plan. Budget revised."));
  expect(world.fallbackReads).toBe(2);
  expect(world.sent).toHaveLength(1);
  expect(root.textContent).not.toContain("Retry page text");
  expect(root.textContent).not.toContain("Reading page text…");
});
