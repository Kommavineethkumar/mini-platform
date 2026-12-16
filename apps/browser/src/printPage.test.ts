import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Tab } from "./core/types";
import { canPrint, canSavePdf, printRefusal, printTab, savePdfTab, type PrintDeps } from "./printPage";

const tab = (over: Partial<Tab> = {}): Tab => ({ id: "t1", url: "https://example.com/report", title: "Quarterly report", pinned: false, private: false, agent: false, ...over }) as Tab;
const row = { features: { page: {} } };

function deps(over: Partial<PrintDeps> = {}): PrintDeps & { toasts: string[]; noted: unknown[] } {
  const toasts: string[] = [];
  const noted: unknown[] = [];
  return {
    toasts,
    noted,
    wvId: () => "wv_1",
    engine: () => row,
    print: vi.fn(async () => ({})),
    printToPdf: vi.fn(async () => ({ path: "/Users/me/Downloads/Quarterly report.pdf", name: "Quarterly report.pdf", bytes: 1234, truncated: false })),
    verdict: () => ({ rule: "allow", note: "" }),
    note: (e, ctx) => { noted.push({ e, ctx }); },
    toast: (text) => { toasts.push(text); },
    ...over,
  };
}

describe("who can print or save a page", () => {
  it("offers both for an ordinary web page, and for a private one", () => {
    expect(canPrint(tab(), "wv_1", row)).toBe(true);
    expect(canSavePdf(tab(), "wv_1", row)).toBe(true);
    expect(canSavePdf(tab({ private: true }), "wv_1", row)).toBe(true);
  });

  it("offers neither for a page that is not a web page, not open yet, or the assistant's", () => {
    for (const t of [tab({ url: "mini://history" }), tab({ url: "" }), tab({ agent: true })]) {
      expect(printRefusal("savePdf", t, "wv_1", row)).not.toBeNull();
      expect(printRefusal("print", t, "wv_1", row)).not.toBeNull();
    }
    expect(printRefusal("print", tab(), undefined, row)).toBe("Wait for the page to finish opening.");
    expect(printRefusal("print", null, "wv_1", row)).toBe("Open a web page first.");
  });

  it("follows what the engine says, and only an explicit no counts", () => {
    const noPrint = { features: { page: { print: false, savePdf: true } } };
    expect(canPrint(tab(), "wv_1", noPrint)).toBe(false);
    expect(printRefusal("print", tab(), "wv_1", noPrint)).toBe("This page can't be printed here. Try Save as PDF.");
    expect(canSavePdf(tab(), "wv_1", noPrint)).toBe(true);
    const neither = { features: { page: { print: false, savePdf: false } } };
    expect(printRefusal("savePdf", tab(), "wv_1", neither)).toBe("This page can't be saved as a PDF here yet.");
    expect(canPrint(tab(), "wv_1", undefined)).toBe(true);
    expect(canSavePdf(tab(), "wv_1", { features: {} })).toBe(true);
  });
});

describe("print", () => {
  it("opens the print dialog of the page", async () => {
    const d = deps();
    await printTab(tab(), d);
    expect(d.print).toHaveBeenCalledWith("wv_1");
    expect(d.toasts).toEqual([]);
  });

  it("says plainly when the dialog could not open", async () => {
    const d = deps({ print: vi.fn(async () => { throw Object.assign(new Error("x"), { code: "unsupported" }); }) });
    await printTab(tab(), d);
    expect(d.toasts).toEqual(["This page can't be printed here. Try Save as PDF."]);
  });
});

describe("save as PDF", () => {
  let d: ReturnType<typeof deps>;
  beforeEach(() => { d = deps(); });

  it("sends the title as the name hint, adds a Downloads row and says where it went", async () => {
    await savePdfTab(tab(), d);
    expect(d.printToPdf).toHaveBeenCalledWith("wv_1", "Quarterly report");
    expect(d.noted).toHaveLength(1);
    const { e, ctx } = d.noted[0] as { e: Record<string, unknown>; ctx: Record<string, unknown> };
    expect(e).toMatchObject({ state: "completed", suggestedFilename: "Quarterly report.pdf", path: "/Users/me/Downloads/Quarterly report.pdf", receivedBytes: 1234, totalBytes: 1234, url: "https://example.com/report" });
    expect(ctx).toMatchObject({ private: false, tabId: "t1", wvId: "wv_1", pageUrl: "https://example.com/report" });
    expect(d.toasts).toEqual(["Saved Quarterly report.pdf to Downloads"]);
  });

  it("keeps a private page's file out of the saved history by marking the row private", async () => {
    await savePdfTab(tab({ private: true }), d);
    expect((d.noted[0] as { ctx: { private: boolean } }).ctx.private).toBe(true);
  });

  it("tells the person when a very long page was cut", async () => {
    d = deps({ printToPdf: vi.fn(async () => ({ path: "/d/a.pdf", name: "a.pdf", bytes: 9, truncated: true })) });
    await savePdfTab(tab(), d);
    expect(d.toasts).toEqual(["Saved a.pdf to Downloads. The page was very long, so the end was left off."]);
  });

  it("is blocked by the organization's download rule, with its own words, and asks the host for nothing", async () => {
    d = deps({ verdict: () => ({ rule: "block", note: "Delete it." }) });
    await savePdfTab(tab(), d);
    expect(d.printToPdf).not.toHaveBeenCalled();
    expect(d.toasts).toEqual(["Your organization doesn't allow downloads in the Browser."]);
  });

  it("shows the organization's note when its rule asks, then saves", async () => {
    d = deps({ verdict: (host) => ({ rule: "ask", note: host ? `${host} sent you a file.` : "Your organization asks you to check where a download comes from." }) });
    await savePdfTab(tab(), d);
    expect(d.toasts[0]).toBe("Your organization asks you to check where a download comes from.");
    expect(d.printToPdf).toHaveBeenCalled();
  });

  it("words every failure and adds no row", async () => {
    const fail = (message: string, code = "internal") => deps({ printToPdf: vi.fn(async () => { throw Object.assign(new Error(message), { code }); }) });
    for (const [code, message, say] of [
      ["unsupported", "x", "This page can't be saved as a PDF here yet."],
      ["timeout", "x", "Saving took too long. Try again."],
      ["invalid_input", "This page has nothing to save yet.", "This page has nothing to save yet."],
      ["internal", "Couldn't save the file: your Downloads folder is missing.", "Couldn't save the file: your Downloads folder is missing."],
      ["forbidden", "no", "Only you can save a page as a PDF."],
    ] as const) {
      const f = fail(message, code);
      await savePdfTab(tab(), f);
      expect(f.toasts, code).toEqual([say]);
      expect(f.noted, code).toEqual([]);
    }
  });

  it("does nothing, and says why, for a page it cannot save", async () => {
    await savePdfTab(tab({ url: "mini://history" }), d);
    expect(d.printToPdf).not.toHaveBeenCalled();
    expect(d.toasts).toEqual(["Open a web page first."]);
  });

  it("does not save twice while one save is running", async () => {
    let release: (v: unknown) => void = () => {};
    d = deps({ printToPdf: vi.fn(() => new Promise((r) => { release = r; })) as never });
    const first = savePdfTab(tab(), d);
    await savePdfTab(tab(), d);
    expect(d.printToPdf).toHaveBeenCalledTimes(1);
    expect(d.toasts).toEqual(["Still saving this page. One moment."]);
    release({ path: "/d/a.pdf", name: "a.pdf", bytes: 1, truncated: false });
    await first;
    expect(d.noted).toHaveLength(1);
  });
});
