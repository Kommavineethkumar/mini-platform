// The parts of the sidebar's model that the open apps use: whose row an entry is under, and how a long list of documents folds.
import { describe, expect, it } from "vitest";
import { buildArc, rowsByApp, splitRecentNodes, type Node, type SbEntry } from "./sidebarModel";

const e = (appId: string, id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId, id, kind: "item", title: id, ...extra });
const ids = (l: readonly SbEntry[] | undefined) => l?.map((x) => x.id);
const DAY = 86_400_000;

describe("rowsByApp", () => {
  it("gives each open app its rows and leaves the rest", () => {
    const { of, rest } = rowsByApp([e("canvas", "a"), e("notes", "b"), e("canvas", "c")], ["canvas"]);
    expect(ids(of.get("canvas"))).toEqual(["a", "c"]);
    expect(ids(rest)).toEqual(["b"]);
  });
  it("keeps a tab with the chat that opened it, and a tab opened from another tab with its app", () => {
    const list = [e("agent", "chat", { kind: "chat" }), e("browser", "t1", { kind: "tab", parentId: "chat" }), e("browser", "t2", { kind: "tab" }), e("browser", "t3", { kind: "tab", parentId: "t2" })];
    const { of } = rowsByApp(list, ["agent", "browser"]);
    expect(ids(of.get("agent"))).toEqual(["chat", "t1"]);
    expect(ids(of.get("browser"))).toEqual(["t2", "t3"]);
  });
});

describe("an open app's documents", () => {
  const node = (entry: SbEntry): Node => ({ entry, children: [] }) as unknown as Node;
  it("fold past the newest few, never because they are old, and never a single one", () => {
    const old = Array.from({ length: 9 }, (_, i) => node(e("canvas", `b${i}`, { lastActiveAt: i * DAY })));
    const { fresh, earlier } = splitRecentNodes(old, 5);
    expect(fresh.map((n) => n.entry.id)).toEqual(["b4", "b5", "b6", "b7", "b8"]);
    expect(earlier).toHaveLength(4);
    expect(splitRecentNodes(old.slice(0, 6), 5).earlier).toEqual([]);
  });
  it("only fold under an open app", () => {
    const many = Array.from({ length: 12 }, (_, i) => e("canvas", `b${i}`, { lastActiveAt: i + 1 }));
    expect(buildArc(many, 100).sections[0]?.earlier).toHaveLength(0);
    const s = buildArc(many, 100, undefined, true).sections[0]!;
    expect(s.earlier.length).toBeGreaterThan(0);
    expect(s.nodes.length + s.earlier.length).toBe(12);
    expect(s.earlierLabel).toBe("More");
  });
});
