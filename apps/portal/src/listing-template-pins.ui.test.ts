// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { setAccount } from "./portal";
import { ReviewSheet, TemplateEditor } from "./sections/Catalog";
import type { Listing } from "./types";
const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };

const { world, request, directCheck } = vi.hoisted(() => ({
  world: { account: "acct_a", org: "org_a", actor: "u_a", admin: true },
  request: vi.fn(),
  directCheck: vi.fn(),
}));
vi.mock("./host", async (original) => ({
  ...(await original<typeof import("./host")>()),
  mini: { portal: { request }, request: (method: string, route: string, body: unknown, init?: RequestInit) => {
    directCheck(method, route, body, init);
    const path = /^\/api\/v1\/portal\/([^/]+)(\/orgs\/[^/]+\/listings\?status=approved)$/.exec(route);
    if (!path || method !== "GET" || body !== undefined || init?.cache !== "no-store") throw new Error("Unexpected listing check");
    return request(decodeURIComponent(must(path[1], "account")), method, must(path[2], "route"), body);
  } },
}));
vi.mock("./session", () => ({
  useSession: () => ({
    account: world.account, me: { user: { id: world.actor } }, isAdmin: world.admin,
    role: world.admin ? "admin" : "approver", isOperator: false, nameOf: () => "Publisher",
    org: { id: world.org, name: "Northstar", workspaces: [
      { id: "w_design", name: "Design", slug: "product-design" },
      { id: "w_studio", name: "Design", slug: "studio-design" },
    ] },
  }),
}));

const root = document.body.appendChild(document.createElement("div"));
const close = vi.fn();
const packageId = "com.fixture.release";
const listing = (other: Partial<Listing> = {}): Listing => ({
  id: "lst_app", packageId, version: "1.0.0", name: "Fixture App", scopeKind: "org",
  orgId: world.org, scopeId: world.org, status: "approved", availability: "available",
  requestedBy: "u_publisher", requestedAt: 1, ...other,
});
const template = (name: string, version: string | undefined, required: unknown = true,
  scopeId = "org_a", orgId = "org_a") => ({
  id: `tpl_${name.replaceAll(" ", "_")}`, name, orgId, scopeId, scopeKind: scopeId === orgId ? "org" : "workspace",
  items: [{ packageId, version, required }],
});
const paint = async (l: Listing = listing()) => {
  setAccount(world.account);
  await act(() => render(h(ReviewSheet, { listing: l, onDecided: () => {}, onClose: close }), root));
};
const findButton = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
const button = (label: string) => {
  const el = findButton(label);
  if (!el) throw new Error(`Missing button: ${label}`);
  return el;
};
const click = (label: string) => act(async () => {
  button(label).click();
  await new Promise(resolve => setTimeout(resolve, 0));
});
const saved = () => root.querySelector('[aria-label="Saved requirements"]');
function hold() {
  let release!: (value: unknown) => void;
  const promise = new Promise<unknown>((resolve) => { release = resolve; });
  return { promise, release };
}
afterEach(() => {
  render(null, root);
  Object.assign(world, { account: "acct_a", org: "org_a", actor: "u_a", admin: true });
  setAccount("");
  request.mockReset();
  directCheck.mockReset();
  close.mockReset();
});

