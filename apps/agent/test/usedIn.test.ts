// "Used in" (core/usedIn.ts): the chats whose answer rests on a page or a PDF, through `agent.kept.about.v1` with a `source`. What
// counts as resting on it, where a row opens, and who and what is left out.
import { describe, expect, it } from "vitest";
import { parseKeptAbout } from "@mini/sdk/kept";
import { LOOK_MS, RUNS_MOST, answerParam, chatsUsing } from "../src/core/usedIn";
import { tombstoneKey } from "../src/core/store";
import worker from "../src/worker";

const NOTES = { kind: "app", appId: "dev.mini.notes" };
const PAGE = "https://www.example.com/quay", KEY = "page:example.com/quay", PDF = "document:papers/tides.pdf";
const run = (id: string, chat: string, at: number, sources: unknown[], o: Record<string, unknown> = {}) => ({
  id, conversationId: chat, title: "t", status: "done", startedAt: at, steps: [], segments: [{ type: "thinking", text: "hm" }, { type: "text", text: `## Answer\n\nFrom **${id}**: raise the wall.` }], sources, ...o,
});
const read = { url: PAGE, title: "Quay walls", how: "read" };
type R = ReturnType<typeof run>;

function stored(runs: R[], chats: Record<string, { title?: string; items?: string[] }> = {}) {
  const kv = new Map<string, unknown>([["runs", runs.map(({ id, conversationId, startedAt, ...r }) => ({ id, conversationId, startedAt, ...("parentRunId" in r ? { parentRunId: r.parentRunId } : {}) }))]]);
  for (const r of runs) kv.set(`run:${r.id}`, r);
  for (const id of new Set(runs.map((r) => r.conversationId))) {
    const c = chats[id] ?? {};
    kv.set(`conv:${id}`, { id, title: c.title ?? `Chat ${id}`, items: (c.items ?? runs.filter((r) => r.conversationId === id).map((r) => r.id)).map((r) => ({ kind: "run", id: `i_${r}`, runId: r, at: 1 })) });
  }
  return kv;
}
function ctxOf(kv: Map<string, unknown>, o: Record<string, unknown> = {}) {
  return {
    actor: NOTES, context: { workspace: "w1" }, settings: {}, log() {},
    async cap(cap: string, op: string, args: { key?: string; keys?: string[] }) {
      if (cap === "storage.person") throw Object.assign(new Error("none"), { code: "not_found" });
      if (cap === "storage.kv" && op === "get") return { value: structuredClone(kv.get(args.key ?? "")) };
      if (cap === "storage.kv" && op === "getMany") return { values: Object.fromEntries((args.keys ?? []).filter((k) => kv.has(k)).map((k) => [k, structuredClone(kv.get(k))])) };
      throw Object.assign(new Error(`unexpected ${cap}/${op}`), { code: "forbidden" });
    },
    ...o,
  } as never;
}
const about = async (kv: Map<string, unknown>, source: string | undefined = KEY, o: Record<string, unknown> = {}, limit = 5) => {
  const raw = await worker["agent.kept.about.v1"]({ subject: { kind: "page", url: PAGE }, limit, ...(source ? { source } : {}) }, ctxOf(kv, o));
  expect(parseKeptAbout(JSON.parse(JSON.stringify(raw))), "whole, through Notes' boundary").toEqual(raw);
  return raw as { sections: { id: string; total: number; uses?: true; items: { id: string; title: string; snippet?: string; badge?: string; open: unknown }[] }[]; partial?: true };
};
const ids = async (kv: Map<string, unknown>, source?: string) => (await about(kv, source)).sections.flatMap((s) => s.items.map((i) => i.id));

