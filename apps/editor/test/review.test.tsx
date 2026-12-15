// @vitest-environment happy-dom
import { render, type ComponentType } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { App } from "../src/App";
import { parseReview, wrongProject } from "../src/review";

vi.mock("../src/lang", () => ({ loadLang: async () => null }));
const gate = vi.hoisted(() => ({ loading: undefined as Promise<void> | undefined }));
vi.mock("../src/lazy", async original => {
  const real = await original<typeof import("../src/lazy")>();
  return { ...real, lazyModule: <P extends object>(loader: () => Promise<ComponentType<P>>) => {
    const component = real.lazyModule(loader);
    const load = component.preload;
    component.preload = async () => { await gate.loading; await load(); };
    return component;
  } };
});
const listeners = new Map<string, (value: unknown) => void>();
const ctx = vi.hoisted(() => ({ workspace: "ws-a", project: "proj-a" }));
const handlers = new Map<string, (input: unknown) => Promise<unknown>>();
vi.mock("@mini/sdk", () => ({ mini: {
  view: { params: {} }, context: ctx, ui: { setTitle: vi.fn(), toast: vi.fn() },
  fs: { list: vi.fn(async () => []), stat: vi.fn(), write: vi.fn(), read: vi.fn() },
  cap: vi.fn(async () => ({})), on: vi.fn((name: string, fn: (value: unknown) => void) => { listeners.set(name, fn); return () => listeners.delete(name); }),
  handle: vi.fn((name: string, fn: (input: unknown) => Promise<unknown>) => { handlers.set(name, fn); return () => handlers.delete(name); }),
} }));

const root = document.createElement("div");
document.body.append(root);
afterEach(async () => { await act(() => render(null, root)); handlers.clear(); listeners.clear(); Object.assign(ctx, { workspace: "ws-a", project: "proj-a" }); gate.loading = undefined; vi.clearAllMocks(); });

const DIFF = "--- a/notes.md\n+++ b/notes.md\n@@ -1,1 +1,2 @@\n # Notes\n+Fixture excerpt: hello from the local page\n";
const review = (over: Record<string, unknown> = {}) => ({ id: "step-1", runId: "run-1", path: "notes.md", diff: DIFF, sourceUrl: "http://127.0.0.1:7422/fixture.html", excerpt: "hello from the local page", project: "proj-a", workspace: "ws-a", ...over });
const invoke = async (input: unknown) => { let out: unknown; await act(async () => { out = await handlers.get("editor.open.v1")!(input); }); return out as Record<string, unknown>; };
const panels = () => root.querySelectorAll('section.review');

describe("parseReview", () => {
  it("keeps provenance and drops unsafe sources", () => {
    const ok = parseReview(review({ sourceUrl: "javascript:alert(1)" }));
    expect("review" in ok && ok.review.sourceUrl).toBeUndefined();
    expect(parseReview(review({ path: "../etc/passwd" }))).toHaveProperty("error");
    expect(parseReview(review({ diff: "" }))).toHaveProperty("error");
    expect(parseReview(review({ runId: undefined }))).toHaveProperty("error");
  });
  it("accepts an optional bounded step ID", () => {
    expect(parseReview(review({ stepId: "s".repeat(250) }))).toHaveProperty("review.stepId", "s".repeat(200));
    for (const stepId of [undefined, "", "  ", 42]) {
      expect(parseReview(review({ stepId }))).toHaveProperty("review.stepId", undefined);
    }
  });
  it("detects the wrong workspace or project", () => {
    const r = (parseReview(review()) as { review: never }).review;
    expect(wrongProject(r, { workspace: "ws-a", project: "proj-a" })).toBeUndefined();
    expect(wrongProject(r, { workspace: "ws-b" })).toMatch(/ws-b/);
    expect(wrongProject(r, { workspace: "ws-a", project: "proj-b" })).toMatch(/proj-b/);
  });
});