it("shows only exact saved requirements and never holds or changes Block", async () => {
  const response = hold();
  request.mockReturnValueOnce(response.promise);
  await paint();
  expect(request).not.toHaveBeenCalled();
  await act(() => { const check = button("Check required templates"); check.click(); check.click(); });
  expect(request).toHaveBeenCalledExactlyOnceWith("acct_a", "GET", "/orgs/org_a/templates", undefined);
  expect(button("Block").disabled).toBe(false);
  expect(root.textContent).toContain("Checking saved requirements");
  await act(async () => { response.release({ templates: [
    template("Org exact", "1.0.0"),
    template("Design exact", "1.0.0", true, "w_design"),
    template("Studio exact", "1.0.0", true, "w_studio"),
    template("Optional exact", "1.0.0", false),
    template("Newer required", "1.1.0"),
    template("No fixed version", undefined),
    { ...template("Different app", "1.0.0"), items: [{ packageId: "com.fixture.other", version: "1.0.0", required: true }] },
  ] }); await response.promise; });
  expect([...must(saved(), "saved list").querySelectorAll("li")].map(row => row.textContent)).toEqual([
    expect.stringContaining("Org exact"),
    expect.stringMatching(/Design exact.*product-design/),
    expect.stringMatching(/Studio exact.*studio-design/),
  ]);
  expect(root.textContent).toContain("This does not check templates without a fixed version or what members can install.");
  expect(button("Block").disabled).toBe(false);
  expect(request).toHaveBeenCalledTimes(1);

  request.mockResolvedValueOnce({ templates: [] });
  await click("Check again");
  expect(request.mock.calls).toEqual([
    ["acct_a", "GET", "/orgs/org_a/templates", undefined],
    ["acct_a", "GET", "/orgs/org_a/templates", undefined],
  ]);
  expect(root.textContent).toContain("No saved templates require this exact version.");
  expect(saved()).toBeNull();
});

it.each([
  ["wrong envelope", { rows: [] }],
  ["wrong requirement type", { templates: [template("Untrusted requirement", "1.0.0", "false")] }],
  ["wrong organisation", { templates: [template("Unrelated org requirement", "1.0.0", true, "org_b", "org_b")] }],
  ["wrong organisation scope", { templates: [{ ...template("Unconfirmed scope", "1.0.0"), scopeKind: "org", scopeId: "org_b" }] }],
])("does not turn a %s into either a match or an empty result", async (_label, body) => {
  request.mockResolvedValueOnce(body);
  await paint();
  await click("Check required templates");
  expect(root.textContent).toContain("Could not check saved requirements.");
  expect(root.textContent).not.toContain("No saved templates");
  expect(saved()).toBeNull();
  expect(request).toHaveBeenCalledExactlyOnceWith("acct_a", "GET", "/orgs/org_a/templates", undefined);
  expect(button("Block").disabled).toBe(false);
});

it("keeps a refused read unknown and retries only when asked", async () => {
  request.mockRejectedValueOnce({ code: "forbidden", message: "Access denied" }).mockResolvedValueOnce({ templates: [] });
  await paint();
  await click("Check required templates");
  expect(root.textContent).toContain("Could not check saved requirements.");
  expect(request).toHaveBeenCalledTimes(1);
  await click("Check again");
  expect(request).toHaveBeenCalledTimes(2);
  expect(root.textContent).toContain("No saved templates require this exact version.");
});

it("offers no preview outside the approved organisation listing of the current admin", async () => {
  for (const outside of [
    listing({ scopeKind: "workspace", scopeId: "w_design" }),
    listing({ scopeKind: "public", scopeId: null, orgId: null }),
    listing({ scopeId: "org_outside", orgId: "org_outside" }),
    listing({ scopeId: "org_outside" }),
    listing({ orgId: undefined }),
    listing({ status: "pending" }),
    listing({ versionBlockedAt: 1 }),
  ]) {
    await paint(outside);
    expect(findButton("Check required templates")).toBeUndefined();
  }
  world.admin = false;
  await paint();
  expect(findButton("Check required templates")).toBeUndefined();
  expect(request).not.toHaveBeenCalled();
});

