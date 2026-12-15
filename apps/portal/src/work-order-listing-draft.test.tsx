// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { clearPortalGetCache, setAccount } from "./portal";
import { WorkOrderHistory } from "./sections/WorkOrderHistory";

const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };

const fx = vi.hoisted(() => ({ request: vi.fn(), read: vi.fn(), exchange: vi.fn() }));
vi.mock("@mini/sdk", async orig => ({
  ...(await orig<object>()),
  mini: { context: { workspace: "fixture-host" }, portal: { request: fx.request },
    kv: { get: fx.read, compareExchange: fx.exchange } },
}));
const root = document.body.appendChild(document.createElement("div"));
const find = (label: string) => [...root.querySelectorAll("button")]
  .find(b => b.textContent?.trim() === label || b.getAttribute("aria-label") === label);
const enabled = async (label: string) => vi.waitFor(() => {
  const button = find(label);
  if (!button || button.disabled) throw new Error(`Expected enabled ${label}`);
  return button;
});
const click = async (label: string) => {
  const button = await enabled(label);
  await act(async () => { button.click(); });
};
const reportTitle = () => root.querySelector<HTMLInputElement>('section[aria-label="Prepare delivery report"] input');
afterEach(() => {
  render(null, root);
  setAccount("");
  clearPortalGetCache();
  fx.request.mockReset(); fx.read.mockReset(); fx.exchange.mockReset();
});

it("keeps the in-memory report draft when listing Refresh is attempted until intentional close", async () => {
  const order = { id: "order", objective: "Partner review", status: "accepted",
    from: { id: "engineering", name: "Engineering" }, to: { id: "support", name: "Support" } };
  const timeline = "/work-orders/order/timeline";
  const context = "/work-orders/order/deliverable/submission-context";
  let timelineReads = 0;
  fx.read.mockResolvedValue(undefined);
  fx.request.mockImplementation(async (account, method, path) => {
    expect([account, method]).toEqual(["fixture", "GET"]);
    if (path === "/workspaces/support/work-orders") return { sent: [], received: [order] };
    if (path === timeline) {
      timelineReads++;
      return { workOrderId: "order", events: [], earlierEventsOmitted: 0, coverage: {}, serviceListing: { pinnedRevision: 1 } };
    }
    if (path === context) return { workOrderId: "order", deliverableId: "deliverable", contractVersion: 1, checks: [], latestRevision: null };
    throw new Error(`Unexpected call ${method} ${path}`);
  });
  setAccount("fixture");
  await act(async () => render(<WorkOrderHistory account="fixture" person="reviewer" workspace="support"
    workspaceName="Support" onClose={vi.fn()} />, root));
  await click("View timeline for Partner review (order)");
  const oldRefresh = await enabled("Refresh listing status");
  const compose = await enabled("Prepare delivery report");
  await act(async () => { compose.click(); oldRefresh.click(); });
  await vi.waitFor(() => expect(reportTitle()).not.toBeNull());
  const title = "Private draft still being written";
  await act(async () => {
    const field = must(reportTitle(), "report title");
    field.value = title;
    field.dispatchEvent(new Event("input", { bubbles: true }));
    find("Refresh listing status")?.click();
  });
  expect(reportTitle()?.value).toBe(title);
  expect(timelineReads).toBe(1);
  expect(find("Refresh listing status")?.disabled).toBe(true);
  expect(root.textContent).toContain("Finish or close the report draft before refreshing the listing.");
  await click("Back to timeline");
  await enabled("Refresh listing status");
  expect(timelineReads).toBe(2);
  expect(reportTitle()).toBeNull();
  await click("Refresh listing status");
  await vi.waitFor(() => expect(timelineReads).toBe(3));
  expect(fx.request.mock.calls.map(([, method, path]) => [method, path])).toEqual([
    ["GET", "/workspaces/support/work-orders"], ["GET", timeline], ["GET", context], ["GET", timeline], ["GET", timeline],
  ]);
  expect(fx.exchange).not.toHaveBeenCalled();
});
