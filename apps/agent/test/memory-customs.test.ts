// Customs, first step (moonshots.html#customs; BUILD.md "Next build queue" row 5): every note a run writes in a Room is
// tagged with that Room, and a run in Room A reads the shared notes and A's, never Room B's. A run with no Room (the lab
// off) reads and writes as before, and notes stored before tags existed read as shared.
import { describe, expect, it } from "vitest";
import { DEFAULT_MEMORY_CONFIG, MemoryEngine, cleanRoom, forRoom, inRoom, roomFields, roomOfContext, roomTag, roomWords, sameRoom, type MemoryContext, type MemoryItem, type Who } from "../src/core/memory";
import { KEY } from "../src/core/memory/keys";
import { MemoryKv } from "../src/core/store";
import { runTurn } from "../src/core/loop";
import worker from "../src/worker";
import { FakePlatform, action, done, opts, text } from "./fake";

const DAY = 86_400_000;
const T0 = 1_700_000_000_000;
const agent = (extra: Partial<Who> = {}): Who => ({ author: "agent", runId: "run_1", chatId: "c1", ...extra });
const person: Who = { author: "person" };

const BASE: MemoryContext = { workspace: "w1", chatId: "c1" };
const ATLAS: MemoryContext = { ...BASE, room: "rm_atlas001", roomName: "Client Atlas" };
const BIRCH: MemoryContext = { ...BASE, room: "rm_birch001", roomName: "Client Birch" };

function make() {
  const kv = new MemoryKv();
  let t = T0;
  const e = new MemoryEngine({ kv, config: { ...DEFAULT_MEMORY_CONFIG }, now: () => t });
  return { e, kv, advance: (days: number) => (t += days * DAY) };
}

const texts = (items: { text: string }[]) => items.map((i) => i.text).sort();

describe("room tags (pure)", () => {
  it("reads a Room from untrusted input and drops anything malformed", () => {
    expect(cleanRoom({ id: "rm_atlas001", name: "  Client\n Atlas " })).toEqual({ id: "rm_atlas001", name: "Client Atlas" });
    expect(cleanRoom({ id: "rm_atlas001" })).toEqual({ id: "rm_atlas001" });
    expect(cleanRoom({ id: "rm_atlas001", name: 3 })).toEqual({ id: "rm_atlas001" });
    for (const bad of [undefined, null, "rm_x", {}, { id: "" }, { id: 5 }, { id: "has space" }, { id: "x".repeat(65) }, { id: "../etc" }]) expect(cleanRoom(bad)).toBeUndefined();
    expect(cleanRoom({ id: "rm_a", name: "n".repeat(200) })?.name).toHaveLength(80);
  });

  it("takes a run's Room from its context, and adds nothing when there is none", () => {
    expect(roomOfContext({ workspace: "w", room: "rm_a", roomName: "A" })).toEqual({ id: "rm_a", name: "A" });
    expect(roomOfContext({ workspace: "w" })).toBeUndefined();
    expect(roomOfContext(undefined)).toBeUndefined();
    expect(roomFields(undefined)).toEqual({});
    expect(roomFields({ id: "rm_a" })).toEqual({ room: "rm_a" });
    expect(roomTag({})).toEqual({});
    expect(roomTag(ATLAS)).toEqual({ room: "rm_atlas001", roomName: "Client Atlas" });
  });

  it("lets a run in a Room read shared items and its own Room's; with no Room, everything", () => {
    const shared = { room: undefined };
    const a = { room: "rm_a" };
    const b = { room: "rm_b" };
    expect([inRoom(shared, "rm_a"), inRoom(a, "rm_a"), inRoom(b, "rm_a")]).toEqual([true, true, false]);
    expect([inRoom(shared, undefined), inRoom(a, undefined), inRoom(b, undefined)]).toEqual([true, true, true]);
    expect(forRoom([shared, a, b], "rm_b")).toEqual([shared, b]);
    expect(forRoom([shared, a, b], undefined)).toEqual([shared, a, b]);
    expect([sameRoom(shared, undefined), sameRoom(a, undefined), sameRoom(a, "rm_a"), sameRoom(shared, "rm_a")]).toEqual([true, false, true, false]);
  });

  it("words the sheet's sign", () => {
    expect(roomWords({ room: "rm_a", roomName: "Client Atlas" })).toBe("Room: Client Atlas");
    expect(roomWords({ room: "rm_a" })).toBe("In one room");
    expect(roomWords({})).toBeUndefined();
  });
});