it("drops an old response across account and organisation A–B–A, even for the same listing ID", async () => {
  const first = hold();
  request.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ templates: [template("Current requirement", "1.0.0")] });
  await paint();
  await click("Check required templates");
  world.account = "acct_b"; world.org = "org_b"; world.actor = "u_b";
  await paint();
  world.account = "acct_a"; world.org = "org_a"; world.actor = "u_a";
  await paint();
  expect(saved()).toBeNull();
  await click("Check required templates");
  expect(saved()?.textContent).toContain("Current requirement");
  await act(async () => { first.release({ templates: [template("Retired requirement", "1.0.0")] }); await first.promise; });
  expect(root.textContent).not.toContain("Retired requirement");
  expect(saved()?.textContent).toContain("Current requirement");
  expect(request.mock.calls).toEqual([
    ["acct_a", "GET", "/orgs/org_a/templates", undefined],
    ["acct_a", "GET", "/orgs/org_a/templates", undefined],
  ]);
});

it("retires the check at Close before another click can read", async () => {
  await paint();
  const check = button("Check required templates");
  await act(() => { must(root.querySelector<HTMLButtonElement>('[aria-label="Close"]'), "Close button").click(); check.click(); });
  expect(close).toHaveBeenCalledOnce();
  expect(request).not.toHaveBeenCalled();
});

it("checks explicit same-workspace listings without changing a saved onboarding pin", async () => {
  const existing = { ...template("Design defaults", "1.0.0", true, "w_design"), updatedAt: 2, items: [{ packageId, version: "1.0.0", required: true }] };
  const candidate = (version: string, other: Partial<Listing> = {}) => listing({
    scopeKind: "workspace", scopeId: "w_design", version, versionBlockedAt: null, sha256: "a".repeat(64), ...other,
  });
  request.mockResolvedValueOnce({ listings: [
    candidate("1.0.0"), candidate("2.0.0", { versionBlockedAt: 7 }),
    candidate("3.0.0", { scopeId: "w_studio" }), candidate("4.0.0", { status: "withdrawn" }),
    candidate("5.0.0", { scopeKind: "org", scopeId: world.org }),
  ] }).mockRejectedValueOnce(new Error("Fixture unavailable"))
    .mockResolvedValueOnce({ listings: [candidate("6.0.0")] });
  setAccount(world.account);
  await act(() => render(h(TemplateEditor, { existing, target: "w_design", targetName: "Design",
    catalog: [{ id: packageId, name: "Fixture App" }], onSaved: async () => {} }), root));
  expect(request).not.toHaveBeenCalled();
  await act(async () => { const check = button("Check workspace listing versions"); check.click(); check.click(); });
  const evidence = () => root.querySelector('[aria-label="Workspace listing evidence"]');
  await vi.waitFor(() => expect(evidence()?.textContent).toContain("Fixture App · 1.0.0"));
  expect(evidence()?.textContent).not.toMatch(/[2345]\.0\.0/);
  expect(evidence()?.textContent).toContain("This is not an install check");
  expect(root.textContent).toContain("Pinned to 1.0.0");
  expect(button("Save template").disabled).toBe(true);
  await click("Check again");
  await vi.waitFor(() => expect(evidence()?.textContent).toContain("Workspace listing evidence is unknown"));
  expect(evidence()?.textContent).not.toContain("Fixture App · 1.0.0");
  await click("Check again");
  await vi.waitFor(() => expect(evidence()?.textContent).toContain("Fixture App · 6.0.0"));
  expect(root.textContent).toContain("Pinned to 1.0.0");
  expect(request.mock.calls).toEqual(Array.from({ length: 3 }, () => ["acct_a", "GET", "/orgs/org_a/listings?status=approved", undefined]));
});


