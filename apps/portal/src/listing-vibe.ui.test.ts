// @vitest-environment happy-dom
// A listing's vibe check in Approvals: what was found, and what the yes says of it.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ListingDecision } from "./sections/ApprovalsQueue";
import type { Listing } from "./types";

const { decide } = vi.hoisted(() => ({ decide: vi.fn() }));
vi.mock("./session", () => ({ useSession: () => ({ me: { user: { id: "reviewer" } }, nameOf: (id: string) => id }) }));
vi.mock("./portal", async original => ({ ...await original<typeof import("./portal")>(), decideListing: decide, packageVersions: async () => [] }));
vi.mock("@mini/kit", async original => ({ ...await original<typeof import("@mini/kit")>(), useGrantReady: () => true }));

let root: HTMLElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); decide.mockResolvedValue({}); });
afterEach(() => { act(() => render(null, root)); root.remove(); decide.mockReset(); });
const show = async (vibe?: object) => {
  const listing: Listing = { id: "l1", packageId: "com.ravi.lunch", version: "1.0.0", scopeKind: "workspace", scopeId: "ws", availability: "available", status: "pending", requestedBy: "ravi", requestedAt: 1, name: "Team lunch", ...(vibe ? { vibe } : {}) };
  await act(async () => { render(h(ListingDecision, { listing, onDecided: vi.fn() }), root); });
};
const press = async (label: string) => { const b = [...root.querySelectorAll("button")].find((x) => x.textContent?.trim() === label); if (!b) throw new Error(`no ${label} in ${root.textContent}`); await act(async () => { b.click(); }); };

it("shows what the check found, and a yes says that the app is clear", async () => {
  await show({ check: { mode: "admin" }, waitsFor: "admin", checks: [{ kind: "maker", by: { id: "u", name: "Ravi" }, note: "On purpose", verdict: "look", style: { id: "house", name: "House" }, items: [{ rule: "Say technician", state: "off", why: "It says user.", by: "model" }] }] });
  expect(root.textContent).toContain("Ravi checked it against House. They say: “On purpose”");
  expect(root.textContent).toContain("It says user.");
  await press("Approve");
  expect(decide).toHaveBeenCalledExactlyOnceWith("l1", { decision: "approve", note: undefined, vibe: "cleared" });
});

it("without a check the button says so", async () => {
  await show({ check: { mode: "bot", bot: "b", botName: "Taste bot" }, waitsFor: "bot", checks: [], guide: { id: "house", name: "House" } });
  expect(root.textContent).toContain("Nobody has checked it against House yet."); expect(root.textContent).toContain("Taste bot has not looked at it yet.");
  await press("Approve without a check");
  expect(decide).toHaveBeenCalledExactlyOnceWith("l1", { decision: "approve", note: undefined, vibe: "skipped" });
});

it("a place that asks for none shows nothing of it", async () => {
  await show();
  expect(root.textContent).not.toContain("Vibe check");
  await press("Approve");
  expect(decide).toHaveBeenCalledExactlyOnceWith("l1", { decision: "approve", note: undefined });
});

it("where only apps that pass are shared, one that does not can only be sent back, with what to change", async () => {
  await show({ check: { mode: "admin", mustPass: true }, waitsFor: "admin", passes: false, checks: [{ kind: "admin", by: { id: "u", name: "Asha" }, verdict: "look", style: { id: "house", name: "House" }, items: [{ rule: "Say technician", state: "off", why: "It says user.", by: "model" }] }] });
  expect(root.textContent).toContain("Only apps that pass can be shared there.");
  expect([...root.querySelectorAll("button")].find((x) => x.textContent?.trim() === "Approve")?.disabled).toBe(true);
  await press("Send back");
  expect(decide).toHaveBeenCalledExactlyOnceWith("l1", { decision: "reject", note: "To change first: Say technician (It says user)." });
});