describe("the engine in a Room", () => {
  it("tags what a run in a Room saves, and a run in Room A cannot read Room B's notes", async () => {
    const { e } = make();
    await e.save({ text: "The staging server is called Orion" }, BASE, agent());
    const a = await e.save({ text: "Atlas pays for 400 seats at 12% off" }, ATLAS, agent());
    const b = await e.save({ text: "Birch was last quoted 9% off for 250 seats" }, BIRCH, agent({ runId: "run_2" }));
    expect(a.item).toMatchObject({ room: "rm_atlas001", roomName: "Client Atlas", status: "active" });
    expect(b.item).toMatchObject({ room: "rm_birch001", roomName: "Client Birch" });

    expect(texts(await e.items(ATLAS))).toEqual(["Atlas pays for 400 seats at 12% off", "The staging server is called Orion"]);
    expect(texts(await e.items(BIRCH))).toEqual(["Birch was last quoted 9% off for 250 seats", "The staging server is called Orion"]);
    // Recall, the prompt's selection and the files the agent reads all go through the same wall.
    expect((await e.recall("seats off", ATLAS)).map((h) => h.item.text)).toEqual(["Atlas pays for 400 seats at 12% off"]);
    expect((await e.select("Birch quote", ATLAS)).items.map((i) => i.text)).not.toContain("Birch was last quoted 9% off for 250 seats");
    expect(JSON.stringify(await e.files(ATLAS))).not.toContain("Birch");
    // No Room (the lab off, or the person's own sheet): everything, as before.
    expect(texts(await e.items(BASE))).toHaveLength(3);
  });

  it("reads items stored before tags existed as shared", async () => {
    const { e, kv } = make();
    const old: Partial<MemoryItem> = { id: "m_old", type: "fact", text: "The office is in Leeds", scope: "workspace", author: "person", source: { kind: "sheet", at: T0 }, chats: [], origin: {}, createdAt: T0, updatedAt: T0, validFrom: T0, uses: 0, importance: 3, status: "active", pinned: false };
    await kv.set(KEY.migrated, { at: T0 });
    await kv.set(KEY.ws, { v: 2, items: [old], log: [] });
    expect(texts(await e.items(ATLAS))).toEqual(["The office is in Leeds"]);
    expect(texts(await e.items(BIRCH))).toEqual(["The office is in Leeds"]);
    // And a save with no Room writes no tag, so the stored shape is what it was.
    const plain = await e.save({ text: "Stand-up is at nine" }, BASE, person);
    expect(plain.item && "room" in plain.item).toBe(false);
  });

  it("does not confirm, replace or forget another Room's note from inside a Room", async () => {
    const { e } = make();
    await e.save({ text: "Renewal is on 1 June" }, BIRCH, person);
    // The same words in Atlas are Atlas's own note, not a confirmation of Birch's.
    const again = await e.save({ text: "Renewal is on 1 June" }, ATLAS, person);
    expect(again.status).toBe("saved");
    expect(again.item?.room).toBe("rm_atlas001");
    expect(await e.forget("Renewal is on 1 June", ATLAS)).toMatchObject({ removed: [{ room: "rm_atlas001" }] });
    expect(texts(await e.items(BIRCH))).toEqual(["Renewal is on 1 June"]);
    expect((await e.forget("Renewal", ATLAS)).removed).toEqual([]);
  });

  it("keeps another Room's words out of the history: a tidy in Atlas leaves Birch a log with none of Atlas's lines", async () => {
    const { e, advance } = make();
    const a = await e.save({ text: "Atlas pays 12% under list and renews in June" }, ATLAS, agent({ runId: "run_a" }));
    await e.save({ text: "Birch pays 9% under list" }, BIRCH, agent({ runId: "run_b" }));
    advance(1);
    await e.dreamApply({ ops: [{ op: "rewrite", id: a.item?.id ?? "", text: "Atlas pays 12% under list" }], pages: {} }, ATLAS, { run: "d1" });
    const ids = (cs: { changes: { itemId: string }[] }[]) => cs.flatMap((c) => c.changes.map((x) => x.itemId));
    const birch = await e.history(BIRCH);
    expect(JSON.stringify(birch)).not.toMatch(/Atlas|12%/);
    expect(ids(birch)).not.toContain(a.item?.id);
    // Atlas's own log does show its note, so the filter is what hides it from Birch.
    expect(ids(await e.history(ATLAS))).toContain(a.item?.id);
    expect(JSON.stringify(await e.files(BIRCH))).not.toMatch(/Atlas|12%/);
  });

  it("records a finished task in its Room, and rolls each Room's tasks into its own digest", async () => {
    const { e, advance } = make();
    await e.recordTask({ prompt: "Compare Atlas pricing", outcome: "Done", runId: "r1", chatId: "c1" }, ATLAS);
    await e.recordTask({ prompt: "Plan the offsite", outcome: "Done", runId: "r2", chatId: "c1" }, BASE);
    expect((await e.items(BIRCH)).map((i) => i.text)).toEqual(["Plan the offsite"]);
    advance(2);
    const all = await e.items(BASE, { all: true });
    const digests = all.filter((i) => i.digest);
    expect(digests).toHaveLength(2);
    const atlasDigest = digests.find((d) => d.room === "rm_atlas001");
    expect(atlasDigest?.detail).toContain("Compare Atlas pricing");
    expect(digests.find((d) => !d.room)?.detail).not.toContain("Atlas");
    expect(JSON.stringify(await e.items(BIRCH, { all: true }))).not.toContain("Atlas");
  });

  it("tidies one compartment at a time: a pass in a Room sees only that Room's notes, a pass with none only the shared ones", async () => {
    const { e } = make();
    await e.save({ text: "Shared fact one" }, BASE, agent({ runId: "run_s" }));
    await e.save({ text: "Atlas fact one" }, ATLAS, agent({ runId: "run_a1" }));
    await e.save({ text: "Atlas fact two" }, ATLAS, agent({ runId: "run_a2" }));
    await e.save({ text: "Birch fact one" }, BIRCH, agent({ runId: "run_b" }));
    expect(texts(await e.dreamPool(ATLAS))).toEqual(["Atlas fact one", "Atlas fact two"]);
    expect(texts(await e.dreamPool(BASE))).toEqual(["Shared fact one"]);
    const pool = await e.dreamPool(ATLAS);
    const birch = (await e.items(BIRCH)).find((i) => i.room === "rm_birch001")!;
    const r = await e.dreamApply({ ops: [{ op: "merge", ids: pool.map((i) => i.id), text: "Atlas facts one and two" }, { op: "merge", ids: [pool[0].id, birch.id], text: "Mixed" }], pages: { workspace: "Atlas facts one and two." } }, ATLAS, { run: "d1", shown: [...pool.map((i) => i.id), birch.id] });
    expect(r.dropped.map((d) => d.why)).toEqual(["it names a note that was not shown"]);
    expect(r.applied).toHaveLength(1);
    expect(r.pages).toEqual([]);
    expect(texts(await e.items(ATLAS))).toContain("Atlas facts one and two");
    expect((await e.items(ATLAS)).find((i) => i.text === "Atlas facts one and two")?.room).toBe("rm_atlas001");
    expect(texts(await e.items(BIRCH))).toEqual(["Birch fact one", "Shared fact one"]);
  });
});

