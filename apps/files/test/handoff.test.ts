import { describe, expect, it, vi } from "vitest";
import { handOffPdf, type SendResult } from "../src/core";
import { WORKSPACE } from "../src/policy";

const path = `${WORKSPACE}/books/a.pdf`;
const sender = (...answers: (SendResult | null)[]) => vi.fn(async (_req: { intent: string; data: Record<string, unknown> }) => answers.shift() ?? null);

describe("Open in Reader hand-off", () => {
  it("sends the standard open.file intent with the path and the PDF media type first", async () => {
    const send = sender({ ok: true, handler: "dev.mini.reader", status: "opened" });
    expect(await handOffPdf(send, path)).toBe("opened");
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({ intent: "open.file", data: { path, mime: "application/pdf" } });
  });

  it("falls back to open.pdf only when the host confirms there is no handler for open.file", async () => {
    const send = sender({ ok: false, handler: null, status: "none" }, { ok: true, handler: "dev.mini.reader", status: "opened" });
    expect(await handOffPdf(send, path)).toBe("opened");
    expect(send.mock.calls.map((c) => c[0].intent)).toEqual(["open.file", "open.pdf"]);
    expect(send.mock.calls[1][0].data).toEqual({ path });
  });

  it("does not ask twice when the person cancelled the chooser", async () => {
    const send = sender({ ok: false, handler: null, status: "cancelled" });
    expect(await handOffPdf(send, path)).toBe("cancelled");
    expect(send).toHaveBeenCalledTimes(1);
    expect(await handOffPdf(sender({ ok: false, handler: null, status: "none" }, { ok: false, handler: null, status: "cancelled" }), path)).toBe("cancelled");
  });

  it.each([
    null,
    { ok: false, handler: "dev.mini.reader", status: "error" },
    { ok: false, handler: "dev.mini.reader", status: "none" },
    { ok: false, handler: null },
  ] as const)("does not try the legacy PDF handler on an unconfirmed result (%s)", async reply => {
    const send = sender(reply, { ok: true, handler: "dev.mini.reader" });
    expect(await handOffPdf(send, path)).toBe("unconfirmed");
    expect(send).toHaveBeenCalledExactlyOnceWith({ intent: "open.file", data: { path, mime: "application/pdf" } });
  });

  it("preserves uncertainty when the confirmed legacy fallback fails", async () => {
    const send = sender({ ok: false, handler: null, status: "none" }, { ok: false, handler: "dev.mini.reader", status: "error" });
    expect(await handOffPdf(send, path)).toBe("unconfirmed");
    expect(send.mock.calls.map(([request]) => request.intent)).toEqual(["open.file", "open.pdf"]);
  });

  it("reports that nothing can open it when neither intent has a handler", async () => {
    expect(await handOffPdf(sender({ ok: false, handler: null, status: "none" }, { ok: false, handler: null, status: "none" }), path)).toBe("unavailable");
  });
});

it.each(["pending", "denied"] as const)("does not try a legacy PDF handler when the first handler is %s", async status => {
  const send = sender({ ok: false, handler: "dev.mini.reader", status }, { ok: true, handler: "dev.mini.reader", status: "opened" });
  expect(await handOffPdf(send, path)).toBe(status);
  expect(send).toHaveBeenCalledExactlyOnceWith({ intent: "open.file", data: { path, mime: "application/pdf" } });
});

it.each(["pending", "denied"] as const)("reports a legacy PDF handler as %s rather than missing", async status => {
  const send = sender({ ok: false, handler: null, status: "none" }, { ok: false, handler: "dev.mini.reader", status });
  expect(await handOffPdf(send, path)).toBe(status);
  expect(send.mock.calls.map(([request]) => request.intent)).toEqual(["open.file", "open.pdf"]);
});
