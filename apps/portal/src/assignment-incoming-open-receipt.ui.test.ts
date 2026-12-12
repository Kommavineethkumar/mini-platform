// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { AssignmentIncoming } from "./sections/AssignmentIncoming";
import { setAccount, type AssignmentOfferReceipt } from "./portal";

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("./host", async original => ({ ...await original<typeof import("./host")>(),
  mini: { context: { workspace: "fixture-host" }, portal: { request } },
}));

it("keeps a handoff read-only when its first exact receipt still shows an open offer", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const offer: AssignmentOfferReceipt = { id: "offer", workOrderId: "order", nomineeId: "nominee", proposedBy: "lead",
    state: "offered", expiresAt: Date.now() + 600_000 };
  const route = "/work-orders/order/assignment-offers/offer";
  let exactState: AssignmentOfferReceipt["state"] = "offered";
  request.mockImplementation(async (_account, method, path) => {
    if (method === "POST" && path === `${route}/accept`) throw { code: "network_error", status: 0, message: "Fixture lost reply" };
    if (method === "GET" && path === route) return { offer: { ...offer, state: exactState } };
    throw new Error("Unexpected fixture action");
  });
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  const click = async (label: string) => {
    await vi.waitFor(() => expect(button(label)?.disabled, `${label}: ${root.textContent}`).toBe(false));
    await act(async () => { button(label)?.click(); await new Promise<void>(resolve => setTimeout(resolve, 0)); });
  };
  try {
    setAccount("fixture");
    await act(() => render(h(AssignmentIncoming, { account: "fixture", offer, allowDismiss: true }), root));
    await click("Review incoming handoff");
    await click("Confirm handoff acceptance");
    await click("Check handoff acceptance");
    await vi.waitFor(() => expect(request.mock.calls.filter(([, method]) => method === "GET")).toHaveLength(1));
    expect(button("Review decline")).toBeUndefined();
    expect(button("Review incoming handoff")).toBeUndefined();
    expect(button("Check handoff acceptance")).toBeDefined();
    expect(root.textContent).toContain("The original decision may still arrive.");

    exactState = "accepted";
    await click("Check handoff acceptance");
    await vi.waitFor(() => expect(root.textContent).toContain("Your handoff acceptance was recorded."));
    expect(request.mock.calls.map(([, method, path]) => [method, path])).toEqual([
      ["POST", `${route}/accept`], ["GET", route], ["GET", route],
    ]);
  } finally {
    await act(() => render(null, root));
    root.remove();
    setAccount("");
    request.mockReset();
  }
});
