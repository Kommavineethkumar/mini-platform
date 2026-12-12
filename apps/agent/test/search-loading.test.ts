import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { AgentStore, FENCE, K, MemoryKv, SEARCH_INDEX_MIN_CANDIDATES } from "../src/core/store";
import type { Conversation } from "../src/core/types";
import { batchKvReader } from "../src/platform/common";
import worker from "../src/worker";

const isConvKey = (k: string) => /^conv:c\d+$/.test(k);
const conv = (...ids: number[]) => ids.map((i) => K.conv(`c${i}`));

/** A MemoryKv that records the chat-record reads search makes: each `get`, each `getMany` batch, and how many `get`s overlap. */
class RecordingKv extends MemoryKv {
  gets: string[] = [];
  batches: string[][] = [];
  active = 0;
  peak = 0;
  failMany = false;
  declare getMany?: (keys: readonly string[]) => Promise<unknown[]>;
  constructor(withGetMany: boolean) {
    super();
    if (withGetMany) {
      this.getMany = async (keys) => {
        if (!keys.some(isConvKey)) return Promise.all(keys.map((k) => super.get(k)));
        this.batches.push([...keys]);
        if (this.failMany) throw new Error("storage unavailable");
        await new Promise<void>((resolve) => queueMicrotask(resolve));
        return Promise.all(keys.map((k) => super.get(k)));
      };
    }
  }
  override async get<T>(key: string): Promise<T | undefined> {
    if (!isConvKey(key)) return super.get<T>(key);
    this.gets.push(key);
    this.peak = Math.max(this.peak, ++this.active);
    try {
      await new Promise<void>((resolve) => queueMicrotask(resolve));
      return await super.get<T>(key);
    } finally { this.active--; }
  }
  reset() { this.gets = []; this.batches = []; this.peak = 0; }
}

async function fixture(withGetMany: boolean) {
  const kv = new RecordingKv(withGetMany);
  const store = new AgentStore(kv);
  for (let i = 0; i < 24; i++) {
    const conversation: Conversation = {
      id: `c${i}`, title: i === 2 ? "Needle title" : `Chat ${i}`,
      createdAt: i, updatedAt: i, items: [],
      history: [{ role: "assistant", content: "needle answer" }],
    };
    await store.saveConversation(conversation);
  }
  kv.reset();
  return { store, kv };
}

describe("without getMany (one get per chat)", () => {
  let f: Awaited<ReturnType<typeof fixture>>;
  beforeEach(async () => { f = await fixture(false); });

  it("overlaps no-match conversation reads in bounded batches", async () => {
    expect(await f.store.fullTextSearch("missing phrase")).toEqual([]);
    expect(f.kv.gets).toHaveLength(24);
    expect(f.kv.peak).toBe(8);
  });

  it("keeps title-first/newest ordering and reads no more than the remaining hit limit", async () => {
    expect((await f.store.fullTextSearch("needle", { limit: 3 })).map((h) => h.id)).toEqual(["c2", "c23", "c22"]);
    expect(f.kv.gets).toEqual(conv(2, 23, 22));
    expect(f.kv.peak).toBe(3);
  });
});

