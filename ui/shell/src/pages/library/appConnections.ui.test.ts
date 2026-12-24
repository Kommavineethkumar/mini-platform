// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Grant, Manifest } from "@mini/types";
import { AppSettings } from "./AppSettings";
import { resetLabsForTest } from "../../state/labs";

const BROWSER = "dev.mini.browser";
const NOTES = "dev.mini.notes";
const UNVERIFIED = "Declared by this installed version. Availability and permissions aren’t checked here.";
function installed(id: string, name: string, version: string, links: Pick<Manifest, "provides" | "consumes">): { id: string; version: string; enabled: boolean; required: boolean; source: string; scope: { kind: "user" }; sha256: string; installedAt: number; grants: Grant[]; settings: object; manifest: Manifest } {
  return {
    id, version, enabled: true, required: false, source: "local", sha256: "fixture", installedAt: 1,
    scope: { kind: "user" }, grants: [], settings: {},
    manifest: {
      schema: "mini.app/v1", id, name, version, publisher: { id: "dev.mini", name: "Mini" },
      entry: {}, actions: [], views: [], capabilities: [], ...links,
    },
  };
}
const browser = installed(BROWSER, "Browser", "1.9.2", { provides: [{ id: "kept.items", version: "1.0.0" }] });
const notes = installed(NOTES, "Notes", "1.5.0", { consumes: [{ id: "kept.items", range: "^1.0.0", optional: true }] });

let root: HTMLElement;
beforeEach(() => {
  resetLabsForTest();
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  vi.unstubAllGlobals();
  resetLabsForTest();
});
function mockInstalled(...rows: ReturnType<typeof installed>[]) {
  const reads: { method: string; path: string }[] = [];
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const path = new URL(input, "http://127.0.0.1").pathname;
    reads.push({ method: init?.method ?? "GET", path });
    const row = rows.find((app) => path === `/api/v1/apps/${app.id}`);
    return row ? Response.json(row) : new Response("", { status: 404 });
  });
  return reads;
}
async function openSettings(id: string, name: string) {
  await act(async () => {
    render(h(AppSettings, { appId: id, tree: undefined, onBack() {}, openApp() {}, toast() {}, onGone() {} }), root);
  });
  await vi.waitFor(() => expect(root.querySelector("h1")?.textContent).toBe(name));
}
const details = () => root.querySelector<HTMLDetailsElement>('details[data-more="actions"]');
const connections = () => details()?.querySelector('[data-testid="app-connections"]');
function showDetails() {
  const node = details();
  if (!node) throw new Error("Technical details are missing");
  expect(node.open).toBe(false);
  expect(node.querySelector("summary")?.textContent).toBe("Technical details");
  act(() => { node.open = true; node.dispatchEvent(new Event("toggle")); });
}

