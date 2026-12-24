import { describe, expect, it } from "vitest";
import { sampleNow, type WgData } from "./widgets";

const NOW = 1_800_000_000_000, MIN = 60_000;

describe("a preview's times, moved to today", () => {
  it("starts a timeline as far away as its figure says, and keeps the gaps", () => {
    const d: WgData = { kind: "timeline", value: 8, subtitle: "min to go", items: [{ title: "A", time: 1000 }, { title: "B", time: 1000 + 60 * MIN }, { title: "C" }] };
    expect(sampleNow(d, NOW).items?.map((i) => i.time)).toEqual([NOW + 8 * MIN, NOW + 68 * MIN, undefined]);
    expect(d.items?.[0]?.time).toBe(1000);
  });
  it("reads updatedAt as now, else puts the newest row a few minutes back", () => {
    expect(sampleNow({ kind: "list", updatedAt: 5000, items: [{ title: "A", time: 4000 }] }, NOW)).toMatchObject({ updatedAt: NOW, items: [{ time: NOW - 1000 }] });
    expect(sampleNow({ kind: "list", items: [{ title: "A", time: 4000 }, { title: "B", time: 1000 }] }, NOW).items?.map((i) => i.time)).toEqual([NOW - 5 * MIN, NOW - 5 * MIN - 3000]);
  });
  it("leaves a preview without times as it is", () => {
    const d: WgData = { kind: "metric", value: 1 };
    expect(sampleNow(d, NOW)).toBe(d);
  });
});
