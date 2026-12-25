import { expect, it } from "vitest";
import { bytesOf, fitEvents } from "./eventRoom";
import type { WatchEvent } from "./types";

const event = (seq: number, id: string, text: string): WatchEvent => ({ seq, kind: "match", at: seq, watch: { id, url: "https://a.example/", title: "A", ask: "" }, quote: text, added: Array(6).fill(text), gone: Array(6).fill(text) });
const size = (all: readonly WatchEvent[]) => new TextEncoder().encode(JSON.stringify(all)).length;

it("counts bytes as the host does", () => {
  for (const s of ["plain", "Größe", "தமிழ்", "東京", "🎟️ now", ""]) expect(bytesOf(s)).toBe(new TextEncoder().encode(s).length);
});
const text = "செய்தி ".repeat(20), here = new Set(["w_0", "w_1", "w_2", "w_3", "w_quiet", "w_loud"]);
it("leaves events that fit alone, and takes words from the oldest first", () => {
  const all = Array.from({ length: 40 }, (_, i) => event(i + 1, `w_${i % 4}`, text));
  expect(fitEvents(all, here)).toEqual(all);
  const room = Math.round(size(all) * 0.8), some = fitEvents(all, here, room);
  expect(size(some)).toBeLessThanOrEqual(room + 100);
  expect(some.map((e) => e.seq)).toEqual(all.map((e) => e.seq)); // none is gone
  expect(some[0]?.added).toHaveLength(1);
  for (const e of some.slice(-4)) expect(e.added).toHaveLength(6);
});
it("never lets a page that changes all the time push out the last word of another", () => {
  const loud = Array.from({ length: 400 }, (_, i) => event(i + 3, "w_loud", "New again")), all = [event(1, "w_removed", "Old"), event(2, "w_quiet", "Tickets are here"), ...loud];
  const kept = fitEvents(all, here);
  expect(kept).toHaveLength(300);
  expect(kept[0]).toEqual(all[1]);
  expect(kept[1]?.seq).toBe(104);
  expect(kept.some((e) => e.watch.id === "w_removed")).toBe(false);
  const few = fitEvents([all[1] as WatchEvent, ...loud.slice(0, 60).map((e) => ({ ...e, added: [text], gone: [text] }))], here, 20_000);
  expect(size(few)).toBeLessThanOrEqual(20_100);
  expect(few[0]).toEqual(all[1]);
  expect(few.at(-1)?.seq).toBe(62);
});