describe("with getMany (one round trip per batch)", () => {
  let f: Awaited<ReturnType<typeof fixture>>;
  beforeEach(async () => { f = await fixture(true); });

  it("reads 24 no-match candidates in three batches of eight and no single gets", async () => {
    expect(await f.store.fullTextSearch("missing phrase")).toEqual([]);
    expect(f.kv.batches.map((b) => b.length)).toEqual([8, 8, 8]);
    expect(f.kv.batches.flat()).toEqual(conv(...Array.from({ length: 24 }, (_, i) => 23 - i)));
    expect(f.kv.gets).toEqual([]);
  });

  it("keeps title-first/newest ordering and batches no more keys than the remaining hit limit", async () => {
    const hits = await f.store.fullTextSearch("needle", { limit: 3 });
    expect(hits.map((h) => h.id)).toEqual(["c2", "c23", "c22"]);
    expect(hits[1]).toMatchObject({ title: "Chat 23", preview: expect.stringContaining("needle answer") });
    expect(f.kv.batches).toEqual([conv(2, 23, 22)]);
    expect(f.kv.gets).toEqual([]);
  });

  it("shrinks the next batch to the hits still wanted", async () => {
    expect(await f.store.fullTextSearch("needle", { limit: 10 })).toHaveLength(10);
    expect(f.kv.batches).toEqual([conv(2, 23, 22, 21, 20, 19, 18, 17), conv(16, 15)]);
  });

  it("reads only the chats a caller scoped the search to", async () => {
    expect((await f.store.fullTextSearch("needle", { conversationIds: ["c5", "c7"] })).map((h) => h.id)).toEqual(["c7", "c5"]);
    expect(f.kv.batches).toEqual([conv(7, 5)]);
  });

  it("treats a fence-only stub as no record: a title match still hits, a body-only match does not", async () => {
    f.kv.data.set(K.conv("c2"), { [FENCE]: ["attempt-a"] });
    f.kv.data.set(K.conv("c23"), { [FENCE]: ["attempt-b"] });
    const hits = await f.store.fullTextSearch("needle", { limit: 3 });
    expect(hits.map((h) => h.id)).toEqual(["c2", "c22", "c21"]);
    expect(f.kv.batches).toEqual([conv(2, 23, 22), conv(21)]);
  });

  it("recovers both scoped conversations when a batch loses the first chat", async () => {
    f.kv.getMany = batchKvReader(async keys => ({ values: keys.slice(1).map(k => f.kv.data.get(k)) }), k => f.kv.get(k));
    const hits = await f.store.fullTextSearch("needle", { conversationIds: ["c5", "c7"] });
    expect(hits.map(hit => hit.id)).toEqual(["c7", "c5"]);
    expect(f.kv.gets).toEqual(conv(7, 5));
  });

  it("surfaces a chat-record read failure instead of reporting no matches", async () => {
    f.kv.failMany = true;
    await expect(f.store.fullTextSearch("missing phrase")).rejects.toThrow("storage unavailable");
    expect(f.kv.batches).toEqual([conv(23, 22, 21, 20, 19, 18, 17, 16)]);
  });
});

/** The chats that say "harbor" or "manifest"; every other chat is "Chat <i>" saying "nothing here". Newest is the highest number. */
const SPECIAL: Record<number, { title?: string; body?: string; bot?: boolean }> = {
  30: { title: "Harbor manifest" }, // both words in the title: a hit whatever its record holds
  20: { title: "Manifest plans", body: "harbor totals" }, // one word only in the title, the other only in the record
  10: { body: "harbor manifest review" }, // both words only in the record
  12: { body: "manifest only" }, // the indexed word without the other: read, not a hit
  15: { body: "harbor manifest", bot: true },
  38: { body: "harbor manifest" },
  8: { body: "harbor manifest" }, // its record is a fence-only stub by the time of the search
};
/** What an index of the records answers for "manifest": every record holding it (c20 holds it only in its title), the
 * stub it has not dropped yet, and a chat that is no longer listed. */
const MANIFEST_KEYS = [...conv(38, 15, 12, 10, 8), "conv:ghost"];
const ids = (count: number) => Array.from({ length: count }, (_, i) => `c${i}`);

async function indexedFixture(count = 40) {
  const kv = new RecordingKv(true);
  const store = new AgentStore(kv);
  for (let i = 0; i < count; i++) {
    const spec = SPECIAL[i] ?? {};
    const conversation: Conversation = {
      id: `c${i}`, title: spec.title ?? `Chat ${i}`,
      createdAt: i, updatedAt: i, items: [],
      history: [{ role: "assistant", content: spec.body ?? "nothing here" }],
      ...(spec.bot ? { bot: true } : {}),
    };
    await store.saveConversation(conversation);
  }
  kv.data.set(K.conv("c8"), { [FENCE]: ["attempt-a"] });
  kv.reset();
  return { store, kv };
}

