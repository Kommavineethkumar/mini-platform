import { beforeEach, describe, expect, it, vi } from "vitest";

const print = vi.fn();
const toast = vi.fn();
const pages = { peek: vi.fn((): Record<string, { wvId?: string }> => ({ t1: { wvId: "wv1" } })) };
vi.mock("./webview", () => ({ wv: { print } }));
vi.mock("./pages", () => ({ pages }));
vi.mock("./live", () => ({ quietToast: toast }));

const { PRINT_LABEL, PRINT_DIALOG_LABEL, canSavePdf, pdfSavedText, printFromCommand, printLabel, savePageAsPdf } = await import("./printPage");
const chromium = { features: { page: { evalReturnsValues: true, print: true } } };

describe("Save page as PDF", () => {
  beforeEach(() => { print.mockReset(); toast.mockReset(); });

  it("is offered only where the engine says it can, on a web page that is open", () => {
    expect(canSavePdf(chromium, { url: "https://a.example/" }, { wvId: "wv1" })).toBe(true);
    // The built-in engine where it prints (macOS and Linux): the same entry, served by the system print dialog.
    expect(canSavePdf({ builtIn: true, features: { page: { evalReturnsValues: true, print: true } } }, { url: "https://a.example/" }, { wvId: "wv1" })).toBe(true);
    // The built-in engine elsewhere and an older host send no flag: nothing is offered that could fail without a word.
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
    expect(printLabel(chromium)).toBe("Save page as PDF");
    expect(printLabel({ ...chromium, builtIn: false })).toBe("Save page as PDF");
    // One entry: on the built-in engine it opens the system print dialog, so it says Print.
    expect(PRINT_DIALOG_LABEL).toBe("Print…");
    expect(printLabel({ ...chromium, builtIn: true })).toBe("Print…");
    expect(pdfSavedText("Trip plan.pdf")).toBe("Saved Trip plan.pdf to Downloads");
    expect(pdfSavedText("")).toBe("Saved the page as a PDF in Downloads");
  });

  it("asks the page's engine and says where the file went", async () => {
    print.mockResolvedValue({ path: "/home/ava/Downloads/Trip plan.pdf", name: "Trip plan.pdf", bytes: 2048 });
    await expect(savePageAsPdf("t1")).resolves.toBe(true);
    expect(print).toHaveBeenCalledWith("wv1");
    expect(toast).toHaveBeenLastCalledWith("Saved Trip plan.pdf to Downloads");
  });

  it("opens the built-in engine's print dialog without claiming a file was saved", async () => {
    print.mockResolvedValue({});
    await expect(savePageAsPdf("t1")).resolves.toBe(true);
    expect(print).toHaveBeenCalledWith("wv1");
    expect(toast).not.toHaveBeenCalled();
  });

  it("says so, without a code, when the engine cannot or the save fails", async () => {
    print.mockRejectedValue(Object.assign(new Error("op not supported"), { code: "unsupported_role" }));
    await expect(savePageAsPdf("t1")).resolves.toBe(false);
    expect(toast).toHaveBeenLastCalledWith("This page can't be printed or saved as a PDF here.");
    print.mockRejectedValue(Object.assign(new Error("Mini could not write the PDF to your Downloads folder."), { code: "conflict" }));
    await savePageAsPdf("t1");
    expect(toast).toHaveBeenLastCalledWith("Mini could not write the PDF to your Downloads folder.");
    print.mockRejectedValue(new Error(""));
    await savePageAsPdf("t1");
    expect(toast).toHaveBeenLastCalledWith("Couldn't print this page.");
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

// The command bar and the shell's command reach the same entry as the More row and the key. Unlike the key, which is left
// alone where the engine cannot print, a command a person chose must answer in plain words.
describe("Print from the command bar", () => {
  const web = { url: "https://a.example/" };
  beforeEach(() => { print.mockReset(); toast.mockReset(); });

  it("prints where the engine can", async () => {
    print.mockResolvedValue({ name: "a.pdf" });
    await printFromCommand(chromium, web, { wvId: "wv1" }, "t1");
    expect(print).toHaveBeenCalledWith("wv1");
  });
  it("says so where the engine cannot print, and does nothing else", async () => {
    await printFromCommand({ features: { page: { evalReturnsValues: true } } }, web, { wvId: "wv1" }, "t1");
    expect(print).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith("Printing isn't available in this view.");
  });
  it("says the same where the page has no native view of its own (the web shell)", async () => {
    await printFromCommand(chromium, web, undefined, "t1");
    expect(print).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith("Printing isn't available in this view.");
  });
  it("asks for a web page when the tab is not one", async () => {
    await printFromCommand(chromium, { url: "mini://history" }, { wvId: "wv1" }, "t1");
    await printFromCommand(chromium, undefined, undefined, "");
    expect(print).not.toHaveBeenCalled();
    expect(toast).toHaveBeenNthCalledWith(1, "Open a web page to print it.");
    expect(toast).toHaveBeenNthCalledWith(2, "Open a web page to print it.");
  });
});
