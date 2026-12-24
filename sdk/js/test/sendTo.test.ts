import { describe, expect, it, vi } from "vitest";
import type { IntentRequest } from "../src/intents";
import { SEND_TEXT_MAX, sendBlock, sendFileText, sendProblem, sendTextRequest, sendTitle, sendTo } from "../src/sendTo";

describe("Send to…", () => {
  it("sends exactly the text, the title and the way back, and asks who takes it", () => {
    expect(sendTextRequest({ text: "\n- [ ] Book\r\n- [ ] Pay\n\n", title: " Trip\nplan ", back: { view: "main", params: { id: "n1" } } })).toEqual({
      intent: "share.text", choose: true, data: { text: "- [ ] Book\n- [ ] Pay", title: "Trip plan", back: { view: "main", params: { id: "n1" } } },
    });
  });
  it("keeps the first line's indent and sends nothing for empty text", () => {
    expect(sendTextRequest({ text: "\n  code", title: "t" })?.data.text).toBe("  code");
    expect(sendTextRequest({ text: " \n ", title: "t" })).toBeNull();
  });
  it("drops an unknown key or too large a way back", () => {
    const back = { view: "main", params: { id: "a" }, app: "dev.other" };
    expect(sendTextRequest({ text: "x", title: "t", back })?.data.back).toEqual({ view: "main", params: { id: "a" } });
    expect(sendTextRequest({ text: "x", title: "t", back: { view: "main", params: { id: "a".repeat(5000) } } })?.data).not.toHaveProperty("back");
    // The host counts bytes, not characters.
    expect(sendTextRequest({ text: "x", title: "t", back: { view: "main", params: { path: "語".repeat(1500) } } })?.data).not.toHaveProperty("back");
  });
  it("cuts long text and says so, never in the middle of a character", () => {
    const t = sendTextRequest({ text: `${"a".repeat(SEND_TEXT_MAX - 1)}😀 more`, title: "t" })?.data.text;
    expect(t?.endsWith("a\n\n(The rest was too long to send.)")).toBe(true);
  });
  it("makes a one-line title from the first that says something", () => {
    expect(sendTitle("", undefined, "a\u0007\tb")).toBe("a b");
    expect(sendTitle("")).toBe("Untitled");
    const long = sendTitle("word ".repeat(60));
    expect(long.length).toBeLessThanOrEqual(120);
    expect(long.endsWith("word…")).toBe(true);
  });
  it("puts code in a block that the code cannot end", () => {
    expect(sendBlock("a\n```\nb\n\n", "md")).toBe("````md\na\n```\nb\n````");
  });
  it("sends prose and tables as written, and code as a block", () => {
    expect(sendFileText("- [ ] a", "MD")).toBe("- [ ] a");
    expect(sendFileText("a,b", "csv")).toBe("a,b");
    expect(sendFileText("let a;\n", "TS")).toBe("```ts\nlet a;\n```");
    expect(sendFileText("x", "od d")).toBe("```\nx\n```");
  });
  it("speaks only when Mini has not", () => {
    for (const r of [{ ok: true, handler: "a" }, { ok: false, handler: null, status: "cancelled" }, { ok: false, handler: null, status: "none" }, { ok: false, handler: "a", status: "error" }, { ok: false, handler: "a", status: "pending" }] as const) expect(sendProblem(r)).toBeNull();
    expect(sendProblem({ ok: false, handler: null, status: "error" })).toMatch(/Could not send/);
    expect(sendProblem(null)).toMatch(/Could not send/);
  });
  it("puts the focus back when nothing was handed over, and not after it was", async () => {
    const send = vi.fn(), toastError = vi.fn(), stay = vi.fn();
    const mini = { intents: { send }, ui: { toastError } };
    const req = sendTextRequest({ text: "x", title: "t" }) as IntentRequest;
    send.mockResolvedValueOnce({ ok: true, handler: "a" });
    expect(await sendTo(mini, req, stay)).toBe(true);
    expect(stay).not.toHaveBeenCalled();
    send.mockResolvedValueOnce({ ok: false, handler: null, status: "cancelled" });
    expect(await sendTo(mini, req, stay)).toBe(false);
    expect(stay).toHaveBeenCalledTimes(1);
    expect(toastError).not.toHaveBeenCalled();
    send.mockRejectedValueOnce(new Error("bridge"));
    await sendTo(mini, req, stay);
    expect(toastError).toHaveBeenCalledWith("Could not send this. Try again.");
    expect(stay).toHaveBeenCalledTimes(2);
  });
});
