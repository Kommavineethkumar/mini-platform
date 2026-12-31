// What Mini's Agent may do with sessions (agentSessions.ts): only once the person allows it, only on this device, and never more than anyone may read.
import { createTestHost } from "@mini/sdk/testing";
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { AGENT_KEY, AGENT_TITLE } from "../src/agentSessions";
import { BOX_KEY, follow, readNote, unheard } from "../src/box";
import { calmCardId, hiddenCard } from "../src/calm";
import { laneEntryId } from "../src/laneItems";
import { validItem, validSession } from "../src/model";
import { archivedEntry, groupEntry, memberEntry, SHELF_ROOM } from "../src/shelf";
import worker from "../src/worker";

type Kv = Record<string, unknown>;
// biome-ignore lint/suspicious/noExplicitAny: answers are looked into field by field, and a wrong field fails its test.
type Any = Record<string, any>;
const by = { id: "me", name: "Secret Name" }, HOUR = 3_600_000, NOW = Date.now();
const at = (room: string, id: string, value: unknown): Kv => ({ [`collab/v1/p/${room}/e/${id}`]: { value, seq: 1, by: "me", at: 1 } });
const session = (id: string, title: string, made: number, more: object = {}): Kv => at("sessions", id, { title, kind: "brainstorm", by, at: made, ...more });
const card = (of: string, id: string, lane = "ideas", more: object = {}): Kv => at(`s.${of}`, id, { t: "card", text: `Words of ${id}`, lane, by, at: NOW - HOUR, ...more });
const vote = (of: string, c: string): Kv => at(`s.${of}`, `v:${c}:me`, { t: "vote", card: c, by, at: 5 });
const AGENT = { kind: "agent", runId: "r", appId: "dev.mini.agent" };
const host = (kv: Kv = {}, on = true, context: object = { workspace: "ws_1" }) => createTestHost({ manifest, kv, actor: AGENT, context, settings: { [AGENT_KEY]: on } } as never);
const run = (h: ReturnType<typeof host>, action: string, input: unknown = {}, who: object = { task: "run_1" }) => h.run(worker, action as never, input as never, who as never) as Promise<Any>;
const live = (h: ReturnType<typeof host>, room: string) => Object.fromEntries([...h.kv.entries()].filter(([k, v]) => k.startsWith(`collab/v1/p/${room}/e/`) && !(v as Any).tomb).map(([k, v]) => [k.split("/e/")[1] as string, (v as Any).value]));
const READS = ["creative.sessions.find.v1", "creative.session.read.v1", "creative.outcomes.list.v1"], WRITES = ["creative.session.start.v1", "creative.cards.add.v1", "creative.card.change.v1", "creative.cards.undo.v1"];
const some = { ...session("s1", "Garden", NOW - 50 * HOUR), ...card("s1", "a"), ...card("s1", "b", "decided"), ...vote("s1", "a") };

describe("who is let in", () => {
  it("nobody but the person until they turn it on, in words that say where", async () => {
    const h = host(some, false), before = JSON.stringify([...h.kv.entries()]);
    for (const a of [...READS, ...WRITES]) await expect(run(h, a, { session: "Garden", cards: [{ text: "x" }], card: "a", lane: "Decided" })).rejects.toThrow(`They can turn on “${AGENT_TITLE}”`);
    expect(JSON.stringify([...h.kv.entries()])).toBe(before);
    const s = manifest.settings.find((x) => x.key === AGENT_KEY);
    expect([s?.title, s?.default]).toEqual([AGENT_TITLE, false]);
  });
  it("no other app, agent or command line, even with it on", async () => {
    const h = host(some);
    for (const actor of [{ kind: "agent", runId: "r", appId: "dev.other" }, { kind: "app", appId: "dev.mini.recipes" }, { kind: "external", agentId: "x", name: "CLI" }]) for (const a of [...READS, ...WRITES]) await expect(run(h, a, { session: "Garden" }, { actor })).rejects.toThrow(/Only the person/);
  });
  it("never a shared session, and says so", async () => {
    const h = host({ "collab/v1/t/w:acc/org/ws_1/sessions/e/s1": { value: { title: "Team plan", kind: "meeting", by, at: 5 }, seq: 1 } }, true, { account: "acc", org: "org", workspace: "ws_1" });
    for (const a of [...READS, ...WRITES]) await expect(run(h, a, { session: "Team plan" })).rejects.toThrow(/shared with other people/);
  });
});

