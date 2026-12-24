// What the team has written down, for an agent: its words, who to ask, and a word explained for everybody.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { wordId, wordValue } from "@mini/types/teamWords";
import { askValue } from "@mini/types/whoToAsk";
import worker from "../src/worker";
import { fakePortal, type FakePortal } from "./fakePortal";

const NOW = Date.UTC(2026, 11, 24, 12);
// biome-ignore lint/suspicious/noExplicitAny: read field by field
type Out = Record<string, any>;
const act = (id: string) => (p: FakePortal, input: unknown = {}, over: Partial<WorkerCtx> = {}): Promise<Out> => (worker as unknown as Record<string, (i: unknown, c: WorkerCtx) => Promise<Out>>)[id](input, p.ctx(over));
const read = act("platform.team.words.read.v1"), explain = act("platform.team.words.explain.v1");
const inWorkspace = { context: { account: "acc", org: "o1", workspace: "w1" } } as Partial<WorkerCtx>;
const ben = { id: "u_ben", name: "Ben" }, gone = { id: "u_leo", name: "Leo" };

type Init = Parameters<typeof fakePortal>[0];
function filled(init: Init = {}): FakePortal {
  const p = fakePortal(init), put = (room: string, id: string, value: unknown, by = "u_ben") => { p.rooms[room] ??= new Map(); p.rooms[room].set(id, { value, seq: 7, by, at: NOW }); };
  put("words", "word:a", wordValue({ word: "NPI", means: "New product introduction" }, "Ben"));
  put("words", "word:b", wordValue({ word: "GTM", means: "Go to market", via: "Claude" }, "Asha"), "u_asha");
  put("words", "word:c", wordValue({ word: "Zed", asked: ben }, "Ben"));
  put("words", "word:d", { v: 9, word: "Later", means: "From a newer Mini" });
  put("starters", "who-to-ask", askValue([{ id: "x", topic: "Launch copy", who: { id: "u_asha", name: "Asha" } }], "Ben"));
  put("starters/w1", "who-to-ask", askValue([{ id: "a", topic: "Billing", note: "Invoices, the company card", who: ben }, { id: "b", topic: "Website", who: gone }], "Ben"));
  return p;
}
beforeEach(() => { vi.useFakeTimers({ now: NOW, toFake: ["Date"] }); });
afterEach(() => { vi.useRealTimers(); });

