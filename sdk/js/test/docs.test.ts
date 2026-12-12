import { describe, expect, it, vi } from "vitest";
import { indexedDocumentList, indexedSearchKeys } from "../src/worker";

describe("indexedSearchKeys", () => {
  it("sends the longest eligible term and preserves storage order", async () => {
    const cap = vi.fn().mockResolvedValue({ keys: ["note:z", "note:\uE000", "note:\u{10000}"] });
    const terms = ["ab", "A_B:C", "été", "FOU:R", "x".repeat(257)];
    expect(await indexedSearchKeys({ cap }, "notes", terms)).toEqual(["note:z", "note:\uE000", "note:\u{10000}"]);
    expect(cap).toHaveBeenCalledExactlyOnceWith("storage.docs", "search", { collection: "notes", term: "A_B:C" });
  });

  it("guards an app view's captured workspace before reading an index", async () => {
    const cap = vi.fn().mockResolvedValue({ keys: [] });
    await indexedSearchKeys({ cap }, "conversations", ["cobalt"], "local:original");
    expect(cap).toHaveBeenCalledExactlyOnceWith("storage.docs", "search", {
      collection: "conversations",
      term: "cobalt",
      expectedWorkspace: "local:original",
    });
  });

  it("skips the host request when no term can use the index", async () => {
    const cap = vi.fn();
    expect(await indexedSearchKeys({ cap }, "notes", ["ab", "éclair", "has space", "word\n", "x".repeat(257)])).toBeUndefined();
    expect(cap).not.toHaveBeenCalled();
  });

  it("distinguishes a complete empty result from an unavailable index", async () => {
    const cap = vi.fn().mockResolvedValueOnce({ keys: [] }).mockResolvedValueOnce({ keys: null }).mockResolvedValueOnce({ keys: ["note:a", 2] });
    await expect(indexedSearchKeys({ cap }, "notes", ["query"])).resolves.toEqual([]);
    await expect(indexedSearchKeys({ cap }, "notes", ["query"])).resolves.toBeUndefined();
    await expect(indexedSearchKeys({ cap }, "notes", ["query"])).resolves.toBeUndefined();
  });

  it.each([
    "Unknown capability storage.docs.",
    "Unknown capability op storage.docs/search (the dev host implements storage.kv only)",
    "storage.docs has no operation search.",
  ])("falls back when the host says %s", async (message) => {
    const cap = vi.fn().mockRejectedValue(new Error(message));
    await expect(indexedSearchKeys({ cap }, "notes", ["query"])).resolves.toBeUndefined();
  });

  it("propagates a real storage failure", async () => {
    const error = new Error("Your data is locked.");
    const cap = vi.fn().mockRejectedValue(error);
    await expect(indexedSearchKeys({ cap }, "notes", ["query"])).rejects.toBe(error);
  });
});

describe("indexedDocumentList", () => {
  const rank = (key: string) => ({ key, updatedAt: 2, pinned: true });
  const note = rank("note:a");

  it("keeps the host order, all cutoff ties, and the total", async () => {
    const page = { rows: [rank("note:z"), note], total: 20 };
    const cap = vi.fn().mockResolvedValue(page);
    await expect(indexedDocumentList({ cap }, "pinnedOnly", 1)).resolves.toEqual(page);
    expect(cap).toHaveBeenCalledExactlyOnceWith("storage.docs", "list", { collection: "notes", order: "pinnedOnly", limit: 1 });
  });

  it("distinguishes an empty collection from an unavailable index", async () => {
    const cap = vi.fn().mockResolvedValueOnce({ rows: [], total: 0 }).mockResolvedValueOnce({ rows: null, total: null });
    await expect(indexedDocumentList({ cap }, "updated", 1)).resolves.toEqual({ rows: [], total: 0 });
    await expect(indexedDocumentList({ cap }, "updated", 1)).resolves.toBeUndefined();
  });

  it.each([
    { rows: [], total: 5 },
    { rows: [rank("conv:a")], total: 1 },
    { rows: [note, note], total: 2 },
    { rows: [note], total: 0 },
    { rows: [note], total: 1.5 },
    { rows: [note], total: "1" },
    { rows: [{ ...note, updatedAt: null }], total: 1 },
    { rows: [{ ...note, pinned: 1 }], total: 1 },
  ])("requests a scan when the reply is invalid (%j)", async (page) => {
    const cap = vi.fn().mockResolvedValue(page);
    await expect(indexedDocumentList({ cap }, "pinnedFirst", 2)).resolves.toBeUndefined();
  });

  it.each([
    "Unknown capability storage.docs.",
    "Unknown capability op storage.docs/list (the dev host implements storage.kv only)",
    "storage.docs has no operation list.",
  ])("falls back when the host says %s", async (message) => {
    const cap = vi.fn().mockRejectedValue(new Error(message));
    await expect(indexedDocumentList({ cap }, "updated", 1)).resolves.toBeUndefined();
  });

  it("preserves permission and storage errors", async () => {
    const error = new Error("The user denied storage.docs.");
    const cap = vi.fn().mockRejectedValue(error);
    await expect(indexedDocumentList({ cap }, "updated", 1)).rejects.toBe(error);
  });
});
