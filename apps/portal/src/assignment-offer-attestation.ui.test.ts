// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { AssignmentOffer } from "./sections/AssignmentOffer";

const { exchange, send } = vi.hoisted(() => ({ exchange: vi.fn(), send: vi.fn() }));
vi.mock("./host", async original => ({
  ...await original<typeof import("./host")>(),
  mini: { context: { workspace: "team" }, kv: { get: async () => undefined, compareExchange: exchange } },
}));
vi.mock("./portal", async original => ({ ...await original<typeof import("./portal")>(), getAccount: () => "fixture", sendAssignmentOffer: send }));

it("does not stage a handoff after the required attestation is unchecked before repaint", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  exchange.mockResolvedValue(false);
  const digest = vi.spyOn(crypto.subtle, "digest");
  try {
    await act(() => render(h(AssignmentOffer, {
      account: "fixture", lead: "lead", order: "order", workspace: "team",
      proposal: { nomineeId: "teammate", name: "Fixture teammate", binding: "a".repeat(64) },
    }), root));
    await vi.waitFor(() => expect(root.querySelector("input")).not.toBeNull());
    const reviewed = root.querySelector("input");
    const confirm = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Confirm handoff offer");
    if (!reviewed || !confirm) throw new Error("Missing handoff review or confirmation control");
    await act(() => reviewed.click());
    expect(confirm.disabled).toBe(false);
    digest.mockClear();
    await act(() => { reviewed.click(); confirm.click(); });
    expect(digest).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(confirm.disabled).toBe(true);
  } finally {
    await act(() => render(null, root));
    root.remove();
    digest.mockRestore();
    exchange.mockReset();
    send.mockReset();
  }
});
