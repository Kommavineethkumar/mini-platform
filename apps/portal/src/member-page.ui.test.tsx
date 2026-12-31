// @vitest-environment happy-dom
// A person's sheet over Members: an admin changes the role there, after the same question as in the row, sees when they were last
// active and their devices, and starts Offboard; somebody who cannot manage people sees none of it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const HOUR = 3_600_000;
const world = vi.hoisted(() => ({ role: "owner", isOperator: false, benRole: "member", setRole: vi.fn(), go: vi.fn(), audit: vi.fn(), approve: vi.fn(), revoke: vi.fn(), badges: vi.fn(), tablet: "pending", phone: "" }));
vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  memberPage: async () => ({ rows: [{ userId: "u1", name: "Uma", email: "u1@x.test", role: "owner", status: "active" }, { userId: "ben", name: "Ben", email: "ben@x.test", role: world.benRole, status: "active" }], nextCursor: null }),
  members: async () => [], people: async () => [{ userId: "ben", name: "Ben", email: "ben@x.test", role: "member", managerUserId: "u1", teams: [] }, { userId: "u1", name: "Uma", email: "u1@x.test", role: "owner", teams: [] }],
  invites: async () => ({ rows: [], countKnown: true }), setMemberRole: world.setRole, audit: world.audit, approveDevice: world.approve, revokeDevice: world.revoke,
  devices: async () => [
    { id: "d1", userId: "ben", name: "Studio laptop", os: "macos", miniVersion: "1", status: "approved", lastSeenAt: Date.now() - 5 * HOUR },
    { id: "d2", userId: "ben", name: "New tablet", os: "linux", miniVersion: "1", status: world.tablet },
    ...(world.phone ? [{ id: "d4", userId: "ben", name: "New phone", os: "ios", miniVersion: "1", status: world.phone }] : []),
    { id: "d3", userId: "u1", name: "Uma's laptop", os: "macos", miniVersion: "1", status: "approved", lastSeenAt: Date.now() }],
}));
vi.mock("./session", () => ({ useLive: () => {}, useSession: () => ({
  account: "acct", people: [], isAdmin: world.role === "owner" || world.role === "admin", role: world.role, isOperator: world.isOperator, nav: { section: "members", params: {} }, me: { user: { id: "u1", name: "Uma", email: "u@x.test" } },
  org: { id: "org_1", name: "Acme", role: world.role, workspaces: [] }, nameOf: () => "Someone", go: world.go, refreshBadges: world.badges, reloadPeople: async () => {},
}) }));
vi.mock("./sections/BetweenYou", () => ({ BetweenYou: () => null }));
vi.mock("./sections/StatusSays", () => ({ StatusSays: () => null }));

const { Members } = await import("./sections/Members");
const { ConfirmHost, ToastHost } = await import("./kitx");
const root = document.body.appendChild(document.createElement("div"));
beforeEach(() => {
  world.role = "owner"; world.isOperator = false; world.benRole = "member"; world.tablet = "pending"; world.phone = "";
  world.approve.mockImplementation(async () => { world.tablet = "approved"; });
  world.revoke.mockImplementation(async () => { world.tablet = "revoked"; });
  world.audit.mockResolvedValue([{ id: "a1", at: Date.now() - 2 * HOUR }]);
  world.setRole.mockImplementation(async (_org: string, _id: string, role: string) => { world.benRole = role; });
});
afterEach(() => { render(null, root); vi.clearAllMocks(); });
const dialogs = () => [...document.body.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]')];
const sheet = () => dialogs().find((d) => d.textContent?.includes("Reports to"));
const press = (label: string) => act(async () => { dialogs().flatMap((d) => [...d.querySelectorAll("button")]).find((b) => b.textContent === label)?.click(); });
const open = async (name: string) => {
  await act(async () => { render(<><Members /><ConfirmHost /><ToastHost /></>, root); });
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
  await vi.waitFor(() => expect(world.setRole).toHaveBeenCalledExactlyOnceWith("org_1", "ben", "approver", "member"));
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

const labelled = (label: string) => sheet()?.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);

it("opens Activity with only what that person did", async () => {
  await open("Ben");
  await press("See their activity");
  expect(world.go).toHaveBeenCalledWith("audit", { actor: "ben", range: "all" });
  await vi.waitFor(() => expect(sheet()).toBeUndefined());
});

it("approves a waiting device there, and reads the counts again", async () => {
  await open("Ben");
  await vi.waitFor(() => expect(labelled("Approve New tablet")).toBeTruthy());
  await act(async () => { labelled("Approve New tablet")?.click(); });
  await vi.waitFor(() => expect(world.approve).toHaveBeenCalledExactlyOnceWith("org_1", "d2"));
  await vi.waitFor(() => expect(labelled("Approve New tablet")).toBeNull());
  expect(sheet()?.textContent).toContain("New tablet");
  expect(world.badges).toHaveBeenCalled();
});

