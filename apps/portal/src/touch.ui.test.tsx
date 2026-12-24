// @vitest-environment happy-dom
// What it can touch on a listing (portal.html#touch: "the same map shows on ... Portal approvals"; LABS-BUILT.md "What it
// can touch"): with the shell's word that the lab is on, the permissions card a reviewer reads draws the package's access as
// the install review's map, with plain words and, when an earlier version was approved for the same scope, what is new,
// wider and no longer asked. With the lab off, today's chips. Nothing on the map can be pressed.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const orgListings = vi.fn();
vi.mock("./portal", async (orig) => ({ ...(await orig<typeof import("./portal")>()), orgListings: (...a: unknown[]) => orgListings(...a) }));

import { CapabilitiesCard } from "./sections/ListingFacts";
import { ListingTouch } from "./sections/ListingTouch";
import { TOUCH_COMMAND, compareLine, listingAreas, listingCaps, plainLines, previousApproved, setTouch, summaryLine, touchOn, watchTouch, widens } from "./touch";
import type { Listing } from "./types";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); orgListings.mockReset(); });
afterEach(() => { render(null, root); root.remove(); setTouch(false); });

const show = (node: preact.ComponentChild) => act(() => { render(node, root); });
const text = () => root.textContent ?? "";
const tile = (id: string) => root.querySelector(`.pt-touch-tile[data-cap="${id}"]`) as HTMLElement | null;
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

const listing = (over: Partial<Listing> = {}): Listing => ({
  id: "l2", packageId: "dev.acme.buddy", version: "1.3.0", scopeKind: "workspace", scopeId: "ws_1", orgId: "acct_1/org_1",
  availability: "available", status: "pending", requestedBy: "u1", requestedAt: 2000, name: "Terminal Buddy",
  capabilities: [
    { id: "host.pty", reason: "Run your build" },
    { id: "net.fetch", hosts: ["api.acme.example", "cdn.acme.example"] },
    { id: "storage.kv" },
  ],
  ...over,
});