it("matches each saved pin to just its own direct listing and retires a held prior pin", async () => {
  const other = "com.fixture.other", unpinned = "com.fixture.unpinned";
  const items = [{ packageId, required: true, version: "1.0.0" },
    { packageId: other, required: true, version: "1.0.0" },
    { packageId: unpinned, required: true }];
  const initial = { ...template("Design defaults", "1.0.0", true, "w_design"), updatedAt: 2, items };
  const row = (id: string, version: string, scopeId = "w_design") => listing({
    packageId: id, version, scopeKind: "workspace", scopeId, versionBlockedAt: null, sha256: "a".repeat(64),
  });
  const listings = [row(packageId, "1.1.0"), row(packageId, "1.0.0", "w_studio"), row(other, "1.0.0")];
  const held = hold();
  request.mockResolvedValueOnce({ listings }).mockReturnValueOnce(held.promise).mockResolvedValueOnce({ listings });
  const evidence = () => root.querySelector('[aria-label="Workspace listing evidence"]');
  const textByApp = () => [...(evidence()?.querySelectorAll("li") ?? [])].map(r => r.textContent ?? "");
  const show = async (existing = initial) => {
    setAccount(world.account);
    await act(() => render(h(TemplateEditor, { existing, target: "w_design", targetName: "Design",
      catalog: [{ id: packageId, name: "Same name" }, { id: other, name: "Same name" }, { id: unpinned, name: "Unpinned app" }],
      onSaved: async () => {} }), root));
  };
  try {
    await show();
    const said = must(evidence()?.querySelector('[role="status"]'), "line for the answer");
    await click("Check workspace listing versions");
    await vi.waitFor(() => expect(textByApp()).toHaveLength(3));
    expect(said.textContent).toContain("Pinned version 1.0.0");
    expect(textByApp()[0]).toContain("Pinned version 1.0.0 not found in these direct listings");
    expect(textByApp()[0]).toContain("1.1.0");
    expect(textByApp()[1]).toContain("Pinned version 1.0.0 found in these direct listings");
    expect(textByApp()[2]).toContain("No version pinned");
    expect(evidence()?.textContent).toContain("This is not an install check");
    await click("Check again");
    expect(evidence()?.textContent).toContain("Checking workspace listing evidence");
    await show({ ...initial, updatedAt: 3, items: [{ ...must(items[0], "first item"), version: "1.1.0" }, ...items.slice(1)] });
    await vi.waitFor(() => expect(findButton("Check workspace listing versions")).toBeDefined());
    await act(async () => { held.release({ listings }); await held.promise; });
    expect(textByApp()).toEqual([]);
    expect(request).toHaveBeenCalledTimes(2);
    await click("Check workspace listing versions");
    await vi.waitFor(() => expect(textByApp()[0]).toContain("Pinned version 1.1.0 found in these direct listings"));
    expect(request.mock.calls).toEqual(Array.from({length:3}, () =>
      ["acct_a", "GET", "/orgs/org_a/listings?status=approved", undefined]));
    expect(directCheck.mock.calls).toEqual(Array.from({length:3}, () =>
      ["GET", "/api/v1/portal/acct_a/orgs/org_a/listings?status=approved", undefined, { cache: "no-store" }]));
  } finally { held.release({ listings }); }
});

it("keeps direct listing evidence tied to saved requirements, not an unsaved removal", async () => {
  const existing = { ...template("Design defaults", "1.0.0", true, "w_design"), updatedAt: 2, items: [{ packageId, version: "1.0.0", required: true }] };
  request.mockResolvedValueOnce({ listings: [listing({
    scopeKind: "workspace", scopeId: "w_design", versionBlockedAt: null, sha256: "a".repeat(64),
  })] });
  setAccount(world.account);
  await act(() => render(h(TemplateEditor, { existing, target: "w_design", targetName: "Design",
    catalog: [{ id: packageId, name: "Fixture App" }], onSaved: async () => {} }), root));
  const remove = root.querySelector<HTMLButtonElement>('button[aria-label="Remove Fixture App"]');
  expect(remove).not.toBeNull();
  await act(async () => { remove?.click(); });
  expect(button("Save template").disabled).toBe(false);
  await click("Check workspace listing versions");
  await vi.waitFor(() => expect(root.querySelector('[aria-label="Workspace listing evidence"]')?.textContent)
    .toContain("Pinned version 1.0.0 found in these direct listings"));
  expect(request).toHaveBeenCalledExactlyOnceWith("acct_a", "GET", "/orgs/org_a/listings?status=approved", undefined);
});