describe("editor.open.v1 with a review", () => {
  it("shows the change and its provenance read-only, writing nothing", async () => {
    await act(() => render(<App />, root));
    const out = await invoke({ path: "notes.md", review: review() });
    expect(out).toMatchObject({ opened: true, review: "shown" });
    expect(panels()).toHaveLength(1);
    const text = root.textContent ?? "";
    for (const s of ["notes.md", "http://127.0.0.1:7422/fixture.html", "hello from the local page", "proj-a", "run-1", "Nothing is applied here"]) expect(text).toContain(s);
    expect(mini.fs.write).not.toHaveBeenCalled();
    expect(mini.cap).not.toHaveBeenCalledWith(expect.stringMatching(/write/), expect.anything(), expect.anything());
  });

  it("shows only an explicitly supplied step ID", async () => {
    await act(() => render(<App />, root));
    await invoke({ path: "notes.md", review: review({ id: "change-set:1", stepId: "actual-step" }) });
    const meta = root.querySelector(".review-ids");
    if (!meta) throw new Error("missing review ids");
    expect(meta.textContent).toContain("Stepactual-step");
    expect(meta.textContent).not.toContain("change-set:1");
    await invoke({ path: "notes.md", review: review({ id: "other-review" }) });
    expect(meta.isConnected).toBe(true);
    expect(root.querySelector(".review-ids")?.textContent).not.toContain("Step");
  });

  it("keeps the run and step ids behind More details while the source is shown", async () => {
    await act(() => render(<App />, root));
    await invoke({ path: "notes.md", review: review({ stepId: "actual-step" }) });
    const ids = root.querySelector<HTMLElement>(".review-ids");
    if (!ids) throw new Error("missing review ids");
    const more = [...root.querySelectorAll<HTMLButtonElement>(".review button")].find((b) => b.textContent?.includes("More details"));
    if (!more) throw new Error("missing More details");
    expect(more.getAttribute("aria-expanded")).toBe("false");
    expect(ids.closest("section[hidden]")).not.toBeNull();
    expect(root.querySelector(".review-meta")?.textContent).toContain("Source");
    await act(() => { more.click(); });
    expect(more.getAttribute("aria-expanded")).toBe("true");
    expect(ids.closest("section[hidden]")).toBeNull();
    expect(ids.textContent).toContain("Runrun-1");
  });

  it("opens More details when there is nothing else to show", async () => {
    await act(() => render(<App />, root));
    await invoke({ path: "notes.md", review: review({ sourceUrl: undefined, excerpt: undefined, project: undefined, workspace: undefined }) });
    expect(root.querySelector(".review-meta:not(.review-ids)")).toBeNull();
    expect(root.querySelector(".review-ids")?.closest("section[hidden]")).toBeNull();
  });

  it("is idempotent for a duplicate submission", async () => {
    await act(() => render(<App />, root));
    await invoke({ path: "notes.md", review: review() });
    const again = await invoke({ path: "notes.md", review: review() });
    expect(again).toMatchObject({ opened: true, review: "duplicate" });
    expect(panels()).toHaveLength(1);
  });

  it("does not replace the reviewed file or text when a handoff reuses its id", async () => {
    await act(() => render(<App />, root));
    await invoke({ review: review() });
    expect(panels()[0]?.getAttribute("aria-label")).toBe("Proposed change to notes.md");
    const calls = vi.mocked(mini.fs.stat).mock.calls.length;
    const open = handlers.get("editor.open.v1");
    if (!open) throw new Error("Missing Editor review handler");
    await act(async () => {
      await expect(open({ review: review({ path: "other.md", excerpt: "Replacement text" }) }))
        .rejects.toThrow("A different review already uses this ID.");
    });
    expect(panels()).toHaveLength(1);
    expect(panels()[0]?.getAttribute("aria-label")).toBe("Proposed change to notes.md");
    expect(root.textContent).not.toContain("Replacement text");
    expect(mini.fs.stat).toHaveBeenCalledTimes(calls);
    expect(mini.fs.write).not.toHaveBeenCalled();
    expect(await invoke({ review: review() })).toMatchObject({ path: "notes.md", review: "duplicate" });
  });

  it("refuses a review for another project and changes nothing", async () => {
    await act(() => render(<App />, root));
    await expect(handlers.get("editor.open.v1")!({ path: "notes.md", review: review({ project: "proj-b" }) })).rejects.toThrow(/proj-b/);
    expect(panels()).toHaveLength(0);
    expect(mini.fs.write).not.toHaveBeenCalled();
  });

  it("drops a review if its panel loads after switching workspaces", async () => {
    await act(() => render(<App />, root));
    let release!: () => void;
    gate.loading = new Promise(resolve => { release = resolve; });
    const pending = handlers.get("editor.open.v1")!({ review: review() }).then(
      value => ({ value }), error => ({ error: error instanceof Error ? error.message : String(error) }),
    );
    listeners.get("command")?.({ name: "view.params", args: { params: { review: review() } } });
    await act(() => {
      Object.assign(ctx, { workspace: "ws-b", project: "proj-b" });
      listeners.get("context")?.(ctx);
    });
    let result: unknown;
    await act(async () => { release(); result = await pending; });
    expect(result).toEqual({ error: expect.stringContaining("workspace or project changed") });
    expect(panels()).toHaveLength(0);
    expect(root.textContent).not.toContain("Review not shown");
    expect(mini.fs.stat).not.toHaveBeenCalledWith(expect.stringContaining("notes.md"));
    const fresh = await invoke({ review: review({ workspace: "ws-b", project: "proj-b" }) });
    expect(fresh).toMatchObject({ opened: true, review: "shown" });
    expect(panels()).toHaveLength(1);
    expect(mini.fs.write).not.toHaveBeenCalled();
  });

  it.each([false, true])("a delayed review cannot replace a newer selection (newer closed=%s)", async (close) => {
    await act(() => render(<App />, root));
    let release!: () => void;
    gate.loading = new Promise(resolve => { release = resolve; });
    const open = handlers.get("editor.open.v1");
    if (!open) throw new Error("Missing Editor review handler");
    const delayed = open({ review: review({ id: "old", path: "old.md" }) }).then(
      reply => ({ reply }), error => ({ error: error instanceof Error ? error.message : String(error) }),
    );
    gate.loading = undefined;
    try {
      await invoke({ review: review({ id: "new", path: "new.md" }) });
      expect(panels()[0]?.getAttribute("aria-label")).toBe("Proposed change to new.md");
      if (close) {
        const button = [...root.querySelectorAll<HTMLButtonElement>("section.review button")].find(b => b.textContent?.trim() === "Close");
        if (!button) throw new Error("Missing review Close button");
        await act(() => button.click());
      }
      let result: unknown;
      await act(async () => { release(); result = await delayed; });
      expect(result).toEqual({ error: expect.stringContaining("left that review") });
      if (close) expect(panels()).toHaveLength(0);
      else expect(panels()[0]?.getAttribute("aria-label")).toBe("Proposed change to new.md");
      expect(mini.fs.stat).not.toHaveBeenCalledWith(expect.stringContaining("old.md"));
      expect(mini.fs.write).not.toHaveBeenCalled();
    } finally {
      release();
      await delayed;
    }
  });

  it.each(["Close", "project switch"] as const)("does not open a file from an obsolete Agent review after %s", async action => {
    await act(() => render(<App />, root));
    await invoke({ review: review() });
    const button = (label: string) => {
      const control = [...root.querySelectorAll<HTMLButtonElement>("section.review button")].find(b => b.textContent?.trim() === label);
      if (!control) throw new Error(`Missing review control: ${label}`);
      return control;
    };
    vi.mocked(mini.fs.stat).mockClear();
    await act(() => {
      const old = button("Open file");
      if (action === "Close") button("Close").click();
      else ctx.project = "proj-b";
      old.click();
    });
    expect(mini.fs.stat).not.toHaveBeenCalled();
    await invoke({ review: review({ id: "fresh", project: ctx.project }) });
    vi.mocked(mini.fs.stat).mockClear();
    await act(() => button("Open file").click());
    expect(mini.fs.stat).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("notes.md"));
    expect(mini.fs.write).not.toHaveBeenCalled();
  });

  it("closing the panel leaves the workspace unchanged", async () => {
    await act(() => render(<App />, root));
    await invoke({ path: "notes.md", review: review() });
    await act(() => { [...root.querySelectorAll<HTMLButtonElement>("section.review button")].find((b) => b.textContent === "Close")!.click(); });
    expect(panels()).toHaveLength(0);
    expect(mini.fs.write).not.toHaveBeenCalled();
  });
});