it("asks before a waiting device is denied, and a no changes nothing", async () => {
  await open("Ben");
  await vi.waitFor(() => expect(labelled("Deny New tablet")).toBeTruthy());
  await act(async () => { labelled("Deny New tablet")?.click(); });
  await vi.waitFor(() => expect(dialogs().some((d) => d.textContent?.includes("Deny New tablet?"))).toBe(true));
  await press("Cancel");
  expect(world.revoke).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(labelled("Deny New tablet")?.disabled).toBe(false));
  await act(async () => { labelled("Deny New tablet")?.click(); });
  await vi.waitFor(() => expect(dialogs().some((d) => d.textContent?.includes("Deny New tablet?"))).toBe(true));
  await press("Deny device");
  await vi.waitFor(() => expect(world.revoke).toHaveBeenCalledExactlyOnceWith("org_1", "d2"));
  await vi.waitFor(() => expect(sheet()?.textContent).not.toContain("New tablet"));
});

it("approves every waiting device of theirs after one question that names them, and only when several wait", async () => {
  await open("Ben");
  await vi.waitFor(() => expect(labelled("Approve New tablet")).toBeTruthy());
  expect(labelled("Approve all devices for Ben")).toBeNull();
  await act(async () => { render(null, root); });
  world.phone = "pending";
  world.approve.mockImplementation(async (_org: string, id: string) => { if (id === "d2") world.tablet = "approved"; else world.phone = "approved"; });
  await open("Ben");
  await vi.waitFor(() => expect(labelled("Approve all devices for Ben")).toBeTruthy());
  await act(async () => { labelled("Approve all devices for Ben")?.click(); });
  await vi.waitFor(() => expect(dialogs().some((d) => d.textContent?.includes("Approve all 2 devices for Ben?") && d.textContent.includes("New phone, New tablet"))).toBe(true));
  expect(world.approve).not.toHaveBeenCalled();
  const question = dialogs().find((d) => d.textContent?.includes("Approve all 2 devices"));
  await act(async () => { [...(question?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Approve all")?.click(); });
  await vi.waitFor(() => expect(world.approve.mock.calls).toEqual([["org_1", "d4"], ["org_1", "d2"]]));
  await vi.waitFor(() => expect(labelled("Approve all devices for Ben")).toBeNull());
  expect(world.badges).toHaveBeenCalled();
});

it("does not take back a role that another admin gave meanwhile: it says which, and shows it", async () => {
  await open("Ben");
  world.setRole.mockImplementation(async () => { world.benRole = "admin"; throw Object.assign(new Error("Someone else changed their access in the meantime."), { code: "conflict", status: 409, detail: { code: "access_changed", role: "admin" } }); });
  await choose("approver");
  await vi.waitFor(() => expect(dialogs().some((d) => d.textContent?.includes("an approver?"))).toBe(true));
  await press("Change role");
  await vi.waitFor(() => expect(document.body.textContent).toContain("Not done: a teammate changed this first. Ben is an admin now."));
  expect(world.setRole).toHaveBeenCalledExactlyOnceWith("org_1", "ben", "approver", "member");
  await vi.waitFor(() => expect(roles()?.value).toBe("admin"));
});

/** An admin is not asked to try what the portal refuses them (`guard_owner_removal`, `set_member_role` in service/orgs.rs). */
it("offers an admin no change to an owner, and no Owner to give; an owner and whoever runs the portal have both", async () => {
  const open2 = async (role: string, isOperator: boolean, ben: string) => {
    await act(async () => { render(null, root); });
    world.role = role; world.isOperator = isOperator; world.benRole = ben;
    await open("Ben");
    const row = [...root.querySelectorAll("tbody tr")].find((r) => r.textContent?.includes("ben@"));
    return { inRow: [...(row?.querySelectorAll("button, select") ?? [])].length > 0, choices: [...(roles()?.options ?? [])].map((o) => o.value),
      offboard: [...(sheet()?.querySelectorAll("button") ?? [])].some((b) => b.textContent === "Offboard") };
  };
  const none = { inRow: false, choices: [], offboard: false }, all = ["owner", "admin", "approver", "developer", "member", "guest"];
  expect(await open2("admin", false, "owner")).toEqual(none);
  expect(sheet()?.textContent).toContain("RoleOwner");
  expect(await open2("admin", false, "member")).toEqual({ inRow: true, choices: all.slice(1), offboard: true });
  expect(await open2("owner", false, "owner")).toEqual({ inRow: true, choices: all, offboard: true });
  expect(await open2("admin", true, "owner")).toEqual({ inRow: true, choices: all, offboard: true });
});
