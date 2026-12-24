// @vitest-environment happy-dom
// LIB-23, App blocked by an admin or yanked (labs.libblocked). With the lab off the Library is unchanged. With it on, a blocked or
// yanked app's card says Blocked or Yanked, who did it and when, and a plain line in place of Install says what that means for a copy
// here; Update stays when it moves the copy off the blocked version. The detail sheet says the same and offers no Install, and the
// Installed tab carries the words. With none of the fields sent, nothing new shows. Nothing is called, stopped or removed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp } from "@mini/types";
import { CatalogGrid, LibraryPage } from "../library";
import { AppDetail } from "../library/AppDetail";
import type { BlockEntry } from "../library/blockLine";
import { api } from "../../api/client";
import { apps } from "../../state";
import { labLibBlocked } from "../../state/labs";

const AT = Date.UTC(2026, 11, 3, 12);
const DAY = new Date(AT).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
const entry = (name: string, o: Partial<BlockEntry> = {}): BlockEntry => ({
  packageId: `dev.test.${name.toLowerCase().replace(/\W+/g, "")}`, version: "1.0.0", name, publisher: "Gradient Co", description: `${name} does one thing`,
  category: "productivity", scopeKind: "org", scopeId: "org_1", availability: "available", installed: false, updateAvailable: false, source: "portal:prt_1", ...o,
} as BlockEntry);
const installed = (id: string, name: string, version = "1.0.0", source = "portal:prt_1"): InstalledApp => ({ id, source, enabled: true, scope: { kind: "user" },
  version, sha256: "a".repeat(64), installedAt: 1, dir: "/fixture", required: false,
  manifest: { schema: "mini.app/v1", id, version, entry: { ui: "index.html" }, name, publisher: { id: "fixture", name: "Gradient Co" },
    views: [{ id: "main", title: name, slots: ["pane"] }], actions: [], capabilities: [] } } as unknown as InstalledApp);

const OPERATOR = entry("Pie-O-Matic", { installed: true, installedVersion: "1.0.0", blocked: { version: "1.0.0", blockedAt: AT } });
const OPERATOR_UPDATE = entry("Charts", { installed: true, installedVersion: "1.0.0", version: "1.1.0", updateAvailable: true, blocked: { version: "1.0.0", blockedAt: AT } });
const LISTING = entry("Sketch", { listingBlock: { decidedBy: { id: "u9", name: "Priya Nair" }, decidedAt: AT, note: "security review SR-14" } });
const YANKED = entry("Gauges", { installed: true, installedVersion: "1.0.0", withdrawn: { version: "1.0.0", status: "yanked", by: "Mini", at: AT } });
const PLAIN = entry("Notes");

let root: HTMLElement;
let previous: typeof apps.value;
const calls: string[] = [];
beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
  root = document.createElement("div"); document.body.append(root);
  localStorage.clear(); calls.length = 0;
  previous = apps.peek();
  labLibBlocked.value = false;
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  apps.value = previous; labLibBlocked.value = false;
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