describe("a Replay rewind shown beside the chat (kind rewind)", () => {
  it("parses the kind and the point, and ignores any other kind", () => {
    expect(parseReview(review({ kind: "rewind", where: "after turn 2" }))).toMatchObject({ review: { kind: "rewind", where: "after turn 2" } });
    expect(parseReview(review({ kind: "apply", where: "after turn 2" }))).not.toHaveProperty("review.kind");
    expect(parseReview(review({ kind: "apply", where: "after turn 2" }))).not.toHaveProperty("review.where");
  });

  it("says it is what a rewind would do, read only, and writes nothing", async () => {
    await act(() => render(<App />, root));
    const out = await invoke({ path: "notes.md", review: review({ id: "rewind:c1:abc", kind: "rewind", where: "after turn 2", sourceUrl: undefined, excerpt: undefined }) });
    expect(out).toMatchObject({ opened: true, review: "shown" });
    expect(panels()[0]?.getAttribute("aria-label")).toBe("What a rewind would do to notes.md");
    const text = root.textContent ?? "";
    expect(text).toContain("back to how it was after turn 2");
    expect(text).toContain("rewinding stays in Agent's Replay");
    expect(text).toContain("Nothing is applied here");
    expect(text).not.toContain("approve or deny");
    expect(mini.fs.write).not.toHaveBeenCalled();
  });
});
