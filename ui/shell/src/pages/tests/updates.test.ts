// AK5, AK6, AK23: kind chips, works-with, "Inside this app", the update offers and the icon's rules (pure logic).
import { describe, expect, it } from "vitest";
import { normalizeReview } from "../../api/client";
import { filterCatalog, insideApp, kindCounts, kindLabel, KIND_CHIPS, matchesQuery, reviewLines, worksWith, type RichEntry } from "../library/logic";
import { errorChip, historyText, iconState, offerFromEntry, parseOffers, policyText, showsUpdate, UPDATE_TIP, updateLabel } from "../../state/updatesModel";

const e = (o: Partial<RichEntry> & { packageId: string }): RichEntry => ({
  version: "1.0.0", name: o.packageId, publisher: "Mini", description: "", category: "productivity", scopeKind: "public", availability: "available",
  installed: false, updateAvailable: false, source: "local", ...o,
} as RichEntry);

const cat = [
  e({ packageId: "dev.mini.editor", name: "Editor", kind: "app", installed: true }),
  e({ packageId: "dev.mini.lang.rust", name: "Rust", kind: "plugin", extends: [{ app: "dev.mini.editor", point: "language", range: "^1" }] }),
  e({ packageId: "dev.mini.sysmon", name: "System Monitor", kind: "service", keywords: ["diagnostics"] }),
  e({ packageId: "dev.mini.engine.chromium", name: "Chromium", kind: "pack" }),
  e({ packageId: "dev.mini.old", name: "Old host" }),
];

describe("kind chips (AK5)", () => {
  it("offers All, Apps, Add-ons, Services, Packs, Themes (LIB-16), Extensions", () => {
    expect(KIND_CHIPS.map((c) => c.label)).toEqual(["All", "Apps", "Add-ons", "Services", "Packs", "Themes", "Extensions"]);
  });
  it("filters by kind, and reads a missing kind as app", () => {
    const ids = (kind: any) => filterCatalog(cat, { tab: "apps", scope: "all", query: "", kind }).map((x) => x.packageId);
    expect(ids("all")).toHaveLength(5);
    expect(ids("plugin")).toEqual(["dev.mini.lang.rust"]);
    expect(ids("app")).toEqual(["dev.mini.editor", "dev.mini.old"]);
    expect(ids("extension")).toEqual([]);
    expect(kindCounts(cat)).toMatchObject({ all: 5, app: 2, plugin: 1, service: 1, pack: 1, extension: 0 });
    expect(kindLabel(cat[1])).toBe("Add-on");
  });
  it("searches the listing's keywords and summary too", () => {
    expect(matchesQuery(cat[2], "diagnostics")).toBe(true);
    expect(matchesQuery({ name: "X", summary: "Writes things down" }, "writes")).toBe(true);
  });
});

describe("works with and inside this app (AK5)", () => {
  it("lists the add-ons of an app and what an add-on needs, from the catalogue alone", () => {
    const host = worksWith(cat[0], cat);
    expect(host.addOns.map((a) => a.name)).toEqual(["Rust"]);
    const addon = worksWith(cat[1], cat);
    expect(addon.needs).toEqual([{ id: "dev.mini.editor", name: "Editor", point: "language", installed: true }]);
    expect(worksWith(cat[2], cat)).toEqual({ addOns: [], needs: [] });
  });
  it("describes what is inside from the manifest", () => {
    const lines = insideApp({ views: [{ id: "a", title: "Board", slots: ["pane"] }, { id: "b", title: "Stats", slots: ["pane"] }] as never, actions: [{ id: "x" }] as never, entry: { worker: "w.js" } });
    expect(lines).toEqual(["2 screens: Board, Stats", "1 thing it can do when you or an agent ask", "A part that works in the background"]);
    const twice = [{ id: "a", title: "Board", slots: ["pane"] }, { id: "b", title: "Board", slots: ["panel"] }];
    expect(insideApp({ views: twice as never, actions: [] })).toEqual(["1 screen: Board"]);
  });
});