/** The value, or a failed test naming what was missing. */
function must<T>(v: T | null | undefined, what = "element"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const card = (name: string) => must([...root.querySelectorAll<HTMLElement>(".lib-card")].find((c) => c.querySelector(".lib-open")?.textContent === name), name);
const labels = (el: ParentNode) => [...el.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent?.trim());
const mountGrid = (entries: BlockEntry[], installedApps?: InstalledApp[]) => act(() => render(h(CatalogGrid, {
  entries, tree: undefined, apps: installedApps as never,
  onOpen: (e) => calls.push(`open ${e.name}`), onGet: (e) => calls.push(`get ${e.name}`), onUpdate: (e) => calls.push(`update ${e.name}`),
}), root));

describe("the Library card with the lab off", () => {
  it("is unchanged: the operator's block is a pill with no words, and other fields are not read", () => {
    mountGrid([OPERATOR, LISTING, YANKED, PLAIN]);
    expect(root.querySelector("[data-block-line]")).toBeNull();
    expect(card("Pie-O-Matic").textContent).toContain("Blocked");
    expect(labels(card("Pie-O-Matic"))).not.toContain("Install Pie-O-Matic");
    // An org's listing block is not read without the lab: the card still offers Install, as today.
    expect(labels(card("Sketch"))).toContain("Install Sketch");
    expect(card("Gauges").textContent).not.toContain("Yanked");
  });
});

describe("the Library card with the lab on", () => {
  beforeEach(() => { labLibBlocked.value = true; });

  it("says who blocked it and when, and a plain line stands in place of Install", () => {
    mountGrid([OPERATOR, LISTING, PLAIN]);
    const op = card("Pie-O-Matic");
    expect(op.querySelector("[data-block-line]")?.textContent).toBe(`Blocked by your portal’s operator on ${DAY}. Your copy (1.0.0) keeps working, but it can’t be installed again. The portal doesn’t say why: ask your admin.`);
    expect(op.querySelector(".mini-pill, .pill")?.textContent ?? op.textContent).toContain("Blocked");
    expect(labels(op).filter((l) => l?.startsWith("Install ") || l?.startsWith("Update"))).toEqual([]);

    const listing = card("Sketch");
    expect(listing.querySelector("[data-block-line]")?.textContent).toBe(`Blocked by Priya Nair on ${DAY}. security review SR-14 It can’t be installed from here.`);
    expect(listing.querySelector("[data-block-line] q")?.textContent).toBe("security review SR-14");
    expect(labels(listing)).not.toContain("Install Sketch");

    // An app nobody blocked keeps Install and has no line.
    expect(labels(card("Notes"))).toContain("Install Notes");
    expect(card("Notes").querySelector("[data-block-line]")).toBeNull();
  });

  it("keeps Update when a newer version moves the copy off the blocked one, and says so", () => {
    mountGrid([OPERATOR_UPDATE]);
    const c = card("Charts");
    expect(c.querySelector("[data-block-line]")?.textContent).toContain("Update to 1.1.0 to move off it.");
    const update = must([...c.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Update Charts"), "Update");
    act(() => update.click());
    expect(calls).toEqual(["update Charts"]);
  });

  it("says Yanked with who and when for a yanked version", () => {
    mountGrid([YANKED]);
    const c = card("Gauges");
    expect(c.textContent).toContain("Yanked");
    expect(c.querySelector("[data-block-line]")?.getAttribute("data-kind")).toBe("yanked");
    expect(c.querySelector("[data-block-line]")?.textContent).toBe(`Yanked by Mini on ${DAY}. Your copy (1.0.0) keeps working. No newer version is offered yet.`);
  });

  it("reads the line to a screen reader with the card's name", () => {
    mountGrid([LISTING]);
    const open = must(card("Sketch").querySelector(".lib-open"), "name button");
    const ids = (open.getAttribute("aria-describedby") ?? "").split(" ");
    expect(ids).toHaveLength(3);
    expect(document.getElementById(ids[2])?.hasAttribute("data-block-line")).toBe(true);
  });

  it("says nothing about a development copy", () => {
    mountGrid([OPERATOR], [installed(OPERATOR.packageId, "Pie-O-Matic", "1.0.0", "dev")]);
    expect(root.querySelector("[data-block-line]")).toBeNull();
    expect(card("Pie-O-Matic").textContent).toContain("Dev");
  });
});

describe("the detail sheet with the lab on", () => {
  beforeEach(() => { labLibBlocked.value = true; });
  const open = async (e: BlockEntry) => {
    const portal = vi.spyOn(api, "portal").mockResolvedValue([{ version: e.version }] as never);
    await act(async () => { render(h(AppDetail, { entry: e, tree: undefined, onClose: () => {}, onGet: () => calls.push("get"), onUpdate: () => {}, onSettings: () => {} }), root); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    return portal;
  };
  const buttons = () => [...document.body.querySelectorAll("button")].map((b) => b.textContent?.trim());

  it("says who blocked a listing and when, and offers no Install", async () => {
    await open(LISTING);
    const words = document.body.querySelector("[data-block-line]");
    expect(words?.getAttribute("role")).toBe("status");
    expect(words?.textContent).toContain(`Blocked by Priya Nair on ${DAY}.`);
    expect(buttons()).not.toContain("Install");
  });

  it("keeps Install for an app nobody blocked", async () => {
    await open(PLAIN);
    expect(document.body.querySelector("[data-block-line]")).toBeNull();
    expect(buttons()).toContain("Install");
  });

  it("does not say the operator's block twice once the versions list has said it", async () => {
    vi.spyOn(api, "portal").mockResolvedValue([{ version: "1.0.0", blockedAt: AT }] as never);
    await act(async () => { render(h(AppDetail, { entry: OPERATOR, tree: undefined, onClose: () => {}, onGet: () => {}, onUpdate: () => {}, onSettings: () => {} }), root); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(document.body.querySelector("[data-block-line]")).toBeNull();
    expect(document.body.textContent).toContain("Version 1.0.0 was blocked by the portal operator");
  });
});

describe("Library › Installed", () => {
  const show = async (on: boolean) => {
    labLibBlocked.value = on;
    vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: [YANKED], uncheckedUpdates: [] } as never);
    apps.value = [installed(YANKED.packageId, "Gauges")] as never;
    await act(async () => render(h(LibraryPage, { params: { tab: "installed" }, navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() }), root));
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  };

  it("says who yanked the copy and what it means, with the lab on", async () => {
    await show(true);
    expect(root.querySelector("[data-installed-note]")?.textContent).toBe(`Yanked by Mini on ${DAY}. Your copy (1.0.0) keeps working. No newer version is offered yet.`);
    expect(root.textContent).toContain("Yanked");
  });

  it("is unchanged with the lab off", async () => {
    await show(false);
    expect(root.querySelector("[data-installed-note]")).toBeNull();
    expect(root.textContent).not.toContain("Yanked");
  });
});
