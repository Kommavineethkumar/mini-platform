// `agent.page.links.v1` (core/page-links.ts): which chats a web page is part of, the chats that are never named (the same walls as
// `@chat`, and more), who may ask, and what one answer may cost. The worker is driven the way the host drives it.
import { describe, expect, it, vi } from "vitest";
import { parsePageLinks } from "@mini/sdk/page-links";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { chatPageLinks, LINK_CHATS, LINK_CHAT_MS, LINK_MS } from "../src/core/page-links";
import { HALLWAY_ROOM } from "../src/core/memory/rooms";
import { convSummary, tombstoneKey } from "../src/core/store";
import type { Conversation, Run, Source, Step } from "../src/core/types";

const T = Date.UTC(2026, 11, 8, 12), DAY = 86_400_000;
const BROWSER = { kind: "app", appId: "dev.mini.browser" };
const WS = "local:ws_1";
const url = (name: string) => `https://example.com/${name}`;

const run = (id: string, conversationId: string, o: Partial<Run> = {}): Run => ({
  id, conversationId, title: "t", prompt: "p", status: "done", startedAt: T, mode: "ask", research: false, maxSteps: 10,
  steps: [], segments: [], tokens: { input: 0, output: 0 }, grantsUsed: [], sources: [], origin: "ui", ...o,
}) as Run;
/** A chat of one message that names its own page, and the run that answered it. */
const chat = (id: string, o: Partial<Conversation> = {}, said = `See ${url(id)}`): Conversation => ({
  id, title: `Chat ${id}`, createdAt: T, updatedAt: T, history: [],
  items: [{ kind: "user", id: `${id}_u`, text: said, at: T }, { kind: "run", id: `${id}_i`, runId: `r_${id}`, at: T }], ...o,
}) as Conversation;
const step = (o: Record<string, unknown>): Step => ({ id: "s", kind: "tool", title: "Read", status: "ok", ...o }) as unknown as Step;

function world(chats: Conversation[], runs: Run[] = chats.map((c) => run(`r_${c.id}`, c.id)), over: Record<string, unknown> = {}) {
  const kv = new Map<string, unknown>();
  for (const c of chats) kv.set(`conv:${c.id}`, c);
  kv.set("conversations", chats.map(convSummary));
  for (const r of runs) kv.set(`run:${r.id}`, r);
  const calls: string[] = [];
  const copy = (key: string) => (kv.has(key) ? JSON.parse(JSON.stringify(kv.get(key))) : undefined);
  const ctx = {
    actor: BROWSER, context: { workspace: WS }, settings: {}, log() {}, async invoke() { throw new Error("no"); }, ...over,
    async cap(cap: string, op: string, a: { key: string; keys: string[] }) {
      calls.push(`${cap}/${op}`);
      if (cap === "storage.docs" && op === "search") return { keys: null };
      if (cap === "storage.kv" && op === "get") return { value: copy(a.key) };
      if (cap === "storage.kv" && op === "getMany") return { values: Object.fromEntries(a.keys.flatMap((k) => (kv.has(k) ? [[k, copy(k)]] : []))) };
      throw Object.assign(new Error(`may not ${cap}/${op}`), { code: "forbidden" });
    },
  };
  return { ctx: ctx as never, kv, calls };
}
const ask = async (w: { ctx: never }) => {
  const out = await worker["agent.page.links.v1"]({}, w.ctx);
  expect(parsePageLinks(JSON.parse(JSON.stringify(out)))).toEqual(out); // nothing is cut or dropped on the way
  return out;
};
const ids = async (w: { ctx: never }) => (await ask(w)).items.map((i) => i.id);

