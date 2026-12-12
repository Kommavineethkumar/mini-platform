import { describe, expect, it } from "vitest";
import { fromHost, mergeByTime, mergeHistory, toHostBody } from "./hostHistory";
import type { HistoryEntry } from "./types";

const T0 = Date.parse("2026-11-07T10:00:00Z");
const e = (url: string, at: number, by: "you" | "agent" = "you", extra: Partial<HistoryEntry> = {}): HistoryEntry => ({ url, title: "", visitedAt: at, by, ...extra });

describe("host history rows", () => {
  it("reads the actor into the agent marker and the run name", () => {
    expect(fromHost({ id: "h1", url: "https://a.example/", title: "A", visitedAt: T0, actor: { kind: "agent", run: "run_9", runName: "Compare laptops" } }))
      .toEqual({ id: "h1", url: "https://a.example/", title: "A", visitedAt: T0, by: "agent", run: "run_9", runName: "Compare laptops" });
    expect(fromHost({ id: "h2", url: "https://b.example/", title: "B", visitedAt: T0, actor: { kind: "person" } })).toEqual({ id: "h2", url: "https://b.example/", title: "B", visitedAt: T0, by: "you" });
    expect(fromHost({ id: "h3", url: "https://c.example/", title: "C", visitedAt: T0 })).toMatchObject({ by: "you" });
  });

  it("sends the actor only for the agent, never anything for a private visit (those are not sent at all)", () => {
    expect(toHostBody({ url: "https://a.example/", title: "A", at: T0, by: "you" })).toEqual({ url: "https://a.example/", title: "A", visitedAt: T0 });
    expect(toHostBody({ url: "https://a.example/", at: T0, by: "agent", run: "run_9", runName: "Compare laptops" })).toEqual({
      url: "https://a.example/", title: "", visitedAt: T0, actor: { kind: "agent", run: "run_9", runName: "Compare laptops" },
    });
    expect(toHostBody({ url: "https://a.example/", at: T0, by: "agent" }).actor).toEqual({ kind: "agent" });
  });
});

describe("the list the History page shows", () => {
  it("is the Browser's own list when the host has nothing", () => {
    const local = [e("https://a.example/", T0)];
    expect(mergeHistory(local, [])).toBe(local);
  });

  it("lists a page once when both have it, and the host's row (with the run) wins", () => {
    const local = [e("https://a.example/x", T0 + 5000, "agent")];
    const remote = [e("https://a.example/x", T0, "agent", { id: "h1", run: "run_1", runName: "Find a flight" }), e("https://a.example/x", T0 + 5000, "agent", { id: "h2", run: "run_1", runName: "Find a flight" })];
    const out = mergeHistory(local, remote);
    expect(out.map((x) => x.id)).toEqual(["h1", "h2"]);
    expect(out.every((x) => x.runName === "Find a flight")).toBe(true);
  });

  it("keeps history from before the host kept it, in order", () => {
    const local = [e("https://old.example/", T0 - 5 * 86_400_000), e("https://a.example/", T0)];
    const remote = [e("https://a.example/", T0, "you", { id: "h1" }), e("https://new.example/", T0 + 1000, "you", { id: "h2" })];
    expect(mergeHistory(local, remote).map((x) => x.url)).toEqual(["https://old.example/", "https://a.example/", "https://new.example/"]);
  });

  it("does not hide an old visit of the same page from a different day", () => {
    const local = [e("https://a.example/", T0 - 3 * 86_400_000)];
    const remote = [e("https://a.example/", T0, "you", { id: "h1" })];
    expect(mergeHistory(local, remote)).toHaveLength(2);
  });

  it("merges two ordered lists like the stable sort did, local first on ties, and sorts lists that are out of order", () => {
    const sorted = (a: HistoryEntry[], b: HistoryEntry[]) => [...a, ...b].sort((x, y) => x.visitedAt - y.visitedAt);
    const a = [e("https://a1.example/", 1), e("https://a2.example/", 3), e("https://a3.example/", 3), e("https://a4.example/", 9)];
    const b = [e("https://b1.example/", 0), e("https://b2.example/", 3), e("https://b3.example/", 10)];
    expect(mergeByTime(a, b)).toEqual(sorted(a, b));
    expect(mergeByTime([], b)).toEqual(b);
    const shuffled = [e("https://c.example/", 5), e("https://d.example/", 2)];
    expect(mergeByTime(shuffled, b)).toEqual(sorted(shuffled, b));
  });
});

it("keeps the local visit when the only nearby host visit differs in path or query case", () => {
  const local = [e("https://a.example/Report?q=ABC", T0), e("https://a.example/search?q=ABC", T0 + 1)];
  const remote = [e("https://a.example/report?q=ABC", T0 + 2), e("https://a.example/search?q=abc", T0 + 3)];
  expect(mergeHistory(local, remote).map(row => row.url)).toEqual([...local, ...remote].map(row => row.url));
});
