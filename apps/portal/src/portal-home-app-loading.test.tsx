// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Home } from "./sections/Home";

const fx = vi.hoisted(() => ({ apps: vi.fn(), tasks: vi.fn(async () => [] as unknown[]), skills: vi.fn(async () => [] as unknown[]), go: vi.fn(), request: vi.fn(), catalog: vi.fn(async () => [] as unknown[]), workspaces: [] as { id: string; name: string; role: string; projects: never[] }[], wanted: undefined as string | undefined }));
vi.mock("./session", () => ({ useSession: () => ({
  account: "fixture-account", role: "member", isOperator: false,
  me: { user: { id: "member", name: "Ari" } },
  org: { id: "fixture-org", name: "Studio", workspaces: fx.workspaces },
  nav: { params: { workspace: fx.wanted } }, go: fx.go, nameOf: (id: string) => id,
}) }));
vi.mock("./host", async original => ({ ...await original<typeof import("./host")>(), mini: { portal: { request: fx.request } } }));
vi.mock("./portal", async original => ({
  effectiveTemplate: fx.apps, effectivePolicy: async () => ({}), skills: fx.skills,
  orgTasks: fx.tasks, snapshots: async () => [], people: async () => [], catalog: fx.catalog,
  withFreshPortalReads: (await original<typeof import("./portal")>()).withFreshPortalReads,
}));
vi.mock("./sections/CollaborationInbox", () => ({
  CollaborationInbox: ({ layout: Layout }: { layout: (props: { needs: () => null }) => ReturnType<typeof h> }) =>
    h(Layout, { needs: () => null }),
}));
vi.mock("./sections/AccessNotices", () => ({ AccessNotices: () => null }));
vi.mock("./sections/FederationSettings", () => ({ OutsideMail: () => null }));
vi.mock("./sections/Floor", () => ({ FloorOnHome: () => null }));
vi.mock("./sections/PolicyRead", () => ({ usePolicyReadSwitch: () => false }));
// It reads the tasks of the whole organisation; this file is about the read of the member's own.
vi.mock("./sections/GaveOut", () => ({ GaveOut: () => null }));