describe("the pages of a chat", () => {
  it("names what the person typed, what they attached and what a run read, under the chat's title", async () => {
    const sources: Source[] = [
      { url: url("read"), title: "Read", how: "read" }, { url: url("older-run") },
      { url: url("found"), how: "found" }, { url: url("linked"), how: "linked" }, { url: url("opened"), how: "opened" },
      { ref: { kind: "document", path: "a.pdf" }, how: "read" },
    ];
    const c = chat("c1", {
      title: "Trip plan", project: "Travel",
      items: [
        { kind: "user", id: "u", at: T, text: `Compare ${url("typed")}, please.`, attachments: [
          { kind: "page", label: "A page", from: { kind: "page", url: url("attached") } }, { kind: "page", label: "Handed over", url: url("handed") }, { kind: "file", label: "a.pdf", from: { kind: "document", path: "a.pdf" } },
        ] },
        { kind: "run", id: "i", runId: "r_c1", at: T }, { kind: "note", id: "n", text: `Summary of ${url("note")}`, at: T },
      ],
    });
    expect(await ask(world([c], [run("r_c1", "c1", { sources })]))).toEqual({ items: [{
      id: "c1", title: "Trip plan", kind: "Chat", sub: "Travel", updatedAt: T, open: { view: "main", params: { conversationId: "c1" } },
      pages: [url("read"), url("older-run"), url("typed"), url("attached"), url("handed")],
    }] });
  });

  it("needs no `URL`, which the host's workers do not have", async () => {
    const w = world([chat("c1")], [run("r_c1", "c1", { sources: [{ url: url("read"), how: "read" }, { url: url("found"), how: "found" }] })]);
    vi.stubGlobal("URL", undefined);
    try { expect((await ask(w)).items[0]?.pages).toEqual([url("read"), url("c1")]); } finally { vi.unstubAllGlobals(); }
  });

  it("leaves out a chat with no page, and changes nothing", async () => {
    const w = world([chat("c1"), chat("c2", {}, "Just words")]);
    const before = JSON.stringify([...w.kv]);
    expect(await ids(w)).toEqual(["c1"]);
    expect(JSON.stringify([...w.kv])).toBe(before);
    expect(new Set(w.calls)).toEqual(new Set(["storage.kv/get", "storage.kv/getMany", "storage.docs/search"]));
  });
});

describe("the chats that are never named", () => {
  it("an archived chat, a bot's, a mail thread's, a task's, and one being deleted", async () => {
    const w = world([chat("ok"), chat("old", { archived: true }), chat("bot", { bot: true, botRole: "Watcher" }), chat("mail", { mailOf: "bot" }), chat("work", { workOf: "bot" }), chat("gone")]);
    w.kv.set(tombstoneKey("gone"), { at: T, pending: true });
    expect(await ids(w)).toEqual(["ok"]);
  });

  it("the whole chat when any run used a private tab, ran Incognito or is kept in a Room, a sub-agent's included, or cannot be checked", async () => {
    const names = ["ok", "tab", "asked", "incognito", "room", "sub", "lost", "hallway"];
    const w = world(names.map((n) => chat(n)), [
      run("r_ok", "ok"),
      run("r_tab", "tab", { steps: [step({ output: { url: url("secret"), private: true } })], sources: [{ url: url("secret"), how: "read" }] }),
      run("r_asked", "asked", { steps: [step({ input: { private: true } })] }),
      run("r_incognito", "incognito", { context: { incognito: true } }),
      run("r_room", "room", { context: { room: "r_1", roomName: "Client" } }),
      run("r_sub", "sub", { steps: [step({ virtual: "delegate", subRunId: "r_child" })] }),
      run("r_child", "sub", { context: { room: "r_1" } }),
      run("r_hallway", "hallway", { context: { room: HALLWAY_ROOM.id } }),
    ]);
    const out = await ask(w);
    expect(out.items.map((i) => i.id)).toEqual(["ok", "hallway"]);
    expect(JSON.stringify(out)).not.toContain("secret");
  });

  it("with Customs on, a chat the person put in a Room; with it off, an old record holds nothing back", async () => {
    const w = world([chat("ok"), chat("walled")]);
    w.kv.set("customs:panes", { at: T, rooms: [{ id: "r_1", name: "Client", items: ["dev.mini.agent\u0000walled", "dev.mini.browser\u0000ok"] }] });
    expect(await ids(w)).toEqual(["ok", "walled"]);
    w.kv.set("customs:lab", { on: true, at: T });
    expect(await ids(w)).toEqual(["ok"]);
  });

  it("a chat filed under another project, or under a project of another workspace", async () => {
    const chats = () => [chat("loose"), chat("p1", { projectId: "p1", projectWorkspace: WS }), chat("p2", { projectId: "p2", projectWorkspace: WS }), chat("far", { projectId: "p1", projectWorkspace: "local:ws_2" })];
    expect(await ids(world(chats()))).toEqual(["loose"]);
    expect(await ids(world(chats(), undefined, { context: { workspace: WS, project: "p1" } }))).toEqual(["loose", "p1"]);
  });
});

