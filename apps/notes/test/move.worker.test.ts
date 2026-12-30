import { itemLinkParts } from "@mini/types/itemLink";
import type { MoveParcel, Needs, RoomRow, RoomRows, RoomWrite } from "@mini/types/moveWork";
import { describe, expect, it } from "vitest";
import type { Note } from "../src/core";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const TOKEN = "mf0abcde0123456789xyz", TEAM = { account: "acc", org: "org", workspace: "acc/wsp_team" };
const at = (context: object) => { const f = fakeCtx(); f.ctx.context = context as never; return f; };
const personal = (id = "ws_1") => at({ workspace: `local:${id}` });
/** What Mini's window does: reads the rooms a step names, asks again, and writes what it says. */
function team() {
  const rooms = new Map<string, Map<string, { value: unknown; seq: number }>>(); let seq = 0;
  const room = (n: string) => rooms.get(n) ?? (rooms.set(n, new Map()), rooms.get(n) as Map<string, { value: unknown; seq: number }>);
  const put = (n: string, id: string, value: unknown) => room(n).set(id, { value, seq: ++seq });
  const f = at(TEAM);
  const step = async (what: string, input: object) => {
    const act = (worker as unknown as Record<string, (i: unknown, c: unknown) => Promise<Record<string, unknown>>>)[`notes.move.${what}.v1`];
    if (!act) throw new Error(what);
    let out = await act(input, f.ctx);
    if ("need" in out) {
      const got: RoomRows = {};
      for (const { room: n, ids } of (out as unknown as Needs).need) got[n] = [...room(n)].filter(([id]) => !ids || ids.includes(id)).map(([id, e]): RoomRow => ({ id, ...structuredClone(e) }));
      out = await act({ ...input, rooms: got }, f.ctx);
    }
    for (const w of (out.writes ?? []) as RoomWrite[]) for (const o of w.ops) { if (o.op === "set") put(w.room, o.id, o.value); else room(w.room).delete(o.id); }
    return out;
  };
  return { ...f, room, put, step };
}
const note = (id: string, text: string, more: Partial<Note> = {}): Note => ({ id, text, pinned: false, createdAt: 1000, updatedAt: 2000, ...more });
const HOME = { workspace: "local:ws_1" };

