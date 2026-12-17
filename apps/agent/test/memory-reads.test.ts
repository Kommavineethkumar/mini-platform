// How often memory goes to storage. Every read of a shard is a round trip to the host carrying all of that scope's
// notes, so a call that needs several views of the same notes must build them from one read, not one read per view.
import { describe, expect, it, vi } from "vitest";
import { selectMemory } from "../src/core/context-review";
import { DEFAULT_MEMORY_CONFIG, KEY, MemoryEngine, type MemoryContext, type Who } from "../src/core/memory";
import { OFF_KEY } from "../src/core/memory/keys";

import { Controller } from "../src/ui/controller";

const T0 = 1_700_000_000_000;
const person: Who = { author: "person" };

/** A store that keeps values as text (as a host does) and writes down every key it is asked for. */
function store() {
  const data = new Map<string, string>();
  const reads: string[] = [];
  return {
    data,
    reads,
    kv: {
      get: async <T,>(k: string) => {
        reads.push(k);
        const s = data.get(k);
        return (s === undefined ? undefined : JSON.parse(s)) as T | undefined;
      },
      set: async (k: string, v: unknown) => void data.set(k, JSON.stringify(v)),
      delete: async (k: string) => void data.delete(k),
    },
  };
}

async function seeded() {
  const ws = store();
  const mine = store();
  let t = T0;
  let n = 0;
  const make = () => new MemoryEngine({ kv: ws.kv, person: mine.kv, config: DEFAULT_MEMORY_CONFIG, now: () => t, newId: () => `m_${++n}` });
  const ctx: MemoryContext = { workspace: "w1", project: "p1", chatId: "c1" };
  const e = make();
  const add = async (text: string, scope: "person" | "workspace" | "project" | "chat", c: MemoryContext = ctx) => {
    t += 1000;
    expect((await e.save({ text, type: scope === "person" ? "preference" : "fact", scope }, c, person)).status).toBe("saved");
  };
  await add("Prefers short answers", "person");
  await add("The staging server is called Orion", "workspace");
  await add("Orion staging lives in eu-west-1", "project");
  await add("This chat is about the Lisbon offsite", "chat");
  await add("The billing service is called Ledger", "project", { ...ctx, project: "p2" });
  // A tidy leaves a page and a history behind, so the reads below have both to fetch.
  const [a, b] = (await e.items(ctx)).filter((i) => i.scope === "workspace" || i.scope === "project");
  t += 1000;
  await e.dreamApply({ ops: [{ op: "alias", id: a.id, aliases: ["pre-production box"] }, { op: "alias", id: b.id, aliases: ["AWS region"] }], pages: { workspace: "The staging server is called Orion." } }, ctx, { run: "d1" });
  const fresh = () => {
    ws.reads.length = 0;
    mine.reads.length = 0;
    return make();
  };
  return { ws, mine, ctx, fresh };
}

const count = (reads: string[], key: string) => reads.filter((k) => k === key).length;

