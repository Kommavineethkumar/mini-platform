// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { beforeEach, expect, it, vi } from "vitest";
import { Catalog } from "./sections/Catalog";
import { setAccount } from "./portal";
const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };


const fixture = vi.hoisted(() => ({ publish: vi.fn(), upload: vi.fn(), refreshBadges: vi.fn(), isAdmin: false, listings: vi.fn(), actor: "user-a", publishedSettings: vi.fn(), saveTemplate: vi.fn(), go: vi.fn() }));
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
  templates: async () => [{ id: "t1", orgId: "fixture-org", scopeKind: "workspace", scopeId: "w1", updatedAt: 31,
    name: "Team defaults", items: [{ packageId: "example.draft", required: false, version: "1.0.0" }] }],
  catalog: async () => [{ packageId: "example.draft", name: "Draft app" }],
  putReviewedTemplate: fixture.saveTemplate,
}));

beforeEach(() => { fixture.publish.mockReset(); fixture.upload.mockReset(); fixture.isAdmin = false; fixture.actor = "user-a"; fixture.listings.mockReset(); fixture.publishedSettings.mockReset(); fixture.saveTemplate.mockReset(); fixture.go.mockReset(); fixture.refreshBadges.mockReset(); });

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

it("says status and place as one sentence with counts in its choices, without asking the portal again", async () => {
  fixture.isAdmin = true;
  const listing = {
    id: "listing-1", packageId: "fixture-app", version: "1.0.0", name: "Approved listing", scopeKind: "org",
    scopeId: "fixture-org", status: "approved", availability: "available", requestedByName: "Fixture Author", requestedAt: 1,
  };
  fixture.listings.mockResolvedValue([
    listing, { ...listing, id: "listing-2", name: "Pending listing", status: "pending" }, { ...listing, id: "listing-3", name: "Returned listing", status: "rejected", scopeKind: "user", scopeId: null, requestedByName: "Rosa" },
  ]);
  const root = document.body.appendChild(document.createElement("div"));
  const pick = (label: string) => must(root.querySelector<HTMLSelectElement>(`.portal-sentence select[aria-label="${label}"]`), label);
  const choose = (label: string, value: string) => act(() => { const el = pick(label); el.value = value; el.dispatchEvent(new Event("change", { bubbles: true })); });
  const choices = (label: string) => [...pick(label).options].map(o => o.textContent);
  const rows = () => [...root.querySelectorAll('table[aria-label="Catalog listings"] tbody tr')].map(r => r.textContent ?? "");
  try {
    await act(async () => render(<Catalog />, root));
    await vi.waitFor(() => expect(rows()).toHaveLength(3));
    const said = must(root.querySelector('.sr-only[role="status"]'), "line for what is found");
    expect(said.textContent).toBe("");
    // Statuses nothing has are not offered, and "Sent back" is what the status pill calls it.
    expect(choices("Status")).toEqual(["All (3)", "Pending (1)", "Approved (1)", "Sent back (1)"]);
    expect(choices("For")).toEqual(["Anyone", "Everyone in Fixture", "Private"]);
    expect(root.querySelector(".portal-sentence")?.textContent).toContain("With any status,");
    await choose("For", "user ");
    expect(rows()).toHaveLength(1);
    expect(choices("Status")).toEqual(["All (1)", "Sent back (1)"]);
    await act(() => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Clear")?.click());
    expect(rows()).toHaveLength(3);
    await choose("Status", "pending");
    expect(root.querySelector(".portal-sentence")?.textContent).toContain("Waiting for review,");
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toContain("Pending listing");
    expect(fixture.listings).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(said.textContent).toBe("1 listing found"));
    const search = must(root.querySelector<HTMLInputElement>('input[type="search"]'), "listing search");
    await act(() => { search.value = "rosa"; search.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(root.textContent).toContain("No listings match");
    await vi.waitFor(() => expect(said.textContent).toBe("No listings match"));
    await act(() => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Show all apps")?.click());
    expect(rows()).toHaveLength(3);
  } finally {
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
    const path = must(root.querySelector<HTMLInputElement>("input[placeholder='/path/to/app.minipkg']"), "package path input");
    await act(() => { path.value = "/fixture/reviewed.minipkg"; path.dispatchEvent(new Event("input", { bubbles: true })); });
    if (outcome === "lost reply") {
      const id = [...root.querySelectorAll("label")].find(label => label.textContent === "Who gets it")?.htmlFor;
      const audience = must(root.querySelector<HTMLSelectElement>(`select[id="${id}"]`), "audience select");
      await act(() => { audience.value = "org"; audience.dispatchEvent(new Event("change", { bubbles: true })); });
    }
    const publish = must(button("Publish"), "Publish button");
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
const labelledSelect = (root: HTMLElement, label: string) => {
  const id = [...root.querySelectorAll("label")].find(node => node.textContent === label)?.htmlFor;
  const field = id ? root.querySelector<HTMLSelectElement>(`select[id="${id}"]`) : null;
  if (!field) throw new Error(`Missing ${label} picker`);
  return field;
};
async function selectTemplate(root: HTMLElement, workspace: string) {
  const field = labelledSelect(root, "Template for");
  await act(() => { field.value = workspace; field.dispatchEvent(new Event("change", { bubbles: true })); });
}
/** Templates moved out of the view strip: it is in "More actions" and in the "Show" picker. */
async function openTemplates(root: HTMLElement) {
  const more = root.querySelector<HTMLButtonElement>('button[aria-label="More actions"]');
  if (!more) throw new Error("Missing More actions button");
  await act(() => more.click());
  expect(root.querySelector<HTMLSelectElement>('select[aria-label="Show"]')?.value).toBe("listings");
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(b => b.textContent?.trim() === "Templates");
  if (!item) throw new Error("Missing Templates in More actions");
  await act(() => item.click());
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
    await openTemplates(root);
    await vi.waitFor(() => expect(root.querySelector('option[value="w1"]')).not.toBeNull());
    expect(publishedPanel(root)).toBeNull();
    await selectTemplate(root, "w1");
    await vi.waitFor(() => expect(root.textContent).toContain("Draft app"));
    expect(fixture.publishedSettings).not.toHaveBeenCalled();
    await act(() => namedButton(root, "Required").click());
    const check = namedButton(root, "Check published onboarding settings");
    // The answer comes into a line that was there before it, so it is read out.
    const said = must(publishedPanel(root)?.querySelector('[role="status"]'), "line for the answer");
    await act(() => { check.click(); check.click(); });
    await vi.waitFor(() => expect(publishedPanel(root)?.textContent).toContain("Inherited Notes"));
    expect(said.textContent).toContain("Inherited Notes");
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
    await openTemplates(root);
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
