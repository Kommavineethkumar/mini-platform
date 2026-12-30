// Reading earlier check-ins and changing, deleting and bringing back one's own by action, as an agent calls them.
import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import manifest from "../manifest.json";
import { TEXT_MOST } from "../src/ownActions";
import { readSigns } from "../src/service";
import worker from "../src/worker";

const DAY = 86_400_000, KEY = "checkin:local:local%3Aone::updates", GONE = "checkin:local:local%3Aone::deleted";
const list = worker["checkin.list.v1"], update = worker["checkin.update.v1"], del = worker["checkin.delete.v1"], restore = worker["checkin.restore.v1"], post = worker["checkin.post.v1"];
const body = (done: string, next = "None", blockers = "None") => `## Completed\n${done}\n\n## Up next\n${next}\n\n## Blockers\n${blockers}`;
const at = (day: string) => { const [y = 0, m = 1, d = 1] = day.split("-").map(Number); return new Date(y, m - 1, d, 12).getTime(); };
const agent: WorkerCtx["actor"] = { kind: "agent", runId: "run_1", appId: "dev.mini.agent" };

/** A workspace of the person's own, with what is stored for this app. */
function own(rows?: unknown[], o: { actor?: WorkerCtx["actor"]; context?: WorkerCtx["context"]; fails?: string } = {}) {
  const store = new Map<string, unknown>(rows ? [[KEY, rows]] : []), ops: string[] = [];
  const cap = async (name: string, op: string, args: unknown): Promise<unknown> => {
    expect(name).toBe("storage.kv");
    ops.push(op);
    const a = args as { key: string; keys: string[]; expected: { present: boolean; value?: unknown }; replacement: { value: unknown } };
    if (op === "get") return { value: store.get(a.key) };
    if (op === "getMany") return { values: Object.fromEntries(a.keys.filter(k => store.has(k)).map(k => [k, store.get(k)])) };
    if (op !== "compareExchange") throw new Error(op);
    if (a.key === o.fails) throw new Error("disk");
    const swapped = store.has(a.key) === a.expected.present && JSON.stringify(store.get(a.key)) === JSON.stringify(a.expected.value);
    if (swapped) store.set(a.key, a.replacement.value);
    return { swapped };
  };
  const ctx = { actor: o.actor ?? agent, context: o.context ?? { workspace: "local:one" }, settings: {}, log() {}, cap, invoke: async () => { throw new Error("not used"); } } as unknown as WorkerCtx;
  return { ctx, store, ops };
}
const row = (id: string, day: string, text: string, more: object = {}) => ({ id, health: "on_track", body: text, createdAt: at(day), author: { name: "You" }, ...more });
const three = () => [row("c", "2026-12-23", body("- Sent the invoice")), row("b", "2026-12-20", body("- Booked the room", "- Call Priya", "- No key"), { health: "at_risk" }), row("a", "2026-12-01", body("- Old"))];

/** A team's project as the portal answers it, and what was asked of it. */
function team(updates: unknown[], o: { me?: string; status?: number; project?: string | null } = {}) {
  const asked: string[] = [];
  const cap = async (name: string, op: string, args: unknown): Promise<unknown> => {
    if (name === "storage.kv" && op === "get") return {};
    expect([name, op]).toEqual(["portal.api", "request"]);
    const { method, path } = args as { method: string; path: string };
    asked.push(`${method} ${path}`);
    if (path === "me") return o.me ? { status: 200, body: { user: { id: o.me } } } : { status: 500, body: {} };
    return o.status ? { status: o.status, body: { error: { code: "not_found", message: "Project not found." } } } : { status: 200, body: { updates } };
  };
  const context = { account: "acct", org: "acct/org1", workspace: "acct/ws1", ...(o.project === null ? {} : { project: "acct/p1" }) };
  return { ctx: { actor: agent, context, settings: {}, log() {}, cap, invoke: async () => { throw new Error("not used"); } } as unknown as WorkerCtx, asked };
}
const said = (id: string, day: string, who: string, text: string, more: object = {}) => ({ id, health: "on_track", body: text, createdAt: at(day), author: { id: who, name: who === "u1" ? "Asha" : "Ben" }, ...more });

