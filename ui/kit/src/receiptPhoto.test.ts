// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { pickReceipt, RECEIPT_TOO_BIG } from "./receiptPhoto";

describe("Add from a receipt, with a PDF", () => {
  afterEach(() => vi.restoreAllMocks());
  /** Picks `file` in the system's file picker. */
  async function pick(file: File) {
    const send = vi.fn(), fail = vi.fn();
    vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(function (this: HTMLInputElement) {
      expect(this.accept).toContain(".pdf");
      Object.defineProperty(this, "files", { value: [file] });
      this.onchange?.(new Event("change"));
    });
    pickReceipt(send, fail);
    await vi.waitFor(() => expect(send.mock.calls.length + fail.mock.calls.length).toBe(1));
    return { send, fail };
  }

  it("hands the file itself to the Agent as a draft in a new chat", async () => {
    const { send } = await pick(new File(["%PDF-1.4 made up"], "Invoice 12.pdf", { type: "application/pdf" }));
    expect(send).toHaveBeenCalledWith({ intent: "ask.agent", data: { prompt: "Sort this receipt into the right apps.", chat: "new", attachments: [{ kind: "file", title: "Invoice 12.pdf", mediaType: "application/pdf", data: btoa("%PDF-1.4 made up") }] } });
  });
  it("is known by its name when the system gives no type", async () => {
    const { send } = await pick(new File(["%PDF"], "BILL.PDF"));
    expect(send.mock.calls[0]![0].data.attachments[0].kind).toBe("file");
  });
  it("says what to do with one that is too large", async () => {
    const { send, fail } = await pick(new File([new Uint8Array(1_600_000)], "big.pdf", { type: "application/pdf" }));
    expect(send).not.toHaveBeenCalled();
    expect(fail).toHaveBeenCalledWith(RECEIPT_TOO_BIG);
  });
});
