// @vitest-environment happy-dom
// Flow LIB-06 (portal.html#flow=LIB-06): an install started outside this window (`mini app install` in a terminal) opens the
// Library's review with a heading that says so, and what, from where and for whom; the Library's own installs keep "Review install".
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstallReview } from "../../api/client";
import { ReviewDialog } from "../library/InstallFlow";
import { reviewLines } from "../library/logic";
import { elsewhereHeading } from "../library/incomingWords";
import { resetLabsForTest } from "../../state/labs";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); resetLabsForTest(); vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 })); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); resetLabsForTest(); });

const review = (o: Partial<InstallReview> = {}): InstallReview => ({
  reviewId: "rev_cli", app: { id: "dev.test.term", name: "Terminal Buddy", version: "0.9.2", publisher: "Lantern Tools" }, scope: { kind: "user" }, source: "file",
  capabilities: [{ id: "storage.kv", autoGranted: true }, { id: "host.pty", reason: "Run your build", autoGranted: false }],
  ...o,
});
const show = (r: InstallReview, elsewhere: boolean) => act(() => render(h(ReviewDialog, {
  target: { source: {}, name: r.app.name, appId: r.app.id }, review: r, lines: reviewLines(r), tree: undefined, updating: !!r.update, busy: false,
  onChange: () => {}, onConfirm: () => {}, onClose: () => {}, elsewhere,
}), root));

describe("the words", () => {
  it("say where it came from, what, from where and for whom", () => {
    expect(elsewhereHeading({ name: "Terminal Buddy", version: "0.9.2", source: "file", updating: false, where: "you" })).toEqual({
      title: "Install request from outside this window",
      sub: "Terminal Buddy 0.9.2 · from a file · for you. The mini command line or another Mini window asked; nothing changes until you accept.",
    });
    expect(elsewhereHeading({ name: "Focus", source: "catalog", updating: true, where: "Atlas" }).title).toBe("Update request from outside this window");
    expect(elsewhereHeading({ name: "Focus", source: { kind: "odd" }, updating: true, where: "Atlas" }).sub).toMatch(/^Focus · stays installed for Atlas\./);
  });
});

describe("the dialog", () => {
  it("an incoming review says it came from outside this window", () => {
    show(review(), true);
    const text = document.body.textContent ?? "";
    expect(text).toContain("Install request from outside this window");
    expect(text).toContain("Terminal Buddy 0.9.2 · from a file · for");
    expect(text).not.toContain("Review install");
    // The file warning (LIB-05) still shows beside it.
    expect(document.body.querySelector('[data-testid="file-warning"]')).not.toBeNull();
  });

  it("the Library's own review keeps its heading", () => {
    show(review(), false);
    expect(document.body.textContent).toContain("Review install");
    expect(document.body.textContent).not.toContain("from outside this window");
  });

  it("a replace keeps its warning headline even when it came from elsewhere", () => {
    show(review({ replaces: { name: "Terminal Buddy", publisher: "Other", source: "catalog", version: "0.8.0" }, warning: "This removes the other app." }), true);
    expect(document.body.textContent).toContain("Replace Terminal Buddy");
    expect(document.body.textContent).not.toContain("from outside this window");
  });
});
