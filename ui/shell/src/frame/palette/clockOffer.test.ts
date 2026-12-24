// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type { ActionInfo } from "@mini/types";
import { calculate } from "../../state/calc";
import type { PaletteGroup } from "./bar";
import { CLOCK_ADD, cityMade, cityOffer, cityOfferOf, keptCities, placeCityOffer } from "./clockOffer";

const add = { id: CLOCK_ADD, appId: "dev.mini.platform", title: "Add a city", sideEffect: "local" } as ActionInfo;
const now = new Date("2026-12-24T10:00:00Z");
const to = (q: string) => calculate(q, { now, zone: "Asia/Kolkata" })?.to;

describe("keeping a searched city on the World clock", () => {
  it("offers the city whose time was asked for", () => {
    const row = cityOffer(to("time in tokyo"), new Set(), add, "Asia/Kolkata");
    expect(row?.title).toBe("Keep Tokyo on the World clock");
    expect(cityOfferOf(row ?? undefined)?.input).toEqual({ city: "Asia/Tokyo", label: "Tokyo" });
    expect(cityMade(cityOfferOf(row!)!)).toEqual({ made: "Tokyo is on your World clock.", kind: "city", appId: "dev.mini.platform" });
  });
  it("offers nothing for a city that is there, for the person's own time, for a sum, or before the list is known", () => {
    const kept = keptCities({ kind: "list", items: [{ title: "Tokyo", clock: "Asia/Tokyo" }] });
    expect(cityOffer(to("time in tokyo"), kept, add, "Asia/Kolkata")).toBeNull();
    expect(cityOffer(to("time in osaka"), new Set(), add, "Asia/Tokyo")).toBeNull();
    expect(cityOffer(to("2+2"), new Set(), add, "Asia/Kolkata")).toBeNull();
    expect(cityOffer(to("time in tokyo"), null, add, "Asia/Kolkata")).toBeNull();
    expect(cityOffer(to("time in tokyo"), new Set(), undefined, "Asia/Kolkata")).toBeNull();
  });
  it("reads an empty World clock as no cities, and anything else as unknown", () => {
    expect(keptCities({ kind: "empty" })).toEqual(new Set());
    expect(keptCities({ error: "x" })).toBeNull();
    expect(keptCities(null)).toBeNull();
  });
  it("stands straight under the time", () => {
    const row = cityOffer(to("time in tokyo"), new Set(), add, "Asia/Kolkata");
    const g = (kind: string): PaletteGroup => ({ kind, title: kind, items: [] }) as unknown as PaletteGroup;
    expect(placeCityOffer([g("calc"), g("app")], row).map((x) => x.kind)).toEqual(["calc", "verb", "app"]);
    expect(placeCityOffer([g("app")], row).map((x) => x.kind)).toEqual(["app"]);
  });
});
