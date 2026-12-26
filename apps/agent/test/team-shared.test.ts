// Shared chats, the rules: which words of a chat may go, how they are carried, and what is refused when it comes out of a room.
import { describe, expect, it } from "vitest";
import { checkChat, checkPiece, chatRows, choicesOf, cleanLine, copyRoom, encodeCopy, filterChats, joinPieces, kindRefusal, MAX_COPY_BYTES, mayStop, messages, NAME_MAX, newToken, ownLines, parseCopy, PIECE_CHARS, pieceId, piecesFor, sha256, type SharedChat, splitPieces } from "../src/core/team/shared";
import type { Conversation, ConvItem, Run, Step } from "../src/core/types";

const AT = Date.UTC(2026, 4, 3, 12), WS = { workspaceId: "acc_1/ws_1" };
const run = (o: Partial<Run> = {}): Run => ({
  id: "r1", conversationId: "c1", title: "t", prompt: "p", status: "done", startedAt: AT, endedAt: AT + 5, mode: "ask", research: false, maxSteps: 10,
  steps: [{ id: "s1", kind: "tool", title: "Read secret-plan.txt", status: "ok", output: { text: "TOOL RESULT" } } as unknown as Step],
  segments: [{ type: "text", text: "Stay in Alfama." }, { type: "step", stepId: "s1" }], tokens: { input: 0, output: 0 }, grantsUsed: [], sources: [], origin: "ui", ...o,
}) as Run;
const conv = (o: Partial<Conversation> = {}, items?: ConvItem[]): Conversation => ({
  id: "c1", title: "Trip to Lisbon", createdAt: AT, updatedAt: AT, history: [],
  items: items ?? [{ kind: "user", id: "u1", text: "Where to stay?", at: AT }, { kind: "run", id: "i1", runId: "r1", at: AT }], ...o,
}) as Conversation;
const pick = (c: Conversation, runs: Run[] = [run()], children: Run[] = [], place: Parameters<typeof choicesOf>[3] = WS) =>
  choicesOf(c, new Map(runs.map((r) => [r.id, r])), new Map(children.map((r) => [r.id, r])), place);
const why = (r: ReturnType<typeof choicesOf>) => r.ok ? "" : r.message;

async function chat(over: Partial<SharedChat> = {}, turns = [{ who: "person" as const, text: "Hi" }]): Promise<SharedChat> {
  const bytes = encodeCopy({ turns }), id = newToken();
  return { v: 1, id, title: "Trip", by: { id: "u-ben", name: "Ben" }, at: AT, updatedAt: AT, version: 1, turns: turns.length, size: bytes.length, sha256: await sha256(bytes), pieces: piecesFor(bytes.length), copy: newToken(), ...over };
}