describe("a run in a Room", () => {
  const notes = action("notes.create.v1", "local", "notes");
  const memoryActions = [{ ...action("agent.memory.remember.v1", "local", "agent"), appId: "dev.mini.agent" }, { ...action("agent.memory.recall.v1", "none", "agent"), appId: "dev.mini.agent" }];

  it("reads shared notes and its Room's into the prompt, never another Room's, and keeps the Room on the run", async () => {
    const p = new FakePlatform({ actions: [notes, ...memoryActions], script: [[text("ok"), done()], [text("ok"), done()]] });
    const e = new MemoryEngine({ kv: p.store, now: () => 1000 });
    await e.save({ text: "The staging server is called Orion" }, {}, person);
    await e.save({ text: "Atlas renews on 1 June" }, { room: "rm_atlas001", roomName: "Client Atlas" }, person);
    await e.save({ text: "Birch renews on 3 March" }, { room: "rm_birch001", roomName: "Client Birch" }, person);
    const r = await runTurn(p, { text: "When does it renew?", options: opts({ context: { room: "rm_atlas001", roomName: "Client Atlas" } }) });
    const sys = p.requests[0].system ?? "";
    expect(sys).toContain("Orion");
    expect(sys).toContain("Atlas renews on 1 June");
    expect(sys).not.toContain("Birch");
    expect(r.run.context).toMatchObject({ room: "rm_atlas001", roomName: "Client Atlas" });
    // A run with no Room (the lab off) is unchanged: it reads every note.
    await runTurn(p, { text: "When does it renew?", options: opts() });
    expect(p.requests[1].system ?? "").toContain("Birch renews on 3 March");
  });
});