describe("the model", () => {
  it("lights what the package asks, amber when sensitive, and puts unknown ids under Other", () => {
    const areas = listingAreas(listingCaps([...(listing().capabilities ?? []), { id: "future.cap" }, "notify", { nope: 1 }]));
    const all = areas.flatMap((a) => a.tiles);
    const by = (id: string) => all.find((t) => t.id === id);
    expect(by("host.pty")).toMatchObject({ state: "lit", amber: true });
    expect(by("net.fetch")).toMatchObject({ state: "lit", amber: false });
    expect(by("storage.kv")).toMatchObject({ state: "lit", amber: false, automatic: true });
    expect(by("notify")).toMatchObject({ state: "lit" });
    expect(by("vault")).toMatchObject({ state: "dim", amber: false });
    expect(areas[areas.length - 1].name).toBe("Other");
    expect(areas[areas.length - 1].tiles.map((t) => t.id)).toEqual(["future.cap"]);
  });

  it("says it in plain words", () => {
    const areas = listingAreas(listingCaps(listing().capabilities));
    expect(summaryLine(areas)).toBe("It could reach its own storage, Terminal and Network. Nothing else. Sensitive: Terminal.");
    const lines = plainLines("Terminal Buddy", areas);
    expect(lines.map((l) => l.text)).toEqual([
      "Terminal Buddy could keep its own data on the person's computer.",
      "Terminal Buddy could open terminal sessions on the person's computer.",
      "Terminal Buddy could send and receive data with api.acme.example, cdn.acme.example.",
    ]);
    expect(lines[1].notes).toEqual(["Sensitive", "Why: Run your build"]);
    expect(lines[0].notes).toEqual(["Mini allows this without asking"]);
    expect(summaryLine(listingAreas([]))).toBe("It asks for nothing beyond the basics.");
  });

  it("tells reaching further from the same or narrower", () => {
    expect(widens({ id: "host.fs", mode: "r" }, { id: "host.fs", mode: "rw" })).toBe(true);
    expect(widens({ id: "net.fetch", hosts: ["a.example"] }, { id: "net.fetch", hosts: ["a.example", "b.example"] })).toBe(true);
    expect(widens({ id: "net.fetch", hosts: ["a.example"] }, { id: "net.fetch", hosts: ["*"] })).toBe(true);
    expect(widens({ id: "net.fetch", hosts: ["a.example"] }, { id: "net.fetch" })).toBe(true);
    expect(widens({ id: "net.fetch" }, { id: "net.fetch", hosts: ["a.example"] })).toBe(false);
    expect(widens({ id: "net.fetch", hosts: ["a.example", "b.example"] }, { id: "net.fetch", hosts: ["a.example"] })).toBe(false);
    expect(widens({ id: "system.read", fields: ["cpu"] }, { id: "system.read", fields: ["cpu", "procs"] })).toBe(true);
  });

  it("compares with the version approved before", () => {
    const prev = listingCaps([{ id: "host.pty" }, { id: "net.fetch", hosts: ["api.acme.example"] }, { id: "host.git" }]);
    const areas = listingAreas(listingCaps(listing().capabilities), prev);
    const all = areas.flatMap((a) => a.tiles);
    expect(all.find((t) => t.id === "storage.kv")).toMatchObject({ isNew: true });
    expect(all.find((t) => t.id === "net.fetch")).toMatchObject({ wider: true, isNew: false });
    expect(all.find((t) => t.id === "host.pty")).toMatchObject({ isNew: false, wider: false });
    expect(all.find((t) => t.id === "host.git")).toMatchObject({ state: "dim", dropped: true });
    expect(compareLine(areas, "1.3.0", "1.2.0")).toBe("Compared with 1.2.0, approved here: 1.3.0 adds its own storage. Network reaches further than before. It no longer asks for Git.");
    expect(compareLine(listingAreas(prev, prev), "1.3.0", "1.2.0")).toBe("Compared with 1.2.0, approved here: It asks for the same access.");
  });

  it("picks the newest approved listing of the same app for the same scope", () => {
    const l = listing();
    const rows = [
      listing({ id: "a", version: "1.1.0", status: "approved", decidedAt: 10, capabilities: [{ id: "host.fs" }] }),
      listing({ id: "b", version: "1.2.0", status: "approved", decidedAt: 20, capabilities: [{ id: "host.git" }] }),
      listing({ id: "c", version: "1.2.5", status: "rejected", decidedAt: 30 }),
      listing({ id: "d", version: "1.2.9", status: "approved", decidedAt: 40, scopeId: "ws_other" }),
      listing({ id: "e", version: "1.2.9", status: "approved", decidedAt: 50, packageId: "dev.other" }),
      listing({ id: "f", version: "1.3.0", status: "approved", decidedAt: 60 }),
    ];
    expect(previousApproved(l, rows)).toEqual({ version: "1.2.0", capabilities: [{ id: "host.git" }] });
    expect(previousApproved(l, [])).toBeUndefined();
  });
});

describe("the shell's word", () => {
  it("turns the lab on and off, and ignores other commands", () => {
    let fn: (cmd: { name: string; args?: unknown }) => void = () => {};
    watchTouch({ on: (_ev, f) => { fn = f; return () => {}; } });
    fn({ name: "labs.premended", args: { on: true } });
    expect(touchOn()).toBe(false);
    fn({ name: TOUCH_COMMAND, args: { on: true } });
    expect(touchOn()).toBe(true);
    fn({ name: TOUCH_COMMAND, args: { on: "yes" } });
    expect(touchOn()).toBe(false);
  });
});

