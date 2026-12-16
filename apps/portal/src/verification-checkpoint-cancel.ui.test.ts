// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { VerificationCheckpoints } from "./sections/VerificationCheckpoints";

const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };

const { retryRead, exchange, write } = vi.hoisted(() => ({ retryRead: vi.fn(), exchange: vi.fn(async () => false), write: vi.fn() }));
vi.mock("./host", async original => ({
  ...await original<typeof import("./host")>(),
  mini: { context: { workspace: "fixture-workspace" }, kv: { get: async () => undefined, compareExchange: exchange },
    portal: { request: async (account: string, method: string, path: string) => {
      if (method !== "GET") { write(account, method, path); throw new Error("Unexpected mock write"); }
      if (retryRead.getMockImplementation()) return retryRead(account, method, path);
      return { acceptedRevision: { number: 1, binding: "a".repeat(64) }, canPropose: true, canReview: false, checkpoints: [] };
    } } },
}));
vi.mock("./portal", async original => ({ ...await original<typeof import("./portal")>(), getAccount: () => "fixture" }));

it("does not prepare a verification report after its confirmation was cancelled", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const requestId = vi.spyOn(crypto, "randomUUID");
  const button = (label: string) => must([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label), label);
  try {
    await act(() => render(h(VerificationCheckpoints, { account: "fixture", viewer: "viewer", order: "order", onClose: vi.fn() }), root));
    await vi.waitFor(() => expect(root.querySelector("select")).not.toBeNull());
    const outcomes = must(root.querySelector("select"), "outcomes select");
    await act(() => { outcomes.value = "passed"; outcomes.dispatchEvent(new Event("change", { bubbles: true })); });
    await act(() => button("Review verification report").click());
    const staleSend = button("Send for review");
    await act(() => { button("Cancel report").click(); staleSend.click(); });
    expect(requestId).not.toHaveBeenCalled();
    expect(button("Review verification report")).toBeTruthy();
  } finally {
    await act(() => render(null, root));
    requestId.mockRestore();
    root.remove();
  }
});

it("can refresh verification checkpoints after a teammate accepts the delivery", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const ready = { acceptedRevision: { number: 1, binding: "a".repeat(64) }, canPropose: true, canReview: false, checkpoints: [] };
  retryRead.mockImplementation((_account, _method, _path) => ready)
    .mockResolvedValueOnce({ ...ready, acceptedRevision: null, canPropose: false });
  try {
    await act(() => render(h(VerificationCheckpoints, { account: "fixture", viewer: "viewer", order: "order", onClose: vi.fn() }), root));
    await vi.waitFor(() => expect(root.textContent).toContain("No accepted revision can receive a verification report."));
    expect(root.querySelector("select")).toBeNull();
    const refresh = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Refresh verifications");
    expect(refresh?.disabled).toBe(false);
    await act(() => { refresh?.click(); refresh?.click(); });
    await vi.waitFor(() => expect(root.textContent).toContain("Accepted revision 1."));
    expect(root.querySelector("select")).not.toBeNull();
    expect(retryRead.mock.calls).toEqual(Array.from({ length: 2 }, () => ["fixture", "GET", "/work-orders/order/verification-checkpoints"]));
  } finally {
    await act(() => render(null, root));
    root.remove();
    retryRead.mockReset();
  }
});

