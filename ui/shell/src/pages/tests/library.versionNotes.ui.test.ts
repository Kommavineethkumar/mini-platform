// @vitest-environment happy-dom
// Release notes in the Library detail's versions list: only the catalogue's current version has any (the portal keeps no
// notes per version), so only that row shows them, and never twice when the "What is new" block for an update already does.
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

const show = (e: RichEntry) => act(async () => {
  render(h(AppDetail, { entry: e, tree: undefined, onClose: () => {}, onGet: () => {}, onUpdate: () => {}, onSettings: () => {} }), root);
});

async function open(e: RichEntry) {
  vi.spyOn(api, "portal").mockImplementation((async () => [{ version: "1.2.0", createdAt: 1 }, { version: "1.1.0", createdAt: 0 }]) as typeof api.portal);
  await show(e);
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}
const notes = () => [...document.body.querySelectorAll("[data-testid=version-notes]")];

it("distinguishes a failed Portal history read from the listed version", async () => {
  let refuse!: (error: Error) => void;
  let confirm!: (data: { versions: { version: string }[] }) => void;
  const previous = new Promise<never>((_, reject) => { refuse = reject; });
  const current = new Promise<{ versions: { version: string }[] }>((resolve) => { confirm = resolve; });
  const portal = vi.spyOn(api, "portal").mockReturnValueOnce(previous).mockReturnValueOnce(current);
  const unavailable = "Version history couldn’t be loaded. Showing the listed version only.";
  const releaseRow = () => [...(notes()[0]?.previousElementSibling?.children ?? [])].map((node) => node.textContent);

  await show(entry({ whatsNew: "First listing notes." }));
  expect(document.body.textContent).toContain("Loading...");
  expect(document.body.textContent).not.toContain(unavailable);
  await act(async () => { refuse(new Error("Synthetic temporary read failure")); });
  await vi.waitFor(() => expect(document.body.textContent).toContain(unavailable));
  expect(document.body.textContent).not.toContain("Synthetic temporary read failure");
  expect(releaseRow()).toEqual(["1.2.0", "listed"]);
  expect(notes()[0]?.textContent).toBe("First listing notes.");

  await show(entry({ source: "portal:prt_2", version: "2.0.0", whatsNew: "Second listing notes." }));
  expect(document.body.textContent).toContain("Loading...");
  expect(document.body.textContent).not.toContain(unavailable);
  expect(notes()).toHaveLength(0);
  await act(async () => { confirm({ versions: [{ version: "2.0.0" }, { version: "1.9.0" }] }); });
  await vi.waitFor(() => expect(releaseRow()).toEqual(["2.0.0", "latest"]));
  expect(document.body.textContent).toContain("1.9.0");
  expect(document.body.textContent).not.toContain(unavailable);
  expect(notes()[0]?.textContent).toBe("Second listing notes.");
  expect(portal.mock.calls).toEqual([
    ["prt_1", "GET", "/packages/dev.acme.notes/versions"],
    ["prt_2", "GET", "/packages/dev.acme.notes/versions"],
  ]);
});

it("does not need Portal history to show the bundled version and its notes", async () => {
  const portal = vi.spyOn(api, "portal");
  await show(entry({ source: "local", whatsNew: "Bundled notes." }));
  await vi.waitFor(() => expect(notes()[0]?.textContent).toBe("Bundled notes."));
  expect(document.body.textContent).not.toContain("Version history couldn’t be loaded");
  expect(portal).not.toHaveBeenCalled();
});

describe("release notes in the versions list", () => {
  it("shows the current version's notes under that row only", async () => {
    await open(entry({ whatsNew: "Faster cards." }));
    expect(notes()).toHaveLength(1);
    expect(notes()[0].textContent).toBe("Faster cards.");
    expect(notes()[0].previousElementSibling?.textContent).toContain("1.2.0");
  });

  it("shows nothing when there are no notes", async () => {
    await open(entry({ whatsNew: null }));
    expect(notes()).toHaveLength(0);
  });

  it("does not repeat the notes the update block already shows", async () => {
    await open(entry({ whatsNew: "Faster cards.", installed: true, installedVersion: "1.1.0", updateAvailable: true }));
    expect(document.body.querySelector("[data-testid=whats-new]")?.textContent).toContain("Faster cards.");
    expect(notes()).toHaveLength(0);
  });

  it("names new permissions by their label, not the capability id", async () => {
    await open(entry({ whatsNew: "Sync.", installed: true, installedVersion: "1.1.0", updateAvailable: true,
      permissionsAdded: [{ id: "net", label: "Use the network", change: "new" }, { id: "fs", label: "Read your files", change: "wider" }] }));
    const text = document.body.querySelector("[data-testid=whats-new]")?.textContent ?? "";
    expect(text).toContain("Asks for more: Use the network, Read your files (wider).");
    expect(text).not.toContain("net,");
  });
});
