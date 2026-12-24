import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./mini", () => ({ mini: { kv: { get: vi.fn(async () => undefined), set: vi.fn(async () => {}) }, call: vi.fn(), ui: { toast: vi.fn() } }, standalone: false, viewInstance: () => "v1", viewParams: () => ({}), ready: async () => ({}) }));

const S = await import("./state");
const { DOWNLOAD_EVENT, noteForRecipes } = await import("./tellRecipes");
import type { Download } from "./core/downloads";

const row = (over: Partial<Download> = {}): Download => ({ id: "d1", name: "invoice.pdf", url: "https://cdn.example/x/invoice.pdf?token=abc", path: "/Users/s/Downloads/invoice.pdf", state: "completed", startedAt: 1, endedAt: 2, tabId: "t1", pageUrl: "https://www.fernhill.example/bills?id=7", ...over });
const started = row({ state: "started", endedAt: undefined });

describe("Recipes is told of a finished download", () => {
  const wanted = vi.fn(async (): Promise<readonly string[]> => [DOWNLOAD_EVENT]);
  const tell = vi.fn(async () => ({}));
  const tab = (o: object = {}) => { S.tabs.value = { tabs: [{ id: "t1", url: "https://fernhill.example", title: "Bills", private: false, lastActive: 1, ...o } as never], groups: [], activeId: "t1", rev: 0 }; };
  beforeEach(() => { wanted.mockReset().mockResolvedValue([DOWNLOAD_EVENT]); tell.mockReset().mockResolvedValue({}); tab(); });

  it("with its name, kind and site, never its path or address", async () => {
    await noteForRecipes([started], [row()], { wanted, tell });
    expect(tell.mock.calls).toEqual([[{ name: "invoice.pdf", kind: "documents", site: "fernhill.example" }]]);
  });
  it("only when a routine waits for one", async () => {
    wanted.mockResolvedValue(["teamboard.task.assigned"]);
    await noteForRecipes([started], [row()], { wanted, tell });
    expect(tell).not.toHaveBeenCalled();
  });
  it("never for a private tab or one an agent works in, and Recipes is not even asked", async () => {
    await noteForRecipes([started], [row({ private: true })], { wanted, tell });
    tab({ private: true });
    await noteForRecipes([started], [row()], { wanted, tell });
    tab({ agent: true });
    await noteForRecipes([started], [row()], { wanted, tell });
    expect(wanted).not.toHaveBeenCalled();
  });
  it("once, and not for one that failed, was cancelled or had finished before", async () => {
    for (const after of [row({ state: "failed" }), row({ state: "cancelled" }), started]) await noteForRecipes([started], [after], { wanted, tell });
    await noteForRecipes([row()], [row(), row({ id: "d2", state: "started" })], { wanted, tell });
    expect(tell).not.toHaveBeenCalled();
  });
  it("a missing Recipes or a routine that fails leaves the download alone", async () => {
    wanted.mockRejectedValue(new Error("not found"));
    await expect(noteForRecipes([started], [row()], { wanted, tell })).resolves.toBeUndefined();
    wanted.mockResolvedValue([DOWNLOAD_EVENT]); tell.mockRejectedValue(new Error("failed"));
    await expect(noteForRecipes([started], [row()], { wanted, tell })).resolves.toBeUndefined();
  });
});