/** A candidate lookup that records the words of each request and answers `answer`. */
function lookup(answer: readonly string[] | undefined | Error) {
  const requests: string[][] = [];
  const candidateKeys = async (words: readonly string[]) => {
    requests.push([...words]);
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return { requests, candidateKeys };
}

describe("with a candidate lookup (the host's index of chat records)", () => {
  let f: Awaited<ReturnType<typeof indexedFixture>>;
  it("uses the view's indexed storage for chat sidebar search", async () => {
    const { kv } = await indexedFixture();
    const { candidateKeys, requests } = lookup(MANIFEST_KEYS);
    const view = new AgentStore(kv, { candidateKeys });
    expect((await view.searchConversations("harbor manifest")).map((hit) => hit.id)).toEqual([
      "c30", "c38", "c20", "c15", "c10",
    ]);
    expect(requests).toEqual([["harbor", "manifest"]]);
    expect(kv.batches.flat()).toHaveLength(7);
  });
  beforeEach(async () => { f = await indexedFixture(); });

  it("asks only above a fixed number of chats still to read", () => {
    expect(SEARCH_INDEX_MIN_CANDIDATES).toBe(32);
  });

  it("asks once, reads only title matches and the candidates, and returns what a full read returns", async () => {
    const full = await f.store.fullTextSearch("Harbor manifest");
    expect(f.kv.batches.flat()).toHaveLength(40);
    f.kv.reset();

    const index = lookup(MANIFEST_KEYS);
    const hits = await f.store.fullTextSearch("Harbor manifest", { candidateKeys: index.candidateKeys });
    expect(index.requests).toEqual([["harbor", "manifest"]]);
    expect(hits).toEqual(full);
    expect(hits.map((h) => h.id)).toEqual(["c30", "c38", "c20", "c15", "c10"]);
    expect(hits[2]).toMatchObject({ title: "Manifest plans", preview: expect.stringContaining("harbor totals") });
    expect(f.kv.batches).toEqual([conv(30, 38, 20, 15, 12, 10, 8)]);
    expect(f.kv.gets).toEqual([]);
  });

  it("never reads a candidate outside the caller's scope", async () => {
    const index = lookup(MANIFEST_KEYS);
    const scope = { includeBots: false, conversationIds: ids(40).filter((id) => id !== "c38") };
    const full = await f.store.fullTextSearch("harbor manifest", scope);
    f.kv.reset();
    const hits = await f.store.fullTextSearch("harbor manifest", { ...scope, candidateKeys: index.candidateKeys });
    expect(index.requests).toHaveLength(1);
    expect(hits).toEqual(full);
    expect(hits.map((h) => h.id)).toEqual(["c30", "c20", "c10"]);
    expect(f.kv.batches).toEqual([conv(30, 20, 12, 10, 8)]);
  });

  it("does not ask for a blank query, when title matches fill the limit, or for 32 chats or fewer left to read", async () => {
    const index = lookup(MANIFEST_KEYS);
    expect(await f.store.fullTextSearch("   ", { candidateKeys: index.candidateKeys })).toEqual([]);
    expect(f.kv.batches).toEqual([]);

    expect((await f.store.fullTextSearch("harbor manifest", { limit: 1, candidateKeys: index.candidateKeys })).map((h) => h.id)).toEqual(["c30"]);
    expect(f.kv.batches).toEqual([conv(30)]);
    f.kv.reset();

    // c0..c32 is 33 chats: one title match and 32 left to read.
    const atCut = await f.store.fullTextSearch("harbor manifest", { conversationIds: ids(SEARCH_INDEX_MIN_CANDIDATES + 1), candidateKeys: index.candidateKeys });
    expect(atCut.map((h) => h.id)).toEqual(["c30", "c20", "c15", "c10"]);
    expect(f.kv.batches.flat()).toHaveLength(33);
    expect(index.requests).toEqual([]);
    f.kv.reset();

    // One more chat in scope (c33) and the lookup is asked, once.
    const pastCut = await f.store.fullTextSearch("harbor manifest", { conversationIds: ids(SEARCH_INDEX_MIN_CANDIDATES + 2), candidateKeys: index.candidateKeys });
    expect(pastCut).toEqual(atCut);
    expect(index.requests).toEqual([["harbor", "manifest"]]);
    expect(f.kv.batches).toEqual([conv(30, 20, 15, 12, 10, 8)]);
  });

  it("trusts an empty candidate list (no record is read) and reads every chat when there is no answer", async () => {
    const empty = lookup([]);
    expect(await f.store.fullTextSearch("missing phrase", { candidateKeys: empty.candidateKeys })).toEqual([]);
    expect(empty.requests).toEqual([["missing", "phrase"]]);
    expect(f.kv.batches).toEqual([]);

    const none = lookup(undefined);
    expect(await f.store.fullTextSearch("missing phrase", { candidateKeys: none.candidateKeys })).toEqual([]);
    expect(none.requests).toEqual([["missing", "phrase"]]);
    expect(f.kv.batches.map((b) => b.length)).toEqual([8, 8, 8, 8, 8]);
    expect(f.kv.gets).toEqual([]);
  });

  it("keeps a chat with any word in its title even when the candidate list is empty", async () => {
    const empty = lookup([]);
    expect((await f.store.fullTextSearch("harbor manifest", { candidateKeys: empty.candidateKeys })).map((h) => h.id)).toEqual(["c30", "c20"]);
    expect(empty.requests).toHaveLength(1);
    expect(f.kv.batches).toEqual([conv(30, 20)]);
  });

  it("surfaces a lookup failure before reading any chat", async () => {
    const denied = lookup(new Error("That document collection is unavailable to this app."));
    await expect(f.store.fullTextSearch("harbor manifest", { candidateKeys: denied.candidateKeys })).rejects.toThrow("unavailable to this app");
    expect(denied.requests).toHaveLength(1);
    expect(f.kv.batches).toEqual([]);
  });
});

describe("cold candidate lookup during a long search", () => {
  async function timedReads(count = 80, elapsedPerBatch = 1_000) {
    const f = await indexedFixture(count);
    const read = f.kv.getMany;
    if (!read) throw new Error("The search fixture needs batch reads");
    let now = Date.now();
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
    f.kv.getMany = async (keys) => {
      const values = await read(keys);
      if (keys.some(isConvKey)) now += elapsedPerBatch;
      return values;
    };
    return { ...f, clock };
  }

  it("rechecks the index once and narrows only the unread chats", async () => {
    const { store, kv, clock } = await timedReads();
    const index = vi.fn(async () => kv.batches.length ? MANIFEST_KEYS : undefined);
    try {
      const found = await store.fullTextSearch("harbor manifest", { candidateKeys: index });
      expect(found.map((hit) => hit.id)).toEqual(["c30", "c38", "c20", "c15", "c10"]);
      expect(index).toHaveBeenCalledTimes(2);
      expect(kv.batches).toEqual([conv(30, 79, 78, 77, 76, 75, 74, 73), conv(38, 20, 15, 12, 10, 8)]);
    } finally {
      clock.mockRestore();
    }
  });

  it("finishes the scan when the retry fails", async () => {
    const { store, kv, clock } = await timedReads();
    const index = vi.fn(async () => {
      if (kv.batches.length) throw new Error("Index went away");
      return undefined;
    });
    try {
      const found = await store.fullTextSearch("harbor manifest", { candidateKeys: index });
      expect(found.map((hit) => hit.id)).toEqual(["c30", "c38", "c20", "c15", "c10"]);
      expect(index).toHaveBeenCalledTimes(2);
      const sorted = Array.from({ length: 80 }, (_, i) => 79 - i).filter((i) => i !== 30);
      expect(kv.batches.flat()).toEqual(conv(30, ...sorted));
    } finally {
      clock.mockRestore();
    }
  });

  it.each([[80, 0], [40, 1_000]])("skips the retry with %i chats and %i ms per batch", async (count, elapsedPerBatch) => {
    const { store, clock } = await timedReads(count, elapsedPerBatch);
    const index = vi.fn(async () => undefined);
    try {
      const found = await store.fullTextSearch("harbor manifest", { candidateKeys: index });
      expect(found.map((hit) => hit.id)).toEqual(["c30", "c38", "c20", "c15", "c10"]);
      expect(index).toHaveBeenCalledTimes(1);
    } finally {
      clock.mockRestore();
    }
  });

  it("finishes a broad query as soon as it has enough hits", async () => {
    const { store, kv, clock } = await timedReads();
    const index = vi.fn(async () => undefined);
    try {
      const found = await store.fullTextSearch("nothing here", { limit: 3, candidateKeys: index });
      expect(found.map((hit) => hit.id)).toEqual(["c79", "c78", "c77"]);
      expect(index).toHaveBeenCalledTimes(1);
      expect(kv.batches).toEqual([conv(79, 78, 77)]);
    } finally {
      clock.mockRestore();
    }
  });
});

describe("agent.conversations.search.v1 over storage.docs", () => {
  /** A host over `data`: `storage.kv` reads, and `storage.docs/search` answered by `docs`. Any other call fails. */
  function hostCtx(data: Map<string, unknown>, docs: (args: unknown) => unknown) {
    const calls: { cap: string; op: string; args: unknown }[] = [];
    const ctx: WorkerCtx = {
      actor: { kind: "user" },
      context: { workspace: "local:ws_1" },
      settings: {},
      log() {},
      async invoke() { throw new Error("unused"); },
      async cap<T>(cap: string, op: string, args?: unknown): Promise<T> {
        calls.push({ cap, op, args });
        if (cap === "storage.kv" && op === "get") return { value: data.get((args as { key: string }).key) } as T;
        if (cap === "storage.kv" && op === "getMany") {
          const { keys } = args as { keys: string[] };
          return { values: Object.fromEntries(keys.filter((key) => data.has(key)).map((key) => [key, data.get(key)])) } as T;
        }
        if (cap === "storage.docs" && op === "search") return docs(args) as T;
        throw Object.assign(new Error(`unexpected ${cap}/${op}`), { code: "not_found" });
      },
    };
    const docsCalls = () => calls.filter((c) => c.cap === "storage.docs").map((c) => ({ op: c.op, args: c.args }));
    const chatReads = () => calls.filter((c) => c.cap === "storage.kv")
      .flatMap((c) => c.op === "getMany" ? (c.args as { keys: string[] }).keys : [(c.args as { key: string }).key])
      .filter(isConvKey);
    return { ctx, docsCalls, chatReads };
  }
  const search = async (host: ReturnType<typeof hostCtx>, input: { q: string; limit?: number; includeBots?: boolean }) =>
    (await worker["agent.conversations.search.v1"](input, host.ctx)).conversations.map((c) => c.id);
  const fail = (message: string) => () => { throw new Error(message); };

  it("sends one search for the conversations collection and reads only the chats it names plus title matches", async () => {
    const { kv } = await indexedFixture();
    const host = hostCtx(kv.data, () => ({ keys: MANIFEST_KEYS }));
    expect(await search(host, { q: "Harbor manifest" })).toEqual(["c30", "c38", "c20", "c15", "c10"]);
    expect(host.docsCalls()).toEqual([{ op: "search", args: { collection: "conversations", term: "manifest" } }]);
    expect(host.chatReads()).toEqual(conv(30, 38, 20, 15, 12, 10, 8));

    const noBots = hostCtx(kv.data, () => ({ keys: MANIFEST_KEYS }));
    expect(await search(noBots, { q: "harbor manifest", includeBots: false })).toEqual(["c30", "c38", "c20", "c10"]);
    expect(noBots.docsCalls()).toHaveLength(1);
    expect(noBots.chatReads()).toEqual(conv(30, 38, 20, 12, 10, 8));
  });

  it.each([
    ["an index that is not ready", () => ({ keys: null })],
    ["a Mini without storage.docs", fail("Unknown capability storage.docs.")],
    ["a Mini whose storage.docs has no search", fail("storage.docs has no operation search.")],
    ["a Mini that does not know the op", fail("Unknown capability op storage.docs/search")],
  ])("reads every chat on %s, with the same hits", async (_name, docs) => {
    const { kv } = await indexedFixture();
    const host = hostCtx(kv.data, docs);
    expect(await search(host, { q: "harbor manifest" })).toEqual(["c30", "c38", "c20", "c15", "c10"]);
    expect(host.docsCalls()).toHaveLength(1);
    expect(host.chatReads()).toHaveLength(40);
  });

  it("surfaces a refusal or a storage failure instead of searching without the index", async () => {
    const { kv } = await indexedFixture();
    for (const message of ["That document collection is unavailable to this app.", "storage unavailable"]) {
      const host = hostCtx(kv.data, fail(message));
      await expect(search(host, { q: "harbor manifest" })).rejects.toThrow(message);
      expect(host.docsCalls()).toHaveLength(1);
      expect(host.chatReads()).toEqual([]);
    }
  });

  it("sends no search for a blank query, a workspace of few chats, or title matches that fill the limit", async () => {
    const docs = () => ({ keys: MANIFEST_KEYS });
    const few = hostCtx((await indexedFixture(33)).kv.data, docs);
    expect(await search(few, { q: "harbor manifest" })).toEqual(["c30", "c20", "c15", "c10"]);
    expect(few.docsCalls()).toEqual([]);

    const many = hostCtx((await indexedFixture()).kv.data, docs);
    expect(await search(many, { q: "   " })).toEqual([]);
    expect(await search(many, { q: "harbor manifest", limit: 1 })).toEqual(["c30"]);
    expect(many.docsCalls()).toEqual([]);
    expect(many.chatReads()).toEqual(conv(30));
  });
});