describe("checkin.list.v1", () => {
  it("answers one's own check-ins newest first, with ids, the day and the text, and only reads", async () => {
    const { ctx, ops } = own(three().reverse());
    const out = await list({}, ctx);
    expect(out.checkins.map(c => [c.id, c.day, c.health, c.mine, c.author])).toEqual([["c", "2026-12-23", "on_track", true, "You"], ["b", "2026-12-20", "at_risk", true, "You"], ["a", "2026-12-01", "on_track", true, "You"]]);
    expect(out.checkins[0]?.text).toBe(body("- Sent the invoice"));
    expect(out).toMatchObject({ more: 0, canChange: true });
    expect(new Set(ops)).toEqual(new Set(["get", "getMany"]));
    expect(await list(undefined, own().ctx)).toEqual({ checkins: [], more: 0, canChange: true });
  });
  it("narrows by day, words and how many, and says how many more there are", async () => {
    const { ctx } = own(three());
    const ids = async (i: Parameters<typeof list>[0]) => (await list(i, ctx)).checkins.map(c => c.id);
    expect(await ids({ since: "2026-12-20" })).toEqual(["c", "b"]);
    expect(await ids({ since: "2026-12-02", until: "2026-12-20" })).toEqual(["b"]);
    expect(await ids({ query: "PRIYA room" })).toEqual(["b"]);
    expect(await ids({ mine: true })).toEqual(["c", "b", "a"]);
    expect(await list({ limit: 1 }, ctx)).toMatchObject({ more: 2, checkins: [{ id: "c" }] });
    expect(await ids({ limit: -4 })).toEqual(["c"]);
  });
  it("cuts a very long one and says so", async () => {
    const out = await list({}, own([row("x", "2026-12-23", "y".repeat(TEXT_MOST + 1))]).ctx);
    expect(out.checkins[0]).toMatchObject({ cut: true });
    expect(out.checkins[0]?.text).toHaveLength(TEXT_MOST + 1);
  });
  it("refuses a day that is none, and days the wrong way round", async () => {
    const { ctx } = own(three());
    for (const bad of [{ since: "yesterday" }, { until: "2026-02-30" }, { since: "" }, { since: "2026-12-24", until: "2026-12-23" }]) await expect(list(bad, ctx)).rejects.toMatchObject({ code: "invalid_input" });
  });
  it("in a project it asks for that project as the person and nothing else, and says which are theirs by id, never by name", async () => {
    const feed = [said("r2", "2026-12-23", "u2", body("- B")), said("r1", "2026-12-22", "u1", body("- A")), said("r0", "2026-12-21", "u3", body("- C"), { author: { id: "u3", name: "Asha" } })];
    const t = team(feed, { me: "acct/u1" });
    const out = await list({}, t.ctx);
    expect(out.checkins.map(c => [c.id, c.author, c.mine])).toEqual([["r2", "Ben", false], ["r1", "Asha", true], ["r0", "Asha", false]]);
    expect(out.canChange).toBe(false);
    expect(t.asked.sort()).toEqual(["GET me", "GET projects/p1/updates?limit=200"]);
    expect((await list({ mine: true }, t.ctx)).checkins.map(c => c.id)).toEqual(["r1"]);
    expect(JSON.stringify(out)).not.toContain("u2");
  });
  it("says when it is not known who is signed in, instead of telling them they have none", async () => {
    const t = team([said("r1", "2026-12-22", "u1", body("- A"))]);
    const out = await list({}, t.ctx);
    expect(out.checkins[0]).not.toHaveProperty("mine");
    await expect(list({ mine: true }, t.ctx)).rejects.toThrow("could not tell which of these check-ins are yours");
  });
  it("counts what Mini put together for nobody", async () => {
    const t = team([said("w", "2026-12-23", "u1", "Overdue: 2", { title: "Weekly check 2026-W52: tests" })], { me: "u1" });
    expect((await list({}, t.ctx)).checkins).toMatchObject([{ id: "w", mine: false, automatic: true, title: "Weekly check 2026-W52: tests" }]);
    expect((await list({ mine: true }, t.ctx)).checkins).toEqual([]);
  });
  it("says that there may be older ones when it got the most there is, and passes on the portal's no", async () => {
    const many = Array.from({ length: 200 }, (_, i) => said(`r${i}`, "2026-12-22", "u1", body("- A")));
    expect(await list({ limit: 2 }, team(many, { me: "u1" }).ctx)).toMatchObject({ more: 198, older: true });
    await expect(list({}, team([], { me: "u1", status: 404 }).ctx)).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("one's own from before the newest 200", () => {
  it("are listed and found, and said to be too old for a change", async () => {
    const { ctx, store } = own(three());
    store.set("checkin:local:local%3Aone::updates-past:2025", [row("z", "2025-03-04", body("- Opened the shop"))]);
    expect((await list({}, ctx)).checkins.map(c => c.id)).toEqual(["c", "b", "a", "z"]);
    expect((await list({ query: "shop" }, ctx)).checkins).toMatchObject([{ id: "z", day: "2025-03-04" }]);
    await expect(update({ id: "z", next: "- More" }, ctx)).rejects.toMatchObject({ code: "conflict", message: expect.stringContaining("too old") });
  });
});

describe("checkin.update.v1", () => {
  it("changes only the parts it is given, and its undo puts the words back", async () => {
    const { ctx, store } = own(three());
    const out = await update({ id: "b", next: "- Call Priya at 3", health: "on_track" }, ctx);
    expect(out.checkin).toMatchObject({ id: "b", health: "on_track", createdAt: at("2026-12-20"), body: body("- Booked the room", "- Call Priya at 3", "- No key") });
    expect((store.get(KEY) as { id: string }[]).map(u => u.id)).toEqual(["c", "b", "a"]);
    expect(out.undo?.action).toBe("checkin.update.v1");
    await update(out.undo?.input as never, ctx);
    expect(store.get(KEY)).toEqual(three());
    expect((await update({ id: "b", blockers: "" }, ctx)).checkin.body).toBe(body("- Booked the room", "- Call Priya"));
  });
  it("an undo leaves a check-in alone that was changed since", async () => {
    const { ctx, store } = own(three());
    const first = await update({ id: "b", done: "- One" }, ctx);
    await update({ id: "b", done: "- Two" }, ctx);
    await expect(update(first.undo?.input as never, ctx)).rejects.toMatchObject({ code: "conflict" });
    expect(JSON.stringify(store.get(KEY))).toContain("- Two");
  });
  it("answers without an undo when nothing is different", async () => {
    expect(await update({ id: "a", done: "- Old" }, own(three()).ctx)).not.toHaveProperty("undo");
  });
  it("refuses an unknown id, no change, no words left, a health that is none, and a text that is not from the form", async () => {
    const { ctx, store } = own([...three(), row("s", "2026-11-01", "Release snapshot captured.")]);
    await expect(update({ id: "zz", done: "x" }, ctx)).rejects.toMatchObject({ code: "not_found" });
    await expect(update({ id: "" , done: "x" }, ctx)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(update({ id: "a" }, ctx)).rejects.toThrow("Nothing to change");
    await expect(update({ id: "a", done: " " }, ctx)).rejects.toThrow("needs some words");
    await expect(update({ id: "a", health: "great" } as never, ctx)).rejects.toThrow("on_track, at_risk or off_track");
    await expect(update({ id: "a", done: 3 } as never, ctx)).rejects.toThrow('"done" must be text');
    await expect(update({ id: "s", done: "x" }, ctx)).rejects.toMatchObject({ code: "conflict" });
    expect(store.get(KEY)).toHaveLength(4);
  });
});

describe("checkin.delete.v1 and checkin.restore.v1", () => {
  it("deletes one and brings it back where it was, with its words", async () => {
    const { ctx, store } = own(three());
    const out = await del({ id: "b" }, ctx);
    expect(out).toMatchObject({ deleted: true, id: "b", undo: { action: "checkin.restore.v1", input: { id: "b" } } });
    expect((store.get(KEY) as { id: string }[]).map(u => u.id)).toEqual(["c", "a"]);
    const back = await restore({ id: "b" }, ctx);
    expect(store.get(KEY)).toEqual(three());
    expect(store.get(GONE)).toEqual([]);
    expect(back.undo.action).toBe("checkin.delete.v1");
    await expect(restore({ id: "b" }, ctx)).rejects.toMatchObject({ code: "conflict" });
    await update({ id: "b", done: "- Edited" }, ctx);
    await expect(del(back.undo.input as never, ctx)).rejects.toMatchObject({ code: "conflict" });
  });
  it("keeps a deleted one for 30 days, and says plainly when there is none", async () => {
    const gone = (days: number) => ({ on: Date.now() - days * DAY, update: row("x", "2026-11-01", body("- X")) });
    for (const kept of [undefined, [gone(31)], "damaged", [{ on: Date.now(), update: { id: "x" } }]]) {
      const w = own(three());
      if (kept) w.store.set(GONE, kept);
      await expect(restore({ id: "x" }, w.ctx)).rejects.toMatchObject({ code: "not_found" });
    }
    const w = own(three());
    w.store.set(GONE, [gone(29)]);
    expect((await restore({ id: "x" }, w.ctx)).checkin.id).toBe("x");
    // What is over goes with the next delete.
    w.store.set(GONE, [gone(31)]);
    await del({ id: "a" }, w.ctx);
    expect((w.store.get(GONE) as { update: { id: string } }[]).map(g => g.update.id)).toEqual(["a"]);
  });
  it("deletes nothing when it cannot keep a copy, or does not know the id", async () => {
    const w = own(three(), { fails: GONE });
    await expect(del({ id: "a" }, w.ctx)).rejects.toThrow("nothing was deleted");
    await expect(del({ id: "nope" }, w.ctx)).rejects.toMatchObject({ code: "not_found" });
    expect(w.store.get(KEY)).toEqual(three());
  });
});

describe("a team's check-ins stay as they were posted", () => {
  const calls: [string, (ctx: WorkerCtx) => unknown][] = [["update", ctx => update({ id: "r1", done: "x" }, ctx)], ["delete", ctx => del({ id: "r1" }, ctx)], ["restore", ctx => restore({ id: "r1" }, ctx)]];
  it.each(calls)("%s is refused in a project and in a team's workspace, also for one's own, before anything is asked", async (_name, call) => {
    for (const project of [undefined, null]) for (const actor of [agent, { kind: "user" } as const]) {
      const t = team([said("r1", "2026-12-22", "u1", body("- A"))], { me: "u1", project });
      await expect(Promise.resolve().then(() => call({ ...t.ctx, actor } as WorkerCtx))).rejects.toMatchObject({ code: "forbidden", message: expect.stringMatching(/stays as it was posted/) });
      expect(t.asked).toEqual([]);
    }
  });
});

describe("what the manifest says of them", () => {
  const A = new Map(manifest.actions.map(a => [a.id, a]));
  it("is honest about the effect, and names the ids to use", () => {
    expect(["checkin.list.v1", "checkin.update.v1", "checkin.delete.v1", "checkin.restore.v1"].map(id => A.get(id)?.sideEffect)).toEqual(["none", "local", "destructive", "local"]);
    expect(["checkin.draft.v1", "checkin.post.v1", "checkin.check.save.v1", "checkin.check.approve.v1", "checkin.check.remove.v1"].map(id => A.get(id)?.sideEffect)).toEqual(["none", "external", "local", "external", "local"]);
    for (const id of ["checkin.check.save.v1", "checkin.check.approve.v1", "checkin.check.remove.v1"]) expect(A.get(id)?.description, id).toMatch(/^Only the person/);
  });
  it("declares every key an answer has", async () => {
    const { ctx } = own(three());
    const outs: [string, object][] = [["checkin.list.v1", await list({ limit: 1 }, ctx)], ["checkin.update.v1", await update({ id: "a", done: "- New" }, ctx)], ["checkin.delete.v1", await del({ id: "a" }, ctx)], ["checkin.restore.v1", await restore({ id: "a" }, ctx)]];
    for (const [id, out] of outs) expect(Object.keys(out).filter(k => !(k in (A.get(id)?.output.properties ?? {}))), id).toEqual([]);
    const { checkins } = (A.get("checkin.list.v1")?.output.properties ?? {}) as { checkins?: { items?: { properties?: object } } }, props = checkins?.items?.properties ?? {};
    expect(Object.keys((await list({}, ctx)).checkins[0] ?? {}).filter(k => !(k in props))).toEqual([]);
  });
  it("the old way of posting still works, and what was posted can be read, changed and deleted", async () => {
    const { ctx } = own();
    const { update: made } = await post({ health: "on_track" }, ctx) as { update: { id: string } };
    expect((await list({}, ctx)).checkins.map(c => c.id)).toEqual([made.id]);
    expect((await update({ id: made.id, done: "- Shipped" }, ctx)).checkin.body).toContain("- Shipped");
    expect((await del({ id: made.id }, ctx)).deleted).toBe(true);
    expect((await list({}, ctx)).checkins).toEqual([]);
  });
});

describe("the deleted ones that cannot be read", () => {
  it("one a newer Check-ins kept stays through a delete and a restore", async () => {
    const { ctx, store } = own(three()), newer = { on: Date.now(), update: { id: "n", parts: [["Done", "The long one"]] } };
    store.set(GONE, [newer]);
    await del({ id: "c" }, ctx);
    expect(store.get(GONE)).toEqual([expect.objectContaining({ update: expect.objectContaining({ id: "c" }) }), newer]);
    await restore({ id: "c" }, ctx);
    expect(store.get(GONE)).toEqual([newer]);
  });
  it("none of them is written over, and nothing is deleted then", async () => {
    const { ctx, store } = own(three()), whole = { v: 2, gone: { c: { words: "The long one" } } };
    store.set(GONE, whole);
    await expect(del({ id: "c" }, ctx)).rejects.toMatchObject({ code: "conflict", message: expect.stringContaining("could not be read. Nothing was changed") });
    expect(store.get(GONE)).toEqual(whole);
    expect(store.get(KEY)).toHaveLength(3);
  });
  it("a history that cannot be read is not written over by a post", async () => {
    const { ctx, store } = own(), whole = { v: 2, days: {} };
    store.set(KEY, whole);
    await expect(post({ done: "More", health: "on_track" }, ctx)).rejects.toThrow("Nothing was changed");
    expect(store.get(KEY)).toEqual(whole);
  });
});

it("sign-offs that cannot be read are said to be so, never shown as an empty list to write over", () => {
  expect(readSigns(null)).toBeNull();
  expect(readSigns([{ id: "a", title: "Copy checked", reviewedAt: null }])).toHaveLength(1);
  for (const odd of [{ v: 2 }, "[{", [{ id: "a", lines: [] }], [null]]) expect(() => readSigns(odd)).toThrow("could not be read. Nothing was changed");
});
