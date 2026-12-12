// @vitest-environment happy-dom
// LIB-27 and LIB-24: the catalogue saved per source on this device, which sources are offline, the line for each, the saved
// entries an offline source adds (never installable), and the source names a card shows.
import { beforeEach, describe, expect, it } from "vitest";
import type { CatalogEntry, ContextsTree } from "@mini/types";
import { bySource, cardSources, contextKey, mergeSave, offlineSources, readSaved, SAVED_KEY, sourceLabel, sourceRows, sourcesByPackage, withSaved, writeSaved } from "./savedCatalog";

const e = (packageId: string, source: string, o: Partial<CatalogEntry> = {}): CatalogEntry => ({ packageId, version: "1.0.0", name: packageId, publisher: "P", description: "d",
  category: "c", scopeKind: source === "local" ? "public" : "org", availability: "available", installed: false, updateAvailable: false, source, ...o } as CatalogEntry);
const tree = { local: [], accounts: [{ id: "acc1", portalUrl: "https://halcyon.example/portal", user: { id: "u", email: "", name: "" }, orgs: [] }], active: { workspace: "w" } } as ContextsTree;
const AT = Date.UTC(2026, 11, 2, 9);
const DAY = new Date(AT).toLocaleDateString(undefined, { day: "numeric", month: "short" });

/** The value, or a failed test naming what was missing. */
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

beforeEach(() => localStorage.clear());

describe("saving", () => {
  it("keeps only the card's words, never manifests, capabilities or installed state", () => {
    const big = { ...e("notes", "local", { installed: true, capabilities: [{ id: "net" }] as never }), manifest: { huge: true } } as CatalogEntry;
    const saved = must(must(bySource([big]).local).entries[0]);
    expect(saved).not.toHaveProperty("manifest");
    expect(saved).not.toHaveProperty("capabilities");
    expect(saved).not.toHaveProperty("installed");
  });
  it("replaces the sources a read returned and keeps the ones it did not (their portal was unreachable)", () => {
    const first = mergeSave(undefined, [e("notes", "local"), e("focus", "portal:acc1")], AT);
    const offlineRead = mergeSave(first, [e("notes", "local", { version: "1.1.0" })], AT + 1000);
    expect(offlineRead["portal:acc1"]).toEqual({ at: AT, entries: [expect.objectContaining({ packageId: "focus" })] });
    expect(must(offlineRead.local).at).toBe(AT + 1000);
    expect(mergeSave(offlineRead, [], AT + 2000, ["portal:acc1"])).not.toHaveProperty("portal:acc1");
  });
  it("is kept per context on this device, and survives a broken or missing store", () => {
    const k = contextKey({ workspace: "w", account: "acc1" });
    writeSaved(k, mergeSave(undefined, [e("focus", "portal:acc1")], AT), AT);
    expect(readSaved(k)?.["portal:acc1"]?.entries).toHaveLength(1);
    expect(readSaved(contextKey({ workspace: "other" }))).toBeUndefined();
    localStorage.setItem(SAVED_KEY, "{broken");
    expect(readSaved(k)).toBeUndefined();
  });
});

describe("offline sources", () => {
  const portals = ["portal:acc1", "portal:acc2"];
  it("are every portal with no network, one portal the host could not check, and everything with no host", () => {
    expect([...offlineSources({ portals, online: true, hostDown: false, uncheckedAccounts: new Set() })]).toEqual([]);
    expect([...offlineSources({ portals, online: false, hostDown: false, uncheckedAccounts: new Set() })]).toEqual(portals);
    expect([...offlineSources({ portals, online: true, hostDown: false, uncheckedAccounts: new Set(["acc2"]) })]).toEqual(["portal:acc2"]);
    expect([...offlineSources({ portals, online: true, hostDown: true, uncheckedAccounts: new Set() })]).toEqual(["local", ...portals]);
  });
  it("say what still works, what was saved and when, or that nothing was", () => {
    const saved = mergeSave(undefined, [e("focus", "portal:acc1")], AT);
    const rows = sourceRows({ live: [e("notes", "local"), e("agent", "local")], saved, offline: new Set(["portal:acc1", "portal:acc2"]), portals: ["portal:acc1", "portal:acc2"], tree });
    expect(rows.map((r) => [r.label, r.state, r.line])).toEqual([
      ["Built in", "builtin", "2 built-in apps. They still list and install."],
      ["halcyon.example", "saved", `Offline. Showing what was saved on ${DAY}.`],
      ["Portal", "none", "Offline. Nothing from it was saved on this device yet."],
    ]);
    const down = sourceRows({ live: [], saved: mergeSave(undefined, [e("notes", "local")], AT), offline: new Set(["local"]), portals: [], tree });
    expect(must(down[0]).line).toBe(`Mini isn’t answering. Showing what was saved on ${DAY}.`);
  });
  it("add their saved apps that the live list lacks, marked saved and never up for update", () => {
    const saved = mergeSave(undefined, [e("focus", "portal:acc1"), e("notes", "portal:acc1")], AT);
    const out = withSaved([e("notes", "local")], saved, new Set(["portal:acc1"]), new Set(["focus"]));
    expect(out.map((x) => [x.packageId, x.source, x.savedAt, x.installed, x.updateAvailable])).toEqual([
      ["notes", "local", undefined, false, false], ["focus", "portal:acc1", AT, true, false],
    ]);
    expect(withSaved([e("notes", "local")], saved, new Set(), new Set())).toHaveLength(1);
  });
});

describe("the source on a card (LIB-24)", () => {
  it("names Mini's own catalogue and the portal by its address", () => {
    expect(sourceLabel("local", tree)).toBe("Built in");
    expect(sourceLabel("portal:acc1", tree)).toBe("halcyon.example");
    expect(sourceLabel("portal:gone", tree)).toBe("Portal");
  });
  it("keeps every source of a package, the card's own first", () => {
    const all = sourcesByPackage([e("notes", "local"), e("notes", "portal:acc1"), e("focus", "portal:acc1")]);
    expect(cardSources(e("notes", "portal:acc1"), all)).toEqual(["portal:acc1", "local"]);
    expect(cardSources(e("focus", "portal:acc1"), all)).toEqual(["portal:acc1"]);
  });
});
