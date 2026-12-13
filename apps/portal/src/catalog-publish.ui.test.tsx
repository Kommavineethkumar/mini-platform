// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { beforeEach, expect, it, vi } from "vitest";
import { Catalog } from "./sections/Catalog";

const fixture = vi.hoisted(() => ({ publish: vi.fn(), upload: vi.fn(), refreshBadges: vi.fn(), isAdmin: false, listings: vi.fn() }));
vi.mock("./session", () => ({ useSession: () => ({
  account: "fixture", org: { id: "fixture-org", name: "Fixture", workspaces: [
    { id: "w1", slug: "design", name: "Team", projects: [{ id: "p1", slug: "release", name: "Release" }] },
    { id: "w2", slug: "delivery", name: "Team", projects: [{ id: "p2", slug: "release", name: "Release" }, { id: "p3", name: "Unique" }] },
  ] }, nav: { params: {} },
  role: "owner", isAdmin: fixture.isAdmin, refreshBadges: fixture.refreshBadges,
}) }));
vi.mock("./host", async original => ({
  ...await original<typeof import("./host")>(),
  mini: { context: { workspace: "fixture-workspace" } },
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
}));

beforeEach(() => { fixture.publish.mockReset(); fixture.upload.mockReset(); fixture.isAdmin = false; fixture.listings.mockReset(); });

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
