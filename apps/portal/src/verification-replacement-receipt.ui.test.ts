// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { VerificationCheckpoints } from "./sections/VerificationCheckpoints";

const fx = vi.hoisted(() => ({ read: vi.fn(), exchange: vi.fn(), request: vi.fn() }));
vi.mock("./host", async original => ({
  ...await original<typeof import("./host")>(),
  mini: { context: { workspace: "fixture-workspace" }, kv: { get: fx.read, compareExchange: fx.exchange },
    portal: { request: fx.request } },
}));
vi.mock("./portal", async original => ({ ...await original<typeof import("./portal")>(), getAccount: () => "fixture" }));

it("keeps a verified report and checks the newer saved action from another pane", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const first = { kind: "proposal", id: "first", revision: { number: 1, binding: "a".repeat(64) }, outcome: "passed" };
  const later = { kind: "proposal", id: "later", revision: { number: 2, binding: "b".repeat(64) }, outcome: "failed" };
  fx.read.mockResolvedValueOnce(first).mockResolvedValue(later);
  fx.exchange.mockResolvedValue(false);
  const base = "/work-orders/order/verification-checkpoints";
  fx.request.mockImplementation(async (_account: string, method: string, path: string) => {
    if (method !== "GET") throw new Error("Unexpected mock write");
    if (path === base) return { acceptedRevision: first.revision, canPropose: true, canReview: false, checkpoints: [] };
    if (path === `${base}/requests/first`) return {
      workOrderId: "order", binding: first.revision.binding, requestId: "first",
      checkpoint: { id: "checkpoint", revision: 1, outcome: "passed", state: "awaiting_review",
        reportedBy: { id: "viewer", name: "Viewer" }, reportedAt: 1, scope: "not_reported", portalObservedRun: false, review: null },
    };
    if (path === `${base}/requests/later`) throw { status: 404, message: "No receipt yet" };
    throw new Error("Unexpected mock request");
  });
  const check = () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Check Portal for this verification");
  try {
    await act(() => render(h(VerificationCheckpoints, { account: "fixture", viewer: "viewer", order: "order", onClose: vi.fn() }), root));
    await vi.waitFor(() => expect(check()?.disabled).toBe(false));
    await act(async () => check()?.click());
    await vi.waitFor(() => expect(check()?.disabled).toBe(false));
    expect(root.textContent).toContain("Verification report saved; awaiting its own review.");
    expect(root.textContent).toContain("Saved verification action for revision 2.");
    expect(root.textContent).toContain("Team report by Viewer");
    await act(async () => check()?.click());
    expect(fx.request.mock.calls.map(([, method, path]) => [method, path])).toEqual(expect.arrayContaining([
      ["GET", `${base}/requests/first`], ["GET", `${base}/requests/later`],
    ]));
    expect(fx.request.mock.calls.filter(([, method]) => method !== "GET")).toEqual([]);
    expect(fx.exchange).toHaveBeenCalledTimes(1);
  } finally {
    await act(() => render(null, root));
    root.remove();
    fx.read.mockReset(); fx.exchange.mockReset(); fx.request.mockReset();
  }
});
