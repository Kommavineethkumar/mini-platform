import { describe, expect, it } from "vitest";
import { blockedMessage, contextItemId, contextItems, gateContext, sendablePinned, sendableProject, type ContextReview, type RunSources } from "../src/core/context-review";

const A = { workspace: "w", project: "alpha" };
const B = { workspace: "w", project: "beta" };
const dest = { provider: "mock", model: "m1" };
const src = (scope = A, note = "Alpha notes"): RunSources => ({
  scope,
  pinned: [{ id: "p1", kind: "note", label: "Notes", content: note, addedAt: 1 }],
  project: { files: [{ path: "AGENTS.md", bytes: 11, loadedAt: 1 }], text: "## AGENTS.md\nalpha rules" },
  attachments: [{ kind: "text", label: "spec", text: "key sk-abcdefghijklmnopqrstuvwx" }],
});
const reviewOf = async (s: RunSources, extra: Partial<ContextReview> = {}): Promise<ContextReview> => ({
  scope: s.scope, destination: dest, items: (await contextItems(s)).map((x) => ({ id: x.id, revision: x.revision })), ...extra,
});

describe("contextItems", () => {
  it("lists every source with a scoped id, reason, revision and pending redactions", async () => {
    const items = await contextItems(src());
    expect(items.map((x) => x.kind)).toEqual(["attachment", "pinned", "instruction"]);
    expect(items[1].id).toBe(contextItemId("pinned", A, "p1"));
    expect(items.every((x) => x.reason && /^[0-9a-f]{32}$/.test(x.revision))).toBe(true);
    expect(items[0].redactions).toBe(1);
  });
});

describe("gateContext", () => {
  it("allows the reviewed set unchanged and records it", async () => {
    const s = src();
    const g = gateContext(await reviewOf(s), await contextItems(s), { scope: A, destination: dest, now: 5 });
    expect(g.consumed.blocked).toBeUndefined();
    expect(g.consumed.sent).toHaveLength(3);
  });

  it("never substitutes a same-named item from another project", async () => {
    const review = await reviewOf(src(A));
    const g = gateContext(review, await contextItems(src(B)), { scope: B, destination: dest, now: 5 });
    expect(g.allowed.size).toBe(0);
    expect(g.consumed.blocked?.problems.map((p) => p.reason)).toContain("scope_changed");
    expect(blockedMessage(g.consumed)).toMatch(/another workspace or project/);
  });

  it("blocks on a changed item by default and leaves it out with omit", async () => {
    const review = await reviewOf(src());
    const now = await contextItems(src(A, "edited"));
    const blocked = gateContext(review, now, { scope: A, destination: dest, now: 5 });
    expect(blocked.consumed.blocked?.problems).toEqual([{ id: contextItemId("pinned", A, "p1"), label: "Notes", reason: "changed" }]);
    const omitted = gateContext({ ...review, onProblem: "omit" }, now, { scope: A, destination: dest, now: 5 });
    expect(omitted.allowed.has(contextItemId("pinned", A, "p1"))).toBe(false);
    expect(omitted.consumed.leftOut.map((x) => x.reason)).toContain("changed");
  });

  it("tells denied from missing", async () => {
    const review = await reviewOf(src());
    const s = { ...src(), project: { files: [], text: "", denied: ["AGENTS.md"] } };
    const denied = [{ id: contextItemId("instruction", A, "AGENTS.md"), kind: "instruction" as const, label: "AGENTS.md" }];
    const g = gateContext({ ...review, onProblem: "omit" }, await contextItems(s), { scope: A, destination: dest, denied, now: 5 });
    expect(g.consumed.leftOut).toContainEqual({ id: denied[0].id, label: denied[0].label, reason: "denied" });
  });

  it("records removed items and leaves out ones added after the review", async () => {
    const s = src();
    const items = await contextItems(s);
    const pinned = items.find((x) => x.kind === "pinned")!;
    const review: ContextReview = { scope: A, destination: dest, items: items.filter((x) => x !== pinned).map((x) => ({ id: x.id, revision: x.revision })), removed: [pinned.id] };
    const later = { ...s, pinned: [...s.pinned!, { id: "p2", kind: "note" as const, label: "New", content: "new", addedAt: 2 }] };
    const g = gateContext(review, await contextItems(later), { scope: A, destination: dest, now: 5 });
    expect(g.consumed.leftOut).toEqual([
      { id: pinned.id, label: "Notes", reason: "removed" },
      { id: contextItemId("pinned", A, "p2"), label: "New", reason: "not_reviewed" },
    ]);
    expect(sendablePinned(later.pinned, A, g.allowed)).toEqual([]);
  });

  it("blocks when the destination changed", async () => {
    const s = src();
    const g = gateContext(await reviewOf(s), await contextItems(s), { scope: A, destination: { provider: "mock", model: "m2" }, now: 5 });
    expect(g.consumed.blocked?.problems.map((p) => p.reason)).toEqual(["destination_changed"]);
  });
});

it("rebuilds instruction text from kept files only, redacted", () => {
  const info = { files: [{ path: "AGENTS.md", bytes: 9, loadedAt: 1 }, { path: "CLAUDE.md", bytes: 35, loadedAt: 1 }], text: "## AGENTS.md\nkeep this\n\n## CLAUDE.md\ntoken sk-abcdefghijklmnopqrstuvwx" };
  const all = new Set([contextItemId("instruction", A, "CLAUDE.md")]);
  const out = sendableProject(info, A, all)!;
  expect(out.files.map((f) => f.path)).toEqual(["CLAUDE.md"]);
  expect(out.text).toBe("## CLAUDE.md\ntoken [redacted]");
});
