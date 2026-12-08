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

async function open(e: RichEntry) {
  vi.spyOn(api, "portal").mockImplementation((async () => [{ version: "1.2.0", createdAt: 1 }, { version: "1.1.0", createdAt: 0 }]) as typeof api.portal);
  await act(async () => { render(h(AppDetail, { entry: e, tree: undefined, onClose: () => {}, onGet: () => {}, onUpdate: () => {}, onSettings: () => {} }), root); });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}
const notes = () => [...document.body.querySelectorAll("[data-testid=version-notes]")];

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
