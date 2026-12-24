import { createTestHost } from "@mini/sdk/testing";
import { findKeptProviders, parseKeptList } from "@mini/sdk/kept";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

const NOTES = { actor: { kind: "app" as const, appId: "dev.mini.notes" } };
let host: ReturnType<typeof createTestHost>, restore: () => void;
beforeEach(() => { host = createTestHost({ manifest, now: new Date(2027, 4, 5, 10) }); restore = host.clock.install(); });
afterEach(() => restore());
const run = <T = { trip: { id: string } }>(action: string, input: unknown = {}) => { host.clock.advance(1); return host.run<T>(worker, action, input); };
const list = (input: unknown = {}) => host.run(worker, "trips.kept.list.v1", input, NOTES);

describe("Trips on Notes' shelf", () => {
  it("gives each trip by name and dates, opening it, and passes Notes' own reading unchanged", async () => {
    const { trip } = await run("trips.add.v1", { name: "Tuscany", from: "2027-05-14", to: "2027-05-21", places: "Florence", note: "Passport number in the safe" });
    await run("trips.booking.add.v1", { trip: trip.id, title: "Hotel Giotto", code: "HX7K2P", from: "2027-05-14" });
    await run("trips.add.v1", { name: "Lisbon", when: "Some time in autumn" });
    const raw = await list();
    expect(raw).toEqual({
      sources: [{ id: "trips", label: "Trips", icon: "map", count: 2, private: true }], total: 2,
      items: [
        { id: trip.id, source: "trips", title: "Tuscany", snippet: "14 to 21 May", open: { view: "main", params: { trip: trip.id } } },
        expect.objectContaining({ title: "Lisbon", snippet: "Some time in autumn" }),
      ],
    });
    expect(parseKeptList(raw)).toEqual(raw);
    expect(JSON.stringify(raw)).not.toMatch(/HX7K2P|Giotto|safe/);
  });
  it("narrows by words, goes on page by page, and has nothing in a source it does not know", async () => {
    for (const name of ["Tuscany", "Lisbon", "Lisbon again"]) await run("trips.add.v1", { name });
    expect(await list({ query: " LISBON " })).toMatchObject({ total: 2 });
    const first = await list({ limit: 2 }) as { items: unknown[]; nextCursor: string };
    expect(first.items).toHaveLength(2);
    expect(await list({ limit: 2, cursor: first.nextCursor })).toMatchObject({ total: 3, items: [{ title: "Lisbon again" }] });
    expect(await list({ source: "other" })).toMatchObject({ items: [], total: 0, sources: [{ count: 3 }] });
    await expect(list({ limit: 0 })).rejects.toThrow("whole number from 1 to 100");
    await expect(list({ cursor: "x" })).rejects.toThrow("Start again without a cursor.");
  });
  it("is found by Notes", () => {
    expect(findKeptProviders({ actions: manifest.actions.map((a) => ({ ...a, appId: manifest.id, appName: manifest.name })) })).toHaveLength(1);
    expect(manifest.provides).toContainEqual({ id: "kept.items", version: "1.0.0", features: ["list"] });
  });
});
