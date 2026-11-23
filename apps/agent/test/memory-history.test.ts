// The tree's history (design 6.6): what a commit records, and that nothing said about a note outlives the note.
import { describe, expect, it } from "vitest";
import { HIST_COMMITS, commitTree, diffHead, emptyHistory, fit, mergeLogs, prune, readHistory, showCommit, summarise, type TreeEntry } from "../src/core/memory";

const T0 = 1_700_000_000_000;
const e = (id: string, text: string, path = `knowledge/facts/${id}.md`): TreeEntry => ({ id, path, text });
const day = (t: number) => new Date(t).toISOString().slice(0, 10);

describe("a commit", () => {
  it("records what was added, changed, moved and removed since the last one", () => {
    const h = emptyHistory();
    const first = commitTree(h, [e("a", "Orion is staging"), e("b", "Deploys on Thursdays"), e("c", "Atlas ships in March", "workstreams/active/p.md")], { id: "k1", at: T0, by: "agent" })!;
    expect(first.changes.map((c) => [c.op, c.itemId])).toEqual([["add", "a"], ["add", "b"], ["add", "c"]]);
    expect(first.message).toBe("3 added");
    const second = commitTree(h, [e("a", "Orion is the staging server"), e("c", "Atlas ships in March", "workstreams/completed/p.md"), e("d", "Prefers short answers")], { id: "k2", at: T0 + 1, by: "dream", run: "d1", message: "Tidy" })!;
    expect(second).toMatchObject({ id: "k2", by: "dream", run: "d1", message: "Tidy (1 added, 1 changed, 1 moved, 1 removed)" });
    expect(second.changes).toEqual([
      { itemId: "a", path: "knowledge/facts/a.md", op: "edit", before: "Orion is staging", after: "Orion is the staging server" },
      { itemId: "b", path: "knowledge/facts/b.md", op: "remove", before: "Deploys on Thursdays" },
      { itemId: "d", path: "knowledge/facts/d.md", op: "add", after: "Prefers short answers" },
      { itemId: "c", path: "workstreams/completed/p.md", op: "move", from: "workstreams/active/p.md" },
    ]);
    expect(Object.keys(h.head).sort()).toEqual(["a", "c", "d"]);
  });

  it("is not made when nothing changed", () => {
    const h = emptyHistory();
    commitTree(h, [e("a", "Orion is staging")], { id: "k1", at: T0, by: "agent" });
    expect(commitTree(h, [e("a", "Orion is staging")], { id: "k2", at: T0 + 1, by: "agent" })).toBeUndefined();
    expect(h.commits).toHaveLength(1);
    expect(summarise([])).toBe("nothing changed");
  });

  it("says where a note was when it changed file and words at once, and keeps no words for a digest", () => {
    const h = emptyHistory();
    commitTree(h, [e("a", "Priya leads design"), e("g", "", "timeline/daily/2023-11-14.md")], { id: "k1", at: T0, by: "agent" });
    expect(h.commits[0].changes.find((c) => c.itemId === "g")).toEqual({ itemId: "g", path: "timeline/daily/2023-11-14.md", op: "add" });
    expect(diffHead(h.head, [e("a", "Priya Nair leads design", "entities/people/priya-nair.md")])).toEqual([
      { itemId: "a", path: "entities/people/priya-nair.md", op: "edit", from: "knowledge/facts/a.md", before: "Priya leads design", after: "Priya Nair leads design" },
      { itemId: "g", path: "timeline/daily/2023-11-14.md", op: "remove" },
    ]);
  });

  it("reads as a diff", () => {
    const h = emptyHistory();
    commitTree(h, [e("a", "Orion is staging"), e("c", "Atlas ships in March", "workstreams/active/p.md")], { id: "k1", at: T0, by: "person, agent" });
    const c = commitTree(h, [e("a", "Orion is the staging server"), e("c", "Atlas ships in March", "workstreams/completed/p.md")], { id: "k2", at: T0, by: "dream", message: "Tidy" })!;
    expect(showCommit(c, day)).toBe([
      "commit k2", "By: dream", "Date: 2023-11-14", "", "    Tidy (1 changed, 1 moved)", "",
      "changed in knowledge/facts/a.md ^a", "- Orion is staging", "+ Orion is the staging server",
      "moved workstreams/active/p.md -> workstreams/completed/p.md ^c",
    ].join("\n"));
  });
});

