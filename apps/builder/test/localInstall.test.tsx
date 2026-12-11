// @vitest-environment happy-dom
// BLD-10: Ship's "Install on this computer" row (Local). A visual draft is sent to Mini's own install review; Builder then says
// what that means (this computer only, not signed, not shared) and points to Library › Publish. A code project says to build first.
import { render, h } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { draftOf } from "../src/core/blueprints";
import { applyVisual, block, visualOf } from "../src/core/visual";
import { validateDraft } from "../src/core/validate";
import { Ship } from "../src/ui/Ship";
import type { Draft } from "../src/core/types";

let root: HTMLElement | undefined;
afterEach(() => { if (root) { render(null, root); root.remove(); root = undefined; } vi.restoreAllMocks(); });
const text = () => root?.textContent ?? "";
const mount = async (draft: Draft, fsState: "denied" | "standalone" = "denied") => {
  const el = document.createElement("div"); document.body.append(el); root = el;
  await act(async () => { render(h(Ship, { draft, issues: validateDraft(draft), fs: null, fsState }), el); });
};
const button = (label: string) => [...(root?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;

describe("Install on this computer", () => {
  it("a visual draft goes to Mini's install review, then says it is local and not signed", async () => {
    const base = draftOf("focus");
    const draft = applyVisual(base, { ...visualOf(base), blocks: [block("Hero")] });
    const post = vi.spyOn(window.parent, "postMessage").mockImplementation(() => {});
    await mount(draft);
    expect(text()).toContain("Install on this computer");
    expect(text()).toContain("Try it with real data");
    expect(text()).toContain("Local");
    await act(async () => { button("Install…")?.click(); });
    expect(post).toHaveBeenCalledTimes(1);
    expect((post.mock.calls[0]?.[0] as { type: string } | undefined)?.type).toBe("mini.builder.install");
    expect(text()).toContain("Sent to Mini's install review");
    expect(text()).toContain("installed on this computer only: not signed, not shared");
    expect(text()).toContain("Library › Publish");
  });

  it("a code project says to export and build it first, and offers no Install", async () => {
    await mount(draftOf("focus"));
    expect(text()).toContain("Install on this computer");
    expect(text()).toContain("Library › Install from file");
    expect(button("Install…")).toBeUndefined();
  });

  it("outside Mini there is no review to send to", async () => {
    const base = draftOf("focus");
    await mount(applyVisual(base, { ...visualOf(base), blocks: [block("Hero")] }), "standalone");
    expect(button("Install…")?.disabled).toBe(true);
  });
});