describe("a note goes to another workspace", () => {
  it("to another of the person's own: its links lead back, its versions and look come along, and Undo puts all as it was", async () => {
    const a = personal(), b = personal("ws_2");
    a.store.set("note:n_kitchen", note("n_kitchen", "Kitchen\nFloor plan"));
    const text = "Plan\nSee [[Kitchen]], [[Kitchen#Floor|the floor]], [[Nobody]] and `[[Kitchen]]`.\n![[Kitchen]]\n[Rent](mini://open?app=dev.mini.spending&item=mine%3Arent) ![Tiles](Pictures/Tiles.png) [Bill.pdf](Papers/Bill.pdf) [web](https://example.com)";
    a.store.set("note:n_plan", note("n_plan", text, { pinned: true, look: { icon: "🏠" }, agentAccess: "read", forkedFrom: "n_kitchen", source: { app: "dev.mini.browser", id: "t1" } as never }));
    a.store.set("rev:n_plan", [{ id: "r1", text: "Plan\n[[Kitchen]]", at: 1, savedAt: 2 }]);
    const before = structuredClone([...a.store]);
    const p = (await worker["notes.move.give.v1"]({ key: "mine:n_plan" }, a.ctx)) as MoveParcel;
    expect(p).toMatchObject({ title: "Plan", shared: false, linksHere: 2, mine: ["Earlier versions"], pictures: ["Pictures/Tiles.png"], stays: ["1 file it links to"] });
    expect([...a.store]).toEqual(before);

    const took = (await worker["notes.move.take.v1"]({ token: TOKEN, from: HOME, parcel: p, pictures: { "Pictures/Tiles.png": "Pictures/Tiles 2.png" } }, b.ctx)) as { key: string; mark: string };
    expect(took.key).toBe(`mine:n_${TOKEN}`);
    const there = b.store.get(`note:n_${TOKEN}`) as Note, links = itemLinkParts(there.text).flatMap((x) => ("link" in x ? [x.link] : []));
    expect(links).toEqual([
      ...[1, 2, 3].map(() => ({ app: "dev.mini.notes", key: "mine:n_kitchen", workspace: "local:ws_1" })), { app: "dev.mini.spending", key: "mine:rent", workspace: "local:ws_1" },
    ]);
    expect(there.text).toContain("[the floor](mini:");
    expect(there.text).toContain("[[Nobody]] and `[[Kitchen]]`.");
    expect(there.text).toContain("![Tiles](Pictures/Tiles%202.png) Bill.pdf [web](https://example.com)");
    expect(there).toMatchObject({ pinned: true, look: { icon: "🏠" }, agentAccess: "read", createdAt: 1000, updatedAt: 2000 });
    expect(there).not.toHaveProperty("forkedFrom"); expect(there).not.toHaveProperty("source");
    expect((b.store.get(`rev:n_${TOKEN}`) as { text: string }[])[0]?.text).toContain("mini://open");
    // Asked again after an answer that never came: one note, not two.
    const kept = structuredClone([...b.store]);
    expect(await worker["notes.move.take.v1"]({ token: TOKEN, from: HOME, parcel: p, pictures: { "Pictures/Tiles.png": "Pictures/Tiles 2.png" } }, b.ctx)).toEqual(took);
    expect([...b.store]).toEqual(kept);

    await worker["notes.move.leave.v1"]({ key: p.key, mark: p.mark, token: TOKEN }, a.ctx);
    expect((a.store.get("note:n_plan") as Note).trashedAt).toBeGreaterThan(0);
    await worker["notes.move.back.v1"]({ key: p.key, token: TOKEN }, a.ctx);
    expect(a.store.get("note:n_plan")).toEqual(before.find(([k]) => k === "note:n_plan")?.[1]);
    await worker["notes.move.untake.v1"]({ key: took.key, token: TOKEN, mark: took.mark }, b.ctx);
    expect(b.store.has(`note:n_${TOKEN}`)).toBe(false); expect(b.store.has(`rev:n_${TOKEN}`)).toBe(false);
  });

  it("a very long note with many links goes along with as many of its versions as storage takes there", async () => {
    const a = personal(), b = personal("ws_2"), long = (v: number) => `Plan ${v}\n${"[[Kitchen]]\n".repeat(600)}${"word word\n".repeat(18_000)}`;
    a.store.set("note:n_kitchen", note("n_kitchen", "Kitchen"));
    a.store.set("note:n_plan", note("n_plan", "Plan\n[[Kitchen]]"));
    a.store.set("rev:n_plan", [1, 2, 3, 4, 5].map((v) => ({ id: `r_${v}`, text: long(v), at: v, savedAt: v })));
    const p = (await worker["notes.move.give.v1"]({ key: "mine:n_plan" }, a.ctx)) as MoveParcel;
    await worker["notes.move.take.v1"]({ token: TOKEN, from: HOME, parcel: p, pictures: {} }, b.ctx);
    const there = b.store.get(`rev:n_${TOKEN}`) as { id: string }[];
    expect(there.at(-1)?.id).toBe("r_5");
    expect(there.length).toBeGreaterThan(2);
  });

  it("is never taken away, and never thrown away there, once it was changed", async () => {
    const a = personal(), b = personal("ws_2");
    a.store.set("note:n_plan", note("n_plan", "Plan"));
    const p = (await worker["notes.move.give.v1"]({ key: "mine:n_plan" }, a.ctx)) as MoveParcel;
    const { mark } = (await worker["notes.move.take.v1"]({ token: TOKEN, from: HOME, parcel: p }, b.ctx)) as { mark: string };
    a.store.set("note:n_plan", note("n_plan", "Plan, and more", { updatedAt: 3000 }));
    await expect(worker["notes.move.leave.v1"]({ key: p.key, mark: p.mark, token: TOKEN }, a.ctx)).rejects.toMatchObject({ code: "conflict" });
    expect(a.store.get("note:n_plan")).not.toHaveProperty("trashedAt");
    // A move that never left has nothing to bring back.
    await worker["notes.move.back.v1"]({ key: p.key, token: TOKEN }, a.ctx);
    b.store.set(`note:n_${TOKEN}`, note(`n_${TOKEN}`, "Plan, worked on there"));
    await expect(worker["notes.move.untake.v1"]({ key: `mine:n_${TOKEN}`, token: TOKEN, mark }, b.ctx)).rejects.toMatchObject({ code: "conflict" });
    expect(b.store.has(`note:n_${TOKEN}`)).toBe(true);
  });

  it("for everyone in a team: links to the person's own notes become words, and nothing private goes along unsaid", async () => {
    const a = personal(), t = team();
    a.store.set("note:n_kitchen", note("n_kitchen", "Kitchen"));
    a.store.set("note:n_plan", note("n_plan", "Plan\n[[Kitchen]] [Rent](mini://open?app=dev.mini.spending&item=mine%3Arent) ![Tiles](Pictures/Tiles.png)", { pinned: true }));
    a.store.set("rev:n_plan", [{ id: "r1", text: "Secret", at: 1, savedAt: 2 }]);
    const p = (await worker["notes.move.give.v1"]({ key: "mine:n_plan" }, a.ctx)) as MoveParcel;
    const out = await t.step("take", { token: TOKEN, from: HOME, parcel: p, team: true });
    expect(out.key).toBe(`n_${TOKEN}`);
    expect(t.room("notes").get(`n_${TOKEN}`)?.value).toEqual(note(`n_${TOKEN}`, "Plan\nKitchen Rent Tiles"));
    expect(JSON.stringify([...t.room("notes")])).not.toContain("Secret");
    await t.step("untake", { key: out.key, token: TOKEN, mark: out.mark, team: true });
    expect(t.room("notes").size).toBe(0);
  });

  it("out of a team: kept in Recently deleted first, in the person's name, and brought back whole", async () => {
    const t = team(), mine = at(TEAM), n = note("n_brief", "Brief\n[[Launch]]");
    t.put("notes", n.id, n); t.put("notes", "n_launch", note("n_launch", "Launch"));
    const p = (await t.step("give", { key: "n_brief" })) as unknown as MoveParcel;
    expect(p).toMatchObject({ shared: true, linksHere: 1, stays: ["Comments", "Earlier versions"] });
    const took = await worker["notes.move.take.v1"]({ token: TOKEN, from: TEAM, parcel: p }, at({ account: "acc", org: "org", workspace: "acc/wsp_two" }).ctx);
    expect(took).toMatchObject({ title: "Brief" });
    await t.step("leave", { key: "n_brief", mark: p.mark, token: TOKEN, me: { id: "usr_1", name: "Ann" } });
    expect(t.room("notes").has("n_brief")).toBe(false);
    expect(t.room("notes-past").get(`g.${TOKEN}`)?.value).toMatchObject({ v: 1, kind: "gone", of: "n_brief", value: n, by: { id: "usr_1", name: "Ann" } });
    await t.step("leave", { key: "n_brief", mark: p.mark, token: TOKEN, me: { id: "usr_1", name: "Ann" } });
    await t.step("back", { key: "n_brief", token: TOKEN });
    expect(t.room("notes").get("n_brief")?.value).toEqual(n);
    expect(t.room("notes-past").size).toBe(0);
    expect(mine.store.size).toBe(0);
  });

  it("an organisation's note goes to no personal workspace, and no agent or app may ask", async () => {
    const t = team(), b = personal();
    t.put("notes", "n_brief", note("n_brief", "Brief"));
    const p = (await t.step("give", { key: "n_brief" })) as unknown as MoveParcel;
    await expect(worker["notes.move.take.v1"]({ token: TOKEN, from: TEAM, parcel: p }, b.ctx)).rejects.toMatchObject({ code: "forbidden" });
    b.store.set("note:n_plan", note("n_plan", "Plan"));
    b.ctx.actor = { kind: "agent", id: "x" } as never;
    for (const act of ["give", "take", "leave", "back", "untake"]) await expect((worker as never as Record<string, (i: unknown, c: unknown) => Promise<unknown>>)[`notes.move.${act}.v1`]?.({ key: "mine:n_plan", token: TOKEN, mark: "m" }, b.ctx)).rejects.toMatchObject({ code: "forbidden" });
  });

  it("one too long to share or to bring back says so before the press", async () => {
    const t = team();
    t.put("notes", "n_long", note("n_long", `Long\n${"word ".repeat(12_900)}`));
    expect(await t.step("give", { key: "n_long" })).toMatchObject({ copyOnly: expect.any(String) });
    const a = personal();
    a.store.set("note:n_long", note("n_long", `Long\n${"word ".repeat(14_000)}`));
    expect(await worker["notes.move.give.v1"]({ key: "mine:n_long" }, a.ctx)).toMatchObject({ notTeam: expect.any(String) });
    expect(await worker["notes.move.give.v1"]({ key: "mine:n_long" }, a.ctx)).not.toHaveProperty("copyOnly");
  });
});