describe("the permissions card", () => {
  it("keeps today's chips with the lab off, and draws the map with it on", async () => {
    orgListings.mockResolvedValue([]);
    await show(h(CapabilitiesCard, { listing: listing() }));
    expect(root.querySelector('[data-testid="listing-touch"]')).toBeNull();
    expect(text()).toContain("Permissions it asks for");
    expect(orgListings).not.toHaveBeenCalled();

    await act(() => { setTouch(true); });
    await flush();
    expect(root.querySelector('[data-testid="listing-touch"]')).not.toBeNull();
    expect(text()).toContain("What it can touch");
    expect(tile("host.pty")?.dataset.state).toBe("lit");
    expect(tile("host.pty")?.hasAttribute("data-amber")).toBe(true);
    expect(tile("vault")?.dataset.state).toBe("dim");
    expect(text()).toContain("In plain words");
    expect(text()).toContain("Terminal Buddy could open terminal sessions on the person's computer.");
    // The manifest's ids stay one disclosure away.
    expect(root.querySelector("details.pt-touch-ids summary")?.textContent).toBe("Technical details of what it asks for");

    await act(() => { setTouch(false); });
    expect(root.querySelector('[data-testid="listing-touch"]')).toBeNull();
  });

  it("adds nothing that can be pressed", async () => {
    await act(() => { setTouch(true); });
    await show(h(ListingTouch, { listing: listing(), previous: null }));
    const map = root.querySelector('[data-testid="listing-touch"]') as Element;
    expect(map.querySelectorAll("button, a[href], input, [tabindex]").length).toBe(0);
    // The only focusable thing is the disclosure of the raw ids.
    expect(map.querySelectorAll("summary").length).toBe(1);
    // Each tile says itself to a screen reader.
    expect(tile("host.pty")?.querySelector(".sr-only")?.textContent).toBe("Open terminal sessions on the person's computer. Sensitive.");
    expect(tile("vault")?.querySelector(".sr-only")?.textContent).toBe("Out of reach.");
  });

  it("marks what is new since the version approved for the same scope, read once from the portal", async () => {
    orgListings.mockResolvedValue([
      listing({ id: "l1", version: "1.2.0", status: "approved", decidedAt: 1000, capabilities: [{ id: "host.pty" }, { id: "host.git" }, { id: "net.fetch", hosts: ["api.acme.example"] }] }),
    ]);
    await act(() => { setTouch(true); });
    await show(h(CapabilitiesCard, { listing: listing() }));
    await flush();
    expect(orgListings).toHaveBeenCalledTimes(1);
    expect(orgListings).toHaveBeenCalledWith("org_1", "approved");
    expect(text()).toContain("Compared with 1.2.0, approved here: 1.3.0 adds its own storage. Network reaches further than before. It no longer asks for Git.");
    expect(tile("storage.kv")?.textContent).toContain("New");
    expect(tile("net.fetch")?.textContent).toContain("Wider");
    expect(tile("host.git")?.textContent).toContain("No longer asks");
    expect(tile("host.git")?.dataset.state).toBe("dim");
  });

  it("does not look for an earlier version on a decided listing, and stays quiet when the portal refuses", async () => {
    await act(() => { setTouch(true); });
    await show(h(CapabilitiesCard, { listing: listing({ status: "approved" }) }));
    await flush();
    expect(orgListings).not.toHaveBeenCalled();

    orgListings.mockRejectedValue(new Error("forbidden"));
    await show(h(CapabilitiesCard, { listing: listing({ id: "l9" }) }));
    await flush();
    expect(orgListings).toHaveBeenCalledTimes(1);
    expect(text()).toContain("What it can touch");
    expect(text()).not.toContain("Compared with");
  });
});

it("gives every area its own label when two permission maps are shown", async () => {
  await show(h("div", null,
    h(ListingTouch, { listing: listing(), previous: null }),
    h(ListingTouch, { listing: listing({ id: "l3", name: "Another app" }), previous: null }),
  ));
  const maps = root.querySelectorAll(".pt-touch");
  expect(maps).toHaveLength(2);
  const ids = new Set<string>();
  for (const map of maps) {
    for (const area of map.querySelectorAll(".pt-touch-areas section")) {
      const id = area.getAttribute("aria-labelledby");
      if (!id) throw new Error("Permission area is missing its label reference");
      expect(document.getElementById(id)).toBe(area.querySelector(".pt-touch-area-h"));
      expect(ids.has(id)).toBe(false);
      ids.add(id);
    }
  }
  expect(ids.size).toBeGreaterThan(2);
});
