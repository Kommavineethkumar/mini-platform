// Prompt 3: a Browser page/excerpt handed to Agent keeps its provenance, and the agent's proposed change goes to the
// Editor as a read-only review (editor.open.v1 `review`). Failure paths (no Editor, wrong project, denied, duplicate)
// are reported and send nothing else.
import { describe, expect, it, vi } from "vitest";
import { parseLaunch } from "../src/core/launch";
import { MAX_PROVENANCE_EXCERPT } from "../src/core/types";
import { reviewFor, sendChangeSetToEditor, sendReviewToEditor, type EditorReview } from "../src/ui/common";

const FIXTURE = "http://127.0.0.1:7422/fixture.html";
const DIFF = "--- a/notes.md\n+++ b/notes.md\n@@ -1 +1,2 @@\n # Notes\n+Fixture excerpt: hello from the local page\n";
const step = { id: "step-1", diff: { path: "notes.md", unified: DIFF, additions: 1, deletions: 0 } };

describe("hand-off provenance", () => {
  it("keeps the source URL and the chosen excerpt on a Browser selection", () => {
    const l = parseLaunch({ intent: "ask.agent", data: { prompt: "Add this", attachments: [{ kind: "text", title: "Selection", text: "hello from the local page", url: FIXTURE }] } });
    expect(l.attachments[0]).toMatchObject({ url: FIXTURE, excerpt: "hello from the local page" });
  });

  it("keeps provenance on a shared page and bounds the excerpt", () => {
    const l = parseLaunch({ intent: "share.url", data: { url: FIXTURE, title: "Fixture", excerpt: "x".repeat(10_000) } });
    expect(l.attachments[0].url).toBe(FIXTURE);
    expect(l.attachments[0].excerpt).toHaveLength(MAX_PROVENANCE_EXCERPT);
  });

  it("drops a non-http(s)/file source instead of showing it", () => {
    const l = parseLaunch({ intent: "ask.agent", data: { prompt: "p", attachments: [{ kind: "text", text: "t", url: "javascript:alert(1)" }] } });
    expect(l.attachments[0].url).toBeUndefined();
    expect(l.attachments[0].excerpt).toBeUndefined();
  });
});

describe("reviewFor", () => {
  const conv = {
    projectId: "proj-a", projectWorkspace: "ws-a",
    items: [
      { kind: "user" as const, id: "u1", text: "Add this", at: 1, attachments: [{ kind: "text", label: "Selection", url: FIXTURE, excerpt: "hello from the local page" }] },
      { kind: "run" as const, id: "r", runId: "run-1", at: 2 },
    ],
  };

  it("carries the diff, source, excerpt, project and run", () => {
    expect(reviewFor(step, "run-1", conv, { workspace: "ws-x", project: "proj-x" })).toEqual({
      id: "step-1", stepId: "step-1", runId: "run-1", path: "notes.md", diff: DIFF, sourceUrl: FIXTURE, excerpt: "hello from the local page", project: "proj-a", workspace: "ws-a",
    });
  });

  it("falls back to the view's context and has no source without a hand-off", () => {
    const r = reviewFor(step, "run-1", { items: [] }, { workspace: "ws-x", project: "proj-x" });
    expect(r).toMatchObject({ project: "proj-x", workspace: "ws-x" });
    expect(r?.sourceUrl).toBeUndefined();
  });

  it("is nothing without a diff or a run", () => {
    expect(reviewFor({ id: "s" }, "run-1", conv, undefined)).toBeUndefined();
    expect(reviewFor(step, undefined, conv, undefined)).toBeUndefined();
  });
});

describe("sendReviewToEditor", () => {
  const review: EditorReview = { id: "step-1", runId: "run-1", path: "notes.md", diff: DIFF, project: "proj-a" };
  const ctl = (invoke: (...a: unknown[]) => unknown) => ({ mini: { invoke: vi.fn(invoke) } }) as never;

  it("sends only the review (path + review) to editor.open.v1", async () => {
    const c = ctl(async () => ({ status: "ok", output: { opened: true, path: "notes.md", review: "shown" } }));
    expect(await sendReviewToEditor(c, review)).toEqual({ ok: true, status: "shown" });
    expect((c as { mini: { invoke: ReturnType<typeof vi.fn> } }).mini.invoke).toHaveBeenCalledWith("editor.open.v1", { path: "notes.md", review });
  });

  it("sends the actual step id separately from the review id", async () => {
    const c = ctl(async () => ({ status: "ok", output: { review: "shown" } }));
    const withStep = { ...review, id: "review-1", stepId: "step-1" };
    await sendReviewToEditor(c, withStep);
    expect((c as { mini: { invoke: ReturnType<typeof vi.fn> } }).mini.invoke).toHaveBeenCalledWith("editor.open.v1", { path: "notes.md", review: withStep });
  });

  it("does not invent a step id for a change-set review", async () => {
    const invoke = vi.fn(async () => ({ status: "ok", output: { review: "shown" } }));
    const cs = { id: "change-set", runId: "run-1", files: [{ path: "notes.md", diff: { path: "notes.md", unified: DIFF, additions: 1, deletions: 0 } }] };
    await sendChangeSetToEditor({ mini: { invoke } } as never, cs as never);
    expect(invoke).toHaveBeenCalledWith("editor.open.v1", { path: "notes.md", review: { id: "change-set:1", runId: "run-1", path: "notes.md", diff: DIFF } });
  });

  it.each(["hidden", "queued", undefined])("requires an explicit display confirmation (%s)", async (status) => {
    expect(await sendReviewToEditor(ctl(async () => ({ status: "ok", output: { review: status } })), review))
      .toEqual({ ok: false, error: expect.stringContaining("did not confirm") });
  });

  it("reports a duplicate", async () => {
    expect(await sendReviewToEditor(ctl(async () => ({ status: "ok", output: { review: "duplicate" } })), review)).toEqual({ ok: true, status: "duplicate" });
  });

  it("reports a missing Editor (host not_found)", async () => {
    const err = Object.assign(new Error("No installed app provides editor.open.v1 here."), { code: "not_found" });
    const r = await sendReviewToEditor(ctl(async () => { throw err; }), review);
    expect(r).toEqual({ ok: false, error: expect.stringContaining("isn't installed") });
  });

  it("reports a refusal for another project", async () => {
    const r = await sendReviewToEditor(ctl(async () => { throw new Error('This change was proposed for project "proj-a", but the Editor is showing "proj-b".'); }), review);
    expect(r).toEqual({ ok: false, error: expect.stringContaining("proj-b") });
  });

  it("reports a denied or pending permission", async () => {
    expect(await sendReviewToEditor(ctl(async () => ({ status: "denied", error: { code: "request_denied", message: "The request was denied." } })), review))
      .toEqual({ ok: false, error: "The request was denied." });
    expect((await sendReviewToEditor(ctl(async () => ({ status: "pending", request: "r1" })), review)).ok).toBe(false);
  });
});
