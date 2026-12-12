// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { FixtureDispatchControls } from "./sections/FixtureDispatchControls";

const { preview, confirm } = vi.hoisted(() => ({ preview: vi.fn(), confirm: vi.fn() }));
vi.mock("./host", async original => ({ ...await original<typeof import("./host")>(),
  mini: { context: { workspace: "fixture-host" }, kv: { get: async () => undefined, compareExchange: async () => false } },
}));
vi.mock("./portal", async original => ({ ...await original<typeof import("./portal")>(), getAccount: () => "fixture",
  fixtureDispatchControls: { preview, confirm },
}));

it("does not prepare a release after that test dispatch review is canceled", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const requestId = vi.spyOn(crypto, "randomUUID");
  preview.mockImplementation(async (_account, _order, action) => ({ workOrderId: "order", dispatchId: "dispatch",
    action, reviewBinding: "a".repeat(64), runningWorkAffected: false }));
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  try {
    await act(() => render(h(FixtureDispatchControls, { account: "fixture", viewer: "viewer", order: "order", dispatchId: "dispatch", state: "held",
      requesting: { id: "requesting", name: "Requesting team" }, canShareResult: false, onRecorded: vi.fn() }), root));
    await vi.waitFor(() => expect(button("Review test job release")?.disabled).toBe(false));
    await act(() => { button("Review test job release")?.click(); });
    await vi.waitFor(() => expect(button("Confirm test job release")?.disabled).toBe(false));
    const stale = button("Confirm test job release");
    await act(() => { button("Cancel review")?.click(); stale?.click(); });
    expect(requestId).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    expect(button("Review test job release")?.disabled).toBe(false);
  } finally {
    await act(() => render(null, root));
    root.remove();
    requestId.mockRestore();
    preview.mockReset(); confirm.mockReset();
  }
});
