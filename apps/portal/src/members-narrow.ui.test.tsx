// @vitest-environment happy-dom
// Members in a narrow pane: one button on a row, and the rest of what can be done to a person in the row's menu.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({ role: "owner", removed: vi.fn() }));
const person = (userId: string, name: string, status = "active") => ({ userId, name, email: `${userId}@x.test`, role: "member", status });
vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  memberPage: async () => ({ rows: [person("u1", "Uma"), person("ben", "Ben"), person("cleo", "Cleo", "offboarding")], nextCursor: null }),
  people: async () => [{ userId: "ben", name: "Ben", email: "ben@x.test", role: "member", title: "Designer", managerUserId: "u1", teams: [] }, { userId: "u1", name: "Uma", email: "u1@x.test", role: "owner", teams: [] }],
  invites: async () => ({ rows: [], countKnown: true }), removeMember: world.removed,
}));
vi.mock("./kitx", async (orig) => ({ ...(await orig<typeof import("./kitx")>()), useWidth: () => [() => {}, 440] }));
vi.mock("./session", () => ({ useLive: () => {}, useSession: () => ({
  account: "acct", people: [], isAdmin: true, role: world.role, nav: { section: "members", params: {} }, me: { user: { id: "u1", name: "Uma", email: "u@x.test" } },
  org: { id: "org_1", name: "Acme", role: world.role, workspaces: [] }, nameOf: () => "Someone", go: () => {}, refreshBadges: async () => {},
}) }));

const { Members } = await import("./sections/Members");
const { ConfirmHost } = await import("./kitx");
const root = document.body.appendChild(document.createElement("div"));
beforeEach(() => { world.role = "owner"; world.removed.mockResolvedValue({}); });
afterEach(() => { render(null, root); vi.clearAllMocks(); });
const row = (name: string) => [...root.querySelectorAll("tbody tr")].find((r) => r.textContent?.includes(name));
const buttons = (name: string) => [...(row(name)?.querySelectorAll(".portal-rowacts button") ?? [])].map((b) => b.getAttribute("aria-label") ?? b.textContent);
const items = () => [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const show = async () => {
  await act(async () => { render(<><Members /><ConfirmHost /></>, root); });
  await vi.waitFor(() => expect(row("Ben")).toBeDefined());
};
const openMenu = (name: string) => act(async () => { row(name)?.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')?.click(); });

it("shows one action and a menu that holds the others, and nothing on your own row", async () => {
  await show();
  expect(buttons("Ben")).toEqual(["Offboard Ben", "More for Ben"]);
  // Somebody already leaving is not offboarded again; until the day they can be kept.
  expect(buttons("Cleo")).toEqual(["Keep Cleo", "More for Cleo"]);
  expect(buttons("Uma")).toEqual([]);
  await openMenu("Ben");
  expect(items().map((m) => m.textContent)).toEqual(["Reset password", "Remove now…"]);
});

it("still asks before it removes someone from the menu", async () => {
  await show();
  await openMenu("Ben");
  await act(async () => { items().find((m) => m.textContent === "Remove now…")?.click(); });
  await vi.waitFor(() => expect(document.body.textContent).toContain("Remove Ben"));
  expect(world.removed).not.toHaveBeenCalled();
  await act(async () => { [...document.body.querySelectorAll("button")].find((b) => b.textContent === "Remove now")?.click(); });
  await vi.waitFor(() => expect(world.removed).toHaveBeenCalledWith("org_1", "ben"));
});

it("offers someone who cannot manage people no actions, as in a wide pane", async () => {
  world.role = "approver";
  await show();
  expect(root.querySelector(".portal-rowacts")).toBeNull();
});

it("opens the person from their row, and not from a control in it", async () => {
  await show();
  const dialogs = () => [...document.body.querySelectorAll('[role="dialog"]')].map((d) => d.textContent ?? "");
  await openMenu("Ben");
  await act(async () => { row("Ben")?.querySelector("select")?.click(); });
  expect(dialogs()).toEqual([]);
  await act(async () => { (row("Ben") as HTMLElement).click(); });
  await vi.waitFor(() => expect(dialogs()[0]).toContain("Designer"));
  // Who they report to, from the directory that is read when somebody is opened.
  expect(dialogs()[0]).toContain("Reports toUma");
});
