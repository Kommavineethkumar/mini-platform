import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./mini", () => ({ mini: { kv: { get: vi.fn(async () => undefined), set: vi.fn(async () => {}) }, intents: { send: vi.fn() }, ui: { toast: vi.fn(), toastError: vi.fn() } }, standalone: false, viewInstance: () => "v1", viewParams: () => ({}), ready: async () => ({}) }));

const S = await import("./state");
const { notePdfLink } = await import("./pdfLinks");
import type { Download } from "./core/downloads";

const row = (over: Partial<Download> = {}): Download => ({ id: "d1", name: "annual-report-2026.pdf", url: "https://fernhill.example/r.pdf", path: "/Users/s/Downloads/annual-report-2026.pdf", state: "completed", startedAt: 1, endedAt: 2, tabId: "t1", ...over });
const started = row({ state: "started", endedAt: undefined });

describe("PDF links, live (BRW-33)", () => {
  const open = vi.fn(async (_d: Download) => {});
  const note = vi.fn<(text: string, action?: { label: string; run(): void }) => void>();
  beforeEach(() => {
    open.mockClear(); note.mockClear();
    S.tabs.value = { tabs: [{ id: "t1", url: "https://fernhill.example/reports", title: "Reports", private: false, lastActive: 1 } as never], groups: [], activeId: "t1", rev: 0 };
    S.settings.value = { ...S.settings.value, pdfLinks: "reader" };
  });

  it("hands a PDF a page downloaded to Reader and says so", () => {
    notePdfLink([started], [row()], { open, note });
    expect(note).toHaveBeenCalledWith("Opening annual-report-2026.pdf in Reader");
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ id: "d1" }));
  });

  it("leaves a PDF alone that was saved together with other files", () => {
    notePdfLink([started], [row({ batch: true })], { open, note });
    expect(open).not.toHaveBeenCalled();
    expect(note).not.toHaveBeenCalled();
  });

  it("offers it instead when the person asked to be asked; Open in Reader opens it", () => {
    S.settings.value = { ...S.settings.value, pdfLinks: "ask" };
    notePdfLink([started], [row()], { open, note });
    expect(open).not.toHaveBeenCalled();
    const [text, action] = note.mock.calls[0] ?? [];
    expect(text).toBe("annual-report-2026.pdf downloaded");
    expect(action?.label).toBe("Open in Reader");
    action?.run();
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("only keeps the download when asked to, and for private or agent tabs", () => {
    S.settings.value = { ...S.settings.value, pdfLinks: "keep" };
    notePdfLink([started], [row()], { open, note });
    S.settings.value = { ...S.settings.value, pdfLinks: "reader" };
    S.tabs.value = { ...S.tabs.value, tabs: S.tabs.value.tabs.map((t, i) => (i === 0 ? { ...t, agent: true } : t)) };
    notePdfLink([started], [row()], { open, note });
    notePdfLink([started], [row({ private: true })], { open, note });
    expect(note).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it("does nothing for a change that is not a PDF finishing", () => {
    notePdfLink([], [started], { open, note });
    notePdfLink([row()], [row()], { open, note });
    notePdfLink([], [row({ name: "a.zip", path: "/d/a.zip" })], { open, note });
    expect(note).not.toHaveBeenCalled();
  });
});