describe("platform.team.words.read", () => {
  it("gives the workspace's words, and who to ask in the project first and then in its workspace", async () => {
    const r = await read(filled());
    expect(r).toMatchObject({ place: { kind: "project", name: "Launch" }, total: 6, gaps: [], untrusted: { source: "your team" } });
    expect(r.words).toEqual([
      { word: "GTM", means: "Go to market", writtenBy: "You", via: "Claude", at: "2026-12-24T12:00:00.000Z" },
      { word: "NPI", means: "New product introduction", writtenBy: "Ben", at: "2026-12-24T12:00:00.000Z" },
      { word: "Zed", askedBy: "Ben", at: "2026-12-24T12:00:00.000Z" },
    ]);
    expect(r.ask).toEqual([{ topic: "Launch copy", ask: "You", project: true }, { topic: "Billing", note: "Invoices, the company card", ask: "Ben" }, { topic: "Website", ask: "Leo", left: true }]);
    const w = await read(filled(), {}, inWorkspace);
    expect([w.place.kind, w.ask.map((a: Out) => a.topic), w.ask.some((a: Out) => a.project)]).toEqual(["workspace", ["Billing", "Website"], false]);
    // Without the whole team's list nobody is called gone.
    const some = await read(filled({ refuse: { "projects/p1/members": { status: 403, code: "forbidden", message: "No." } } }));
    expect(some.ask.some((a: Out) => a.left)).toBe(false);
  });

  it("looks one up, and says who covers when the one to ask is away", async () => {
    const p = filled({ status: [["u_ben", { v: 1, text: "Away", at: 1, until: NOW + 3_600_000, cover: { id: "u_vic", name: "Vic" } }]] });
    expect(await read(p, { about: "npi" })).toMatchObject({ words: [{ word: "NPI" }], ask: [], total: 1 });
    expect(await read(p, { about: "invoices" })).toMatchObject({ words: [], ask: [{ topic: "Billing", ask: "Ben", status: { text: "Away", cover: "Vic" } }] });
    const none = await read(p, { about: "QBR" });
    expect([none.total, none.note]).toEqual([0, expect.stringContaining('nothing down about "QBR"')]);
    expect((await read(p, { limit: 1 })).words).toHaveLength(1);
    // Reading tells nobody and writes nothing.
    expect(p.sent).toEqual([]);
  });

  it("finds who does it by what they wrote about themselves, though they are on no list", async () => {
    const p = filled({ about: [["u_vic", { v: 1, name: "Vic", does: "Lights and sound", reach: "Mornings" }], ["u_ben", { v: 1, name: "Ben", does: "Invoices" }], ["u_leo", { v: 1, name: "Leo", does: "Sound" }]], status: [["u_vic", { v: 1, text: "Out", at: 1 }]] });
    // Leo left, so he is not named.
    expect(await read(p, { about: "sound?" })).toMatchObject({ ask: [], people: [{ name: "Vic", about: { does: "Lights and sound", reach: "Mornings" }, status: { text: "Out" } }], total: 1 });
    expect((await read(p, { about: "billing" })).ask).toEqual([expect.objectContaining({ ask: "Ben", about: { does: "Invoices" } })]);
    expect(await read(p)).not.toHaveProperty("people");
    const cannot = await read(filled({ refuse: { "core/about": { status: 503, code: "upstream_error", message: "No." } } }), { about: "billing" });
    expect([cannot.ask.length, cannot.gaps]).toEqual([1, ["What people wrote about themselves could not be read just now."]]);
  });

  it("says what could not be read, and fails when that is everything", async () => {
    const no = { status: 503, code: "upstream_error", message: "Try later." };
    const r = await read(filled({ refuse: { "core/words": no } }));
    expect([r.words, r.ask.length, r.gaps]).toEqual([[], 3, ["The team's words could not be read just now."]]);
    expect((await read(filled({ refuse: { "workspace/w1/core/starters": { ...no, status: 403 } } }))).gaps).toEqual([expect.stringContaining("in the project only")]);
    await expect(read(filled({ refuse: { "core/": no } }))).rejects.toThrow("Try later.");
  });
});

describe("platform.team.words.explain", () => {
  it("answers what a teammate asked, or adds a word, with the agent's name on it", async () => {
    const p = filled();
    expect(await explain(p, { title: "zed", text: "The last letter" })).toEqual({ word: "zed", means: "The last letter", answers: "Ben" });
    expect(p.rooms.words.get("word:c")?.value).toEqual({ v: 1, word: "zed", means: "The last letter", asked: ben, byName: "Asha", via: "Mini agent" });
    expect(await explain(p, { title: "QBR", text: "Quarterly review.\nIn the first week." })).toEqual({ word: "QBR", means: "Quarterly review.\nIn the first week." });
    expect((await read(p, { about: "qbr" })).words).toMatchObject([{ word: "QBR", writtenBy: "You", via: "Mini agent" }]);
    // Where a teammate who adds it at the same moment would write it too: then the Portal takes one of them.
    expect(p.rooms.words.has(wordId([], "qbr", () => "x"))).toBe(true);
  });

  it("changes no word that is explained, and writes only what the card showed", async () => {
    const p = filled();
    await expect(explain(p, { title: "npi", text: "Something else" })).rejects.toMatchObject({ code: "conflict", message: expect.stringContaining("New product introduction") });
    for (const input of [{ title: "", text: "x" }, { title: "Two\nlines", text: "x" }, { title: "x".repeat(61), text: "x" }, { title: "X", text: " " }, { title: "X", text: "y".repeat(401) }, { title: "X", text: "turned\u202eround" }, { title: 5, text: "x" }]) await expect(explain(p, input), JSON.stringify(input)).rejects.toMatchObject({ code: "invalid_input" });
    expect(p.sent).toEqual([]);
    await expect(explain(filled({ refuse: { "core/words/ops": { status: 403, code: "forbidden", message: "No." } } }), { title: "X", text: "y" })).rejects.toThrow(/may look at this workspace/);
  });
});
