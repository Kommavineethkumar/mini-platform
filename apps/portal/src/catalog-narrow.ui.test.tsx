// @vitest-environment happy-dom
// The Catalog's listings in a narrow pane: three columns that fit, with the version and the place under the app's name.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import type { Listing } from "./types";

const world = vi.hoisted(() => ({ rows: [] as unknown[], width: 0 }));
vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  orgListings: async () => world.rows, pendingListings: async () => [], catalogBundle: async () => ({ origins: {} }), rollouts: async () => [],
}));
vi.mock("./kitx", async (orig) => ({ ...(await orig<typeof import("./kitx")>()), useWidth: () => [() => {}, world.width] }));
vi.mock("./session", () => ({ useSession: () => session, useLive: () => {} }));
const session = {
  account: "acct", people: [], isAdmin: true, role: "admin", nav: { section: "catalog", params: { tab: "listings" } }, me: { user: { id: "u1", name: "Uma", email: "u@x.test" } },
  org: { id: "org_1", name: "Acme", role: "admin", workspaces: [] }, nameOf: () => "Someone",
  badges: { approvals: 0, catalog: 0, devices: 0, members: 0, invited: 0 }, go: () => {}, reloadMe: async () => {}, refreshBadges: async () => {},
} as never;

const { Catalog } = await import("./sections/Catalog");
const root = document.body.appendChild(document.createElement("div"));
afterEach(() => { render(null, root); });
const heads = () => [...root.querySelectorAll('table[aria-label="Catalog listings"] th, [aria-label="Catalog listings"] th')].map((th) => th.textContent);

it.each([[480, ["App", "Status", "Members"]], [1000, ["App", "Version", "For", "Status", "Members", "Requested by", "Asked"]]])("fits its columns to a pane of %i px", async (width, columns) => {
  world.width = width;
  world.rows = [{ id: "l1", packageId: "dev.acme.notes", name: "Notes", version: "2.1.0", scopeKind: "org", availability: "required", status: "approved", requestedBy: "u1", requestedAt: 1 } satisfies Partial<Listing>];
  await act(async () => { render(<Catalog />, root); });
  await vi.waitFor(() => expect(root.textContent).toContain("Notes"));
  expect(heads()).toEqual(columns);
  // Nothing is lost in the narrow one: the version is under the name.
  expect(root.querySelector("tbody tr")?.textContent).toContain("2.1.0");
});

it("keeps the view, the search and the filters on one line", async () => {
  world.width = 1000;
  world.rows = [["l1", "approved"], ["l2", "pending"]].map(([id, status]) => ({ id, packageId: `dev.acme.${id}`, name: id, version: "1.0.0", scopeKind: "org", availability: "available", status, requestedBy: "u9", requestedByName: id === "l1" ? "Priya Nair" : "Unknown", requestedAt: 1 }));
  await act(async () => { render(<Catalog />, root); });
  await vi.waitFor(() => expect(root.querySelector('[aria-label="Which apps"]')).not.toBeNull());
  const line = root.querySelector("search.portal-toolbar");
  expect(["select[aria-label='Show']", "input[type='search']", "fieldset[aria-label='Which apps']"].map((q) => !!line?.querySelector(q))).toEqual([true, true, true]);
  // Who asked is a person, or somebody who has left.
  expect(root.querySelector("tbody")?.textContent).toContain("Priya Nair");
  expect(root.querySelector("tbody")?.textContent).toContain("A former member");
});