it("answers nobody but the Browser acting for the person, and reads nothing for them", async () => {
  for (const who of [{ task: "r_1" }, { actor: { kind: "agent", appId: "dev.mini.browser" } }, { actor: { kind: "agent" }, task: "r_c1" }, { actor: { kind: "app", appId: "dev.mini.agent" } }, { actor: { kind: "app", appId: "dev.mini.notes" } }, { actor: { kind: "user" } }, { actor: { kind: "external" } }]) {
    const w = world([chat("c1")], undefined, who);
    expect(await ask(w)).toEqual({ items: [] });
    expect(w.calls).toEqual([]);
  }
});

describe("what one answer may cost", () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => chat(`c${i}`, { updatedAt: T - i * DAY }));
  /** Chats in memory, a clock that moves by what each read is said to take, and the chats read. */
  function timed(chats: Conversation[], ms: (id: string) => number, runsOf = (c: Conversation) => [run(`r_${c.id}`, c.id)]) {
    let clock = 0;
    const read: string[] = [], runs = new Map(chats.flatMap(runsOf).map((r) => [r.id, r]));
    const store = {
      listConversations: async () => chats.map(convSummary),
      getConversation: async (id: string) => { read.push(id); clock += ms(id); return chats.find((c) => c.id === id); },
      getRuns: async (want: readonly string[]) => { clock += want.length; return new Map(want.flatMap((id) => { const r = runs.get(id); return r ? [[id, r] as const] : []; })); },
      isDeleted: async () => false,
    };
    return { read, deps: { store, kv: { get: async () => undefined }, context: { workspace: WS }, now: () => clock }, spent: () => clock };
  }

  it("reads the newest chats up to its cap, and says there were more", async () => {
    const t = timed(many(LINK_CHATS + 5), () => 0);
    const out = await chatPageLinks(t.deps);
    expect(out.more).toBe(true);
    expect(out.items).toHaveLength(LINK_CHATS);
    expect(t.read.at(-1)).toBe(`c${LINK_CHATS - 1}`);
  });

  it("stops in time with what it has", async () => {
    const t = timed(many(50), () => 250);
    const out = await chatPageLinks(t.deps);
    expect(out.more).toBe(true);
    // The chat it was in the middle of has runs it did not get to check, so it is not named.
    expect(out.items.map((i) => i.id)).toEqual(t.read.slice(0, -1));
    expect(out.items.length).toBeGreaterThan(5);
    expect(t.read.length).toBeLessThanOrEqual(LINK_MS / 250);
    expect(t.spent()).toBeLessThan(LINK_MS + 300);
  });

  it("gives up on one endless chat, names nothing of it, and goes on to the next", async () => {
    const long = chat("long", { updatedAt: T + 1, items: Array.from({ length: LINK_CHAT_MS * 2 }, (_, i) => ({ kind: "run" as const, id: `i${i}`, runId: `x${i}`, at: T })).concat([{ kind: "user", id: "u", text: url("long"), at: T } as never]) });
    const t = timed([long, chat("next")], () => 0, (c) => (c.id === "long" ? c.items.flatMap((i) => (i.kind === "run" ? [run(i.runId, "long")] : [])) : [run(`r_${c.id}`, c.id)]));
    const out = await chatPageLinks(t.deps);
    expect(out).toMatchObject({ more: true, items: [{ id: "next" }] });
    expect(out.items).toHaveLength(1);
  });

  it("reads the chats the host's index says hold an address first, and the others after", async () => {
    const t = timed(many(4), () => 0);
    const asked: string[][] = [];
    await chatPageLinks({ ...t.deps, candidateKeys: async (words) => { asked.push([...words]); return ["conv:c2", "conv:c3"]; } });
    expect(asked).toEqual([["://"]]);
    expect(t.read).toEqual(["c2", "c3", "c0", "c1"]);
  });
});

it("is declared as the Browser finds it: read-only and answered by the worker", () => {
  expect(manifest.actions.find((a) => a.id === "agent.page.links.v1")).toMatchObject({ sideEffect: "none", handler: "worker" });
});
