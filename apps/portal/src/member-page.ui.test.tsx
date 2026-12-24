// @vitest-environment happy-dom
// A person's sheet over Members: an admin changes the role there, after the same question as in the row, sees when they were last
// active and their devices, and starts Offboard; somebody who cannot manage people sees none of it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const HOUR = 3_600_000;
const world = vi.hoisted(() => ({ role: "owner", benRole: "member", setRole: vi.fn(), go: vi.fn(), audit: vi.fn() }));
vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  memberPage: async () => ({ rows: [{ userId: "u1", name: "Uma", email: "u1@x.test", role: "owner", status: "active" }, { userId: "ben", name: "Ben", email: "ben@x.test", role: world.benRole, status: "active" }], nextCursor: null }),
  members: async () => [], people: async () => [{ userId: "ben", name: "Ben", email: "ben@x.test", role: "member", managerUserId: "u1", teams: [] }, { userId: "u1", name: "Uma", email: "u1@x.test", role: "owner", teams: [] }],
  invites: async () => ({ rows: [], countKnown: true }), setMemberRole: world.setRole, audit: world.audit,
  devices: async () => [
    { id: "d1", userId: "ben", name: "Studio laptop", os: "macos", miniVersion: "1", status: "approved", lastSeenAt: Date.now() - 5 * HOUR },
    { id: "d2", userId: "ben", name: "New tablet", os: "linux", miniVersion: "1", status: "pending" },
    { id: "d3", userId: "u1", name: "Uma's laptop", os: "macos", miniVersion: "1", status: "approved", lastSeenAt: Date.now() }],
}));
vi.mock("./session", () => ({ useLive: () => {}, useSession: () => ({
  account: "acct", people: [], isAdmin: world.role === "owner", role: world.role, nav: { section: "members", params: {} }, me: { user: { id: "u1", name: "Uma", email: "u@x.test" } },
  org: { id: "org_1", name: "Acme", role: world.role, workspaces: [] }, nameOf: () => "Someone", go: world.go, refreshBadges: async () => {}, reloadPeople: async () => {},
}) }));
vi.mock("./sections/BetweenYou", () => ({ BetweenYou: () => null }));
vi.mock("./sections/StatusSays", () => ({ StatusSays: () => null }));

const { Members } = await import("./sections/Members");
const { ConfirmHost } = await import("./kitx");
const root = document.body.appendChild(document.createElement("div"));
beforeEach(() => {
  world.role = "owner"; world.benRole = "member";
  world.audit.mockResolvedValue([{ id: "a1", at: Date.now() - 2 * HOUR }]);
  world.setRole.mockImplementation(async (_org: string, _id: string, role: string) => { world.benRole = role; });
});
afterEach(() => { render(null, root); vi.clearAllMocks(); });
const dialogs = () => [...document.body.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]')];
const sheet = () => dialogs().find((d) => d.textContent?.includes("Reports to"));
const press = (label: string) => act(async () => { dialogs().flatMap((d) => [...d.querySelectorAll("button")]).find((b) => b.textContent === label)?.click(); });
const open = async (name: string) => {
  await act(async () => { render(<><Members /><ConfirmHost /></>, root); });
  const row = () => [...root.querySelectorAll<HTMLElement>("tbody tr")].find((r) => r.textContent?.includes(`${name.toLowerCase()}@`) || r.textContent?.includes(name));
  await vi.waitFor(() => expect(row()).toBeDefined());
  await act(async () => { row()?.click(); });
  await vi.waitFor(() => expect(sheet()).toBeDefined());
};
const roles = () => sheet()?.querySelector<HTMLSelectElement>('select[aria-label="Role for Ben"]');
const choose = (role: string) => act(async () => { const el = roles(); if (!el) throw new Error("no role list"); el.value = role; el.dispatchEvent(new Event("change", { bubbles: true })); });

it("says when they were last active and which devices are theirs, the waiting one first", async () => {
  await open("Ben");
  await vi.waitFor(() => expect(sheet()?.textContent).toMatch(/Last active2 h/));
  expect(world.audit).toHaveBeenCalledWith("org_1", { actor: "ben", limit: 1 });
  const text = sheet()?.textContent ?? "";
  expect(text.indexOf("New tablet")).toBeLessThan(text.indexOf("Studio laptop"));
  expect(text).not.toContain("Uma's laptop");
  await press("Open Devices");
  expect(world.go).toHaveBeenCalledWith("devices");
});

it("asks before a role is saved, and keeps the old one when the answer is no", async () => {
  await open("Ben");
  await choose("approver");
  await vi.waitFor(() => expect(dialogs().some((d) => d.textContent?.includes("an approver?"))).toBe(true));
  await press("Cancel");
  expect(world.setRole).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(roles()?.value).toBe("member"));
  await choose("approver");
  await vi.waitFor(() => expect(dialogs().some((d) => d.textContent?.includes("an approver?"))).toBe(true));
  await press("Change role");
  await vi.waitFor(() => expect(world.setRole).toHaveBeenCalledExactlyOnceWith("org_1", "ben", "approver"));
  await vi.waitFor(() => expect(roles()?.value).toBe("approver"));
});

it("opens Offboard in place of the sheet", async () => {
  await open("Ben");
  await act(async () => { [...(sheet()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Offboard")?.click(); });
  await vi.waitFor(() => expect(sheet()).toBeUndefined());
  expect(dialogs()[0]?.textContent).toContain("Ben");
});

it("offers no role or Offboard on your own page, and nothing of it to someone who does not manage people", async () => {
  await open("Uma");
  await vi.waitFor(() => expect(sheet()?.textContent).toContain("RoleOwner"));
  expect(sheet()?.querySelector('select[aria-label^="Role for"]')).toBeNull();
  expect([...(sheet()?.querySelectorAll("button") ?? [])].some((b) => b.textContent === "Offboard")).toBe(false);
  await act(async () => { render(null, root); });
  world.role = "approver"; world.audit.mockClear();
  await open("Ben");
  expect(sheet()?.textContent).not.toContain("Last active");
  expect(world.audit).not.toHaveBeenCalled();
});