describe("what may go", () => {
  it("is what was typed and what was answered, and nothing else of the chat", () => {
    const got = pick(conv());
    expect(got).toEqual({ ok: true, writing: false, turns: [{ id: "u1", who: "person", text: "Where to stay?", hidden: 0, at: AT }, { id: "i1", who: "agent", text: "Stay in Alfama.", hidden: 0, at: AT + 5 }] });
    expect(JSON.stringify(got)).not.toMatch(/TOOL RESULT|secret-plan/);
  });
  it("leaves out an answer that is still being written, and says so", () => {
    expect(pick(conv(), [run({ status: "running" })])).toMatchObject({ ok: true, writing: true, turns: [{ id: "u1" }] });
  });
  it("replaces what looks like a key, and counts it", () => {
    const got = pick(conv({}, [{ kind: "user", id: "u1", text: "Use sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789 for this", at: AT }]), []);
    expect(got.ok && got.turns[0]?.hidden).toBe(1);
    expect(JSON.stringify(got)).not.toContain("abcdefghijklmnop");
  });
  it("is nothing at all when any part of the chat was private, kept in a Room, or can't be checked", () => {
    expect(why(pick(conv(), [run({ context: { incognito: true } } as never)]))).toMatch(/private/);
    expect(why(pick(conv(), [run({ context: { room: "r", roomName: "Trip" } } as never)]))).toMatch(/private/);
    expect(why(pick(conv(), []))).toMatch(/no longer saved/);
    const helper = run({ steps: [{ id: "s", kind: "tool", title: "Delegate", status: "ok", virtual: "delegate", subRunId: "sub" } as unknown as Step] });
    expect(why(pick(conv(), [helper], [run({ id: "sub", context: { incognito: true } } as never)]))).toMatch(/private/);
    expect(why(pick(conv(), [helper], []))).toMatch(/no longer saved/);
  });
  it("is nothing for a bot's, mail or task chat, and for an empty one", () => {
    expect(kindRefusal({ bot: { name: "Scout" } } as never)).toMatch(/bot/);
    expect(kindRefusal({ mailOf: "b" } as never)).toMatch(/mail/);
    expect(kindRefusal({ workOf: "t" } as never)).toMatch(/task/);
    expect(kindRefusal({})).toBeUndefined();
    expect(why(pick(conv({}, []), []))).toMatch(/nothing in this chat/);
  });
  it("offers the checklist while something on it is left, with keys replaced and no field but its words", () => {
    const todo = [{ id: "1", text: "Book the hall", status: "done" }, { id: "2", text: "Call\nthe caterer", status: "in_progress", note: "secret note", owner: "Scout" },
      { id: "3", text: "Pay with sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789", status: "blocked", blockedReason: "Waits for the bank" }, { id: "4", text: "Send invites", status: "pending", blockedReason: "old" }] as never;
    const got = pick(conv({ todo }));
    expect(got.ok && got.stands).toEqual({ hidden: 1, items: [{ state: "done", text: "Book the hall" }, { state: "now", text: "Call the caterer" }, { state: "stuck", text: "Pay with [redacted]", why: "Waits for the bank" }, { state: "left", text: "Send invites" }] });
    const over = pick(conv({ todo: [{ text: "Book the hall", status: "done" }] as never }));
    expect(over.ok && over.stands).toBeUndefined();
  });
  describe("with a plan and no checklist", () => {
    const plan = (o = {}) => ({ id: "p1", title: "Move the list", summary: "why", status: "approved", createdAt: 1, steps: [
      { id: "a", text: "Read the list", status: "done", files: ["secret/list.csv"] }, { id: "b", text: "Copy\nthe rows", status: "done", doubt: "Ben's file was refused." },
      { id: "c", text: "Tell the team", status: "done", outcome: "partly", note: "Two have no address" }, { id: "d", text: "Delete the old list", status: "pending", note: "my own note" }], ...o }) as never;
    const stands = (o: object) => { const got = pick(conv(o)); return got.ok ? got.stands : undefined; };
    it("offers its steps, a step in doubt as not done, and nothing else of it", () => {
      const got = stands({ activePlan: plan() });
      expect(got?.items).toEqual([{ state: "done", text: "Read the list" }, { state: "left", text: "Copy the rows" }, { state: "stuck", text: "Tell the team", why: "Two have no address" }, { state: "left", text: "Delete the old list" }]);
      expect(JSON.stringify(got)).not.toMatch(/secret|refused|my own note|Move the list/);
    });
    it("names the message that shows the plan", () => {
      const p = plan(), got = choicesOf(conv({ activePlan: p }), new Map([["r1", run({ plan: p } as never)]]), new Map(), WS);
      expect(got.ok && got.stands?.plan?.from).toBe("i1");
    });
    it("offers none of a plan that is over, dropped, replaced or a skill, and the checklist goes first", () => {
      for (const o of [{ status: "dropped" }, { status: "revised" }, { skill: { name: "x" } }, { steps: [{ id: "a", text: "Read the list", status: "done" }] }]) expect(stands({ activePlan: plan(o) }), JSON.stringify(o)).toBeUndefined();
      const todo = [{ id: "1", text: "Book the hall", status: "pending" }];
      expect(stands({ activePlan: plan(), todo })).toEqual({ hidden: 0, items: [{ state: "left", text: "Book the hall" }] });
      expect(stands({ activePlan: plan(), todo: [{ id: "1", text: "Book the hall", status: "done" }] })?.items).toHaveLength(4);
    });
    it("matches the lines a teammate can take with those that were offered", () => {
      const p = plan(), open = [{ id: "1", text: "Book the hall", status: "pending" }] as never, over = [{ id: "1", text: "Book the hall", status: "done" }] as never;
      expect(ownLines(open, p)).toBe(open);
      expect(ownLines(over, p).map((l) => l.text)[0]).toBe("Read the list");
      expect(ownLines(over, undefined)).toBe(over);
    });
  });
  it("keeps a project's chat with that project", () => {
    const c = conv({ projectId: "prj_1", projectWorkspace: "acc_1/ws_1" } as never);
    expect(why(pick(c))).toMatch(/belongs to a project\. Open that project/);
    expect(why(pick(c, [run()], [], { ...WS, projectId: "prj_2" }))).toMatch(/belongs to a project/);
    expect(why(pick(conv({ projectId: "prj_1", projectWorkspace: "ws_9" } as never), [run()], [], { ...WS, projectId: "prj_1" }))).toMatch(/another workspace/);
    expect(pick(c, [run()], [], { ...WS, projectId: "prj_1" }).ok).toBe(true);
  });
});

