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

describe("the package signature", () => {
  const line = () => document.body.querySelector<HTMLElement>('[data-testid="package-signature"]')?.textContent;

  it("says in one line what the host found, and keeps the file warning for an unknown publisher or no signature", () => {
    show(review({ signature: { state: "unknown", line: "Signed by an unknown publisher. Mini cannot check who made it." } }), false);
    expect(line()).toBe("Signed by an unknown publisher. Mini cannot check who made it.");
    expect(document.body.querySelector('[data-testid="file-warning"]')).not.toBeNull();
    show(review({ signature: { state: "unsigned", line: "Not signed. Mini cannot check who made it." } }), false);
    expect(line()).toBe("Not signed. Mini cannot check who made it.");
    expect(document.body.textContent).toContain("(not verified)");
  });

  it("a signature checked with the key Mini has for that publisher drops the cannot-check warning", () => {
    show(review({ signature: { state: "verified", publisherChecked: true, line: "Signed with the key this Mini has for the publisher com.lantern." } }), false);
    expect(line()).toBe("Signed with the key this Mini has for the publisher com.lantern.");
    expect(document.body.querySelector('[data-testid="file-warning"]')).toBeNull();
    expect(document.body.textContent).not.toContain("(not verified)");
  });

  it("a verified signature that is not tied to the publisher never makes the publisher look checked", () => {
    // The bytes match a key Mini knows; who the publisher is was not checked (an older host says no more than `verified`).
    for (const signature of [
      { state: "verified" as const, publisherChecked: false, line: "Signed with a key this Mini knows (loose-key). The key is not tied to a publisher, so Mini did not check the publisher named here." },
      { state: "verified" as const, line: "Signed by a publisher this Mini knows." },
    ]) {
      show(review({ signature }), false);
      expect(line()).toBe(signature.line);
      expect(document.body.querySelector('[data-testid="file-warning"]')).not.toBeNull();
      expect(document.body.textContent).toContain("Lantern Tools (not verified)");
    }
  });

  it("warns when the package would replace a signed app with one that is not signed the same way", () => {
    const warning = "The Terminal Buddy you have was signed with a key this Mini knows (acme-key). This package is not signed, so Mini cannot tell that it comes from the same publisher. Install it only if you know where it came from.";
    show(review({ warning, signatureChange: { from: "verified", to: "unsigned", keyId: "acme-key" }, signature: { state: "unsigned", line: "Not signed. Mini cannot check who made it." } }), false);
    const banner = must(document.body.querySelector<HTMLElement>('[data-testid="replace-warning"]'), "the warning");
    expect(banner.textContent).toContain("This package is not signed");
    expect(banner.textContent).toContain("Read this first.");
  });

  it("shows no line when the host sent none (an older host, a catalog install)", () => {
    show(review(), false);
    expect(line()).toBeUndefined();
    show(review({ signature: { state: "unsigned" } }), false);
    expect(line()).toBeUndefined();
  });
});

describe("an app that declares a search provider", () => {
  const block = () => document.body.querySelector<HTMLElement>('[data-testid="search-review"]');

  it("says in plain words that it sees what is typed in Mini's search, and where to turn that off", () => {
    show(review({ search: { line: "Sees what you type in Mini's search.", detail: "Each time you search in Mini, what you type is sent to Terminal Buddy so it can show its own results. You can turn this off in the app's settings." } }), false);
    const b = must(block(), "the search block");
    expect(b.querySelector("h3")?.textContent).toBe("Search");
    expect(b.textContent).toContain("Sees what you type in Mini's search.");
    expect(b.textContent).toContain("You can turn this off in the app's settings.");
  });

  it("shows nothing for an app without one", () => {
    show(review(), false);
    expect(block()).toBeNull();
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