describe("installed app connections", () => {
  it("shows the installed Browser declaration, not a readiness check", async () => {
    const reads = mockInstalled({
      ...browser,
      grants: [{ id: "grant-fixture", appId: BROWSER, capability: "storage.kv", constraints: {}, scope: { kind: "user" }, decision: "allow", grantedBy: "install", createdAt: 1 }],
      manifest: { ...browser.manifest, capabilities: [{ id: "storage.kv" }], actions: [
        { id: "browser.kept.list.v1", title: "List kept items", handler: "worker", sideEffect: "none" },
      ] },
    });
    await openSettings(BROWSER, "Browser");
    const granted = root.querySelector('[data-app-section="granted"]');
    const grantBefore = granted?.textContent;
    const readsBefore = [...reads];
    // The plain name is in sight; the exact id is in the list under Technical details.
    expect(grantBefore).not.toContain("storage.kv");
    expect(grantBefore).toContain("Allowed");
    showDetails();
    expect(connections()?.textContent ?? "").toContain("Offers to other apps");
    expect(connections()?.querySelector("li")?.textContent).toBe("kept.items · Version 1.0.0");
    expect(connections()?.textContent).toContain(UNVERIFIED);
    expect(connections()?.textContent).not.toContain("Looks for in other apps");
    expect(details()?.textContent).toContain("Actions it exports");
    expect(details()?.textContent).toContain("List kept items");
    expect(details()?.textContent).toContain("browser.kept.list.v1");
    expect(details()?.textContent).toContain("storage.kv");
    expect(connections()?.textContent).not.toContain("browser.kept.list.v1");
    expect(granted?.textContent).toBe(grantBefore);
    expect(reads).toEqual(readsBefore);
    expect(reads.filter((r) => r.path === `/api/v1/apps/${BROWSER}`)).toHaveLength(1);
  });

  it("shows Notes' optional range without consulting a provider or its grants", async () => {
    const reads = mockInstalled(notes); // No Browser install and no grants in this fixture.
    await openSettings(NOTES, "Notes");
    const before = [...reads];
    showDetails();
    expect(connections()?.textContent).toContain("Looks for in other apps");
    expect(connections()?.querySelector("li")?.textContent).toBe("kept.items · Version range ^1.0.0 · Optional");
    expect(connections()?.textContent).toContain(UNVERIFIED);
    expect(connections()?.querySelector("button, a, input")).toBeNull();
    expect(root.querySelector('[data-app-section="granted"]')?.textContent).toContain("No permission decisions to show");
    expect(reads).toEqual(before);
    expect(reads.every(({ method, path }) => method === "GET" && !path.includes(BROWSER) && !path.startsWith("/api/v1/actions"))).toBe(true);
  });

  it("keeps automatic app access distinct from permission decisions when the table is empty", async () => {
    const reads = mockInstalled({ ...notes, manifest: { ...notes.manifest, capabilities: [{ id: "storage.kv" }, { id: "shell.sidebar" }] } });
    await openSettings(NOTES, "Notes");
    const granted = root.querySelector('[data-app-section="granted"]');
    expect(granted?.textContent).toContain("No permission decisions to show. Automatic access doesn’t appear in this table.");
    expect(granted?.textContent).not.toContain("It asks when it needs something.");
    expect(granted?.querySelectorAll("button")).toHaveLength(0);
    expect(reads.filter((r) => r.path === `/api/v1/apps/${NOTES}`)).toHaveLength(1);
    expect(reads.every(({ method, path }) => method === "GET" && !path.includes(BROWSER) && !path.startsWith("/api/v1/actions"))).toBe(true);
  });

  it("does not invent declarations when a manifest has none", async () => {
    mockInstalled(installed(NOTES, "Notes", notes.version, {}));
    await openSettings(NOTES, "Notes");
    showDetails();
    expect(connections()).toBeNull();
  });

  it("labels an omitted requirement as optional and only explicit false as required", async () => {
    const reads = mockInstalled(installed(NOTES, "Notes", notes.version, { consumes: [
      { id: "kept.items", range: "^1.0.0" },
      { id: "fixture.required", range: ">=2.0.0 <3.0.0", optional: false },
    ] }));
    await openSettings(NOTES, "Notes");
    const before = [...reads];
    showDetails();
    expect([...connections()?.querySelectorAll("li") ?? []].map((l) => l.textContent)).toEqual([
      "kept.items · Version range ^1.0.0 · Optional",
      "fixture.required · Version range >=2.0.0 <3.0.0 · Required",
    ]);
    expect(connections()?.textContent).toContain(UNVERIFIED);
    expect(reads).toEqual(before);
  });

  it("treats malformed declarations as unreadable, not an empty list or a partial readiness claim", async () => {
    const reads = mockInstalled({
      ...browser,
      manifest: { ...browser.manifest, consumes: [{ id: "fixture.private", range: 42 }] as unknown as Manifest["consumes"] },
    });
    await openSettings(BROWSER, "Browser");
    const before = [...reads];
    showDetails();
    expect(details()?.textContent).toContain("Connection declarations could not be read for this installed version.");
    expect(connections()).toBeNull();
    expect(details()?.textContent).not.toContain("fixture.private");
    expect(reads).toEqual(before);
  });

  it("does not describe declarations from a different package version", async () => {
    mockInstalled({ ...notes, manifest: { ...notes.manifest, version: "2.0.0" } });
    await openSettings(NOTES, "Notes");
    showDetails();
    expect(connections()).toBeNull();
  });
});