const root = document.createElement("div");
const workspace = (id: string, name: string) => ({ id, name, role: "member", projects: [] as never[] });
const studio = workspace("studio", "Studio team");
const partner = workspace("partner", "Partner team");
const paint = () => act(() => render(h(Home, {}), root));
const homeApp = (id: string, name: string) => ({ packageId: id, name, required: true });
const button = (name: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`);
beforeEach(() => { fx.workspaces = [studio]; fx.wanted = undefined; });
afterEach(() => { render(null, root); fx.apps.mockReset(); fx.go.mockReset(); fx.catalog.mockClear(); fx.skills.mockReset().mockResolvedValue([]); fx.tasks.mockReset().mockResolvedValue([]); });
const section = () => [...root.querySelectorAll("section")].find(el => el.querySelector("h3")?.textContent === "Apps for your workspace");

it.each([false, true])("distinguishes a held workspace-app check from a confirmed result (populated: %s)", async populated => {
  const result = populated ? [{ packageId: "example.app", name: "Example app", required: true }] : [];
  let resolve!: (rows: typeof result) => void;
  fx.apps.mockReturnValueOnce(new Promise<typeof result>(done => { resolve = done; }));
  await act(() => render(h(Home, {}), root));
  expect(fx.apps.mock.calls).toEqual([["fixture-org", "studio"]]);
  expect(section()?.querySelector('[role="status"]')?.textContent).toBe("Checking workspace apps…");
  expect(section()?.textContent).not.toContain("Example app");
  await act(async () => { resolve(result); });
  if (populated) {
    await vi.waitFor(() => expect(section()?.textContent).toContain("Example app"));
    expect(section()?.textContent).toContain("Required");
    expect(section()?.querySelector('[role="status"]')).toBeNull();
  } else {
    await vi.waitFor(() => expect(section()).toBeUndefined());
  }
  expect(fx.apps).toHaveBeenCalledTimes(1);
  expect(fx.go).not.toHaveBeenCalled();
});

it("reads newly joined workspace apps when membership appears while Home stays open", async () => {
  let finish!: (items: unknown[]) => void;
  const held = new Promise<unknown[]>(resolve => { finish = resolve; });
  fx.workspaces = [];
  fx.apps.mockResolvedValueOnce([homeApp("org.app", "Organisation default")]).mockReturnValueOnce(held);
  try {
    await paint();
    await vi.waitFor(() => expect(section()?.textContent).toContain("Organisation default"));
    fx.workspaces = [studio];
    await paint();
    expect(section()?.textContent).not.toContain("Organisation default");
    expect(section()?.textContent).toContain("Checking workspace apps");
    expect(fx.apps.mock.calls).toEqual([["fixture-org", undefined], ["fixture-org", "studio"]]);
    expect(fx.catalog.mock.calls).toEqual([[{ org: "fixture-org", workspace: undefined }], [{ org: "fixture-org", workspace: "studio" }]]);
    await act(async () => { finish([homeApp("studio.app", "Studio starter app")]); await held; });
    await vi.waitFor(() => expect(section()?.textContent).toContain("Studio starter app"));
    expect(section()?.textContent).toContain("Required");
    expect(fx.go).not.toHaveBeenCalled();
  } finally { finish([]); }
});

it("keeps an exact linked workspace unavailable until the member deliberately selects another", async () => {
  fx.workspaces = [studio, partner];
  fx.wanted = "partner";
  fx.apps.mockImplementation(async (_org, id) => [homeApp(`${id}.app`, `${id} starter app`)]);
  await paint();
  await vi.waitFor(() => expect(section()?.textContent).toContain("partner starter app"));
  expect(fx.apps.mock.calls).toEqual([["fixture-org", "partner"]]);
  fx.workspaces = [studio];
  await paint();
  expect(section()?.textContent).toContain("The selected workspace isn't in your current list");
  expect(section()?.textContent).not.toContain("partner starter app");
  expect(fx.apps.mock.calls).toEqual([["fixture-org", "partner"]]);
  expect(fx.catalog.mock.calls).toEqual([[{ org: "fixture-org", workspace: "partner" }]]);

  await act(() => button("Studio team: show its apps")?.click());
  await vi.waitFor(() => expect(section()?.textContent).toContain("studio starter app"));
  fx.workspaces = [partner, studio];
  await paint();
  expect(button("Studio team: show its apps")?.getAttribute("aria-pressed")).toBe("true");
  expect(fx.apps.mock.calls).toEqual([["fixture-org", "partner"], ["fixture-org", "studio"]]);
});

it.each([{ apps: null }, { items: [{}] }])("offers existing Retry for an unconfirmed workspace app list (%j)", async malformed => {
  const api = await vi.importActual<typeof import("./portal")>("./portal");
  api.setAccount("fixture-account");
  api.clearPortalGetCache();
  fx.apps.mockImplementation(api.effectiveTemplate);
  fx.request.mockReset().mockResolvedValueOnce(malformed).mockResolvedValueOnce({
    items: [{ packageId: "example.app", name: "Example app", version: null, required: true }],
  });
  try {
    await act(() => render(h(Home, {}), root));
    const retry = await vi.waitFor(() => {
      const button = [...(section()?.querySelectorAll("button") ?? [])].find(b => b.textContent?.trim() === "Try again");
      expect(button).toBeDefined();
      if (!button) throw new Error("Missing Try again button");
      return button;
    });
    expect(section()?.textContent).toContain("Portal did not confirm the workspace app list.");
    expect(section()?.textContent).not.toContain("No apps are set");
    expect(fx.request).toHaveBeenCalledTimes(1);
    await act(() => retry.click());
    await vi.waitFor(() => expect(section()?.textContent).toContain("Example app"));
    expect(section()?.textContent).toContain("Required");
    expect(section()?.textContent).not.toContain("Portal did not confirm");
    expect(fx.request.mock.calls.map(([account, method, path]) => [account, method, path])).toEqual([
      ["fixture-account", "GET", "/orgs/fixture-org/templates/effective?workspace=studio"],
      ["fixture-account", "GET", "/orgs/fixture-org/templates/effective?workspace=studio"],
    ]);
    expect(fx.go).not.toHaveBeenCalled();
  } finally {
    api.clearPortalGetCache();
    api.setAccount("");
    fx.request.mockReset();
  }
});

it.each([null, "apps", "installs", "packages", "items", "data", "results"])("keeps the supported workspace app list shape (%s)", async key => {
  const api = await vi.importActual<typeof import("./portal")>("./portal");
  api.setAccount("fixture-account");
  const legacy = [{ id: "example.app", availability: "required" }];
  fx.request.mockReset().mockResolvedValueOnce(key ? { [key]: legacy } : legacy)
    .mockResolvedValueOnce(key ? { [key]: [] } : []);
  try {
    const read = () => api.withFreshPortalReads(() => api.effectiveTemplate("fixture-org", "studio"));
    expect(await read()).toEqual([{ packageId: "example.app", required: true }]);
    expect(await read()).toEqual([]);
  } finally {
    api.clearPortalGetCache();
    api.setAccount("");
    fx.request.mockReset();
  }
});

it.each([false, true])("keeps the member catalog visible while a deliberate retry checks (populated: %s)", async populated => {
  let finish!: (rows: unknown[]) => void;
  const held = new Promise<unknown[]>(resolve => { finish = resolve; });
  fx.apps.mockResolvedValue([]);
  fx.catalog.mockRejectedValueOnce(new Error("Fixture catalog unavailable")).mockReturnValueOnce(held);
  const catalog = () => [...root.querySelectorAll("section")].find(el => el.querySelector("h3")?.textContent === "Recently added to the catalog");
  try {
    await act(() => render(h(Home, {}), root));
    const retry = await vi.waitFor(() => {
      const button = [...(catalog()?.querySelectorAll("button") ?? [])].find(b => b.textContent?.trim() === "Try again");
      expect(button).toBeDefined();
      if (!button) throw new Error("Missing Try again button");
      return button;
    });
    expect(catalog()?.textContent).toContain("Fixture catalog unavailable");
    await act(() => { retry.click(); retry.click(); });
    expect(catalog()?.querySelector('[role="status"]')?.textContent).toBe("Checking the catalog…");
    expect(fx.catalog.mock.calls).toEqual([[{ org: "fixture-org", workspace: "studio" }], [{ org: "fixture-org", workspace: "studio" }]]);
    await act(async () => { finish(populated ? [{ packageId: "app", name: "Studio App", version: "2.0.0" }] : []); await held; });
    if (populated) await vi.waitFor(() => expect(catalog()?.textContent).toContain("Studio App"));
    if (populated) expect(catalog()?.querySelector('[title="Studio App, version 2.0.0"]')).not.toBeNull();
    else await vi.waitFor(() => expect(catalog()).toBeUndefined());
    expect(fx.go).not.toHaveBeenCalled();
  } finally { finish([]); }
});

it.each([false, true])("shows the team-skills retry until the confirmed list returns (populated: %s)", async populated => {
  let finish!: (rows: unknown[]) => void;
  const held = new Promise<unknown[]>(resolve => { finish = resolve; });
  fx.apps.mockResolvedValue([]);
  fx.skills.mockRejectedValueOnce(new Error("Fixture skills unavailable")).mockReturnValueOnce(held);
  const section = () => [...root.querySelectorAll("section")].find(el => el.querySelector("h3")?.textContent === "Team skills");
  const retry = () => [...(section()?.querySelectorAll("button") ?? [])].find(b => b.textContent?.trim() === "Retry team skills");
  try {
    await paint();
    await vi.waitFor(() => expect(retry()).toBeDefined());
    const action = retry()!;
    await act(() => { action.click(); action.click(); });
    expect(section()?.querySelector('[role="status"]')?.textContent, "Team skills must show that a deliberate retry is running")
      .toBe("Checking team skills…");
    expect(retry()).toBe(action);
    expect(action.disabled).toBe(true);
    expect(fx.skills.mock.calls).toEqual([["fixture-org"], ["fixture-org"]]);
    await act(() => finish(populated ? [{ name: "Meeting recap", version: 1, publishedAt: 1 }] : []));
    if (populated) await vi.waitFor(() => expect(section()?.textContent).toContain("Meeting recap"));
    else await vi.waitFor(() => expect(section()).toBeUndefined());
    expect(retry()).toBeUndefined();
    expect(fx.go).not.toHaveBeenCalled();
  } finally { finish([]); }
});

it("does not say the member has no assignments while refreshing an old empty result", async () => {
  let fail!: (reason: unknown) => void;
  const held = new Promise<never>((_, reject) => { fail = reject; });
  fx.apps.mockResolvedValue([]);
  fx.tasks.mockResolvedValueOnce([]).mockReturnValueOnce(held).mockResolvedValueOnce([]);
  const work = () => [...root.querySelectorAll("section")].find(el => el.querySelector("h3")?.textContent === "Your work");
  try {
    await paint();
    await vi.waitFor(() => expect(work()?.textContent).toContain("Nothing is assigned to you"));
    await act(() => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["tasks"] } })); });
    await vi.waitFor(() => expect(fx.tasks).toHaveBeenCalledTimes(2));
    expect(work()?.textContent, "A pending assignment check must not show confirmed zero").not.toContain("Nothing is assigned to you");
    expect(work()?.textContent).not.toContain("0 open");
    expect(work()?.querySelector('[role="status"][aria-label="Loading"]')).not.toBeNull();
    await act(() => fail(new Error("Fixture could not confirm assignments")));
    await vi.waitFor(() => expect(work()?.textContent).toContain("Fixture could not confirm assignments"));
    expect(work()?.textContent).not.toContain("Nothing is assigned to you");
    expect(work()?.textContent).not.toContain("0 open");
    const retry = [...(work()?.querySelectorAll("button") ?? [])].find(b => b.textContent?.trim() === "Try again");
    expect(retry).toBeDefined();
    await act(() => retry?.click());
    await vi.waitFor(() => expect(work()?.textContent).toContain("Nothing is assigned to you"));
    expect(work()?.textContent).not.toContain("0 open");
    expect(fx.tasks.mock.calls).toEqual(Array.from({ length: 3 }, () => ["fixture-org", { assignee: "me" }]));
    expect(fx.go).not.toHaveBeenCalled();
  } finally { fail(new Error("Finished fixture")); }
});
