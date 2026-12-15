// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { beforeEach, expect, it, vi } from "vitest";
import { Catalog } from "./sections/Catalog";
import { setAccount } from "./portal";

const fixture = vi.hoisted(() => ({ publish: vi.fn(), upload: vi.fn(), refreshBadges: vi.fn(), isAdmin: false, listings: vi.fn(), actor: "user-a", publishedSettings: vi.fn(), saveTemplate: vi.fn(), deleteTemplate: vi.fn(), templates: vi.fn(), catalog: vi.fn(), go: vi.fn() }));
vi.mock("./session", () => ({ useSession: () => ({
  account: "fixture", me: { user: { id: fixture.actor } }, org: { id: "fixture-org", name: "Fixture", workspaces: [
    { id: "w1", slug: "design", name: "Team", projects: [{ id: "p1", slug: "release", name: "Release" }] },
    { id: "w2", slug: "delivery", name: "Team", projects: [{ id: "p2", slug: "release", name: "Release" }, { id: "p3", name: "Unique" }] },
  ] }, nav: { params: {} },
  role: "owner", isAdmin: fixture.isAdmin, refreshBadges: fixture.refreshBadges, go: fixture.go,
}) }));
vi.mock("./host", async original => ({
  ...await original<typeof import("./host")>(),
  mini: { context: { workspace: "fixture-workspace" }, request: fixture.publishedSettings, kv: { get: async () => undefined, compareExchange: async () => false } },
  publishPackage: fixture.publish, uploadPackage: fixture.upload,
}));

vi.mock("./portal", async original => ({
  ...await original<typeof import("./portal")>(),
  workspaces: async () => [
    { id: "w1", slug: "design", name: "Team" },
    { id: "w2", slug: "delivery", name: "Team" },
    { id: "w3", slug: "support", name: "Support" },
  ],
  pendingListings: async () => [],
  orgListings: fixture.listings,
  catalogBundle: async () => ({ origins: {} }),
  templates: fixture.templates,
  catalog: fixture.catalog,
  putReviewedTemplate: fixture.saveTemplate, deleteReviewedTemplate: fixture.deleteTemplate,
}));

const savedTemplate = (target = "w1", updatedAt = 31, items = [{ packageId: "example.draft", required: false, version: "1.0.0" }]) =>
  ({ id: target === "w1" ? "t1" : "t2", orgId: "fixture-org", scopeKind: "workspace", scopeId: target, updatedAt,
    name: "Team defaults", items });
beforeEach(() => {
  fixture.templates.mockReset().mockResolvedValue([savedTemplate()]);
  fixture.catalog.mockReset().mockResolvedValue([{ packageId: "example.draft", name: "Draft app" }]);
  fixture.deleteTemplate.mockReset();
  fixture.publish.mockReset(); fixture.upload.mockReset(); fixture.isAdmin = false; fixture.actor = "user-a"; fixture.listings.mockReset(); fixture.publishedSettings.mockReset(); fixture.saveTemplate.mockReset(); fixture.go.mockReset(); fixture.refreshBadges.mockReset(); });

