// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { VerificationCheckpoints } from "./sections/VerificationCheckpoints";

const { retryRead } = vi.hoisted(() => ({ retryRead: vi.fn() }));
vi.mock("./host", async original => ({
  ...await original<typeof import("./host")>(),
  mini: { context: { workspace: "fixture-workspace" }, kv: { get: async () => undefined, compareExchange: async () => false },
    portal: { request: async (account: string, method: string, path: string) => {
      if (method !== "GET") throw new Error("Unexpected mock write");
      if (retryRead.getMockImplementation()) return retryRead(account, method, path);
      return { acceptedRevision: { number: 1, binding: "a".repeat(64) }, canPropose: true, canReview: false, checkpoints: [] };
    } } },
}));
vi.mock("./portal", async original => ({ ...await original<typeof import("./portal")>(), getAccount: () => "fixture" }));

it("does not prepare a verification report after its confirmation was cancelled", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const requestId = vi.spyOn(crypto, "randomUUID");
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label)!;
  try {
    await act(() => render(h(VerificationCheckpoints, { account: "fixture", viewer: "viewer", order: "order", onClose: vi.fn() }), root));
    await vi.waitFor(() => expect(root.querySelector("select")).not.toBeNull());
    const outcomes = root.querySelector("select")!;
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
