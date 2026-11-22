import { describe, expect, it } from "vitest";
import type { ExternalReview } from "@mini/types";
import { ago, externalReviewWords, safeHref } from "./externalReview";

const NOW = 10_000_000;
const review = (over: Partial<ExternalReview> = {}): ExternalReview => ({
  id: "rlnk_1", taskId: "tsk_1", projectId: "prj_1",
  source: { id: "rsrc_1", provider: "simulator", scope: "acme/widgets", status: "active" },
  item: { kind: "pull_request", number: 42, title: "Add export", url: "https://sim.local/acme/widgets/pull/42", state: "open", author: "dee", updatedAt: 1 },
  state: "current", lastSyncedAt: NOW - 5 * 60_000, lastCheckAt: null, lastError: null,
  mirrored: ["kind", "number", "title", "url", "state", "author", "updatedAt"],
  miniOwned: ["title", "assignee", "column", "notes", "due", "comments"],
  ...over,
});

describe("external review words", () => {
  it("names the source and the item, and links only to http(s)", () => {
    const w = externalReviewWords(review(), NOW);
    expect(w.label).toBe("Pull request #42 in acme/widgets");
    expect(w.open).toBe("Open pull request #42");
    expect(w.href).toBe("https://sim.local/acme/widgets/pull/42");
    expect(safeHref("javascript:alert(1)")).toBeNull();
    expect(safeHref("not a url")).toBeNull();
  });

  it("says whether Mini is current and when it last updated", () => {
    expect(externalReviewWords(review(), NOW)).toMatchObject({ status: "Up to date · last updated 5 min ago", tone: "ok" });
    const stale = externalReviewWords(review({ state: "stale", lastError: "down" }), NOW);
    expect(stale.tone).toBe("warn");
    expect(stale.status).toContain("could not reach simulator");
    expect(stale.status).toContain("keep working");
    expect(externalReviewWords(review({ state: "no_access" }), NOW).status).toContain("lost access to acme/widgets");
    expect(externalReviewWords(review({ state: "disconnected" }), NOW).tone).toBe("off");
  });

  it("separates mirrored fields from Mini's own", () => {
    const w = externalReviewWords(review({ item: { ...review().item, kind: "issue" } }), NOW);
    expect(w.label.startsWith("Issue #42")).toBe(true);
    expect(w.mirrored).toBe("Mirrored from simulator (read-only): kind, number, title, link, state, author, last change");
    expect(w.miniOwned).toBe("Mini owns: title, reviewer, column, notes, due date, comments");
  });

  it("words elapsed time", () => {
    expect(ago(NOW, NOW)).toBe("just now");
    expect(ago(NOW - 3 * 3_600_000, NOW)).toBe("3 h ago");
    expect(ago(NOW - 5 * 86_400_000, NOW)).toBe("5 days ago");
  });
});