describe("reading", () => {
  it("finds sessions by words, group and kind, with what each came to", async () => {
    const h = host({ ...some, ...session("s2", "Weekly", NOW - 9 * HOUR, { kind: "meeting" }), ...session("s3", "Now on", NOW, { starts: NOW - HOUR, ends: NOW + HOUR }), ...at(SHELF_ROOM, groupEntry("gspring01"), { t: "group", name: "Spring", color: "blue", by, at: 1 }), ...at(SHELF_ROOM, memberEntry("s1"), { t: "member", group: "gspring01", by, at: 1 }), ...at(SHELF_ROOM, archivedEntry("s2"), { t: "archived", by, at: 1 }) });
    const all = await run(h, "creative.sessions.find.v1");
    expect(all.sessions.map((s: Any) => [s.title, s.state, s.cameTo])).toEqual([["Now on", "on now", "No cards yet"], ["Weekly", "earlier", "No cards yet"], ["Garden", "earlier", "1 decided"]]);
    expect(all.sessions[1].archived).toBe(true);
    expect((await run(h, "creative.sessions.find.v1", { query: "spring" })).sessions.map((s: Any) => s.id)).toEqual(["s1"]);
    expect((await run(h, "creative.sessions.find.v1", { kind: "meeting" })).sessions.map((s: Any) => s.id)).toEqual(["s2"]);
    expect(await run(h, "creative.sessions.find.v1", { limit: 1 })).toMatchObject({ more: 2 });
    expect(JSON.stringify(all)).not.toContain("Secret Name");
  });
  it("gives the cards by lane, by the session's title too, and never a name", async () => {
    const r = await run(host({ ...some, ...at("s.s1", laneEntryId("ideas"), { t: "lane", title: "Wild", color: "", pos: 1000, gone: "", by, at: 1 }) }), "creative.session.read.v1", { session: "garden" });
    expect(r.lanes.map((l: Any) => [l.title, l.count, l.cards])).toEqual([["Wild", 1, [{ id: "a", text: "Words of a", votes: 1 }]], ["Shortlist", 0, []], ["Decided", 1, [{ id: "b", text: "Words of b" }]]]);
    expect(JSON.stringify(r)).not.toContain("Secret Name");
    await expect(run(host(some), "creative.session.read.v1", { session: "Nothing" })).rejects.toThrow(/no session/);
    await expect(run(host({ ...some, ...session("s9", "Garden", 5) }), "creative.session.read.v1", { session: "Garden" })).rejects.toThrow(/2 sessions are called/);
  });
  it("leaves out what is hidden, face down, or put away by the host, in each of the three", async () => {
    const h = host({ ...some, ...card("s1", "down", "decided", { at: NOW }), ...card("s1", "away", "decided"), ...at("s.s1", "round", { t: "round", starts: NOW - 1000, ends: NOW + HOUR / 2, by, at: NOW - 1000 }), ...at("s.s1", "rules", { t: "rules", votes: 3, hidden: true, by, at: 1 }), ...at("s.s1", calmCardId("away"), hiddenCard("away", { by }, by, 5)) });
    const read = await run(h, "creative.session.read.v1", { session: "s1" }), out = await run(h, "creative.outcomes.list.v1"), found = await run(h, "creative.sessions.find.v1");
    expect(read).toMatchObject({ faceDown: 1, votesHidden: true });
    expect(JSON.stringify([read, out, found])).not.toMatch(/Words of (down|away)|"votes":/);
    expect(out.items.map((i: Any) => i.card)).toEqual(["b"]);
    expect(found.sessions[0].cameTo).toBe("Cards lie face down now");
    await expect(run(h, "creative.card.change.v1", { session: "s1", card: "down", lane: "Ideas" })).rejects.toThrow(/face down/);
  });
  it("keeps what is hidden or face down to itself in a large session too, and leaves a card with votes as it is", async () => {
    // The rules, the round, the lanes and the votes come after more than a thousand cards in the order of keys.
    const many = Array.from({ length: 1200 }, (_, i) => card("s1", `c${String(i).padStart(4, "0")}`, "ideas", { at: NOW }));
    const mine = await run(host(some), "creative.cards.add.v1", { session: "s1", cards: [{ text: "Words of the agent" }] }), id = mine.cards[0].id as string;
    const h = host(Object.assign({}, some, ...many, card("s1", id, "ideas", { at: NOW, text: "Words of the agent" }), vote("s1", id),
      at("s.s1", "round", { t: "round", starts: NOW - 1000, ends: NOW + HOUR / 2, by, at: NOW - 1000 }), at("s.s1", "rules", { t: "rules", votes: 3, hidden: true, by, at: 1 })));
    const read = await run(h, "creative.session.read.v1", { session: "s1" });
    expect(read).toMatchObject({ faceDown: 1201, votesHidden: true });
    expect(JSON.stringify(read)).not.toMatch(/Words of (c\d|the)|"votes":/);
    await expect(run(h, "creative.cards.undo.v1", mine.undo.input)).rejects.toThrow(/got votes/);
    h.kv.delete("collab/v1/p/s.s1/e/round");
    await expect(run(h, "creative.card.edit.v1", { session: "s1", card: id, text: "Other words" })).rejects.toThrow(/already has votes/);
  });
  it("reaches the newest session on a list of any length", async () => {
    const h = host(Object.assign({}, ...Array.from({ length: 2600 }, (_, i) => session(`c${String(i).padStart(5, "0")}`, `Weekly ${i}`, NOW - (3000 - i) * HOUR))));
    expect((await run(h, "creative.sessions.find.v1", { limit: 2 })).sessions.map((s: Any) => s.title)).toEqual(["Weekly 2599", "Weekly 2598"]);
    expect((await run(h, "creative.session.read.v1", { session: "Weekly 2599" })).session.id).toBe("c02599");
  });
  it("says that a reading is not whole only when a card was left out", async () => {
    const cards = (n: number) => Object.assign({}, session("s1", "Garden", NOW), ...Array.from({ length: n }, (_, i) => card("s1", `c${String(i).padStart(3, "0")}`)));
    expect(await run(host(cards(100)), "creative.session.read.v1", { session: "s1" })).not.toHaveProperty("incomplete");
    expect(await run(host(cards(101)), "creative.session.read.v1", { session: "s1" })).toMatchObject({ incomplete: true });
  });
  it("lists decisions and what is still open across sessions", async () => {
    const h = host({ ...some, ...session("m", "Weekly", NOW - 2 * HOUR, { kind: "meeting" }), ...card("m", "act", "actions"), ...session("k", "Hack", NOW - 3 * HOUR, { kind: "build" }), ...card("k", "todo1", "todo"), ...card("k", "done1", "done") });
    const items = async (i: object) => (await run(h, "creative.outcomes.list.v1", i)).items.map((x: Any) => x.card);
    expect(await items({})).toEqual(["act", "todo1", "done1", "b"]);
    expect(await items({ open: true })).toEqual(["act", "todo1"]);
    expect(await items({ what: "decision" })).toEqual(["b"]);
    expect(await items({ session: "Hack", open: false })).toEqual(["done1"]);
    await expect(run(h, "creative.outcomes.list.v1", { since: "yesterday" })).rejects.toThrow(/YYYY-MM-DD/);
  });
});

