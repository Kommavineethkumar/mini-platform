import { describe, expect, it, vi } from "vitest";
import { handOffPdf, type SendResult } from "../src/core";

const path = "${workspace}/books/a.pdf";
const sender = (...answers: (SendResult | null)[]) => vi.fn(async (_req: { intent: string; data: Record<string, unknown> }) => answers.shift() ?? null);

describe("Open in Reader hand-off", () => {
  it("sends the standard open.file intent with the path and the PDF media type first", async () => {
    const send = sender({ ok: true, status: "opened" });
    expect(await handOffPdf(send, path)).toBe("opened");
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({ intent: "open.file", data: { path, mime: "application/pdf" } });
  });

  it("falls back to open.pdf when the host has no handler for (or rejects) open.file", async () => {
    const send = sender({ ok: false, status: "none" }, { ok: true, status: "opened" });
    expect(await handOffPdf(send, path)).toBe("opened");
    expect(send.mock.calls.map((c) => c[0].intent)).toEqual(["open.file", "open.pdf"]);
    expect(send.mock.calls[1]![0].data).toEqual({ path });
    const rejected = sender(null, { ok: true });
    expect(await handOffPdf(rejected, path)).toBe("opened");
  });

  it("does not ask twice when the person cancelled the chooser", async () => {
    const send = sender({ ok: false, status: "cancelled" });
    expect(await handOffPdf(send, path)).toBe("cancelled");
    expect(send).toHaveBeenCalledTimes(1);
    expect(await handOffPdf(sender({ ok: false, status: "none" }, { ok: false, status: "cancelled" }), path)).toBe("cancelled");
  });

  it("reports that nothing can open it when neither intent has a handler", async () => {
    expect(await handOffPdf(sender({ ok: false, status: "none" }, { ok: false, status: "none" }), path)).toBe("unavailable");
    expect(await handOffPdf(sender(null, null), path)).toBe("unavailable");
  });
});

it.each(["pending", "denied"] as const)("does not try a legacy PDF handler when the first handler is %s", async status => {
  const send = sender({ ok: false, status }, { ok: true, status: "opened" });
  expect(await handOffPdf(send, path)).toBe(status);
  expect(send).toHaveBeenCalledExactlyOnceWith({ intent: "open.file", data: { path, mime: "application/pdf" } });
});

it.each(["pending", "denied"] as const)("reports a legacy PDF handler as %s rather than missing", async status => {
  const send = sender({ ok: false, status: "none" }, { ok: false, status });
  expect(await handOffPdf(send, path)).toBe(status);
  expect(send.mock.calls.map(([request]) => request.intent)).toEqual(["open.file", "open.pdf"]);
});
