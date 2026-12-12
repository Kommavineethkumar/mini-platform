// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { AssignedAgentPlanReview } from "../src/AssignedAgentPlanReview";

const kv = vi.hoisted(() => ({ get: vi.fn(), compareExchange: vi.fn() }));
vi.mock("@mini/sdk", () => ({ mini: { kv } }));

it("clears only the unused private check when the original plan closes before sending", async () => {
  const records = new Map<string, unknown>();
  let release = () => {};
  const pending = new Promise<void>(resolve => { release = resolve; });
  let holdReservation = true;
  kv.get.mockImplementation(async (key: string) => records.get(key));
  kv.compareExchange.mockImplementation(async (key: string, expected: unknown, next: unknown) => {
    if (records.get(key) !== expected) return false;
    if (next === undefined) records.delete(key);
    else {
      records.set(key, next);
      if (holdReservation) { holdReservation = false; await pending; }
    }
    return true;
  });
  const changes = vi.fn(async (method: "GET" | "POST", _plan: unknown, feedback?: string) =>
    method === "POST" ? feedback ?? null : null,
  );
  const root = document.body.appendChild(document.createElement("div"));
  const show = () => act(() => render(<AssignedAgentPlanReview
    scope={{ account: "acct", workspace: "ws", project: "prj", reviewer: "reviewer", task: "task", workflow: "flow", revision: "rev" }}
    current={() => true} read={async () => ({ id: "plan", digest: "digest", output: "Example change plan", supportsChangeRequests: true })}
    signoff={async () => false} changes={changes} readRevision={async () => null} decideRevision={async () => null} />, root));
  const click = async (label: string) => {
    const button = () => [...root.querySelectorAll("button")].find(el => el.textContent?.trim() === label);
    await vi.waitFor(() => expect(button()).toBeDefined());
    const control = button();
    if (!control) throw new Error(`Missing ${label}`);
    await act(() => control.click());
  };
  const draft = async (note: string) => {
    await click("Request changes to text plan");
    const box = root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Plan change feedback"]');
    if (!box) throw new Error("Missing feedback draft");
    await act(() => { box.value = note; box.dispatchEvent(new Event("input", { bubbles: true })); });
    await click("Confirm change request");
  };
  try {
    await show();
    await click("Open Agent text plan");
    await draft("Draft prepared before closing");
    await vi.waitFor(() => expect(kv.compareExchange).toHaveBeenCalledTimes(1));
    const [key, , candidate] = kv.compareExchange.mock.calls[0] ?? [];
    await act(() => render(null, root));
    await act(async () => { release(); await pending; });
    expect(changes.mock.calls.filter(([method]) => method === "POST")).toEqual([]);
    expect(kv.compareExchange).toHaveBeenLastCalledWith(key, candidate, undefined, "ws");
    expect(records.size).toBe(0);

    await show();
    await click("Open Agent text plan");
    await draft("Fresh feedback after reopening");
    await vi.waitFor(() => expect(root.textContent).toContain("Changes requested on this text plan."));
    expect(changes.mock.calls.filter(([method]) => method === "POST")).toEqual([
      ["POST", expect.objectContaining({ id: "plan" }), "Fresh feedback after reopening"],
    ]);
  } finally {
    release();
    await act(() => render(null, root));
    root.remove();
    vi.resetAllMocks();
  }
});
