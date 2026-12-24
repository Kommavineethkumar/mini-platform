// @vitest-environment happy-dom
// Tables in a pane of 480 px: the name and the one action stay in the row, and what the other columns said is under the name.
import type { ComponentType } from "preact";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({ width: 480, go: vi.fn() }));
const now = Date.now();
vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  devices: async () => [{ id: "d1", userId: "ben", ownerName: "Ben Ode", name: "Studio laptop", os: "macOS", miniVersion: "1.8.2", status: "approved", lastSeenAt: now - 7_200_000 }],
  members: async () => [{ userId: "ben", name: "Ben Ode", email: "ben@x.test", role: "member", status: "active" }, { userId: "cleo", name: "Cleo", email: "cleo@x.test", role: "member", status: "offboarding", transferTo: "ben" }],
  orgListings: async () => [{ id: "l1", packageId: "dev.acme.notes", name: "Notes", version: "2.1.0", scopeKind: "org", availability: "available", status: "pending", requestedBy: "u1", requestedAt: now, note: "Looks good" }],
  agentRequests: async () => [], projectAccessToDecide: async () => [],
}));
vi.mock("./workspaceAccess", async (orig) => ({ ...(await orig<typeof import("./workspaceAccess")>()), workspaceAccess: async () => ({ mine: [], available: [], recentWithdrawals: [] }) }));
vi.mock("./sections/MyAiSpend", () => ({ MyAiSpend: () => null }));
vi.mock("./waiting", () => ({ useWaiting: () => ({ offers: { waiting: [] } }) }));
vi.mock("./kitx", async (orig) => ({ ...(await orig<typeof import("./kitx")>()), useWidth: () => [() => {}, world.width] }));
const session = {
  account: "acct", people: [], isAdmin: true, role: "admin", nav: { section: "devices", params: {} }, me: { user: { id: "u1", name: "Uma", email: "u@x.test" } },
  org: { id: "org_1", name: "Acme", role: "admin", workspaces: [] }, nameOf: (id: string) => (id === "ben" ? "Ben Ode" : "Someone"), go: world.go, refreshBadges: async () => {}, reloadPeople: async () => {},
};
vi.mock("./session", () => ({ useSession: () => session, useLive: () => {} }));
const { Devices } = await import("./sections/Devices");
const { Offboarding } = await import("./sections/Offboarding");
const { MyRequests } = await import("./sections/MyRequests");
const root = document.body.appendChild(document.createElement("div"));
afterEach(() => { render(null, root); world.width = 480; });
const table = (label: string) => root.querySelector(`table[aria-label="${label}"]`);
const heads = (label: string) => [...(table(label)?.querySelectorAll("th") ?? [])].map((th) => th.textContent);
const show = async (Page: ComponentType, label: string) => {
  await act(async () => { render(<Page />, root); });
  await vi.waitFor(() => expect(table(label)).not.toBeNull());
};

it("keeps a device, its state and Revoke, with the owner and the OS under its name", async () => {
  await show(Devices, "Devices");
  expect(heads("Devices")).toEqual(["Device"]);
  expect(table("Devices")?.textContent).toContain("Ben Ode · macOS · seen");
  expect(table("Devices")?.textContent).toContain("Approved");
  expect(table("Devices")?.textContent).toContain("Revoke");
  // The way to its entries in Activity is in the row's menu.
  await act(async () => { root.querySelector<HTMLButtonElement>('button[aria-label="More for Studio laptop"]')?.click(); });
  await act(async () => { [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent === "See audit")?.click(); });
  expect(world.go).toHaveBeenCalledWith("audit", { action: "device", target: "d1", range: "all" });
});

it("keeps every fact about a device where there is room, with the OS and version under its name", async () => {
  world.width = 1000;
  await show(Devices, "Devices");
  expect(heads("Devices")).toEqual(["Device", "Owner", "Status", "Last seen", "Actions"]);
  for (const fact of ["Studio laptop", "macOS · Mini 1.8.2", "Ben Ode", "Approved", "2 h ago", "See audit", "Revoke"]) expect(table("Devices")?.textContent).toContain(fact);
});

it("keeps the person and Offboard, and says who takes over under a name that is leaving", async () => {
  await show(Offboarding, "Members who can be offboarded");
  expect(heads("Members who can be offboarded")).toEqual(["Person", "Actions"]);
  expect(table("Members who can be offboarded")?.textContent).toContain("ben@x.test · Member");
  expect(heads("Scheduled offboarding")).toEqual(["Person", "Status"]);
  expect(table("Scheduled offboarding")?.textContent).toContain("Work moves to Ben Ode");
});

it("keeps what you sent, its state and Withdraw", async () => {
  await act(async () => { render(<MyRequests />, root); });
  await act(async () => { [...root.querySelectorAll<HTMLElement>("button, [role=radio]")].find((b) => b.textContent === "My submissions")?.click(); });
  await vi.waitFor(() => expect(table("My submissions")).not.toBeNull());
  expect(heads("My submissions")).toEqual(["App", "Status", "Actions"]);
  expect(table("My submissions")?.textContent).toContain("2.1.0 · Organisation");
  expect(table("My submissions")?.textContent).toContain("Note: Looks good");
  expect(table("My submissions")?.querySelector("button")).not.toBeNull();
});
