// @vitest-environment happy-dom
// "What it can touch" on a listing: with the lab on, the Library's App detail draws the same map as the install review,
// lit for what the listed version asks for and with nothing to press; an update on offer says what it changes. Off, the
// plain list stays as it was.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { AppDetail } from "../library/AppDetail";
import { api, type ShellApp } from "../../api/client";
import { labTouch, resetLabsForTest } from "../../state/labs";
import { apps } from "../../state";
import type { RichEntry } from "../library/logic";
import { hereWords } from "../common/hereWords";

const entry = (o: Partial<RichEntry> = {}): RichEntry => ({
  packageId: "dev.test.term", version: "1.3.0", name: "Terminal Buddy", publisher: "Lantern Tools", description: "A terminal helper", category: "developer",
  scopeKind: "public", availability: "available", installed: false, updateAvailable: false, source: "portal:prt_1",
  capabilities: [{ id: "storage.kv" }, { id: "host.pty", reason: "Run your build" }, { id: "net.fetch" }], ...o,
} as RichEntry);

let root: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
  vi.spyOn(api, "portal").mockImplementation((async () => [{ version: "1.3.0", createdAt: 1 }]) as typeof api.portal);
  root = document.createElement("div"); document.body.appendChild(root);
  resetLabsForTest();
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); resetLabsForTest(); apps.value = []; });

const calls: string[] = [];
async function open(e: RichEntry) {
  calls.length = 0;
  const note = (n: string) => () => { calls.push(n); };
  await act(async () => { render(h(AppDetail, { entry: e, tree: undefined, onClose: note("close"), onGet: note("get"), onUpdate: note("update"), onSettings: note("settings") }), root); });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}
const must = <T>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`${what} is not there`); return v; };
const q = <T extends Element = HTMLElement>(s: string) => document.body.querySelector<T>(s);
const tile = (id: string) => q(`.cmap-tile[data-cap="${id}"]`);

describe("a listing's map", () => {
  it("draws the map for an entry as the host sends it: what it asks for inside its manifest", async () => {
    labTouch.value = true;
    await open({ ...entry(), capabilities: undefined, manifest: { capabilities: [{ id: "storage.kv" }, { id: "host.pty", reason: "Run your build" }] } } as unknown as RichEntry);
    expect(must(q("[data-testid=capability-map]"), "the capability map").getAttribute("data-mode")).toBe("review");
    expect(tile("host.pty")?.getAttribute("data-state")).toBe("lit");
    expect(tile("net.fetch")).toBeNull(); // out of reach: named under the map, lit by "Show everything it can't reach"
  });

  it("comes right after what the app does: its widgets, as tall as the sheet, stand below what it can reach", async () => {
    labTouch.value = true;
    await open({ ...entry(), widgets: [{ id: "recent", title: "Recent" }] } as unknown as RichEntry);
    const at = (el: Element | null) => must(el, "a part of the sheet");
    const follows = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(at(q(".lib-lead")), at(q("[data-testid=listing-touch]")))).toBe(true);
    expect(follows(at(q("[data-testid=listing-touch]")), at(q("[data-testid=app-widgets]")))).toBe(true);
  });

  it("shows the plain list with the lab off", async () => {
    await open(entry());
    expect(q("[data-testid=listing-touch]")).toBeNull();
    expect(q("[data-testid=capability-map]")).toBeNull();
    expect(document.body.textContent).toContain("What it can do");
  });

  it("lights what the listing asks for, amber where sensitive, in the compact form, and nothing on it can be pressed", async () => {
    labTouch.value = true;
    await open(entry());
    const map = must(q("[data-testid=capability-map]"), "the capability map");
    expect(map.getAttribute("data-mode")).toBe("review");
    expect(map.getAttribute("data-form")).toBe("compact");
    expect(tile("host.pty")?.getAttribute("data-state")).toBe("lit");
    expect(tile("host.pty")?.hasAttribute("data-amber")).toBe(true);
    expect(tile("vault")).toBeNull(); // out of reach: named under the map, lit by "Show everything it can't reach"
    expect(map.querySelectorAll("button.cmap-tile")).toHaveLength(0);
    expect(q('[data-says="host.pty"]')?.textContent).toContain(hereWords("Terminal Buddy could open terminal sessions on this computer."));
    expect(q("[data-says-off]")).toBeNull();
    expect(q("[data-testid=listing-touch-note]")?.textContent).toBe("Nothing is allowed until you install it. The install review lets you switch off anything not marked Automatic.");
    // A press on a tile changes nothing and calls nothing.
    act(() => { must(tile("host.pty"), "the host.pty tile").click(); });
    expect(tile("host.pty")?.getAttribute("data-state")).toBe("lit");
    expect(calls).toEqual([]);
    expect(document.body.textContent).not.toContain("What it can do");
  });

  it("for an update on offer, marks what it adds and no longer asks for, and says it once above the map", async () => {
    labTouch.value = true;
    apps.value = [{ id: "dev.test.term", version: "1.2.0", manifest: { capabilities: [{ id: "storage.kv" }, { id: "host.pty" }, { id: "host.git" }] } } as unknown as ShellApp];
    await open(entry({ installed: true, installedVersion: "1.2.0", updateAvailable: true, whatsNew: "Talks to the build server.",
      permissionsAdded: [{ id: "net.fetch", label: "Use the network", change: "new" }] }));
    expect(q("[data-testid=listing-diff]")?.textContent).toBe("1.3.0 adds Network. 1.2.0 already asked for its own storage and Terminal. It no longer asks for Git.");
    expect(tile("net.fetch")?.hasAttribute("data-new")).toBe(true);
    expect(tile("host.git")?.hasAttribute("data-dropped")).toBe(true);
    expect(tile("host.git")?.getAttribute("data-state")).toBe("dim");
    expect(document.body.textContent).toContain("What 1.3.0 can touch");
    // "What is new" keeps the notes and leaves the access to the map.
    const news = q("[data-testid=whats-new]")?.textContent ?? "";
    expect(news).toContain("Talks to the build server.");
    expect(news).not.toContain("Asks for more");
    expect(q("[data-testid=listing-touch-note]")?.textContent).toContain("Settings shows what it can reach on this computer now, with Revoke.");
  });

  it("keeps the old message when the catalogue does not say what it asks for", async () => {
    labTouch.value = true;
    await open(entry({ capabilities: undefined }));
    expect(q("[data-testid=listing-touch]")).toBeNull();
    expect(document.body.textContent).toContain("Its permissions are listed before it installs.");
  });
});