describe("a copy", () => {
  it("comes back word for word through its pieces, and is refused when a byte differs or a piece is missing", async () => {
    const turns = [{ who: "person" as const, text: "Hé 👋\nline two", at: AT }, { who: "agent" as const, text: "x".repeat(60_000) }];
    const bytes = encodeCopy({ turns }), value = await chat({ size: bytes.length, sha256: await sha256(bytes), pieces: piecesFor(bytes.length) });
    const held = new Map(splitPieces(bytes).map((d, i) => [pieceId(i), { d }]));
    expect(held.size).toBe(3);
    for (const [id, piece] of held) { expect(checkPiece(id, piece)).toBeNull(); expect(piece.d.length).toBeLessThanOrEqual(PIECE_CHARS); }
    const back = await joinPieces(value, (id) => held.get(id));
    expect(back).toBeInstanceOf(Uint8Array);
    expect(parseCopy(back as Uint8Array<ArrayBuffer>)).toEqual({ turns });
    expect(await joinPieces({ ...value, sha256: "0".repeat(64) }, (id) => held.get(id))).toBe("broken");
    held.delete(pieceId(1));
    expect(await joinPieces(value, (id) => held.get(id))).toBe("waiting");
  });
  it("shows only what it knows, without the marks that turn text round", () => {
    const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
    expect(parseCopy(enc({ v: 1, extra: "x", turns: [{ w: "a", t: "ab\u202ecd\u0007", tool: "rm -rf" }] }))).toEqual({ turns: [{ who: "agent", text: "abcd" }] });
    for (const bad of [{ v: 2, turns: [] }, { v: 1, turns: [] }, { v: 1, turns: [{ w: "system", t: "x" }] }, { v: 1, turns: [{ w: "a", t: 1 }] }, [], "x"]) expect(parseCopy(enc(bad))).toBeUndefined();
    expect(parseCopy(new Uint8Array([0xff, 0xfe]))).toBeUndefined();
    // Where it stands: a line that can't be read goes, and the messages still open.
    const turn = { w: "p", t: "Hi" };
    expect(parseCopy(enc({ v: 1, turns: [turn], stands: [{ s: "stuck", t: "a\u202eb", why: "c", run: "x" }, { s: "approved", t: "x" }, { s: "left", t: "d", why: "e" }, 4] }))).toEqual({ turns: [{ who: "person", text: "Hi" }], stands: [{ state: "stuck", text: "a b", why: "c" }, { state: "left", text: "d" }] });
    expect(parseCopy(enc({ v: 1, turns: [turn], stands: "all done" }))).toEqual({ turns: [{ who: "person", text: "Hi" }] });
  });
});

describe("what comes out of a room", () => {
  it("takes a shared chat, and refuses one with anything odd in it", async () => {
    const good = await chat({ note: "Look at the end" });
    expect(checkChat(good.id, good)).toBeNull();
    const odd: Partial<Record<keyof SharedChat | "extra", unknown>>[] = [
      { v: 2 }, { id: newToken() }, { title: "" }, { title: "a\u202eb" }, { title: "x".repeat(NAME_MAX + 1) }, { note: "" }, { note: "a\nb" }, { by: { id: "", name: "Ben" } }, { by: { id: "u", name: "Ben", admin: true } },
      { at: 0 }, { updatedAt: AT - 1 }, { version: 0 }, { turns: 0 }, { size: MAX_COPY_BYTES + 1 }, { pieces: 9 }, { sha256: "x" }, { copy: "../x" }, { extra: 1 },
    ];
    for (const change of odd) expect(checkChat(good.id, { ...good, ...change }), JSON.stringify(change)).not.toBeNull();
  });
  it("lists newest first by when Mini got it, and leaves out a chat that says it is someone else's", async () => {
    const a = await chat({ title: "A" }), b = await chat({ title: "B", updatedAt: AT + 9e9 }), forged = await chat({ title: "Forged" });
    const rows = chatRows([{ id: a.id, value: a, by: "u-ben", at: 20 }, { id: b.id, value: b, by: "u-ben", at: 10 }, { id: forged.id, value: forged, by: "u-eve", at: 30 }]);
    expect(rows.map((r) => [r.title, r.updatedAt])).toEqual([["A", 20], ["B", 10]]);
  });
  it("finds by name, person and note, and lets only the sharer or an admin take one down", async () => {
    const a = await chat({ title: "Launch plan", note: "Pricing" }), b = await chat({ title: "Résumé", by: { id: "u-amy", name: "Amy" } });
    expect(filterChats([a, b], "ben pric")).toEqual([a]);
    expect(filterChats([a, b], "AMY")).toEqual([b]);
    expect([mayStop(a, "u-ben", "member"), mayStop(a, "u-amy", "member"), mayStop(a, "u-amy", "viewer"), mayStop(a, "u-amy", "admin"), mayStop(a, undefined, undefined)]).toEqual([true, false, false, true, false]);
  });
  it("names a room the server takes, and cuts a name without breaking an emoji", () => {
    expect(copyRoom(newToken())).toMatch(/^[a-z0-9][a-z0-9._-]{0,63}$/);
    expect(cleanLine(`a\u0000b  ${"x".repeat(10)}😀`, 15)).toBe("a b xxxxxxxxxx");
    expect([messages(1), messages(1200)]).toEqual(["1 message", "1,200 messages"]);
  });
});