describe("update offers and the icon (AK6, AK23)", () => {
  const payload = { updates: [
    { appId: "a", name: "Alpha", installedVersion: "1.0.0", version: "1.1.0", permissionsAdded: [{ id: "net.fetch", change: "new" as const }], policy: { value: "click" as const, source: "default" as const, locked: false }, whatsNew: "Faster." },
    { appId: "b", name: "Beta", installedVersion: "2.0.0", version: "2.0.1", permissionsAdded: [], policy: { value: "off" as const, source: "org" as const, locked: true } },
    { appId: "c", name: "Gamma", installedVersion: "1.0.0", version: "1.0.1", permissionsAdded: [], policy: { value: "click" as const, source: "default" as const, locked: false }, error: { message: "It could not start." } },
  ] };
  const offers = parseOffers(payload);
  it("has the tip the design asks for, with a hyphen", () => {
    expect(UPDATE_TIP).toBe("Update available - click to update");
    expect(updateLabel(offers.a)).toBe("Update available - click to update: Alpha");
  });
  it("hides the icon when the policy is off, shows it otherwise", () => {
    expect(showsUpdate(offers.a)).toBe(true);
    expect(showsUpdate(offers.b)).toBe(false);
    expect(showsUpdate(undefined)).toBe(false);
    expect(offers.b.locked).toBe(true);
  });
  it("is ready, busy or error", () => {
    expect(iconState(offers.a, false)).toBe("ready");
    expect(iconState(offers.a, true)).toBe("busy");
    expect(iconState(offers.a, false, "Offline")).toBe("error");
    expect(iconState(offers.c, false)).toBe("error");
    expect(errorChip(offers.c, undefined, offers.c.error)).toBe("Update to 1.0.1 failed. It could not start.");
  });
  it("builds an offer from a catalogue entry for the Library card", () => {
    expect(offerFromEntry(e({ packageId: "p", installed: false, updateAvailable: true }))).toBeUndefined();
    const o = offerFromEntry(e({ packageId: "p", name: "P", version: "2.0.0", installed: true, updateAvailable: true, installedVersion: "1.0.0", updatePolicy: { value: "off", locked: true } }))!;
    expect([o.from, o.to, showsUpdate(o)]).toEqual(["1.0.0", "2.0.0", false]);
  });
  it("explains the policy and the history in words", () => {
    expect(policyText({ value: "auto-safe", source: "person", locked: false })).toMatch(/12 hours.*no new permission/);
    expect(policyText({ value: "off", source: "org", locked: true })).toMatch(/^Your organisation sets this\./);
    expect(historyText({ from: "1.0.0", to: "1.0.1", via: "auto", result: "updated" })).toBe("1.0.0 to 1.0.1 (automatic)");
  });
  it("describes a Host rollback from the attempted version to the restored version", () => {
    expect(historyText({ from: "1.0.2", to: "1.0.0", result: "rolled-back", error: "the Portal rolled back the rollout" }))
      .toBe("Rolled back from 1.0.2 to 1.0.0.");
  });
  it("says it was the person when they asked for the rollback", () => {
    expect(historyText({ from: "1.0.2", to: "1.0.0", result: "rolled-back", by: "person" })).toBe("You rolled back from 1.0.2 to 1.0.0.");
    expect(historyText({ from: "1.0.2", to: "1.0.0", result: "rolled-back", by: "mini", error: "it did not start" })).toBe("Rolled back from 1.0.2 to 1.0.0.");
  });

  it.each([{}, { from: "1.0.2" }, { to: "1.0.0" }, { from: " ", to: "1.0.0" }])("describes an incomplete Host rollback without guessing versions: %j", versions => {
    expect(historyText({ ...versions, result: "rolled-back" })).toBe("Rollback recorded.");
  });

});

describe("the review of an update (AK6)", () => {
  const raw = { id: "r1", appId: "a", name: "Alpha", version: "1.1.0", publisher: "Acme", capabilities: [{ id: "storage.kv", autoGranted: true }, { id: "net.fetch", autoGranted: false }, { id: "host.process", autoGranted: false }], scope: { kind: "user" },
    update: { from: "1.0.0", to: "1.1.0", via: "review", added: [{ id: "host.process", change: "new" }, { id: 5 }] } };
  it("keeps what the host says is added and marks only those lines", () => {
    const r = normalizeReview(raw);
    expect(r.update).toEqual({ from: "1.0.0", to: "1.1.0", via: "review", added: [{ id: "host.process", label: undefined, reason: undefined, change: "new" }] });
    expect(reviewLines(r).map((l) => [l.id, l.isNew])).toEqual([["storage.kv", false], ["net.fetch", false], ["host.process", true]]);
  });
  it("is an ordinary install review without update info", () => {
    const r = normalizeReview({ ...raw, update: undefined });
    expect(r.update).toBeUndefined();
    expect(reviewLines(r).some((l) => l.isNew)).toBe(false);
  });
});
