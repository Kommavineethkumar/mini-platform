// @vitest-environment happy-dom
// PTL-35: a member's own AI spend, from the Gateway view every member can read, with a bar and who else can see it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { clearPortalGetCache, setAccount } from "./portal";
import { MyAiSpend } from "./sections/MyAiSpend";

const world = vi.hoisted(() => ({ reply: null as unknown, fail: false, calls: [] as string[] }));
vi.mock("./host", async (orig) => ({ ...await orig<typeof import("./host")>(), mini: { portal: { request: async (_a: string, method: string, path: string) => {
  world.calls.push(`${method} ${path}`);
  if (world.fail) throw { status: 403, message: "Not allowed" };
  return world.reply;
} } } }));

const root = document.body.appendChild(document.createElement("div"));
afterEach(() => { render(null, root); Object.assign(world, { reply: null, fail: false, calls: [] }); });
const view = (enabled: boolean, myTodayMicros: number, perMemberDailyMicros: number) => ({
  canManage: false, gateway: { enabled, perMemberDailyMicros, monthlyBudgetMicros: 0, providers: [] }, usage: { myTodayMicros, byWorkspace: [] },
});
const show = async () => { setAccount("acct"); await act(async () => { render(<MyAiSpend org="org" />, root); }); await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

it("shows the member's spend today against the daily allowance, with a bar and who can see it", async () => {
  world.reply = view(true, 4_600_000, 20_000_000);
  await show();
  const card = root.querySelector('section[aria-label="My AI spend"]');
  expect(card?.textContent).toContain("My AI spend today");
  expect(card?.textContent).toContain("$4.60");
  expect(card?.textContent).toContain("of $20.00 a day");
  expect(card?.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("23");
  expect(card?.textContent).toContain("Other members don't see your spend. Owners and admins see each member's monthly total.");
  expect(world.calls).toEqual(["GET /orgs/org/gateway"]);
});

it("says there is no daily limit when none is set", async () => {
  world.reply = view(true, 0, 0);
  await show();
  expect(root.textContent).toContain("no daily limit");
  expect(root.querySelector('[role="progressbar"]')).toBeNull();
  expect(root.querySelector(".portal-meter")?.getAttribute("aria-hidden")).toBe("true");
});

it("shows nothing when the gateway is off or cannot be read", async () => {
  world.reply = view(false, 0, 0);
  await show();
  expect(root.textContent).toBe("");
  render(null, root);
  world.fail = true;
  world.calls = [];
  // The second mount must fetch again, not reuse the first reply.
  clearPortalGetCache();
  await show();
  expect(world.calls).toEqual(["GET /orgs/org/gateway"]);
  expect(root.textContent).toBe("");
});
