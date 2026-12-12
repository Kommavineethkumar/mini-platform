// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { FixtureDispatchAdmission } from "./sections/FixtureDispatchAdmission";

const { options, preview, confirm } = vi.hoisted(() => ({ options: vi.fn(), preview: vi.fn(), confirm: vi.fn() }));
vi.mock("./host", async original => ({ ...await original<typeof import("./host")>(),
  mini: { context: { workspace: "fixture-host" }, kv: { get: async () => undefined } },
}));
vi.mock("./portal", async original => ({ ...await original<typeof import("./portal")>(), getAccount: () => "fixture",
  fixtureAdmission: { choices: options, preview, confirm },
}));

it("reviews the test pool selected immediately before Review without queuing anything", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const pools = [{ id: "earlier", name: "Earlier pool" }, { id: "current", name: "Current pool" }];
  options.mockResolvedValue({ workOrderId: "order", fixtureId: "three-counts-v1", pools, more: false });
  preview.mockImplementation(async (_account, _order, id) => ({ workOrderId: "order", receivingWorkspaceId: "receiving",
    reviewBinding: "a".repeat(64), dispatchState: "not_queued", grantsAccess: false, pool: pools.find(pool => pool.id === id),
    goalReview: null, fixture: { id: "three-counts-v1", kind: "data.summarize", input: { op: "sum", values: [2, 3, 5] } },
  }));
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  try {
    await act(() => render(h(FixtureDispatchAdmission, { account: "fixture", viewer: "viewer", order: "order",
      receiving: { id: "receiving", name: "Receiving team" }, canQueue: true, onRecorded: vi.fn() }), root));
    await vi.waitFor(() => expect(button("Choose a local test pool")?.disabled).toBe(false));
    await act(() => button("Choose a local test pool")?.click());
    await vi.waitFor(() => expect(root.querySelector("select")).not.toBeNull());

    const pool = root.querySelector("select");
    if (!pool) throw new Error("Missing local test pool selector");
    const choose = (id: string) => { pool.value = id; pool.dispatchEvent(new Event("change", { bubbles: true })); };
    await act(() => choose("earlier"));
    await act(() => { choose("current"); button("Review test job queue")?.click(); });
    expect(preview).toHaveBeenCalledExactlyOnceWith("fixture", "order", "current");
    await vi.waitFor(() => expect(root.textContent).toContain("in Current pool?"));
    expect(root.textContent).not.toContain("in Earlier pool?");
    expect(confirm).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
    options.mockReset(); preview.mockReset(); confirm.mockReset();
  }
});