it("cancels the old Catalog publish action and only submits a fresh review once", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  const button = (label: string) => {
    const node = [...document.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    if (!node) throw new Error(`Missing ${label} button`);
    return node;
  };
  const prepare = async () => {
    await act(() => button("Publish…").click());
    await act(() => button("Use a file path").click());
    const path = document.querySelector<HTMLInputElement>("input[placeholder='/path/to/app.minipkg']");
    if (!path) throw new Error("Missing package path");
    await act(() => {
      path.value = "/fixture/mock.minipkg";
      path.dispatchEvent(new Event("input", { bubbles: true }));
    });
    return path;
  };
  try {
    await act(async () => render(<Catalog />, root));
    await prepare();
    const cancel = button("Cancel"), stalePublish = button("Publish");
    await act(async () => { cancel.click(); stalePublish.click(); });
    expect(fixture.publish).not.toHaveBeenCalled();
    expect(fixture.upload).not.toHaveBeenCalled();
    const path = await prepare();
    const fresh = button("Publish");
    await act(async () => {
      path.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      fresh.click();
    });
    expect(fixture.publish).toHaveBeenCalledExactlyOnceWith({
      path: "/fixture/mock.minipkg", account: "fixture", scope: { kind: "user", id: undefined }, availability: undefined,
    });
    expect(fixture.upload).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("does not publish to the old audience or pick a project implicitly", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  const button = (label: string) => {
    const node = [...document.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    if (!node) throw new Error(`Missing ${label} button`);
    return node;
  };
  const field = (label: string) => {
    const id = [...document.querySelectorAll("label")].find(node => node.textContent === label)?.htmlFor;
    const select = id ? document.getElementById(id) : null;
    if (!(select instanceof HTMLSelectElement)) throw new Error(`Missing ${label} field`);
    return select;
  };
  const change = (select: HTMLSelectElement, value: string) => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  };
  try {
    await act(async () => render(<Catalog />, root));
    await act(() => button("Publish…").click());
    await act(() => button("Use a file path").click());
    const path = document.querySelector<HTMLInputElement>("input[placeholder='/path/to/app.minipkg']");
    if (!path) throw new Error("Missing package path");
    await act(() => {
      path.value = "/fixture/mock.minipkg";
      path.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { change(field("Who gets it"), "project"); button("Publish").click(); });
    expect(fixture.publish).not.toHaveBeenCalled();
    expect(field("Project").value).toBe("");
    await act(async () => button("Publish").click());
    expect(fixture.publish).not.toHaveBeenCalled();
    expect([...field("Project").options].map(option => option.textContent)).toEqual([
      "Choose…", "Team › Release · design/release", "Team › Release · delivery/release", "Team › Unique",
    ]);
    await act(() => change(field("Who gets it"), "workspace"));
    await vi.waitFor(() => expect([...field("Workspace").options].map(option => option.textContent)).toEqual([
      "Choose…", "Team · design", "Team · delivery", "Support",
    ]));
    await act(() => change(field("Who gets it"), "project"));
    await act(() => change(field("Project"), "p2"));
    await act(async () => button("Publish").click());
    expect(fixture.publish).toHaveBeenCalledExactlyOnceWith({
      path: "/fixture/mock.minipkg", account: "fixture", scope: { kind: "project", id: "p2" }, availability: undefined,
    });
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("validates and publishes the current Catalog package path before repaint", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  const button = (label: string) => {
    const node = [...document.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    if (!node) throw new Error(`Missing ${label} button`);
    return node;
  };
  try {
    await act(async () => render(<Catalog />, root));
    await act(() => button("Publish…").click());
    await act(() => button("Use a file path").click());
    const path = document.querySelector<HTMLInputElement>("input[placeholder='/path/to/app.minipkg']");
    if (!path) throw new Error("Missing package path");
    const type = (value: string) => {
      path.value = value;
      path.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const enter = () => path.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await act(() => type("/fixture/old.minipkg"));
    await act(async () => { type(""); enter(); });
    expect(fixture.publish).not.toHaveBeenCalled();
    await act(() => type("/fixture/previous.minipkg"));
    await act(async () => { type("/fixture/current.minipkg"); enter(); button("Publish").click(); });
    expect(fixture.publish).toHaveBeenCalledExactlyOnceWith({
      path: "/fixture/current.minipkg", account: "fixture", scope: { kind: "user", id: undefined }, availability: undefined,
    });
    expect(fixture.upload).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("does not carry Catalog rows from one status filter into another", async () => {
  fixture.isAdmin = true;
  const listing = {
    id: "listing-1", packageId: "fixture-app", version: "1.0.0", name: "Old listing under All", scopeKind: "org",
    scopeId: "fixture-org", status: "approved", availability: "available", requestedByName: "Fixture Author", requestedAt: 1,
  };
  let release!: (rows: unknown[]) => void;
  const held = new Promise<unknown[]>(resolve => { release = resolve; });
  fixture.listings.mockImplementation((_org: string, status: string) => status === "pending" ? held : Promise.resolve([listing]));
  const root = document.body.appendChild(document.createElement("div"));
  const filter = (name: string) => [...root.querySelectorAll<HTMLButtonElement>('button[role="tab"]')].find(b => b.textContent?.trim() === name);
  try {
    await act(async () => render(<Catalog />, root));
    await vi.waitFor(() => expect(root.textContent).toContain("Old listing under All"));
    expect(filter("Pending")).toBeDefined();
    await act(() => filter("Pending")?.click());
    expect(filter("Pending")?.getAttribute("aria-selected")).toBe("true");
    expect(root.textContent).not.toContain("Old listing under All");
    expect(root.textContent).not.toContain("No pending listings");
    release([{ ...listing, id: "listing-2", name: "Pending listing", status: "pending" }]);
    await vi.waitFor(() => expect(root.textContent).toContain("Pending listing"));
    expect(root.textContent).not.toContain("Old listing under All");
  } finally {
    release([]);
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["missing status", "lost reply"])("does not claim a Catalog publish succeeded or allow resending after %s", async outcome => {
  const root = document.body.appendChild(document.createElement("div"));
  if (outcome === "lost reply") fixture.publish.mockRejectedValueOnce({ status: 503, message: "Synthetic upload reply missing" });
  else fixture.publish.mockResolvedValueOnce({});
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  try {
    await act(() => render(<Catalog />, root));
    await act(() => button("Publish…")?.click());
    await act(() => button("Use a file path")?.click());
    const path = root.querySelector<HTMLInputElement>("input[placeholder='/path/to/app.minipkg']")!;
    await act(() => { path.value = "/fixture/reviewed.minipkg"; path.dispatchEvent(new Event("input", { bubbles: true })); });
    if (outcome === "lost reply") {
      const id = [...root.querySelectorAll("label")].find(label => label.textContent === "Who gets it")?.htmlFor;
      const audience = root.querySelector<HTMLSelectElement>(`select[id="${id}"]`)!;
      await act(() => { audience.value = "org"; audience.dispatchEvent(new Event("change", { bubbles: true })); });
    }
    const publish = button("Publish")!;
    await act(async () => publish.click());
    await vi.waitFor(() => expect(root.textContent).toContain("Portal did not confirm this publication"));
    expect(root.querySelector('[role="dialog"]')).not.toBeNull();
    expect(path.value).toBe("/fixture/reviewed.minipkg");
    expect(button("Publish")?.disabled).toBe(true);
    await act(() => {
      publish.click();
      path.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(fixture.publish).toHaveBeenCalledTimes(1);
    expect(fixture.upload).not.toHaveBeenCalled();
    expect(fixture.refreshBadges).not.toHaveBeenCalled();
    expect(root.textContent).not.toContain("Published for you only");
    if (outcome === "lost reply") {
      await act(() => button("Open Requests")?.click());
      expect(fixture.go).toHaveBeenCalledExactlyOnceWith("requests");
    } else {
      expect(root.textContent).toContain("Look for this version in Mini Library");
      expect(button("Open Requests")).toBeUndefined();
      await act(() => button("Close")?.click());
      expect(fixture.go).not.toHaveBeenCalled();
    }
    expect(root.querySelector('[role="dialog"]')).toBeNull();
    expect(fixture.publish).toHaveBeenCalledTimes(1);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("closes the confirmed publish while the Catalog still refreshes its read-only counts", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  let finish!: () => void;
  fixture.refreshBadges.mockReset().mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
  fixture.publish.mockResolvedValue({ listing: { status: "approved" } });
  const button = (label: string) => {
    const node = [...document.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    if (!node) throw new Error(`Missing ${label} button`);
    return node;
  };
  try {
    await act(() => render(<Catalog />, root));
    await act(() => button("Publish…").click());
    await act(() => button("Use a file path").click());
    const path = document.querySelector<HTMLInputElement>("input[placeholder='/path/to/app.minipkg']");
    if (!path) throw new Error("Missing package path");
    await act(() => {
      path.value = "/fixture/mock.minipkg";
      path.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(() => button("Publish").click());
    await vi.waitFor(() => expect(fixture.refreshBadges).toHaveBeenCalledTimes(1));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(fixture.publish).toHaveBeenCalledTimes(1);
    await act(async () => finish());
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(fixture.publish).toHaveBeenCalledTimes(1);
  } finally {
    finish?.();
    await act(() => render(null, root));
    root.remove();
    fixture.refreshBadges.mockReset();
  }
});

const publishedPanel = (root: HTMLElement) => root.querySelector<HTMLElement>('section[aria-label="Published onboarding settings"]');
const namedButton = (root: HTMLElement, label: string) => {
  const el = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  if (!el) throw new Error(`Missing ${label} button`);
  return el;
};
async function selectTemplate(root: HTMLElement, workspace: string) {
  const field = root.querySelector("select");
  if (!field) throw new Error("Missing template picker");
  await act(() => { field.value = workspace; field.dispatchEvent(new Event("change", { bubbles: true })); });
}
const envelope = (workspaceId: string, items: unknown[]) => ({ orgId: "fixture-org", workspaceId, items });
const app = (name: string | null, packageId: string, source: string, templateId: string | null, required = true) =>
  ({ name, packageId, source, templateId, required });

it("checks exact published onboarding sources in Catalog without changing the workspace draft", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const draw = () => act(() => render(<Catalog />, root));
  fixture.isAdmin = true;
  setAccount("fixture");
  fixture.publishedSettings.mockResolvedValue(envelope("w1", [
    app("Inherited Notes", "example.notes", "org", "org-template"),
    app("Workspace Canvas", "example.canvas", "workspace", "ws-template"),
    app("Listing Reader", "example.reader", "listing", null),
    app(null, "example.internal-name", "org", "org-template"),
  ]));
  try {
    await draw();
    await act(() => namedButton(root, "Templates").click());
    await vi.waitFor(() => expect(root.querySelector('option[value="w1"]')).not.toBeNull());
    expect(publishedPanel(root)).toBeNull();
    await selectTemplate(root, "w1");
    await vi.waitFor(() => expect(root.textContent).toContain("Draft app"));
    expect(fixture.publishedSettings).not.toHaveBeenCalled();
    await act(() => namedButton(root, "Required").click());
    const check = namedButton(root, "Check published onboarding settings");
    await act(() => { check.click(); check.click(); });
    await vi.waitFor(() => expect(publishedPanel(root)?.textContent).toContain("Inherited Notes"));
    const rows = [...(publishedPanel(root)?.querySelectorAll("li") ?? [])].map(li => li.textContent);
    expect(rows).toEqual([
      "Inherited Notes · Organisation template", "Workspace Canvas · Workspace override",
      "Listing Reader · Required listing only", "App name unavailable · Organisation template",
    ]);
    expect(publishedPanel(root)?.textContent).not.toContain("example.internal-name");
    expect(publishedPanel(root)?.textContent).not.toContain("Required by the organisation template");
    expect(root.querySelector('[aria-label="App settings for new members"]')?.textContent).toContain("Draft app");
    expect(root.querySelector('[aria-label="App settings for new members"]')?.textContent).toContain("Required");
    expect(fixture.publishedSettings.mock.calls).toEqual([
      ["GET", "/api/v1/portal/fixture/orgs/fixture-org/templates/effective?workspace=w1", undefined, { cache: "no-store" }],
    ]);
    expect(fixture.saveTemplate).not.toHaveBeenCalled();
    expect(fixture.publish).not.toHaveBeenCalled();
    expect(fixture.upload).not.toHaveBeenCalled();
  } finally { await act(() => render(null, root)); root.remove(); setAccount(""); }
});

it("retires a pending published check on target and actor changes and separates confirmed empty from uncertainty", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const draw = () => act(() => render(<Catalog />, root));
  fixture.isAdmin = true;
  setAccount("fixture");
  let releaseFirst!: (reply: unknown) => void;
  let releaseActor!: (reply: unknown) => void;
  const first = new Promise(resolve => { releaseFirst = resolve; });
  const actor = new Promise(resolve => { releaseActor = resolve; });
  fixture.publishedSettings.mockReturnValueOnce(first)
    .mockResolvedValueOnce(envelope("w2", []))
    .mockResolvedValueOnce({ items: [] })
    .mockResolvedValueOnce(envelope("w1", []))
    .mockResolvedValueOnce(envelope("w2", [app("Duplicate A", "same", "org", "org-template"), app("Duplicate B", "same", "workspace", "ws-template")]))
    .mockReturnValueOnce(actor);
  const check = () => act(() => namedButton(root, "Check published onboarding settings").click());
  const forText = (value: string) => vi.waitFor(() => expect(publishedPanel(root)?.textContent).toContain(value));
  try {
    await draw();
    await act(() => namedButton(root, "Templates").click());
    await vi.waitFor(() => expect(root.querySelector('option[value="w1"]')).not.toBeNull());
    await selectTemplate(root, "w1");
    await check();
    await forText("Checking published onboarding settings");
    await selectTemplate(root, "w2");
    await check();
    await forText("No published onboarding apps were returned for this workspace.");
    await act(async () => { releaseFirst(envelope("w1", [app("Retired workspace app", "old", "org", "t")])); await first; });
    expect(publishedPanel(root)?.textContent).not.toContain("Retired workspace app");
    for (let i = 0; i < 3; i++) {
      await check();
      await forText("Published onboarding settings could not be confirmed.");
      expect(publishedPanel(root)?.textContent).not.toContain("No published onboarding apps were returned");
    }
    await check();
    await forText("Checking published onboarding settings");
    fixture.actor = "user-b";
    await draw();
    await act(async () => { releaseActor(envelope("w2", [app("Retired actor app", "old", "org", "t")])); await actor; });
    expect(publishedPanel(root)?.textContent).not.toContain("Checking published onboarding settings");
    expect(publishedPanel(root)?.textContent).not.toContain("Retired actor app");
    expect(fixture.publishedSettings.mock.calls.map(call => call[1])).toEqual(["w1", "w2", "w2", "w2", "w2", "w2"]
      .map(target => `/api/v1/portal/fixture/orgs/fixture-org/templates/effective?workspace=${target}`));
    expect(fixture.publishedSettings.mock.calls.every(call => call[0] === "GET" && call[3]?.cache === "no-store")).toBe(true);
    expect(fixture.saveTemplate).not.toHaveBeenCalled();
    expect(fixture.publish).not.toHaveBeenCalled();
    expect(fixture.upload).not.toHaveBeenCalled();
  } finally {
    releaseFirst(null); releaseActor(null);
    await act(() => render(null, root)); root.remove(); setAccount("");
  }
});

const removalPanel = (root: HTMLElement) => root.querySelector<HTMLElement>('section[aria-label="Workspace template removal preview"]');
const comparison = (workspaceId: string, templateId: string, updatedAt: number, changes: unknown[]) =>
  ({ v: 1, orgId: "fixture-org", workspaceId, templateId, updatedAt, checkedAt: Date.now(), changes });
const setting = (source: string, required: boolean, pin: string | null) => ({ state: "set", source, required, pin });
const change = (packageId: string, before: unknown, after: unknown) => ({ packageId, before, after });
const removalRoute = (workspace: string, id: string, revision: number) =>
  `/api/v1/portal/fixture/orgs/fixture-org/workspaces/${workspace}/templates/${id}/removal-preview?expectedUpdatedAt=${revision}`;

it("#3423 compares exact saved settings with no catalog or write action when checked", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  fixture.isAdmin = true;
  setAccount("fixture");
  fixture.templates.mockResolvedValue([savedTemplate("w1", 31, [
    { packageId: "example.draft", version: "2.0.0", required: true },
    { packageId: "example.listing", version: "1.0.0", required: true },
    { packageId: "example.tie", version: "3.0.0", required: false },
  ])]);
  fixture.publishedSettings.mockResolvedValueOnce(comparison("w1", "t1", 31, [
    change("example.draft", setting("selected", true, "2.0.0"), setting("org", false, "1.0.0")),
    change("example.listing", setting("selected", true, null), { state: "none" }),
    change("example.tie", { state: "ambiguous" }, setting("workspace", true, null)),
  ])).mockResolvedValueOnce(comparison("w1", "t1", 31, []));
  const check = () => namedButton(root, "Check what would change");
  try {
    await act(() => render(<Catalog />, root));
    await act(() => namedButton(root, "Templates").click());
    await vi.waitFor(() => expect(root.querySelector('option[value="w1"]')).not.toBeNull());
    expect(removalPanel(root)).toBeNull();
    await selectTemplate(root, "w1");
    await vi.waitFor(() => expect(root.textContent).toContain("Draft app"));
    expect(fixture.publishedSettings).not.toHaveBeenCalled();
    const catalogReads = fixture.catalog.mock.calls.length;
    await act(() => { const button = check(); button.click(); button.click(); });
    await vi.waitFor(() => expect(removalPanel(root)?.textContent).toContain("As checked"));
    const rows = [...removalPanel(root)!.querySelectorAll("tbody tr")].map(row => row.textContent);
    expect(rows).toEqual([
      expect.stringMatching(/example.draft.*This template · Required · Pinned to 2.0.0.*Organisation template · Suggested · Pinned to 1.0.0/),
      expect.stringMatching(/example.listing.*No remaining template setting/),
      expect.stringMatching(/example.tie.*Ambiguous template precedence.*Another workspace template · Required · Not pinned/),
    ]);
    expect(removalPanel(root)?.textContent).toContain("Separate catalog listing requirements are not checked.");
    expect(fixture.publishedSettings.mock.calls).toEqual([["GET", removalRoute("w1", "t1", 31), undefined, { cache: "no-store" }]]);
    await act(() => check().click());
    await vi.waitFor(() => expect(removalPanel(root)?.textContent).toContain("No change to saved template settings."));
    expect(removalPanel(root)?.textContent).not.toContain("example.draft");
    expect(fixture.catalog).toHaveBeenCalledTimes(catalogReads);
    expect(fixture.publishedSettings).toHaveBeenCalledTimes(2);
    expect(fixture.saveTemplate).not.toHaveBeenCalled();
    expect(fixture.deleteTemplate).not.toHaveBeenCalled();
  } finally { await act(() => render(null, root)); root.remove(); setAccount(""); }
});

it("#3423 retires old workspace and authority results and never converts a failed check into empty", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const draw = () => act(() => render(<Catalog />, root));
  fixture.isAdmin = true;
  setAccount("fixture");
  fixture.templates.mockResolvedValue([savedTemplate(), savedTemplate("w2", 32)]);
  let releaseFirst!: (reply: unknown) => void, releaseRole!: (reply: unknown) => void;
  const first = new Promise(resolve => { releaseFirst = resolve; });
  const role = new Promise(resolve => { releaseRole = resolve; });
  const valid = comparison("w2", "t2", 32, []);
  const malformed = comparison("w2", "t2", 32, [change("unrelated.app", setting("selected", true, null), { state: "none" })]);
  fixture.publishedSettings.mockReturnValueOnce(first)
    .mockResolvedValueOnce(valid)
    .mockRejectedValueOnce({ status: 404, code: "not_found", message: "No such endpoint." })
    .mockResolvedValueOnce(comparison("w2", "t2", 30, []))
    .mockResolvedValueOnce(malformed)
    .mockReturnValueOnce(role);
  const check = () => act(() => namedButton(root, "Check what would change").click());
  const forText = (value: string) => vi.waitFor(() => expect(removalPanel(root)?.textContent).toContain(value));
  const changed = [change("example.draft", setting("selected", true, null), { state: "none" })];
  try {
    await draw();
    await act(() => namedButton(root, "Templates").click());
    await vi.waitFor(() => expect(root.querySelector('option[value="w1"]')).not.toBeNull());
    await selectTemplate(root, "w1");
    await check();
    await forText("Checking saved template settings");
    await selectTemplate(root, "w2");
    await check();
    await forText("No change to saved template settings.");
    await act(async () => { releaseFirst(comparison("w1", "t1", 31, changed)); await first; });
    expect(removalPanel(root)?.textContent).not.toContain("example.draft");
    for (let i = 0; i < 3; i++) {
      await check();
      await forText("Portal could not confirm what would change.");
      expect(removalPanel(root)?.textContent).not.toContain("No change to saved template settings.");
    }
    await check();
    await forText("Checking saved template settings");
    fixture.isAdmin = false;
    await draw();
    await act(async () => { releaseRole(comparison("w2", "t2", 32, changed)); await role; });
    expect(removalPanel(root)).toBeNull();
    expect(root.textContent).not.toContain("No remaining template setting");
    expect(fixture.publishedSettings.mock.calls).toEqual([
      ["GET", removalRoute("w1", "t1", 31), undefined, { cache: "no-store" }],
      ...Array.from({ length: 5 }, () => ["GET", removalRoute("w2", "t2", 32), undefined, { cache: "no-store" }]),
    ]);
    expect(fixture.deleteTemplate).not.toHaveBeenCalled();
    expect(fixture.saveTemplate).not.toHaveBeenCalled();
  } finally { releaseFirst(null); releaseRole(null); await act(() => render(null, root)); root.remove(); setAccount(""); }
});
