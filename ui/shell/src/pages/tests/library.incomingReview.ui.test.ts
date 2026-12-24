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
import { must } from "../../testSupport";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); resetLabsForTest(); vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 })); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); resetLabsForTest(); });

const review = (o: Partial<InstallReview> = {}): InstallReview => ({
  reviewId: "rev_cli", app: { id: "dev.test.term", name: "Terminal Buddy", version: "0.9.2", publisher: "Lantern Tools" }, scope: { kind: "user" }, source: "file",
  capabilities: [{ id: "storage.kv", autoGranted: true }, { id: "host.pty", reason: "Run your build", autoGranted: false }],
  ...o,
});
const show = (r: InstallReview, elsewhere: boolean, error?: string) => act(() => render(h(ReviewDialog, {
  target: { source: {}, name: r.app.name, appId: r.app.id }, review: r, lines: reviewLines(r), tree: undefined, updating: !!r.update, busy: false, error,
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

describe("an install that failed", () => {
  it("says why first in the review, and brings it into sight when it comes", () => {
    const seen: string[] = [];
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) { seen.push(this.textContent ?? ""); });
    show(review(), false);
    expect(document.body.querySelector(".mini-error-note")).toBeNull();
    expect(seen).toEqual([]);
    show(review(), false, "There is no room left on this computer");
    const note = must(document.body.querySelector(".mini-error-note"), "the reason");
    const warning = must(document.body.querySelector('[data-testid="file-warning"]'), "the file warning");
    expect(note.compareDocumentPosition(warning) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(seen).toEqual(["There is no room left on this computer"]);
  });
});

describe("the permission rows", () => {
  // The rows sit in the list inside the Permissions group (a <fieldset>, so its group role is implicit).
  const row = (id: string) => [...document.body.querySelectorAll<HTMLElement>("fieldset[aria-labelledby] > div > div")].find((r) => r.textContent?.includes(id));

  it("lead with the plain title and keep the exact id after it, small and muted", () => {
    show(review(), false);
    const pty = must(row("host.pty"), "host.pty row");
    const [title, id] = [...pty.querySelectorAll<HTMLElement>("span")].filter((s) => s.textContent === "Terminal" || s.textContent === "host.pty");
    expect(title?.textContent).toBe("Terminal");
    expect(title?.classList.contains("mono")).toBe(false);
    expect(id?.textContent).toBe("host.pty");
    expect(id?.classList.contains("mono")).toBe(true);
    expect(id?.classList.contains("muted")).toBe(true);
  });

  it("show an id this Mini does not know once, as the id", () => {
    show(review({ capabilities: [{ id: "x.unknown", autoGranted: false }] }), false);
    const shown = [...must(row("x.unknown"), "x.unknown row").querySelectorAll<HTMLElement>("span:not(.sr-only)")].filter((s) => s.textContent === "x.unknown");
    expect(shown).toHaveLength(1);
    expect(must(shown[0], "shown[0]").classList.contains("mono")).toBe(true);
  });

  it("name each checkbox for its permission, and the name stays put as it is switched off", () => {
    let lines = reviewLines(review());
    const draw = () => act(() => render(h(ReviewDialog, {
      target: { source: {}, name: "Terminal Buddy", appId: "dev.test.term" }, review: review(), lines, tree: undefined, updating: false, busy: false,
      onChange: (l) => { lines = l; draw(); }, onConfirm: () => {}, onClose: () => {},
    }), root));
    draw();
    const box = () => must(document.body.querySelector<HTMLInputElement>('input[type="checkbox"]'), "checkbox");
    const name = () => box().closest("label")?.textContent;
    expect(name()).toBe("Terminal: Allow");
    const on = box().checked;
    act(() => { box().click(); });
    expect(box().checked).toBe(!on);
    expect(name()).toBe("Terminal: Allow");
  });

  it("sit in a group named by the Permissions heading", () => {
    show(review(), false);
    // A <fieldset>: a group by its own element, with no role attribute to keep in step either.
    const group = must(document.body.querySelector<HTMLElement>("fieldset[aria-labelledby]"), "fieldset");
    const head = must(document.getElementById(must(group.getAttribute("aria-labelledby"), "labelledby")), "heading");
    expect(head.textContent).toBe("Permissions");
    // A real h3: a heading at level 3 for assistive tech, with no role attribute to keep in step.
    expect(head.tagName).toBe("H3");
  });
});

describe("the warnings", () => {
  it("use the kit banner and keep their test hooks and words", () => {
    show(review({ replaces: { name: "Terminal Buddy", publisher: "Other", source: "catalog", version: "0.8.0" }, warning: "This removes the other app." }), false);
    const replace = must(document.body.querySelector<HTMLElement>('[data-testid="replace-warning"]'), "replace-warning");
    expect(replace.classList.contains("mini-banner")).toBe(true);
    expect(replace.querySelector(".mini-banner-text")?.getAttribute("aria-live")).toBe("assertive");
    expect(replace.textContent).toContain("This removes the other app.");
    expect(replace.textContent).toContain("You lose:");
    show(review(), false);
    const file = must(document.body.querySelector<HTMLElement>('[data-testid="file-warning"]'), "file-warning");
    expect(file.classList.contains("mini-banner")).toBe(true);
    expect(file.textContent).toContain("Mini can't check who made this file");
  });
});

describe("a stale offer", () => {
  it("leaves one default button: Check for updates, with the accept button plain and disabled", () => {
    act(() => render(h(ReviewDialog, {
      target: { source: {}, name: "Terminal Buddy", appId: "dev.test.term" }, review: review(), lines: reviewLines(review()), tree: undefined, updating: false, busy: false,
      onChange: () => {}, onConfirm: () => {}, onClose: () => {}, onCheckUpdates: () => {},
    }), root));
    const primaries = [...document.body.querySelectorAll<HTMLButtonElement>("button.primary, button.danger")].map((b) => b.textContent?.trim());
    expect(primaries).toEqual(["Check for updates"]);
    const accept = [...document.body.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Install anyway");
    expect(accept?.disabled).toBe(true);
  });
});
