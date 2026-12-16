// @vitest-environment happy-dom
// A portal app whose listed version the portal operator blocked, as a member meets it in the Library's detail sheet:
// a notice says so, and there is no Install button. An installed copy is told it keeps working.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { AppDetail } from "../library/AppDetail";
import { api } from "../../api/client";
import type { RichEntry } from "../library/logic";

const entry = (o: Partial<RichEntry> = {}): RichEntry => ({
  packageId: "dev.acme.notes", version: "1.2.0", name: "Notes", publisher: "Acme", description: "Notes for the team", category: "productivity",
  scopeKind: "org", availability: "available", installed: false, updateAvailable: false, source: "portal:prt_1", ...o,
} as RichEntry);

let root: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

async function open(e: RichEntry, versions: unknown) {
  const calls: string[] = [];
  vi.spyOn(api, "portal").mockImplementation((async (portal: string, method: string, path: string) => { calls.push(`${portal} ${method} ${path}`); return versions; }) as typeof api.portal);
  await act(async () => {
    render(h(AppDetail, { entry: e, tree: undefined, onClose: () => {}, onGet: () => {}, onUpdate: () => {}, onSettings: () => {} }), root);
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  return calls;
}
const buttons = () => [...document.body.querySelectorAll("button")].map((b) => b.textContent?.trim());

describe("a blocked version in the Library detail", () => {
  it("shows the notice and hides Install when the listed version is blocked", async () => {
    const calls = await open(entry(), [{ version: "1.2.0", createdAt: 1, blockedAt: Date.UTC(2026, 11, 1) }, { version: "1.1.0", createdAt: 0 }]);
    expect(calls).toEqual(["prt_1 GET /packages/dev.acme.notes/versions"]);
    const notice = document.body.querySelector("[role=status]");
    expect(notice?.textContent).toContain("Version 1.2.0 was blocked by the portal operator");
    expect(notice?.textContent).toContain("It can’t be installed.");
    expect(buttons()).not.toContain("Install");
  });

  it("keeps Install when only an older version is blocked", async () => {
    await open(entry(), { versions: [{ version: "1.2.0", createdAt: 1 }, { version: "1.1.0", createdAt: 0, blockedAt: 5 }] });
    expect(document.body.querySelector("[role=status]")).toBeNull();
    expect(buttons()).toContain("Install");
  });

  it("tells someone with the app installed that their copy keeps working", async () => {
    // An installed entry names its own version; a saved listing's version is not the installed one.
    await open(entry({ installed: true, installedVersion: "1.2.0" }), [{ version: "1.2.0", blockedAt: 5 }]);
    expect(document.body.querySelector("[role=status]")?.textContent).toContain("Your copy keeps working");
  });

  it("names the installed version, and its block, after the catalog falls back to an older listed version", async () => {
    // Seen on screen: 0.2.0 installed, operator blocks 0.2.0, the portal now lists 0.1.0 as the entry's version.
    await open(entry({ installed: true, version: "0.1.0", installedVersion: "0.2.0" }), [{ version: "0.2.0", blockedAt: 5 }, { version: "0.1.0" }]);
    expect(document.body.textContent).toContain("Version 0.2.0");
    expect(document.body.textContent).not.toContain("Version 0.1.0");
    expect(document.body.querySelector("[role=status]")?.textContent).toContain("Version 0.2.0 was blocked by the portal operator");
    expect(document.body.querySelector("[role=status]")?.textContent).toContain("Your copy keeps working");
  });

  it("shows no notice when the versions cannot be loaded", async () => {
    vi.spyOn(api, "portal").mockRejectedValue(new Error("offline"));
    await act(async () => { render(h(AppDetail, { entry: entry(), tree: undefined, onClose: () => {}, onGet: () => {}, onUpdate: () => {}, onSettings: () => {} }), root); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(document.body.querySelector("[role=status]")).toBeNull();
    expect(buttons()).toContain("Install");
  });
});

it("refreshes version history when the open listing is refreshed to a new version", async () => {
  const portal = vi.spyOn(api, "portal")
    .mockResolvedValueOnce([{ version: "1.2.0" }])
    .mockResolvedValueOnce([{ version: "1.3.0", blockedAt: 5 }, { version: "1.2.0" }]);
  const show = (version: string) => act(() => render(h(AppDetail, { entry: entry({ version }), tree: undefined,
    onClose: () => {}, onGet: () => {}, onUpdate: () => {}, onSettings: () => {} }), root));
  await show("1.2.0");
  await vi.waitFor(() => expect(portal).toHaveBeenCalledTimes(1));
  expect(buttons()).toContain("Install");
  await show("1.3.0");
  await vi.waitFor(() => expect(portal).toHaveBeenCalledTimes(2));
  await vi.waitFor(() => expect(document.body.querySelector("[role=status]")?.textContent).toContain("Version 1.3.0 was blocked"));
  expect(buttons()).not.toContain("Install");
  expect(portal.mock.calls).toEqual([
    ["prt_1", "GET", "/packages/dev.acme.notes/versions"],
    ["prt_1", "GET", "/packages/dev.acme.notes/versions"],
  ]);
});
