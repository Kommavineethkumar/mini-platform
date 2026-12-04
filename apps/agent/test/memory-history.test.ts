// The tree's history (design 6.6): what a commit records, and that nothing said about a note outlives the note.
import { describe, expect, it } from "vitest";
import { DEFAULT_MEMORY_CONFIG, HIST_COMMITS, MemoryEngine, commitTree, diffHead, emptyHistory, mergeLogs, prune, readHistory, trimHistory, showCommit, summarise, type DreamOp, type MemoryContext, type MemoryItem, type TreeEntry, type Who } from "../src/core/memory";
import { MemoryKv } from "../src/core/store";


const must = <T>(v: T | undefined | null, what = "value"): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};
const T0 = 1_700_000_000_000;
const e = (id: string, text: string, path = `knowledge/facts/${id}.md`): TreeEntry => ({ id, path, text });
const day = (t: number) => new Date(t).toISOString().slice(0, 10);

describe("a commit", () => {
  it("records what was added, changed, moved and removed since the last one", () => {
    const h = emptyHistory();
    const first = must(commitTree(h, [e("a", "Orion is staging"), e("b", "Deploys on Thursdays"), e("c", "Atlas ships in March", "workstreams/active/p.md")], { id: "k1", at: T0, by: "agent" }));
    expect(first.changes.map((c) => [c.op, c.itemId])).toEqual([["add", "a"], ["add", "b"], ["add", "c"]]);
    expect(first.message).toBe("3 added");
    const second = must(commitTree(h, [e("a", "Orion is the staging server"), e("c", "Atlas ships in March", "workstreams/completed/p.md"), e("d", "Prefers short answers")], { id: "k2", at: T0 + 1, by: "dream", run: "d1", message: "Tidy" }));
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
    const c = must(commitTree(h, [e("a", "Orion is the staging server"), e("c", "Atlas ships in March", "workstreams/completed/p.md")], { id: "k2", at: T0, by: "dream", message: "Tidy" }));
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
    expect(must(h.commits.at(-1)).id).toBe(`k${HIST_COMMITS + 19}`);
    expect(h.commits[0].id).toBe("k20");
    trimHistory(h, 2_000);
    expect(JSON.stringify(h).length).toBeLessThanOrEqual(2_000);
    expect(must(h.commits.at(-1)).id).toBe(`k${HIST_COMMITS + 19}`);
    trimHistory(h, 10);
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

// ---------------------------------------------------------------- in the engine

const person: Who = { author: "person" };
function make(o: { ctx?: Partial<MemoryContext> } = {}) {
  const kv = new MemoryKv();
  const pk = new MemoryKv();
  let t = T0;
  const e = new MemoryEngine({ kv, person: pk, config: DEFAULT_MEMORY_CONFIG, now: () => t });
  const ctx: MemoryContext = { workspace: "w1", chatId: "c1", ...o.ctx };
  let runs = 0;
  /** Each note comes from its own task, so the per-task save limit does not get in the way. */
  const add = async (text: string, who: Who = { author: "agent", runId: `run_${++runs}`, chatId: "c1" }, extra: { scope?: MemoryItem["scope"]; type?: MemoryItem["type"] } = {}) => must((await e.save({ text, scope: "workspace", ...extra }, ctx, who)).item);
  /** Everything the history keys hold, as stored. */
  const stored = () => JSON.stringify([...kv.data.entries(), ...pk.data.entries()].filter(([k]) => k === "mem2.hist" || k.startsWith("mem2.h.")));
  return { e, kv, pk, ctx, add, stored, advance: (hours: number) => (t += hours * 3_600_000) };
}
const plan = (...ops: DreamOp[]) => ({ ops, pages: {} });

describe("a commit's message", () => {
  it("counts the changes the commit has now: after a note is forgotten, and when stores are read as one", () => {
    const h = emptyHistory();
    commitTree(h, [e("a", "Orion is staging"), e("b", "Deploys on Thursdays"), e("c", "Trip to Lisbon")], { id: "k1", at: T0, by: "agent" });
    commitTree(h, [e("a", "Orion is the staging server"), e("b", "Deploys on Thursday mornings")], { id: "d1", at: T0 + 1, by: "dream", message: "Tidy", run: "d1" });
    expect(h.commits.map((c) => c.message)).toEqual(["3 added", "Tidy (2 changed, 1 removed)"]);
    prune(h, new Set(["a", "b"]));
    expect(h.commits.map((c) => c.message)).toEqual(["2 added", "Tidy (2 changed)"]);

    const other = emptyHistory();
    commitTree(other, [e("p", "Lives in Chennai")], { id: "k1", at: T0, by: "person" });
    const [tidy, first] = mergeLogs([h, other]);
    expect(first).toMatchObject({ id: "k1", by: "agent, person", message: "3 added" });
    expect(first.changes).toHaveLength(3);
    expect(tidy).toMatchObject({ id: "d1", by: "dream", message: "Tidy (2 changed)" });
  });
});

describe("history in the engine", () => {
  it("a tidy leaves two commits: what happened since the last one, by whoever did it, then the pass itself", async () => {
    const { e, ctx, add } = make();
    const a = await add("The staging server is called Orion");
    const b = await add("Orion staging lives in eu-west-1");
    const long = await add("Expense reports are submitted through Concur by the fifth working day of each month, as agreed");
    await add("Deploys happen on Thursday mornings", person);
    expect(await e.history(ctx)).toEqual([]);

    await e.dreamApply(plan(
      { op: "merge", ids: [a.id, b.id], text: "The staging server is called Orion and lives in eu-west-1" },
      { op: "rewrite", id: long.id, text: "Expense reports are submitted through Concur by the fifth working day" },
    ), ctx, { run: "d1" });

    const [tidy, before] = await e.history(ctx);
    expect(await e.history(ctx)).toHaveLength(2);
    expect(before).toMatchObject({ by: "agent, person", message: "4 added" });
    expect(before.run).toBeUndefined();
    expect(tidy).toMatchObject({ id: "d1", run: "d1", by: "dream", message: "Tidy (1 added, 1 changed, 2 removed)" });
    expect(tidy.at).toBeGreaterThan(before.at);
    expect(tidy.changes.find((c) => c.op === "edit")).toMatchObject({ itemId: long.id, before: expect.stringContaining("as agreed"), after: "Expense reports are submitted through Concur by the fifth working day" });
    expect(tidy.changes.filter((c) => c.op === "remove").map((c) => c.itemId).sort()).toEqual([a.id, b.id].sort());
  });

  it("makes no commit when nothing changed, and a later pass picks up what the person did in between", async () => {
    const { e, ctx, add, advance } = make();
    const a = await add("The staging server is called Orion");
    await e.dreamApply(plan(), ctx, { run: "d1" });
    expect(await e.history(ctx)).toHaveLength(1);
    advance(25);
    await e.dreamApply(plan(), ctx, { run: "d2" });
    expect(await e.history(ctx)).toHaveLength(1);

    await e.edit(a.id, "The staging server is called Vega", ctx);
    advance(25);
    await e.dreamApply(plan(), ctx, { run: "d3" });
    const log = await e.history(ctx);
    expect(log).toHaveLength(2);
    expect(log[0]).toMatchObject({ by: "person", message: "1 changed" });
    expect(log[0].changes[0]).toMatchObject({ op: "edit", before: "The staging server is called Orion", after: "The staging server is called Vega" });
  });

  it("forgetting a note takes its words out of every commit, in the same write", async () => {
    const { e, ctx, add, stored } = make();
    const keep = await add("The staging server is called Orion");
    const trip = await add("The Lisbon offsite is next Tuesday at the riverside office");
    await e.dreamApply(plan({ op: "rewrite", id: trip.id, text: "The Lisbon offsite is next Tuesday" }), ctx, { run: "d1" });
    expect(stored()).toContain("riverside");
    expect(stored()).toContain("Lisbon");

    await e.remove(trip.id, ctx);
    expect(stored()).not.toContain("riverside");
    expect(stored()).not.toContain("Lisbon");
    expect(stored()).not.toContain(trip.id);
    // What is still held keeps its history; the pass's commit said nothing else, so it is gone.
    const log = await e.history(ctx);
    expect(log).toHaveLength(1);
    expect(log[0].changes.map((c) => c.itemId)).toEqual([keep.id]);
  });

  it("forgetting by its words, and forgetting a note a pass merged, scrub the notes it replaced too", async () => {
    const { e, ctx, add, stored } = make();
    const a = await add("The staging server is called Orion");
    const b = await add("Orion staging lives in eu-west-1");
    await add("Deploys happen on Thursday mornings");
    await e.dreamApply(plan({ op: "merge", ids: [a.id, b.id], text: "The staging server is called Orion and lives in eu-west-1" }), ctx, { run: "d1" });
    expect(stored()).toContain("Orion");

    expect((await e.forget("called Orion and lives", ctx)).removed).toHaveLength(1);
    expect(stored()).not.toContain("Orion");
    expect(stored()).not.toContain("eu-west-1");
    expect(stored()).toContain("Thursday");
  });

  it("a finished task that lapses leaves the history with it", async () => {
    const { e, ctx, stored, advance } = make();
    await e.recordTask({ prompt: "Draft the release notes for Orion", outcome: "Sent to Priya", runId: "r1", chatId: "c1" }, ctx);
    await e.dreamApply(plan(), ctx, { run: "d1" });
    expect(stored()).toContain("release notes");
    advance(24 * (DEFAULT_MEMORY_CONFIG.episodeDays + 1));
    await e.items(ctx, { all: true });
    expect(stored()).not.toContain("release notes");
    expect(stored()).not.toContain("Priya");
  });

  it("taking back a tidy is a commit of its own, and the note the pass made leaves no line behind", async () => {
    const { e, ctx, add, stored, advance } = make();
    const a = await add("The staging server is called Orion");
    const b = await add("Orion staging lives in eu-west-1");
    await e.dreamApply(plan({ op: "merge", ids: [a.id, b.id], text: "The staging server is called Orion and lives in eu-west-1" }), ctx, { run: "d1" });
    advance(1);
    expect(await e.undoRun("d1", ctx)).toBeGreaterThan(0);

    const log = await e.history(ctx);
    expect(log[0]).toMatchObject({ by: "person", message: "Took back a tidy (2 added)" });
    expect(log[0].run).toBeUndefined();
    expect(stored()).not.toContain("called Orion and lives");
    expect(stored()).toContain("The staging server is called Orion");
  });

  it("a tidy that only retires a note, or only adds words to find one by, still leaves a commit to take back", async () => {
    const { e, ctx, add, advance } = make();
    const trip = await add("The Lisbon offsite is next Tuesday");
    const food = await add("Loves carbonara");
    await e.dreamApply(plan({ op: "retire", id: trip.id, why: "the offsite has passed" }, { op: "alias", id: food.id, aliases: ["pasta"] }), ctx, { run: "d1" });

    const tidy = must((await e.history(ctx)).find((c) => c.run === "d1"));
    expect(tidy).toMatchObject({ by: "dream", message: "Tidy (2 changed)" });
    expect(tidy.changes.find((c) => c.itemId === trip.id)).toMatchObject({ op: "edit", before: "The Lisbon offsite is next Tuesday", after: "The Lisbon offsite is next Tuesday (faded)" });
    expect(tidy.changes.find((c) => c.itemId === food.id)).toMatchObject({ op: "edit", before: "Loves carbonara", after: "Loves carbonara (also found by: pasta)" });

    advance(1);
    expect(await e.undoRun("d1", ctx)).toBe(2);
    const back = (await e.history(ctx))[0];
    expect(back).toMatchObject({ by: "person", message: "Took back a tidy (2 changed)" });
    expect(back.changes.map((c) => c.after).sort()).toEqual(["Loves carbonara", "The Lisbon offsite is next Tuesday"]);
  });

  it("a broader note joins the commit of the pass that drew it", async () => {
    const { e, ctx, add } = make();
    const a = await add("Enjoys rigatoni on Sundays", undefined, { type: "preference" });
    const b = await add("Loves carbonara", undefined, { type: "preference" });
    const r = await e.dreamApply(plan({ op: "generalise", from: [a.id, b.id], text: "Likes Italian pasta dishes", type: "preference" }), ctx, { run: "d1" });
    expect(r.applied).toHaveLength(1);
    const log = await e.history(ctx);
    expect(log.map((c) => c.id)).toContain("d1");
    const tidy = must(log.find((c) => c.id === "d1"));
    expect(tidy).toMatchObject({ by: "dream", run: "d1" });
    expect(tidy.changes.map((c) => c.after)).toContain("Likes Italian pasta dishes");
  });

  it("keeps a project's history with the project, and the person's with the person", async () => {
    const { e, kv, pk, add } = make();
    const atlas: MemoryContext = { workspace: "w1", chatId: "c1", project: "p_atlas" };
    await e.save({ text: "Atlas ships in March", scope: "project" }, atlas, { author: "agent", runId: "r1", chatId: "c1" });
    await e.save({ text: "Lives in Chennai", scope: "person" }, atlas, person);
    await add("The staging server is called Orion");
    await e.dreamApply(plan(), atlas, { run: "d1" });

    expect(JSON.stringify(kv.data.get("mem2.h.p_atlas"))).toContain("Atlas ships");
    expect(JSON.stringify(kv.data.get("mem2.hist"))).not.toContain("Atlas ships");
    expect(JSON.stringify(pk.data.get("mem2.hist"))).toContain("Chennai");
    expect(JSON.stringify(kv.data.get("mem2.hist"))).not.toContain("Chennai");
    // One pass over three stores reads as one commit; a chat outside the project does not see the project's lines.
    expect(await e.history(atlas)).toHaveLength(1);
    expect((await e.history(atlas))[0].changes).toHaveLength(3);
    const outside: MemoryContext = { workspace: "w1", chatId: "c2" };
    expect((await e.history(atlas))[0]).toMatchObject({ by: "agent, person", message: "3 added" });
    expect((await e.history(outside))[0]).toMatchObject({ by: "agent, person", message: "2 added" });
    expect((await e.history(outside))[0].changes).toHaveLength(2);
    expect((await e.history(outside, { all: true }))[0].changes).toHaveLength(3);
  });

  it("does not write down, or show, what an organisation taught the person elsewhere", async () => {
    const { e, pk, ctx } = make();
    const org: MemoryContext = { workspace: "wo", org: "o1", chatId: "c9" };
    expect((await e.save({ text: "Prefers the quarterly numbers as a table", scope: "person", aboutMe: true }, org, person)).status).toBe("saved");
    await e.save({ text: "Lives in Chennai", scope: "person" }, ctx, person);
    await e.dreamApply(plan(), ctx, { run: "d1" });
    expect(JSON.stringify(pk.data.get("mem2.hist"))).toContain("Chennai");
    expect(JSON.stringify(pk.data.get("mem2.hist"))).not.toContain("quarterly");
    // An organisation's own pass leaves the person's store alone (D19).
    const before = JSON.stringify(pk.data.get("mem2.hist"));
    await e.dreamApply(plan(), org, { run: "d2" });
    expect(JSON.stringify(pk.data.get("mem2.hist"))).toBe(before);
  });
});

describe("the notes as files, from the engine", () => {
  it("renders what this chat can see, with the summary a pass wrote, and other projects only when asked", async () => {
    const { e, ctx, add, advance } = make();
    const a = await add("The staging server is called Orion");
    await e.save({ text: "Borealis ships in June", scope: "project" }, { workspace: "w1", chatId: "c3", project: "p_borealis" }, { author: "agent", runId: "r9", chatId: "c3" });
    await e.dreamApply({ ops: [], pages: { workspace: "Staging is Orion." } }, ctx, { run: "d1" });

    const files = await e.files(ctx);
    const paths = files.map((f) => f.path);
    expect(paths.slice(0, 2)).toEqual(["README.md", "profile.md"]);
    expect(paths.some((p) => /^knowledge\/facts\/the-staging-server-is-called-orion/.test(p))).toBe(true);
    expect(paths.some((p) => p.startsWith("workstreams/"))).toBe(false);
    expect(files[1].text).toContain("Staging is Orion.");
    expect(must(files.find((f) => f.path.startsWith("knowledge/facts/"))).text).toContain("The staging server is called Orion");
    // The summary names the notes it was written from, so a search by id finds it too.
    expect(files[1].ids).toContain(a.id);

    const all = await e.files(ctx, { all: true, names: { projects: { p_borealis: "Borealis launch" } } });
    const stream = must(all.find((f) => f.path.startsWith("workstreams/active/")));
    expect(stream.text).toContain("Borealis ships in June");
    expect(stream.title).toBe("Borealis launch");

    // A summary stops being shown with the first change to a note behind it.
    advance(1);
    await e.edit(a.id, "The staging server is called Vega", ctx);
    expect((await e.files(ctx))[1].text).not.toContain("Staging is Orion.");
  });
});