describe("the memory actions a run calls", () => {
  function ctxWith(kv: Map<string, unknown>, task: string) {
    return {
      actor: { kind: "agent" as const, runId: task, appId: "dev.mini.agent" },
      task,
      context: { workspace: "local:w" },
      settings: {},
      log() {},
      async invoke() { throw new Error("no"); },
      async cap(cap: string, op: string, args: { key: string; value?: unknown } = { key: "" }) {
        const store = cap === "storage.kv" ? kv : undefined;
        if (store && op === "get") return { value: store.has(args.key) ? JSON.parse(JSON.stringify(store.get(args.key))) : undefined };
        if (store && op === "set") return void store.set(args.key, JSON.parse(JSON.stringify(args.value)));
        if (store && op === "delete") return void store.delete(args.key);
        throw Object.assign(new Error(`unexpected ${cap}/${op}`), { code: "not_found" });
      },
    };
  }
  const runIn = (id: string, context: unknown) => ({ id, conversationId: `c_${id}`, sources: [], steps: [], segments: [], context });

  it("take the Room from the run's record: a run in Room A saves into A and cannot recall Room B's", async () => {
    const kv = new Map<string, unknown>();
    kv.set("run:run_a", runIn("run_a", { workspace: "local:w", room: "rm_atlas001", roomName: "Client Atlas" }));
    kv.set("run:run_b", runIn("run_b", { workspace: "local:w", room: "rm_birch001", roomName: "Client Birch" }));
    kv.set("run:run_0", runIn("run_0", { workspace: "local:w" }));
    expect(await worker["agent.memory.remember.v1"]({ text: "Atlas pays 12% under list" }, ctxWith(kv, "run_a") as never)).toMatchObject({ status: "saved" });
    expect(await worker["agent.memory.remember.v1"]({ text: "Birch pays 9% under list" }, ctxWith(kv, "run_b") as never)).toMatchObject({ status: "saved" });
    expect((await worker["agent.memory.recall.v1"]({ query: "under list" }, ctxWith(kv, "run_a") as never)).notes).toEqual(["Atlas pays 12% under list"]);
    expect((await worker["agent.memory.recall.v1"]({ query: "under list" }, ctxWith(kv, "run_b") as never)).notes).toEqual(["Birch pays 9% under list"]);
    expect((await worker["agent.memory.recall.v1"]({ query: "under list" }, ctxWith(kv, "run_0") as never)).notes.sort()).toEqual(["Atlas pays 12% under list", "Birch pays 9% under list"]);
  });

  it("fail closed when the run's record cannot be read: no Room must never mean every Room", async () => {
    const kv = new Map<string, unknown>();
    kv.set("run:run_a", runIn("run_a", { workspace: "local:w", room: "rm_atlas001", roomName: "Client Atlas" }));
    await worker["agent.memory.remember.v1"]({ text: "Atlas pays 12% under list" }, ctxWith(kv, "run_a") as never);
    const flaky = ctxWith(kv, "run_a");
    const cap = flaky.cap.bind(flaky);
    flaky.cap = async (c: string, op: string, args: { key: string; value?: unknown } = { key: "" }) => {
      if (args.key.startsWith("run:")) throw Object.assign(new Error("store unavailable"), { code: "unavailable" });
      return cap(c, op, args);
    };
    await expect(worker["agent.memory.recall.v1"]({ query: "under list" }, flaky as never)).rejects.toThrow();
    await expect(worker["agent.memory.remember.v1"]({ text: "Birch pays 9% under list" }, flaky as never)).rejects.toThrow();
    await expect(worker["agent.memory.forget.v1"]({ text: "Atlas pays 12% under list" }, flaky as never)).rejects.toThrow();
    await expect(worker["agent.memory.files.v1"]({ op: "list" }, flaky as never)).rejects.toThrow();
  });

  it("do not read the run's record for a call that has no run, so a store hiccup there changes nothing", async () => {
    const kv = new Map<string, unknown>();
    const person = ctxWith(kv, "none");
    const cap = person.cap.bind(person);
    const noRun = {
      ...person,
      actor: { kind: "user" as const, appId: "dev.mini.agent" },
      task: undefined,
      cap: async (c: string, op: string, args: { key: string; value?: unknown } = { key: "" }) => {
        if (args.key.startsWith("run:") || args.key.startsWith("conv:")) throw Object.assign(new Error("store unavailable"), { code: "unavailable" });
        return cap(c, op, args);
      },
    };
    expect(await worker["agent.memory.remember.v1"]({ text: "The staging server is called Orion" }, noRun as never)).toMatchObject({ status: "saved" });
    expect((await worker["agent.memory.recall.v1"]({ query: "staging server" }, noRun as never)).notes).toEqual(["The staging server is called Orion"]);
  });

  it("keep every verb inside the run's Room: recall, files (list, read, grep, log, show) and forget never touch another Room's note; off, on, off reads as before", async () => {
    const kv = new Map<string, unknown>();
    kv.set("run:run_a", runIn("run_a", { workspace: "local:w", room: "rm_atlas001", roomName: "Client Atlas" }));
    kv.set("run:run_b", runIn("run_b", { workspace: "local:w", room: "rm_birch001", roomName: "Client Birch" }));
    kv.set("run:run_0", runIn("run_0", { workspace: "local:w" }));
    const call = (verb: string, input: unknown, run: string) => (worker as unknown as Record<string, (i: unknown, c: never) => Promise<Record<string, unknown>>>)[verb](input, ctxWith(kv, run) as never);
    // A note written with the lab off (no Room) is shared; the two Rooms then write their own.
    await call("agent.memory.remember.v1", { text: "The staging server is called Orion" }, "run_0");
    await call("agent.memory.remember.v1", { text: "Atlas pays 12% under list" }, "run_a");
    await call("agent.memory.remember.v1", { text: "Birch pays 9% under list" }, "run_b");
    const seen = async (run: string) => JSON.stringify([
      await call("agent.memory.recall.v1", { query: "" }, run),
      await call("agent.memory.recall.v1", { query: "Atlas pays under list", includeDormant: true }, run),
      await call("agent.memory.files.v1", { op: "list" }, run),
      await call("agent.memory.files.v1", { op: "grep", pattern: "atlas|12%" }, run),
      await call("agent.memory.files.v1", { op: "log" }, run),
    ]);
    const atlasId = ((await call("agent.memory.recall.v1", { query: "Atlas pays" }, "run_a")).items as { id: string }[])[0].id;
    // Birch's view never carries Atlas's words, id or Room name, through any read verb.
    const birch = await seen("run_b");
    expect(birch).not.toMatch(/Atlas|12%/);
    expect(birch).not.toContain(atlasId);
    expect(birch).toContain("Birch pays 9%");
    // Reading Atlas's note by id comes back empty-handed for Birch (a plain save makes no commit; the engine test below covers the log).
    await expect(call("agent.memory.files.v1", { op: "read", path: atlasId }, "run_b")).rejects.toThrow(/no file/i);
    // Birch cannot forget it, by id or by words; the note is still there for Atlas.
    for (const ref of [{ id: atlasId }, { text: "Atlas pays 12% under list" }]) expect(await call("agent.memory.forget.v1", ref, "run_b")).toMatchObject({ removed: [] });
    expect((await call("agent.memory.recall.v1", { query: "Atlas pays" }, "run_a")).notes).toEqual(["Atlas pays 12% under list"]);
    // Lab off: a run with no Room reads everything as before. On again: Birch is walled in again and nothing was lost.
    expect(((await call("agent.memory.recall.v1", { query: "under list" }, "run_0")).notes as string[]).sort()).toEqual(["Atlas pays 12% under list", "Birch pays 9% under list"]);
    expect(await seen("run_b")).toBe(birch);
    expect((await call("agent.memory.recall.v1", { query: "Atlas pays" }, "run_a")).notes).toEqual(["Atlas pays 12% under list"]);
  });
});
