import { describe, expect, it } from "vitest";
import type { ShellApp } from "../../api/client";
import { failureLines, inTidyFilter, names, pickedWords, rangeOf, receiptHolds, runWords, sameCopy, tidyChips, turnPlan, whyNotPicked, type TidyFacts } from "./installedTidy";

const DAY = 86_400_000, NOW = 100 * DAY;
const app = (name: string, o: Partial<ShellApp> & { notices?: unknown[] } = {}): ShellApp => ({
  id: name.toLowerCase(), version: "1.0.0", source: "local", scope: { kind: "user" }, enabled: true, required: false, installedAt: DAY,
  manifest: { name, views: [{ id: "main" }] }, ...o,
} as unknown as ShellApp);
const cannotRun = { enabled: false, notices: [{ kind: "host_range", keepSlot: true, message: "Needs a newer Mini." }] };
const reserved = { enabled: false, notices: [{ kind: "reserved_namespace", message: "Reserved." }] };
const facts = (o: Partial<TidyFacts> = {}): TidyFacts => ({ usage: { enabled: true, windowDays: 7, apps: [{ app: "notes", opens: 3 }] } as never, noted: () => false, now: NOW, ...o });

describe("installed apps, the chips", () => {
  const rows = [app("Notes"), app("Bills"), app("Tables", { enabled: false }), app("Old", cannotRun)].map((a) => ({ app: a }));
  it("counts what each one holds", () => {
    expect(tidyChips(rows, facts(), "all").map((c) => [c.label, c.count])).toEqual([["All", 4], ["Not opened lately", 3], ["Turned off", 1], ["Needs a look", 1]]);
  });
  it("hides one with nothing in it, unless it is pressed, and all of them when only All is left", () => {
    const plain = [{ app: app("Notes") }];
    expect(tidyChips(plain, facts(), "all")).toEqual([]);
    expect(tidyChips(plain, facts(), "off").map((c) => c.value)).toEqual(["all", "off"]);
  });
  it("says nothing about opening with counting off, for a new app, or for a required one", () => {
    expect(tidyChips(rows, facts({ usage: { enabled: false, windowDays: 7, apps: [] } as never }), "all").map((c) => c.value)).toEqual(["all", "off", "look"]);
    expect(inTidyFilter(app("New", { installedAt: NOW - DAY }), "unused", facts())).toBe(false);
    expect(inTidyFilter(app("Must", { required: true }), "unused", facts())).toBe(false);
  });
  it("a look is needed for a notice, a note, or an app that cannot run here, which nobody turned off", () => {
    expect(inTidyFilter(app("Old", cannotRun), "off", facts())).toBe(false);
    expect(inTidyFilter(app("Name", reserved), "look", facts())).toBe(true);
    expect(inTidyFilter(app("Notes"), "look", facts({ noted: () => true }))).toBe(true);
  });
});

describe("installed apps, what can be done", () => {
  it("leaves a required app alone, and says why", () => {
    expect(whyNotPicked(app("Must", { required: true }))).toContain("Required");
    expect(whyNotPicked(app("Old", cannotRun))).toBeUndefined();
  });
  it("splits a selection by what each switch would change", () => {
    const plan = turnPlan([app("Notes"), app("Bills", { enabled: false }), app("Old", cannotRun), app("Name", reserved), app("Must", { required: true })]);
    expect([plan.off, plan.on, plan.stuck].map((l) => l.map((a) => a.id))).toEqual([["notes"], ["bills"], ["old", "name"]]);
  });
  it("takes a range either way, and only the row itself once the first is gone", () => {
    expect(rangeOf(["a", "b", "c", "d"], "c", "a")).toEqual(["a", "b", "c"]);
    expect(rangeOf(["a", "b"], "gone", "b")).toEqual(["b"]);
    expect(rangeOf(["a", "b"], "a", "gone")).toEqual([]);
  });
  it("holds a removal to the copy that was named, and its receipt to the app, the copy and the data choice", () => {
    const a = app("Notes", { scope: { kind: "workspace", id: "w" } });
    expect(sameCopy(a, { ...a })).toBe(true);
    expect(sameCopy(a, { ...a, version: "1.0.1" })).toBe(false);
    expect(sameCopy(a, { ...a, scope: { kind: "user" } })).toBe(false);
    expect(receiptHolds({ removed: "notes", scope: { kind: "workspace", id: "w" }, purged: false }, a, false)).toBe(true);
    for (const bad of [undefined, null, {}, { removed: "bills", scope: a.scope, purged: false }, { removed: "notes", scope: { kind: "user" }, purged: false }, { removed: "notes", scope: a.scope, purged: true }]) expect(receiptHolds(bad, a, false)).toBe(false);
  });
});

describe("installed apps, the words", () => {
  const [n, b, t, f] = [app("Notes"), app("Bills"), app("Tables"), app("Focus")] as [ShellApp, ShellApp, ShellApp, ShellApp];
  const no = (a: ShellApp, why = "Busy.") => ({ app: a, why });
  it("names a few apps and counts the rest", () => {
    expect([[n], [n, b], [n, b, t], [n, b, t, f]].map(names)).toEqual(["Notes", "Notes and Bills", "Notes, Bills and Tables", "Notes, Bills and 2 more"]);
    expect([pickedWords(3, 0), pickedWords(3, 1)]).toEqual(["3 selected", "3 selected, 1 not shown"]);
  });
  it("says how it went, and names what could not be", () => {
    expect(runWords("turned off", { done: [n], failed: [], left: false })).toBe("Notes turned off");
    expect(runWords("turned off", { done: [n, b], failed: [], left: false })).toBe("2 turned off");
    expect(runWords("uninstalled", { done: [b, t], failed: [no(n)], left: false })).toBe("2 uninstalled, Notes could not be. Their data is kept on this computer.");
    expect(runWords("uninstalled", { done: [b], failed: [], left: false }, true)).toBe("Bills uninstalled. Its data was deleted.");
    expect(runWords("uninstalled", { done: [], failed: [no(n), no(b)], left: false })).toBe("Notes and Bills could not be uninstalled.");
    expect(runWords("turned off", { done: [n], failed: [], left: true })).toBe("Notes turned off. Mini stopped there, because you left this list.");
  });
  it("says one reason once", () => {
    expect(failureLines([no(n), no(b), no(t, "Gone.")])).toEqual([{ who: "Notes and Bills", why: "Busy." }, { who: "Tables", why: "Gone." }]);
  });
});
