// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { VerificationCheckpoints } from "./sections/VerificationCheckpoints";

vi.mock("./host", async original => ({
  ...await original<typeof import("./host")>(),
  mini: { context: { workspace: "fixture-workspace" }, kv: { get: async () => undefined, compareExchange: async () => false },
    portal: { request: async (_account: string, method: string) => {
      if (method !== "GET") throw new Error("Unexpected mock write");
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
