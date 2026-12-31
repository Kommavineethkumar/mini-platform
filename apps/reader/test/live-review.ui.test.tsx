// @vitest-environment happy-dom
// A review open in the real Reader with a teammate in the same fake room: their comment arrives by itself, who is reading
// shows in the panel, and following them moves this window only.
import { createHash } from "node:crypto";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { roomName } from "../src/live/people";
import { ALONE_MS, WITH_ROOM } from "../src/live/useLiveReview";
import type { PdfDocument } from "../src/pdf";
import type { Note, RevisionPages, ReviewView } from "../src/review";
import { makeHub, scopeOf } from "./live-kit";
import { synthPdf } from "./synth-pdf";

const must = <T,>(v: T | undefined | null, what = "value"): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};
const fx = vi.hoisted(() => ({
  context: { account: "acct_fixture", workspace: "acct_fixture/ws_fixture", org: "org_fixture", project: "prj_fixture" } as Record<string, string>,
  collab: undefined as unknown,
  request: vi.fn(),
  freshRequest: vi.fn(),
  commands: new Map<string, (data: { name: string; args: unknown }) => void>(),
}));
vi.mock("@mini/sdk", async (load) => ({
  MiniApiError: (await load<typeof import("@mini/sdk")>()).MiniApiError,
  mini: {
    context: fx.context, theme: "light", view: { params: {}, slot: "full-page" },
    get collab() { return fx.collab; },
    on: (name: string, cb: (data: { name: string; args: unknown }) => void) => { fx.commands.set(name, cb); return () => { fx.commands.delete(name); }; },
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
  const pages = Array.from({ length: 6 }, (_, i) => ({ page: i + 1, text: `Fixture revision ${revision}, page ${i + 1}.`, hasText: true }));
  const bytes = synthPdf(pages.map((page) => ({ lines: [page.text] })));
  return {
    revision: { revision, fileName: `plan-${revision}.pdf`, sha256: createHash("sha256").update(bytes).digest("hex"), bytes: bytes.byteLength, pages: 6, textPages: 6, readable: true, createdAt: 0, createdBy: { id: "ravi", name: "Ravi" } },
    pages, textLayer: true, pdf: Buffer.from(bytes).toString("base64"),
  };
};
const first = fixture(1), second = fixture(2);
const hash = first.revision.sha256;
const note = (id: string, by: string, body: string, page = 2, replies: Note["replies"] = []): Note => ({
  id, revision: 1, contentHash: hash, body, author: { id: by.toLowerCase(), name: by }, createdAt: 1, outdated: false,
  anchor: { kind: "page", page, quote: null, prefix: null, suffix: null }, onLatest: { revision: 1, state: "current", pages: [page] },
  cites: { revision: 1, contentHash: hash, page, quote: null, text: `Revision 1, page ${page}` }, reference: { reviewId: "review", revision: 1, page }, replies,
});
/** What the Portal holds. Tests change it, as a teammate's send would. */
let portal: ReviewView;
const reviewPath = "/api/v1/portal/acct_fixture/document-reviews/review";
const reads = () => fx.freshRequest.mock.calls.length;

let hub: ReturnType<typeof makeHub>, mine: ReturnType<ReturnType<typeof makeHub>["collab"]>;
const host = document.createElement("div");
const room = () => roomName(createHash("sha256").update("review").digest("hex"));
const teammate = (name: string, id = name.toLowerCase()) => hub.join(scopeOf().key, room(), { id, name }, scopeOf({ self: { id, name } }));

beforeAll(async () => {
  await import("../src/ReviewPanel");
  const { openPdf } = await import("../src/pdf");
  await (await openPdf(synthPdf([{ lines: ["Warm-up."] }]))).destroy();
}, 30_000);
beforeEach(() => {
  Object.assign(fx.context, { account: "acct_fixture", workspace: "acct_fixture/ws_fixture", org: "org_fixture", project: "prj_fixture" });
  vi.spyOn(Math, "random").mockReturnValue(0);
  document.body.append(host);
  hub = makeHub();
  mine = hub.collab(scopeOf());
  fx.collab = mine;
  portal = { review: { id: "review", title: "Fixture plan", orgId: "org_fixture", workspaceId: "ws_fixture", projectId: "prj_fixture", latestRevision: 1, canRevise: false }, revisions: [first.revision], comments: [note("n1", "Asha", "First thoughts")] };
  fx.request.mockReset().mockImplementation(async (_account: string, method: string, path: string, body?: { body: string }) => {
    if (path.endsWith("/revisions/1?pdf=1")) return first;
    if (path.endsWith("/revisions/2?pdf=1")) return second;
    if (method === "GET") return portal;
    portal = { ...portal, comments: [...portal.comments, { ...note(`mine${portal.comments.length}`, "Me", must(body).body, 1) }] };
    return { comment: must(portal.comments.at(-1)) };
  });
  fx.freshRequest.mockReset().mockImplementation(async (method: string, path: string) => {
    expect([method, path]).toEqual(["GET", reviewPath]);
    return portal;
  });
});
afterEach(async () => {
  await act(async () => { render(null, host); });
  host.remove();
  fx.commands.clear();
  vi.restoreAllMocks();
});

async function openReview(joined = true) {
  await act(async () => { render(<App />, host); });
  await act(async () => { must(fx.commands.get("command"))({ name: "view.params", args: { review: { reviewId: "review", revision: 1, page: 1 } } }); });
  await vi.waitFor(() => expect(host.querySelector(".rev-line")?.textContent).toContain("Revision 1"), { timeout: 8000 });
  if (joined) await vi.waitFor(() => expect(host.textContent).toContain("Teammates who open it see your name and page."));
}
const text = () => host.querySelector(".side.review")?.textContent ?? "";
const page = () => host.querySelector<HTMLInputElement>(".pageno input")?.value;
const button = (name: string) => [...host.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const click = (name: string) => act(async () => { must(button(name), name).click(); });
const tell = (live: unknown, who: ReturnType<typeof teammate>) => act(async () => { who.setPresence({ live }); });
const strip = () => host.querySelector(".follow-strip");
const key = (k: string, at: EventTarget = window) => act(async () => { at.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });

describe("a teammate's comment", () => {
  it("shows by itself, marked New and said once, and leaves what is being written alone", async () => {
    await openReview();
    const field = must(host.querySelector<HTMLTextAreaElement>("#note-body"));
    const reply = must(host.querySelector<HTMLInputElement>('input[name="reply"]'));
    await act(() => {
      reply.value = "Half a reply"; reply.dispatchEvent(new Event("input", { bubbles: true }));
      field.value = "Half a comment"; field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    field.focus();
    field.setSelectionRange(4, 4);
    const asha = teammate("Asha");
    await tell({ rev: 1, page: 2, wrote: 0 }, asha);
    expect(reads()).toBe(0);
    portal = { ...portal, comments: [note("n1", "Asha", "First thoughts", 2, [{ id: "r1", body: "And a reply", author: { id: "asha", name: "Asha" }, createdAt: 2, cites: note("n1", "Asha", "").cites }] as Note["replies"]), note("n2", "Asha", "Second thoughts")] };
    await tell({ rev: 1, page: 2, wrote: 1 }, asha);
    await tell({ rev: 1, page: 2, wrote: 2 }, asha);
    await vi.waitFor(() => expect(text()).toContain("Second thoughts"), { timeout: 4000 });
    expect(reads()).toBe(1);
    expect(host.querySelectorAll(".note-new")).toHaveLength(2);
    expect(button("Show 2 new")).toBeTruthy();
    expect([...host.querySelectorAll('.sr[role="status"]')].map((e) => e.textContent)).toContain("1 new comment and 1 new reply from Asha.");
    // Nothing the person was doing has moved.
    expect(host.querySelector("#note-body")).toBe(field);
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe("Half a comment");
    expect(field.selectionStart).toBe(4);
    expect(must(host.querySelector<HTMLInputElement>('input[name="reply"]')).value).toBe("Half a reply");
    expect(page()).toBe("1");
  });

  it("is told to others when it is this person's, with three numbers and no word of it", async () => {
    await openReview();
    const field = must(host.querySelector<HTMLTextAreaElement>("#note-body"));
    await act(() => { field.value = "The secret budget"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { must(field.form).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await vi.waitFor(() => expect(text()).toContain("The secret budget"));
    await vi.waitFor(() => expect(hub.sent.at(-1)?.presence).toEqual({ live: { rev: 1, page: 1, wrote: 1 } }));
    expect(host.querySelector(".note-new")).toBeNull();
    for (const s of hub.sent) {
      expect(s.room).toBe(room());
      const live = (s.presence as { live: object }).live;
      expect(Object.keys(live)).toEqual(["rev", "page", "wrote"]);
      expect(Object.values(live).every((v) => typeof v === "number")).toBe(true);
    }
    expect(JSON.stringify(hub.sent)).not.toMatch(/secret|plan|Fixture/);
  });

  it("is not asked for while the window is hidden, and once when it is back", async () => {
    await openReview();
    const asha = teammate("Asha");
    const state = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    portal = { ...portal, comments: [...portal.comments, note("n2", "Asha", "While away")] };
    await tell({ rev: 1, page: 2, wrote: 1 }, asha);
    await new Promise((r) => setTimeout(r, 700));
    expect(reads()).toBe(0);
    state.mockReturnValue("visible");
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    await vi.waitFor(() => expect(text()).toContain("While away"), { timeout: 4000 });
    expect(reads()).toBe(1);
  });

  it("is fetched when the connection comes back, which the panel says is gone", async () => {
    await openReview();
    const r = must(mine.open()[0]);
    await act(async () => { r.become("offline"); });
    expect(text()).toContain("You are offline. New comments show when you are back online.");
    portal = { ...portal, comments: [...portal.comments, note("n2", "Asha", "While offline")] };
    await act(async () => { r.become("live"); });
    await vi.waitFor(() => expect(text()).toContain("While offline"), { timeout: 4000 });
    expect(text()).not.toContain("You are offline");
  });

  it("hides the comments when the Portal says they are no longer this person's to read, and leaves the room", async () => {
    await openReview();
    fx.freshRequest.mockRejectedValue(Object.assign(new Error("gone"), { status: 403 }));
    await tell({ rev: 1, page: 2, wrote: 1 }, teammate("Asha"));
    await vi.waitFor(() => expect(text()).toContain("Shared comments are hidden."), { timeout: 4000 });
    expect(text()).not.toContain("First thoughts");
    expect(host.querySelector(".presence-stack")).toBeNull();
    await vi.waitFor(() => expect(mine.open()).toHaveLength(0));
    // Refresh comments still asks, and brings them back when the answer changes.
    fx.freshRequest.mockImplementation(async () => ({ ...portal }));
    await click("Refresh comments");
    await vi.waitFor(() => expect(text()).toContain("First thoughts"));
  });

  it("leaves the room too when it was the person's own refresh that was refused", async () => {
    await openReview();
    fx.freshRequest.mockRejectedValue(Object.assign(new Error("gone"), { status: 404 }));
    await click("Refresh comments");
    await vi.waitFor(() => expect(text()).toContain("Shared comments are hidden."));
    await vi.waitFor(() => expect(mine.open()).toHaveLength(0));
  });

  it("never takes an answer for another review, however it was asked for", async () => {
    await openReview();
    const real = portal;
    fx.freshRequest.mockResolvedValue({ ...real, review: { ...real.review, projectId: "prj_other" }, comments: [note("x", "Asha", "Not yours")] });
    await tell({ rev: 1, page: 2, wrote: 1 }, teammate("Asha"));
    await vi.waitFor(() => expect(reads()).toBe(1), { timeout: 4000 });
    expect(text()).not.toContain("Not yours");
    expect(text()).toContain("First thoughts");
  });
});

describe("who is reading", () => {
  it("shows names and pages, goes to a person's page, and says a revision instead of going there", async () => {
    portal = { ...portal, review: { ...portal.review, latestRevision: 2 }, revisions: [first.revision, second.revision] };
    await openReview();
    const asha = teammate("Asha"), ravi = teammate("Ravi");
    await tell({ rev: 1, page: 4, wrote: 0 }, asha);
    await tell({ rev: 2, page: 5, wrote: 0 }, ravi);
    expect(text()).toContain("Reading now (2)");
    expect(host.querySelectorAll(".presence-stack .peer-chip")).toHaveLength(2);
    expect(must(button("Go to Asha, page 4")).textContent).toBe("Ashapage 4");
    expect(text()).toContain("Ravion revision 2, page 5");
    expect(button("Follow Ravi")).toBeUndefined();
    await click("Go to Asha, page 4");
    expect(page()).toBe("4");
    expect(strip()).toBeNull();
    await act(async () => { asha.close(); });
    expect(text()).toContain("Reading now (1)");
  });

  it("tells a newcomer at once where this person is", async () => {
    await openReview();
    const before = hub.sent.length;
    await tell({ rev: 1, page: 1, wrote: 0 }, teammate("Asha"));
    await vi.waitFor(() => expect(hub.sent.slice(before).some((s) => s.session === mine.open()[0]?.session)).toBe(true));
  });

  it("survives anything another client sends", async () => {
    await openReview();
    for (const [i, live] of [null, 7, "x", [], { rev: 1, page: -3 }, { rev: 1e99, page: 2 }, { rev: 1, page: "2", wrote: {} }, { rev: 1, page: 999, wrote: Number.NaN }].entries()) await tell(live, teammate("Eve", `eve${i}`));
    await tell({ rev: 1, page: 2, wrote: 0, html: "<img src=x>" }, teammate("<b>Mallory</b>\u202e", "mallory"));
    expect(text()).toContain("<b>Mallory</b>");
    expect(host.querySelector(".readers b, .readers img")).toBeNull();
    expect(text()).toContain("Evehere"); // past the last page: no page to go to
    expect(button("Go to Eve, page 999")).toBeUndefined();
    expect(page()).toBe("1");
  });

  it("lets a person who may only read see everything there is here", async () => {
    mine = hub.collab(scopeOf({ role: "viewer", capabilities: { canRead: true, canWrite: false, canArrange: false, isPersonal: false } }));
    fx.collab = mine;
    await openReview();
    const asha = teammate("Asha");
    portal = { ...portal, comments: [...portal.comments, note("n2", "Asha", "For viewers too")] };
    await tell({ rev: 1, page: 3, wrote: 1 }, asha);
    await vi.waitFor(() => expect(text()).toContain("For viewers too"), { timeout: 4000 });
    expect(button("Follow Asha")).toBeTruthy();
  });

  it.each([
    ["another project is in front", { projectId: "prj_other", key: "other" }],
    ["the whole workspace is in front", { kind: "workspace" as const, projectId: undefined, key: "ws" }],
  ])("joins no room when %s, and the review works as before", async (_why, over) => {
    mine = hub.collab(scopeOf(over));
    fx.collab = mine;
    await openReview(false);
    await new Promise((r) => setTimeout(r, 30));
    expect(hub.names()).toEqual([]);
    expect(text()).toContain("First thoughts");
    expect(text()).not.toMatch(/reading this|Not connected/);
    portal = { ...portal, comments: [...portal.comments, note("n2", "Asha", "By hand")] };
    await click("Refresh comments");
    await vi.waitFor(() => expect(text()).toContain("By hand"));
  });

  it("works as before in a Mini that has no rooms, or cannot open one", async () => {
    fx.collab = undefined;
    await openReview(false);
    expect(text()).toContain("First thoughts");
    await act(async () => { render(null, host); });
    fx.collab = { ...hub.collab(scopeOf()), room: async () => { throw new Error("room full"); } };
    await openReview(false);
    expect(text()).toContain("First thoughts");
    expect(text()).not.toMatch(/reading this|room full/);
  });

  it("still brings a teammate's comment by itself with no room, only while the panel is on screen", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      fx.collab = undefined;
      await openReview(false);
      portal = { ...portal, comments: [...portal.comments, note("n2", "Asha", "Came while nobody could say so")] };
      expect(reads()).toBe(0);
      await act(async () => { vi.advanceTimersByTime(ALONE_MS); });
      await vi.waitFor(() => expect(text()).toContain("Came while nobody could say so"), { timeout: 4000 });
      expect(reads()).toBe(1);
      // Hidden, or with the panel closed, nothing is asked.
      const seen = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
      await act(async () => { vi.advanceTimersByTime(3 * ALONE_MS); });
      seen.mockRestore();
      await click("Close review");
      await vi.waitFor(() => expect(host.querySelector(".side.review")).toBeNull());
      await act(async () => { vi.advanceTimersByTime(3 * ALONE_MS); });
      await new Promise((ok) => setTimeout(ok, 600));
      expect(reads()).toBe(1);
    } finally { vi.useRealTimers(); }
  });

  it("looks by itself far less often while a room can tell, for what was written in the Portal app", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      await openReview();
      await act(async () => { vi.advanceTimersByTime((WITH_ROOM - 1) * ALONE_MS); });
      await new Promise((ok) => setTimeout(ok, 600));
      expect(reads()).toBe(0);
      portal = { ...portal, comments: [...portal.comments, note("n2", "Asha", "Written in the Portal app")] };
      await act(async () => { vi.advanceTimersByTime(ALONE_MS); });
      await vi.waitFor(() => expect(text()).toContain("Written in the Portal app"), { timeout: 4000 });
      expect(reads()).toBe(1);
    } finally { vi.useRealTimers(); }
  });

  it("leaves the room with the workspace, and does not take it along", async () => {
    await openReview();
    await tell({ rev: 1, page: 4, wrote: 0 }, teammate("Asha"));
    await click("Follow Asha");
    const was = mine.open().length;
    expect(was).toBe(1);
    await act(async () => { mine.moveTo(scopeOf({ workspaceId: "acct_fixture/ws_else", projectId: "prj_else", key: "else" })); });
    expect(mine.open()).toHaveLength(0);
    expect(strip()).toBeNull();
    expect(text()).not.toContain("Reading now");
    expect(hub.names()).toEqual([`${scopeOf().key}/${room()}`]); // Asha's window alone
  });

  it("says it is leaving, so nobody keeps seeing this person there", async () => {
    await openReview();
    await act(async () => { render(null, host); });
    expect(hub.sent.at(-1)?.presence).toEqual({ live: null });
    expect(hub.names()).toEqual([]);
  });
});

describe("following", () => {
  const follow = async () => {
    await openReview();
    const asha = teammate("Asha");
    await tell({ rev: 1, page: 4, wrote: 0 }, asha);
    await click("Follow Asha");
    expect(page()).toBe("4");
    expect(strip()?.textContent).toContain("Following Asha");
    return asha;
  };
  it("keeps this window on their page, and sends them nothing but where this person is", async () => {
    const asha = await follow();
    await tell({ rev: 1, page: 6, wrote: 0 }, asha);
    expect(page()).toBe("6");
    expect(strip()).not.toBeNull();
    for (const s of hub.sent) expect(Object.keys((s.presence as { live: object }).live)).toEqual(["rev", "page", "wrote"]);
  });
  it("stops when the person turns a page, and stays stopped", async () => {
    const asha = await follow();
    await key("n");
    expect(page()).toBe("5");
    expect(strip()).toBeNull();
    await tell({ rev: 1, page: 2, wrote: 0 }, asha);
    expect(page()).toBe("5");
  });
  it.each([
    ["a scroll", () => { must(host.querySelector("main.stage")).dispatchEvent(new Event("wheel", { bubbles: true })); }],
    ["a scrolling key in the pages", () => { must(host.querySelector("main.stage")).dispatchEvent(new KeyboardEvent("keydown", { key: "PageDown", bubbles: true })); }],
    ["Escape", () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); }],
    ["Stop", () => { must(strip()?.querySelector("button")).click(); }],
  ])("stops on %s", async (_what, act_) => {
    await follow();
    await act(async () => { act_(); });
    expect(strip()).toBeNull();
    expect(page()).toBe("4");
    expect(host.querySelector(".side.review")).not.toBeNull();
  });
  it("takes Escape in the panel before the panel does", async () => {
    await follow();
    const field = must(host.querySelector("#note-body"));
    await key("Escape", field);
    expect(strip()).toBeNull();
    expect(host.querySelector(".side.review")).not.toBeNull();
    await key("Escape", field);
    expect(host.querySelector(".side.review")).toBeNull();
  });
  it("says they are on another revision, goes nowhere, and goes on when they are back", async () => {
    const asha = await follow();
    await tell({ rev: 2, page: 1, wrote: 0 }, asha);
    expect(page()).toBe("4");
    expect(strip()?.textContent).toContain("On revision 2. You are on revision 1.");
    await tell({ rev: 1, page: 2, wrote: 0 }, asha);
    expect(page()).toBe("2");
    expect(strip()?.textContent).toBe("Following AshaStop");
  });
  it("goes on with the panel closed, and ends when they leave", async () => {
    const asha = await follow();
    await click("Close review");
    expect(strip()).not.toBeNull();
    await tell({ rev: 1, page: 3, wrote: 0 }, asha);
    expect(page()).toBe("3");
    vi.useFakeTimers();
    try {
      await act(async () => { asha.close(); });
      await act(async () => { await vi.advanceTimersByTimeAsync(5_100); });
      expect(strip()).toBeNull();
    } finally { vi.useRealTimers(); }
  });
});