describe("changing", () => {
  const undo = (h: ReturnType<typeof host>, r: Any) => run(h, r.undo.action, r.undo.input);
  it("starts a session with cards, adds more, moves one, and takes each back", async () => {
    const h = host(), s = await run(h, "creative.session.start.v1", { title: "Team retro", cards: [{ text: "Fewer meetings", lane: "To change" }] });
    expect(s.session).toMatchObject({ title: "Team retro", kind: "review" });
    const more = await run(h, "creative.cards.add.v1", { session: "Team retro", cards: [{ text: "Good demos" }, { text: "Why so late?", lane: "question", label: "risk" }] });
    const c = more.cards[0].id, moved = await run(h, "creative.card.change.v1", { session: s.session.id, card: c, lane: "To change", label: "idea" });
    expect(moved.card).toMatchObject({ lane: "To change", label: "idea" });
    // All that was written is what the view's own rooms take.
    for (const [id, v] of Object.entries(live(h, "sessions"))) expect(validSession(id, v)).toBeNull();
    for (const [id, v] of Object.entries(live(h, `s.${s.session.id}`))) expect(validItem(id, v)).toBeNull();
    await expect(undo(h, s)).rejects.toThrow(/since/);
    await undo(h, moved);
    expect(live(h, `s.${s.session.id}`)[c]).toMatchObject({ lane: "good", text: "Good demos" });
    expect(live(h, `s.${s.session.id}`)[c].label).toBeUndefined();
    expect(await undo(h, more)).toEqual({ removed: true });
    expect(await undo(h, s)).toEqual({ removed: true });
    expect([live(h, "sessions"), live(h, `s.${s.session.id}`)]).toEqual([{}, {}]);
  });
  it("leaves what the person changed after it", async () => {
    const h = host(some), added = await run(h, "creative.cards.add.v1", { session: "s1", cards: [{ text: "One" }, { text: "Two" }] }), [one] = added.cards;
    const moved = await run(h, "creative.card.change.v1", { session: "s1", card: "a", lane: "Decided" });
    await run(h, "creative.card.change.v1", { session: "s1", card: "a", lane: "Shortlist" }, { actor: { kind: "user" } });
    await expect(undo(h, moved)).rejects.toThrow(/since/);
    h.kv.set(`collab/v1/p/s.s1/e/v:${one.id}:me`, { value: { t: "vote", card: one.id, by, at: 6 }, seq: 9 });
    await expect(undo(h, added)).rejects.toThrow(/since/);
    h.kv.set(`collab/v1/p/s.s1/e/v:${one.id}:me`, { tomb: true, seq: 10, by: "me", at: 7 });
    h.kv.set("collab/v1/p/s.s1/e/link1", { value: { t: "link", from: "a", to: one.id, by, at: 8 }, seq: 11 });
    await expect(undo(h, added)).rejects.toThrow(/a link/);
    expect(Object.keys(live(h, "s.s1"))).toContain(added.cards[1].id);
    // Undo reaches only what the Agent added.
    await expect(run(h, "creative.cards.undo.v1", { session: "s1", cards: { b: "Words of b" } })).rejects.toThrow(/cannot be taken back/);
  });
  it("refuses what it cannot do, with what would work", async () => {
    const h = host(some), add = (cards: unknown) => run(h, "creative.cards.add.v1", { session: "s1", cards });
    await expect(add([{ text: "x", lane: "Nowhere" }])).rejects.toThrow("The lanes are Ideas, Shortlist, Decided.");
    await expect(add([{ text: " " }])).rejects.toThrow("Card 1 has no words.");
    await expect(add(Array.from({ length: 21 }, () => ({ text: "x" })))).rejects.toThrow(/at most 20/);
    await expect(add([{ text: "x", label: "urgent" }])).rejects.toThrow(/Choose a label/);
    await expect(run(h, "creative.card.change.v1", { session: "s1", card: "a" })).rejects.toThrow(/Say where/);
    expect(Object.keys(live(h, "s.s1"))).toHaveLength(3);
  });
  it("keeps every change when several are made at once, and says so to the one that came too late", async () => {
    const h = host(some), wide = Array.from({ length: 6 }, (_, i) => run(h, "creative.cards.add.v1", { session: "s1", cards: [{ text: `At once ${i}` }, { text: `And ${i}` }] }));
    const added = await Promise.all(wide), rows = [...h.kv.entries()].filter(([k]) => k.startsWith("collab/v1/p/s.s1/e/g")).map(([, v]) => (v as Any).seq as number);
    // Each has a number of its own, so a room that catches up misses none.
    expect([rows.length, new Set(rows).size, (h.kv.get("collab/v1/p/s.s1/meta") as Any).head]).toEqual([12, 12, Math.max(...rows)]);
    // A session that is open hears of all of them, once, although the first notes were written over.
    const heard = new Set<string>(), note = readNote(h.kv.get(BOX_KEY), Date.now()), ids = unheard(note, 0, heard).map((w) => w.id);
    expect([...ids].sort()).toEqual(added.flatMap((a) => a.cards.map((c: Any) => c.id)).sort());
    expect(unheard(note, 0, heard)).toEqual([]);
    // One moves a card while another labels it: both hold, or the late one is told. Never one lost without a word.
    const both = await Promise.allSettled([run(h, "creative.card.change.v1", { session: "s1", card: "a", lane: "Decided" }), run(h, "creative.card.change.v1", { session: "s1", card: "a", label: "risk" })]);
    const now = live(h, "s.s1").a, ok = both.map((x) => x.status === "fulfilled");
    expect(ok.some(Boolean)).toBe(true);
    expect([now.lane === "decided", now.label === "risk"]).toEqual(ok);
    for (const x of both) if (x.status === "rejected") expect(x.reason.message).toMatch(/changed a moment ago/);
  });
  it("shows in a session that is open, unless the card changed there meanwhile", async () => {
    const h = host(some);
    await run(h, "creative.card.change.v1", { session: "s1", card: "a", lane: "Decided" });
    const was = some["collab/v1/p/s.s1/e/a"] as Any, note = readNote(h.kv.get(BOX_KEY), Date.now());
    const room = (v: unknown) => { const held = new Map<string, unknown>([["a", v]]); return { held, get: (id: string) => held.get(id), update: async (id: string, x: unknown) => { held.set(id, x); }, remove: async (id: string) => { held.delete(id); } }; };
    const still = room(was.value), other = room({ ...was.value, text: "Mine now" });
    await follow(note, "s.s1", still); await follow(note, "s.s1", other);
    expect([still.held.get("a"), other.held.get("a")]).toMatchObject([{ lane: "decided" }, { lane: "ideas", text: "Mine now" }]);
  });
});