describe("what a history keeps", () => {
  it("drops every line about a note that is no longer held, and any commit left empty", () => {
    const h = emptyHistory();
    commitTree(h, [e("a", "Orion is staging"), e("b", "Trip to Lisbon in spring")], { id: "k1", at: T0, by: "agent" });
    commitTree(h, [e("a", "Orion is staging"), e("b", "Trip to Lisbon in early May")], { id: "k2", at: T0 + 1, by: "person" });
    commitTree(h, [e("a", "Orion is staging")], { id: "k3", at: T0 + 2, by: "person" });
    expect(JSON.stringify(h)).toContain("Lisbon");
    expect(prune(h, new Set(["a"]))).toBe(true);
    expect(JSON.stringify(h)).not.toContain("Lisbon");
    expect(h.commits.map((c) => [c.id, c.changes.map((x) => x.itemId)])).toEqual([["k1", ["a"]]]);
    expect(prune(h, new Set(["a"]))).toBe(false);
    expect(prune(h, new Set())).toBe(true);
    expect(h).toEqual({ head: {}, commits: [] });
  });

  it("keeps the newest commits that fit the count and the room, and never fails for lack of room", () => {
    const h = emptyHistory();
    for (let k = 0; k < HIST_COMMITS + 20; k++) commitTree(h, [e("a", `version ${k}`)], { id: `k${k}`, at: T0 + k, by: "agent" });
    expect(h.commits).toHaveLength(HIST_COMMITS);
    expect(h.commits.at(-1)!.id).toBe(`k${HIST_COMMITS + 19}`);
    expect(h.commits[0].id).toBe("k20");
    fit(h, 2_000);
    expect(JSON.stringify(h).length).toBeLessThanOrEqual(2_000);
    expect(h.commits.at(-1)!.id).toBe(`k${HIST_COMMITS + 19}`);
    fit(h, 10);
    expect(h.commits).toEqual([]);
    expect(h.head.a.text).toBe(`version ${HIST_COMMITS + 19}`);
  });

  it("reads back what it stored, and treats anything else as empty", () => {
    const h = emptyHistory();
    commitTree(h, [e("a", "Orion is staging")], { id: "k1", at: T0, by: "agent" });
    expect(readHistory(JSON.parse(JSON.stringify(h)))).toEqual(h);
    for (const bad of [undefined, null, 7, "x", [], { head: 3, commits: "no" }]) expect(readHistory(bad)).toEqual({ head: {}, commits: [] });
    expect(readHistory({ head: { a: { path: 1 }, b: { path: "p", text: "t" } }, commits: [{ id: "k" }, null, { id: "k2", at: 1, changes: [] }] })).toEqual({ head: { b: { path: "p", text: "t" } }, commits: [{ id: "k2", at: 1, changes: [] }] });
  });

  it("shows several stores as one log, newest first, with one pass over several stores as one commit", () => {
    const ws = emptyHistory();
    const person = emptyHistory();
    commitTree(ws, [e("a", "Orion is staging")], { id: "k1", at: T0, by: "agent" });
    commitTree(person, [e("p", "Lives in Chennai")], { id: "k2", at: T0 + 5, by: "person" });
    commitTree(ws, [e("a", "Orion is the staging server")], { id: "d1", at: T0 + 10, by: "dream", run: "d1" });
    commitTree(person, [e("p", "Lives in Chennai, India")], { id: "d1", at: T0 + 11, by: "dream", run: "d1" });
    const log = mergeLogs([ws, person]);
    expect(log.map((c) => [c.id, c.changes.map((x) => x.itemId)])).toEqual([["d1", ["a", "p"]], ["k2", ["p"]], ["k1", ["a"]]]);
    expect(log[0].at).toBe(T0 + 11);
    expect(ws.commits[1].changes).toHaveLength(1);
  });
});
