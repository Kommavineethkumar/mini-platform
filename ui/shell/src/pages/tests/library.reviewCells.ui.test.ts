// @vitest-environment happy-dom
// Lab "What it can touch", the request in four cells: an install, update or replace review ends with What, Where, Cost
// and Undo, in the approval card's order, following the tiles as the person switches them off. With the lab off the
// review is unchanged. The cells only say; the Undo cell never claims more than Mini can take back from here.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, type InstallReview } from "../../api/client";
import { InstallFlow, ReviewDialog, touchLines } from "../library/InstallFlow";
import { reviewLines } from "../library/logic";
import { reviewCells } from "../library/reviewCells";
import { labTouch, resetLabsForTest } from "../../state/labs";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); resetLabsForTest(); vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 })); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); resetLabsForTest(); });

const review: InstallReview = {
  reviewId: "rev_1", app: { id: "dev.test.term", name: "Terminal Buddy", version: "1.0.0", publisher: "Lantern Tools" }, scope: { kind: "user" },
  capabilities: [
    { id: "storage.kv", autoGranted: true },
    { id: "host.pty", reason: "Run your build", autoGranted: false },
    { id: "net.fetch", constraints: { hosts: ["api.example.com"] }, autoGranted: false },
  ],
};

const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };
const cell = (name: string) => document.body.querySelector<HTMLElement>(`[data-testid="review-cells"] [data-cell="${name}"]`)?.textContent ?? "";

async function openReview() {
  vi.spyOn(api, "install").mockResolvedValue({ status: "review", review });
  act(() => render(h(InstallFlow, { target: { source: { catalog: "dev.test.term" }, name: "Terminal Buddy" }, tree: undefined, onDone: () => {}, onClose: () => {}, toast: () => {} }), root));
  const cont = must([...document.body.querySelectorAll("button")].find((b) => b.textContent === "Continue"), "Continue button");
  await act(async () => { cont.click(); });
  await flush();
}

it("shows no cells with the lab off", async () => {
  await openReview();
  expect(document.body.querySelector('[data-testid="review-cells"]')).toBeNull();
});

it("ends an install review with What, Where, Cost and Undo, in that order", async () => {
  labTouch.value = true;
  await openReview();
  const dl = must(document.body.querySelector<HTMLElement>('[data-testid="review-cells"]'), "review cells");
  expect(dl.tagName).toBe("DL");
  expect([...dl.querySelectorAll("dt")].map((d) => d.textContent)).toEqual(["What", "Where", "Cost", "Undo"]);
  expect(cell("what")).toContain("Install Terminal Buddy");
  expect(cell("what")).toContain("3 areas, 1 sensitive");
  expect(cell("where")).toContain("Library · just you");
  expect(cell("cost")).toBe("CostFree");
  expect(cell("undo")).toContain("Uninstall any time");
  expect(cell("undo")).toContain("What it does with its access stays done.");
});

it("follows the tiles as the person switches one off, and still grants only on Install", async () => {
  labTouch.value = true;
  const confirm = vi.spyOn(api, "confirmInstall");
  await openReview();
  act(() => must(document.body.querySelector<HTMLButtonElement>('[data-cap="host.pty"]'), "host.pty tile").click());
  expect(cell("what")).toContain("2 areas");
  expect(cell("what")).not.toContain("sensitive");
  act(() => must(document.body.querySelector<HTMLButtonElement>('[data-cap="net.fetch"]'), "net.fetch tile").click());
  // Only its own storage is left: uninstalling takes all of it back.
  expect(cell("what")).toContain("1 area");
  expect(cell("undo")).toContain("reinstalling brings it back");
  expect(cell("undo")).not.toContain("stays done");
  expect(confirm).not.toHaveBeenCalled();
});

it("says what an update adds and that Mini keeps the version before for 24 hours", () => {
  labTouch.value = true;
  const upd: InstallReview = {
    ...review, capabilities: [...review.capabilities, { id: "host.process", autoGranted: false }, { id: "model", autoGranted: false }],
    update: { from: "0.9.2", added: [{ id: "host.process", change: "new" }, { id: "net.fetch", change: "wider" }] },
  };
  act(() => render(h(ReviewDialog, { target: { source: {}, name: "Terminal Buddy", appId: "dev.test.term", updating: { version: "0.9.2" } as never }, review: upd, lines: reviewLines(upd), tree: undefined, updating: true, busy: false, onChange: () => {}, onConfirm: () => {}, onClose: () => {} }), root));
  expect(cell("what")).toContain("Terminal Buddy 1.0.0");
  expect(cell("what")).toContain("+1 area, 1 reaches further");
  expect(cell("cost")).toContain("Using AI models may cost tokens");
  // Mini keeps the version before ready for 24 hours (LIB-10), so the cell no longer says it can't go back.
  expect(cell("undo")).toContain("Keeps 0.9.2 for 24 hours");
  expect(cell("undo")).toContain("If 1.0.0 fails to start, Mini goes back to 0.9.2");
  expect(cell("undo")).toContain("Revoke the new access any time on its Library page");
});

it("says a linked dev folder's update can't step back from here", () => {
  labTouch.value = true;
  const upd: InstallReview = { ...review, update: { from: "0.9.2", added: [] } };
  act(() => render(h(ReviewDialog, { target: { source: {}, name: "Terminal Buddy", appId: "dev.test.term", updating: { version: "0.9.2", source: "dev" } as never }, review: upd, lines: reviewLines(upd), tree: undefined, updating: true, busy: false, onChange: () => {}, onConfirm: () => {}, onClose: () => {} }), root));
  expect(cell("undo")).toContain("Can't go back to 0.9.2");
});

it("says an update that adds nothing adds nothing", () => {
  const lines = touchLines(reviewLines({ ...review, update: { from: "0.9.2", added: [] } }));
  const c = reviewCells({ lines, name: "Terminal Buddy", version: "1.0.0", where: "Just me", scopeKind: "user", updating: { from: "0.9.2" } });
  expect(c.what.sub).toBe("No new access");
  expect(c.undo.sub).toBe("Revoke any access any time on its Library page");
});

it("says a replace can't be undone, and names everyone for a shared scope", () => {
  const lines = touchLines(reviewLines(review));
  const c = reviewCells({ lines, name: "Terminal Buddy", version: "1.0.0", where: "Atlas Platform", scopeKind: "org", replaces: { name: "Old Buddy" } });
  expect(c.what.text).toBe("Replace Old Buddy");
  expect(c.where.text).toBe("Library · everyone in Atlas Platform");
  expect(c.undo).toMatchObject({ state: "no", text: "Can't be undone" });
});

it("says when an app asks for nothing", () => {
  const c = reviewCells({ lines: [], name: "Clock", version: "1.0.0", where: "Just me", scopeKind: "user" });
  expect(c.what.sub).toBe("Asks for no access");
  expect(c.undo.state).toBe("undoable");
});