describe("chats whose answer rests on the page", () => {
  it("has one row a chat, the newest answer first, with the answer's first words, opening at that answer", async () => {
    const kv = stored([run("r1", "c1", 100, [read]), run("r2", "c1", 300, [read]), run("r3", "c2", 200, [{ url: "http://example.com/quay/?utm_source=mail", how: "read" }]), run("r4", "c3", 400, [{ url: "https://example.com/other", how: "read" }])], { c1: { title: "Harbour research" } });
    const out = await about(kv);
    expect(out).not.toHaveProperty("partial");
    expect(out.sections).toEqual([expect.objectContaining({ id: "chats", label: "Chats", total: 2, uses: true })]);
    expect(out.sections[0]?.items).toEqual([
      { id: "c1", source: "chats", title: "Harbour research", snippet: "Answer From r2: raise the wall.", badge: "2 answers", updatedAt: 300, open: { view: "main", params: { conversationId: "c1", answer: "i_r2" } } },
      expect.objectContaining({ id: "c2", open: { view: "main", params: { conversationId: "c2", answer: "i_r3" } } }),
    ]);
  });

  it("finds a PDF read or attached, whatever the page", async () => {
    const kv = stored([run("r1", "c1", 1, [{ ref: { kind: "document", path: "papers/tides.pdf", page: 4 }, how: "read", attached: true }]), run("r2", "c2", 2, [{ ref: { kind: "document", path: "papers/other.pdf" }, how: "read" }])]);
    expect(await ids(kv, PDF)).toEqual(["c1"]);
  });

  it("counts what was read, not a page that was only found, linked to or opened", async () => {
    expect(await ids(stored(["found", "linked", "opened"].map((how, i) => run(`r${i}`, `c${i}`, i, [{ url: PAGE, how }]))))).toEqual([]);
  });

  it("caps the rows and still says how many there are", async () => {
    const out = await about(stored(Array.from({ length: 9 }, (_, i) => run(`r${i}`, `c${i}`, i, [read]))), KEY, {}, 3);
    expect([out.sections[0]?.items.length, out.sections[0]?.total]).toEqual([3, 9]);
  });
});

describe("what is left out", () => {
  it.each([
    ["a run in a private tab", { steps: [{ kind: "tool", action: "browser.read.v1", output: { private: true, text: "x" } }] }],
    ["a run in a Room", { context: { room: "rm_atlas001", roomName: "Client Atlas" } }],
    ["a sub-agent's run", { parentRunId: "r0" }],
    ["a run that said nothing", { segments: [] }],
  ])("%s", async (_n, o) => { expect(await ids(stored([run("r1", "c1", 1, [read], o)]))).toEqual([]); });

  it("a deleted chat, a chat that is gone, and an answer on a branch set aside", async () => {
    const kv = stored([run("r1", "c1", 1, [read]), run("r2", "c2", 2, [read]), run("r3", "c3", 3, [read])], { c3: { items: [] } });
    kv.set(tombstoneKey("c1"), { at: 5 });
    kv.delete("conv:c2");
    expect(await ids(kv)).toEqual([]);
  });

  it.each([["an agent's run", { task: "run_1" }], ["another app", { actor: { kind: "app", appId: "dev.mini.browser" } }], ["an agent", { actor: { kind: "agent", appId: "dev.mini.agent" } }], ["the command line", { actor: { kind: "user" } }]])("%s asking gets no chat", async (_n, o) => {
    expect(await about(stored([run("r1", "c1", 1, [read])]), KEY, o)).toEqual({ sections: [] });
  });

  it("nothing for a call that names no place, and a junk index is passed over", async () => {
    const kv = stored([run("r1", "c1", 1, [read])]);
    expect(await about(kv, "")).toEqual({ sections: [] });
    expect(await about(kv, "note:n_1")).toEqual({ sections: [] });
    expect(await about(new Map<string, unknown>([["runs", [null, 5, { id: 1 }, { id: "x", conversationId: "c" }]], ["run:x", "junk"]]))).toEqual({ sections: [] });
  });
});

describe("how far it looks", () => {
  const many = (n: number) => stored(Array.from({ length: n }, (_, i) => run(`r${i}`, "c1", i, i === 0 ? [read] : [])));
  const reads = (kv: Map<string, unknown>, tick = () => {}) => ({ get: async <T,>(k: string) => kv.get(k) as T, getMany: async (keys: readonly string[]) => { tick(); return keys.map((k) => kv.get(k)); } });

  it("says so when the oldest answers were not looked at, for their number or for the time", async () => {
    expect(await chatsUsing(reads(many(RUNS_MOST)), KEY, 5)).toMatchObject({ partial: false, section: { total: 1 } });
    expect(await chatsUsing(reads(many(RUNS_MOST + 1)), KEY, 5)).toEqual({ partial: true });
    let t = 0;
    expect(await chatsUsing(reads(many(50), () => { t += LOOK_MS + 1; }), KEY, 5, () => t)).toEqual({ partial: true });
  });
});

describe("the way back to the answer", () => {
  it("takes a chat and an item and nothing else", () => {
    expect(answerParam({ conversationId: "conv_1", answer: "i_1", x: 1 })).toEqual({ chat: "conv_1", item: "i_1" });
    for (const p of [null, {}, { conversationId: "c" }, { conversationId: "c", answer: 5 }, { conversationId: "c", answer: "a b" }, { conversationId: "c", answer: "\"]" }]) expect(answerParam(p)).toBeUndefined();
  });
});
