import { beforeEach, describe, expect, it, vi } from "vitest";

const print = vi.fn();
const toast = vi.fn();
const pages = { peek: vi.fn((): Record<string, { wvId?: string }> => ({ t1: { wvId: "wv1" } })) };
vi.mock("./webview", () => ({ wv: { print } }));
vi.mock("./pages", () => ({ pages }));
vi.mock("./live", () => ({ quietToast: toast }));

const { PRINT_LABEL, canSavePdf, pdfSavedText, savePageAsPdf } = await import("./printPage");
const chromium = { features: { page: { evalReturnsValues: true, print: true } } };

describe("Save page as PDF", () => {
  beforeEach(() => { print.mockReset(); toast.mockReset(); });

  it("is offered only where the engine says it can, on a web page that is open", () => {
    expect(canSavePdf(chromium, { url: "https://a.example/" }, { wvId: "wv1" })).toBe(true);
    // The built-in engine and an older host send no flag: nothing is offered that could fail without a word.
    expect(canSavePdf({ features: { page: { evalReturnsValues: true } } }, { url: "https://a.example/" }, { wvId: "wv1" })).toBe(false);
    expect(canSavePdf({ features: { page: { print: false } } }, { url: "https://a.example/" }, { wvId: "wv1" })).toBe(false);
    expect(canSavePdf(undefined, { url: "https://a.example/" }, { wvId: "wv1" })).toBe(false);
    expect(canSavePdf(chromium, { url: "mini://history" }, { wvId: "wv1" })).toBe(false);
    expect(canSavePdf(chromium, { url: "https://a.example/" }, undefined)).toBe(false);
    expect(canSavePdf(chromium, { url: "https://a.example/" }, { wvId: "wv1", failed: "dns" })).toBe(false);
    expect(canSavePdf(chromium, null, { wvId: "wv1" })).toBe(false);
  });

  it("says in plain words what it does", () => {
    expect(PRINT_LABEL).toBe("Save page as PDF");
    expect(pdfSavedText("Trip plan.pdf")).toBe("Saved Trip plan.pdf to Downloads");
    expect(pdfSavedText("")).toBe("Saved the page as a PDF in Downloads");
  });

  it("asks the page's engine and says where the file went", async () => {
    print.mockResolvedValue({ path: "/home/ava/Downloads/Trip plan.pdf", name: "Trip plan.pdf", bytes: 2048 });
    await expect(savePageAsPdf("t1")).resolves.toBe(true);
    expect(print).toHaveBeenCalledWith("wv1");
    expect(toast).toHaveBeenLastCalledWith("Saved Trip plan.pdf to Downloads");
  });

  it("says so, without a code, when the engine cannot or the save fails", async () => {
    print.mockRejectedValue(Object.assign(new Error("op not supported"), { code: "unsupported_role" }));
    await expect(savePageAsPdf("t1")).resolves.toBe(false);
    expect(toast).toHaveBeenLastCalledWith("This page can't be saved as a PDF here.");
    print.mockRejectedValue(Object.assign(new Error("Mini could not write the PDF to your Downloads folder."), { code: "conflict" }));
    await savePageAsPdf("t1");
    expect(toast).toHaveBeenLastCalledWith("Mini could not write the PDF to your Downloads folder.");
    print.mockRejectedValue(new Error(""));
    await savePageAsPdf("t1");
    expect(toast).toHaveBeenLastCalledWith("Couldn't save this page as a PDF.");
  });

  it("does nothing for a page that is not open, and runs one save at a time", async () => {
    pages.peek.mockReturnValueOnce({});
    await expect(savePageAsPdf("t1")).resolves.toBe(false);
    expect(print).not.toHaveBeenCalled();
    let done!: (v: unknown) => void;
    print.mockReturnValue(new Promise((r) => { done = r; }));
    const first = savePageAsPdf("t1");
    await expect(savePageAsPdf("t1")).resolves.toBe(false);
    expect(print).toHaveBeenCalledTimes(1);
    done({ name: "a.pdf" });
    await first;
  });
});
