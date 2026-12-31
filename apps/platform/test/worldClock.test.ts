import { describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import { createTestHost } from "@mini/sdk/testing";
import { canonicalZone } from "@mini/types/zones";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { MAX_CITIES, cityOf, readCities, withCity, withoutCity, worldClock, type City } from "../src/worldClock";

const T0 = Date.UTC(2026, 2, 1, 12, 0);
const TOKYO: City = { zone: "Asia/Tokyo", label: "Tokyo" }, PARIS: City = { zone: "Europe/Paris", label: "Paris" }, DELHI: City = { zone: "Asia/Kolkata", label: "Delhi" };

describe("world clock", () => {
  it("reads a city as people type it", () => {
    expect(cityOf(" tokyo ")).toEqual(TOKYO);
    expect(cityOf("Paris, France")).toEqual(PARIS);
    expect(cityOf("time in new york")).toEqual({ zone: "America/New_York", label: "New York" });
    expect(cityOf("Africa/Nairobi")).toEqual({ zone: "Africa/Nairobi", label: "Nairobi" });
    expect(() => cityOf("Atlantis")).toThrow("Mini does not know the time in “Atlantis”. Try a bigger city nearby");
  });

  it("finds a city that the engine lists under its old name", () => {
    // An engine that lists Asia/Katmandu and Europe/Kiev knows the names of today too.
    for (const [city, zone] of [["Kathmandu", "Asia/Kathmandu"], ["Kyiv", "Europe/Kyiv"], ["Ho Chi Minh", "Asia/Ho_Chi_Minh"], ["Yangon", "Asia/Yangon"]] as const) {
      expect(cityOf(city)).toEqual({ zone: canonicalZone(zone), label: city });
    }
  });

  it("finds a city by region where the zones cannot be listed, as in a worker", async () => {
    const intl = Intl as unknown as { supportedValuesOf?: unknown }, had = intl.supportedValuesOf;
    intl.supportedValuesOf = undefined;
    try {
      const { vi } = await import("vitest");
      vi.resetModules();
      const { resolveZone } = await import("@mini/types/zones");
      expect(resolveZone("nairobi")).toEqual({ zone: "Africa/Nairobi", label: "Nairobi" });
      expect(resolveZone("buenos aires")?.zone).toMatch(/Buenos_Aires$/);
      expect(resolveZone("atlantis")).toBeNull();
    } finally { intl.supportedValuesOf = had; }
  });

  it("adds once, moves to the top and takes off, also two names in one zone", () => {
    const two = withCity(withCity([], TOKYO), PARIS);
    expect(withCity(two, TOKYO)).toEqual([TOKYO, PARIS]);
    expect(withCity(two, { zone: "Europe/Paris", label: "Paris" }, 0)).toEqual([PARIS, TOKYO]);
    const both = withCity([DELHI], { zone: "Asia/Kolkata", label: "Mumbai" });
    expect(both.map((c) => c.label)).toEqual(["Delhi", "Mumbai"]);
    expect(withoutCity(both, "Asia/Kolkata", "Delhi").map((c) => c.label)).toEqual(["Mumbai"]);
    const full = Array.from({ length: MAX_CITIES }, (_, i) => ({ zone: "UTC", label: `C${i}` }));
    expect(() => withCity(full, TOKYO)).toThrow("Take one off first");
    expect(readCities([TOKYO, null, { zone: 1 }, "x"])).toEqual([TOKYO]);
  });

  it("moves and takes off the city of the row that was pressed, and Undo puts it back in its place", async () => {
    const host = createTestHost({ manifest, now: T0 });
    type Add = { city: string; label?: string };
    for (const c of [{ city: "Tokyo" }, { city: "Delhi" }, { city: "Asia/Kolkata", label: "Grandma" }, { city: "Paris" }] as Add[]) await host.run(worker, "platform.clock.add.v1", c);
    const clock = async () => worldClock(readCities(host.kv.get("clock:cities")), T0), rows = async () => { const d = await clock(); return "items" in d ? d.items : []; };
    const names = async () => (await rows()).map((r) => r.title), before = await names();
    const grandma = (await rows())[2]?.more ?? [];
    await host.run(worker, grandma[1]?.id ?? "", grandma[1]?.input);
    expect(await names()).toEqual(["Tokyo", "Delhi", "Paris"]);
    const off = grandma[1] as { done?: string; undo?: { id: string; input: unknown } };
    expect(off.done).not.toContain("Grandma");
    await host.run(worker, off.undo?.id ?? "", off.undo?.input);
    expect(await names()).toEqual(before);
    await host.run(worker, grandma[0]?.id ?? "", grandma[0]?.input);
    expect(await names()).toEqual(["Grandma", "Tokyo", "Delhi", "Paris"]);
  });

  it("says how to take a change of the list back", async () => {
    const host = createTestHost({ manifest, now: T0 });
    type Answer = { undo?: { action: string; input: unknown } | null };
    const run = (id: string, input: unknown) => host.run<Answer>(worker, id, input), names = () => readCities(host.kv.get("clock:cities")).map((c) => c.label);
    const back = (a: Answer) => run(a.undo?.action ?? "", a.undo?.input);
    for (const city of ["Tokyo", "Delhi", "Paris"]) await run("platform.clock.add.v1", { city });
    for (const change of [["add", { city: "Asia/Kolkata", label: "Grandma" }], ["add", { city: "Paris", first: true }], ["remove", { zone: "Asia/Kolkata" }]] as const) {
      const before = names(), done = await run(`platform.clock.${change[0]}.v1`, change[1]);
      expect(names(), JSON.stringify(change)).not.toEqual(before);
      await back(done);
      expect(names()).toEqual(before);
    }
    expect((await run("platform.clock.add.v1", { city: "Tokyo" })).undo).toBeNull();
    await run("platform.clock.add.v1", { city: "Asia/Kolkata", label: "Grandma" });
    expect(await run("platform.clock.remove.v1", { zone: "Asia/Kolkata" })).not.toHaveProperty("undo");
  });

  it("makes data Mini can draw, empty or not, as its preview is", () => {
    const d = worldClock([TOKYO, PARIS], T0);
    expect(checkWidgetData(d)).toBeNull();
    expect(d).toMatchObject({ kind: "list", value: "9:00 PM", unit: "Tokyo", glance: { text: "Tokyo 9:00 PM" } });
    expect("items" in d && d.items.map((i) => [i.title, i.badge, i.clock, i.more.map((m) => m.label)])).toEqual([["Tokyo", "9:00 PM", "Asia/Tokyo", ["Take off"]], ["Paris", "1:00 PM", "Europe/Paris", ["Put first", "Take off"]]]);
    expect(checkWidgetData(worldClock([], T0))).toBeNull();
    expect(checkWidgetData(manifest.widgets.find((w) => w.id === "clock")?.preview)).toBeNull();
  });
});

it("cities that cannot be read are not written over, and one odd city stays with the others", async () => {
  const host = createTestHost({ manifest: manifest as never }), odd = { place: { zone: "Asia/Tokyo" } }, newer = { v: 2, cities: [TOKYO] };
  host.kv.set("clock:cities", [odd, PARIS]);
  await host.run(worker as never, "platform.clock.add.v1", { city: "Delhi" });
  expect(host.kv.get("clock:cities")).toEqual([PARIS, expect.objectContaining({ label: "Delhi" }), odd]);
  await host.run(worker as never, "platform.clock.remove.v1", { zone: "Europe/Paris" });
  expect(host.kv.get("clock:cities")).toContainEqual(odd);
  host.kv.set("clock:cities", newer);
  for (const [action, input] of [["platform.clock.add.v1", { city: "Paris" }], ["platform.clock.remove.v1", { zone: "Asia/Tokyo" }]] as const) await expect(host.run(worker as never, action, input)).rejects.toThrow("could not be read. Nothing was changed");
  expect(host.kv.get("clock:cities")).toEqual(newer);
});