it("does not reserve a teammate verification review after cancelling, even when reopening the same row", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const button = (label: string) => must([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label), label);
  const revision = { number: 1, binding: "a".repeat(64) };
  const checkpoint = { id: "report-fixture", revision: 1, outcome: "passed", state: "awaiting_review",
    reportedBy: { id: "teammate", name: "Fixture teammate" }, reportedAt: 1, scope: "not_reported", portalObservedRun: false, review: null };
  exchange.mockClear();
  write.mockClear();
  retryRead.mockResolvedValue({ acceptedRevision: revision, canPropose: false, canReview: true, checkpoints: [checkpoint] });
  try {
    await act(() => render(h(VerificationCheckpoints, { account: "fixture", viewer: "viewer", order: "order", onClose: vi.fn() }), root));
    await vi.waitFor(() => expect(button("Review reported verification")).toBeTruthy());
    await act(() => button("Review reported verification").click());
    const oldRecord = button("Record review");
    await act(() => { button("Cancel review").click(); oldRecord.click(); });
    await vi.waitFor(() => expect(button("Review reported verification")?.disabled).toBe(false));
    expect(exchange).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    await act(() => button("Review reported verification").click());
    await act(() => { oldRecord.click(); });
    expect(exchange).not.toHaveBeenCalled();
    await act(() => { const record = button("Record review"); record.click(); record.click(); });
    await vi.waitFor(() => expect(exchange).toHaveBeenCalledOnce());
    expect(exchange.mock.calls[0]).toEqual([
      expect.stringMatching(/^verification-receipt:v1:/), undefined,
      { kind: "review", id: "report-fixture", revision, outcome: "passed" }, "fixture-workspace",
    ]);
    expect(write).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
    retryRead.mockReset(); exchange.mockClear(); write.mockClear();
  }
});

it.each([1, 2])("keeps an unsent verification outcome only for the exact accepted binding (new revision number: %s)", async nextNumber => {
  const root = document.body.appendChild(document.createElement("div"));
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  const select = () => root.querySelector("select");
  const snapshot = (number: number, key: string) => ({ acceptedRevision: { number, binding: key.repeat(64) }, canPropose: true, canReview: false, checkpoints: [] });
  const first = snapshot(1, "a");
  const changed = snapshot(nextNumber, "b");
  let same!: (value: typeof first) => void;
  let move!: (value: typeof first) => void;
  const sameRead = new Promise<typeof first>(resolve => { same = resolve; });
  const changedRead = new Promise<typeof first>(resolve => { move = resolve; });
  retryRead.mockResolvedValueOnce(first).mockReturnValueOnce(sameRead).mockReturnValueOnce(changedRead).mockResolvedValueOnce(first);
  exchange.mockClear(); write.mockClear();
  const refresh = () => act(() => { button("Refresh verifications")?.click(); });
  try {
    await act(() => render(h(VerificationCheckpoints, { account: "fixture", viewer: "viewer", order: "order", onClose: vi.fn() }), root));
    await vi.waitFor(() => expect(select()).not.toBeNull());
    await act(() => {
      const input = select();
      if (!input) throw new Error("Missing verification outcome field");
      input.value = "unconfirmed";
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(button("Review verification report")?.disabled).toBe(false);
    await refresh();
    expect(button("Review verification report")?.disabled).toBe(true);
    await act(async () => { same(first); await sameRead; });
    await vi.waitFor(() => expect(button("Review verification report")?.disabled).toBe(false));
    expect(select()?.value).toBe("unconfirmed");

    await refresh();
    expect(button("Review verification report")?.disabled).toBe(true);
    await act(async () => { move(changed); await changedRead; });
    await vi.waitFor(() => expect(button("Refresh verifications")?.disabled).toBe(false));
    expect(root.textContent).toContain(`Accepted revision ${nextNumber}.`);
    expect(select()?.value).toBe("");
    expect(button("Review verification report")?.disabled).toBe(true);
    expect(button("Send for review")).toBeUndefined();

    await refresh();
    await vi.waitFor(() => expect(button("Refresh verifications")?.disabled).toBe(false));
    expect(select()?.value).toBe("");
    expect(button("Review verification report")?.disabled).toBe(true);
    expect(retryRead.mock.calls).toEqual(Array.from({ length: 4 }, () => ["fixture", "GET", "/work-orders/order/verification-checkpoints"]));
    expect(exchange).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  } finally {
    same(first); move(changed);
    await act(() => render(null, root));
    root.remove(); retryRead.mockReset();
  }
});