describe("how often memory reads storage", () => {
  it("builds a run's memory (the list, the recall and the one-pager) from one read of each scope", async () => {
    const { ws, mine, ctx, fresh } = await seeded();
    const sel = await selectMemory(fresh(), ctx, "where does the pre-production box live", DEFAULT_MEMORY_CONFIG, true);
    expect(sel.items.map((i) => i.text)).toEqual(expect.arrayContaining(["Prefers short answers", "The staging server is called Orion", "Orion staging lives in eu-west-1", "This chat is about the Lisbon offsite"]));
    expect(sel.hits[0].item.text).toBe("The staging server is called Orion");
    expect(sel.pages.map((p) => p.scope)).toEqual(["workspace"]);
    expect(count(mine.reads, KEY.person)).toBe(1);
    for (const key of [KEY.ws, KEY.project("p1"), KEY.chat("c1")]) expect(count(ws.reads, key)).toBe(1);
    // Nothing else but the two small checks an engine makes once: is the person's store there, is the old memory moved,
    // and the two "remember here" switches (the workspace's and the project's), read once.
    expect([...mine.reads].sort()).toEqual([KEY.person, KEY.probe].sort());
    expect([...ws.reads].sort()).toEqual([KEY.chat("c1"), KEY.migrated, OFF_KEY.workspace, OFF_KEY.project("p1"), KEY.project("p1"), KEY.ws].sort());
  });

  it("asks whether the person's store is there without fetching their notes", async () => {
    const { mine, ctx, fresh } = await seeded();
    const e = fresh();
    await e.dreamDue();
    expect(e.hasPerson).toBe(true);
    expect(mine.reads).toEqual([KEY.probe]);
    expect(mine.data.has(KEY.probe)).toBe(false);
    // A store that refuses is still told apart from one that is empty.
    const refused = new MemoryEngine({ kv: store().kv, person: { get: async () => { throw new Error("not granted"); }, set: async () => undefined, delete: async () => undefined }, now: () => T0 });
    expect(await refused.items(ctx)).toEqual([]);
    expect(refused.hasPerson).toBe(false);
  });

  it("opens the Memory sheet from one read of each scope, and shows what the separate calls would", async () => {
    const { ws, mine, ctx, fresh } = await seeded();
    const names = { chats: { c1: "Offsite" }, projects: { p1: "Platform", p2: "Billing" } };
    const sheet = await fresh().sheet(ctx, { names });
    for (const key of [KEY.ws, KEY.project("p1"), KEY.project("p2"), KEY.chat("c1"), KEY.index, KEY.hist, KEY.projectHist("p1"), KEY.projectHist("p2")]) expect(count(ws.reads, key), key).toBe(1);
    expect(count(mine.reads, KEY.person)).toBe(1);
    expect(count(mine.reads, KEY.hist)).toBe(1);

    const e = fresh();
    expect(sheet.items).toEqual(await e.items(ctx, { all: true }));
    expect(sheet.others).toEqual(await e.allProjects(ctx));
    expect(sheet.others.map((i) => i.text)).toEqual(["The billing service is called Ledger"]);
    expect(sheet.files).toEqual(await e.files(ctx, { names, all: true }));
    expect(sheet.commits).toEqual(await e.history(ctx, { all: true }));
    expect(sheet.commits.length).toBeGreaterThan(0);
    expect(sheet.files.some((f) => f.path === "profile.md")).toBe(true);
  });

  it("reads each scope once for a recall and for the files", async () => {
    const { ws, mine, ctx, fresh } = await seeded();
    const hits = await fresh().recall("AWS region", ctx);
    expect(hits[0].item.text).toBe("Orion staging lives in eu-west-1");
    for (const key of [KEY.ws, KEY.project("p1"), KEY.chat("c1")]) expect(count(ws.reads, key)).toBe(1);
    expect(count(mine.reads, KEY.person)).toBe(1);

    const files = await fresh().files(ctx);
    expect(files.length).toBeGreaterThan(1);
    for (const key of [KEY.ws, KEY.project("p1"), KEY.chat("c1")]) expect(count(ws.reads, key)).toBe(1);
    expect(count(mine.reads, KEY.person)).toBe(1);
  });
});

it("ignores old Memory reads after a chat change or closing the sheet", async () => {
  const initial = { workspace: "fixture-w", org: "fixture-org", project: "fixture-p", chatId: "fixture-a" };
  let ctx = initial;
  const sheet = (label: string) => ({ items: [{ text: label }], others: [], files: [], commits: [] });
  let old!: (value: ReturnType<typeof sheet>) => void;
  let closing!: (value: ReturnType<typeof sheet>) => void;
  const read = vi.fn().mockImplementationOnce(() => new Promise(resolve => { old = resolve; }))
    .mockResolvedValueOnce(sheet("New chat notes")).mockImplementationOnce(() => new Promise(resolve => { closing = resolve; }));
  const fixture = {
    mini: { context: { account: "fixture" } }, memory: { sheet: read, hasPerson: false }, memoryContext: () => ctx,
    state: { convs: [], memory: { open: true, loading: false, items: [], files: [], commits: [], ctx: initial } },
    set(patch: { memory: unknown }) { Object.assign(this.state, patch); },
  };
  const controller = fixture as unknown as Controller;
  const load = () => Controller.prototype.loadMemory.call(controller);
  const earlier = load();
  ctx = { ...initial, chatId: "fixture-b" };
  await load();
  old(sheet("Old chat notes"));
  await earlier;
  expect(fixture.state.memory.items).toEqual([{ text: "New chat notes" }]);
  expect(fixture.state.memory.ctx).toEqual(ctx);

  const pending = load();
  Controller.prototype.closeMemory.call(controller);
  closing(sheet("Closed sheet response"));
  await pending;
  expect(fixture.state.memory.open).toBe(false);
  expect(fixture.state.memory.items).toEqual([{ text: "New chat notes" }]);
});
