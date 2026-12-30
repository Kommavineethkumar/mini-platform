// What happens to words that wait on this device when the team's space changes under them: access taken away, or no room left.
import { describe, expect, it, vi } from "vitest";
import { createCollabRoom } from "../src/collab";
import { MiniApiError } from "../src/errors";
import { ownWords } from "../src/ownWords";
import { fakeCollabHost, fakeKv, fakePortal, teamScope, tick } from "./harness";

type Card = { title: string; note?: string };

/** A portal that holds at most `most` entries in a room, and like the real one takes a request whole or not at all. */
function smallPortal(most: number) {
  const portal = fakePortal();
  const request = async (method: string, path: string, body?: unknown) => {
    const before = portal.backup(), epoch = portal.epoch;
    const answer = await portal.request(method, path, body);
    const count = Object.values(portal.entries).filter((e) => !e.tomb).length;
    if (method === "POST" && path.includes("/ops") && count > most) {
      portal.restore(before); portal.epoch = epoch;
      throw new MiniApiError("invalid_input", "This room is full (2000 entries, 4 MB).", 413, { entries: count, bytes: 1, maxEntries: most, maxRoomBytes: 1 });
    }
    return answer;
  };
  return { portal, request };
}
const toasts = (h: ReturnType<typeof fakeCollabHost>) => h.postsOf("toast").map((m) => m.payload);

describe("a shared space with no room left", () => {
  it("takes the changes that fit, when one made offline with them does not", async () => {
    const { portal, request } = smallPortal(3);
    portal.set("a", { title: "one" }); portal.set("b", { title: "two" });
    const h = fakeCollabHost(teamScope("member"), { kv: fakeKv("ws_1"), request });
    const room = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 }), told: any[] = [];
    room.subscribe("refused", (e) => told.push(e));
    portal.up = false;
    await room.update("a", { title: "one, longer" });
    await room.update("mine", { title: "My new card" });
    await room.update("b", { title: "two, longer" });
    portal.set("theirs", { title: "A teammate was first" });
    portal.up = true;
    h.hostEmit("portal.resync", { orgId: "org_1" });
    await vi.waitFor(() => expect(told).toHaveLength(1));
    expect(portal.entries.a.value).toEqual({ title: "one, longer" });
    expect(portal.entries.b.value).toEqual({ title: "two, longer" });
    expect(portal.entries.mine).toBeUndefined();
    expect(told[0]).toMatchObject({ writes: [{ id: "mine", code: "too_large", full: true, value: { title: "My new card" } }],
      message: "A change you made offline could not be saved: there is no room left here for more. It said “My new card”." });
    expect(room.entries().map((e) => [e.id, !!e.pending]).sort()).toEqual([["a", false], ["b", false], ["theirs", false]]);
    room.close();
  });

  it("says that it is full, not that the change is too large", async () => {
    const { portal, request } = smallPortal(1);
    portal.set("a", { title: "one" });
    const room = await createCollabRoom<Card>(fakeCollabHost(teamScope("member"), { request }).host, "board", { presenceMs: 0 });
    await expect(room.update("b", { title: "two" })).rejects.toMatchObject({ collabCode: "collab_too_large", message: "There is no room left here for more. Something has to be removed first." });
    room.close();
  });

  it("sends the rest later when the connection is lost halfway", async () => {
    const { portal, request } = smallPortal(1);
    portal.set("a", { title: "one" });
    let single = 0;
    const h = fakeCollabHost(teamScope("member"), { kv: fakeKv("ws_1"), async request(method, path, body) {
      if (method === "POST" && (body as { ops?: unknown[] }).ops?.length === 1 && ++single === 2) throw new MiniApiError("network_error", "gone", 0);
      return request(method, path, body);
    } });
    const room = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 }), told: any[] = [];
    room.subscribe("refused", (e) => told.push(...e.writes));
    portal.up = false;
    await room.update("new", { title: "does not fit" });
    await room.update("a", { title: "fits" });
    portal.up = true;
    h.hostEmit("portal.resync", { orgId: "org_1" });
    await vi.waitFor(() => expect(portal.entries.a.value).toEqual({ title: "fits" }), { timeout: 4000 });
    expect(told.map((w) => w.id)).toEqual(["new"]);
    room.close();
  });
});

describe("access taken away while changes wait", () => {
  it("says so once, with this person's own words to copy and none of a teammate's", async () => {
    const portal = fakePortal(), scope = teamScope("member");
    portal.set("a", { title: "Plan by Kim", note: "Kim wrote this" });
    const h = fakeCollabHost(scope, { kv: fakeKv("ws_1"), request: portal.request });
    const room = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    portal.up = false;
    await room.update("a", { title: "Plan by Kim", note: "My long answer, written on the train" });
    await tick();
    h.setScope({ ...scope, capabilities: { ...scope.capabilities, canRead: false } });
    h.setScope({ ...scope, capabilities: { ...scope.capabilities, canRead: false } });
    expect(room.entries()).toEqual([]);
    expect(toasts(h)).toEqual([{ tone: "error", copy: "My long answer, written on the train",
      text: "A change you made could not be sent: you no longer have access here. It goes out if you get access again. It said “My long answer, written on the train”." }]);
    room.close();
  });

  it("says nothing when nothing waits", async () => {
    const portal = fakePortal(), scope = teamScope("member"), h = fakeCollabHost(scope, { request: portal.request });
    const room = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    await room.update("a", { title: "sent" });
    h.setScope({ ...scope, capabilities: { ...scope.capabilities, canRead: false } });
    expect(toasts(h)).toEqual([]);
    room.close();
  });

  it("gives back every word of what a new viewer had written offline, not only the start of it", async () => {
    const portal = fakePortal(), h = fakeCollabHost(teamScope("member"), { kv: fakeKv("ws_1"), request: portal.request });
    const room = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 }), long = `${"word ".repeat(200)}end`;
    portal.up = false;
    await room.update("a", { title: "First", note: long });
    await room.update("b", { title: "Second" });
    portal.up = true;
    portal.reject = () => ({ code: "forbidden" });
    h.hostEmit("portal.resync", { orgId: "org_1" });
    await vi.waitFor(() => expect(toasts(h)).toHaveLength(1), { timeout: 4000 });
    expect(toasts(h)[0]).toEqual({ tone: "error", text: "2 changes you made offline could not be saved: you can only look here now.", copy: `First\n${long}\n\nSecond` });
    room.close();
  });
});

it("ownWords keeps what was written and leaves out ids, states and what stood there before", () => {
  expect(ownWords({ title: "Groceries", status: "todo", by: "usr_1", answers: { q1: "Two words" }, rows: ["a b", "c"] })).toBe("Groceries\nTwo words\na b");
  expect(ownWords({ title: "Groceries", note: "mine here" }, [undefined, { title: "Groceries", note: "" }])).toBe("mine here");
  expect(ownWords(7)).toBe("");
});

describe("a change made at the moment the connection is back", () => {
  it.each(["a new one", "one more to a record that waits already", "one more, joined with what others did"])("is sent once, and what teammates do to it afterwards is shown: %s", async (what) => {
    const portal = fakePortal(), kv = fakeKv("ws_1");
    portal.set("a", { title: "one" }); portal.set("b", { title: "two" });
    const on = (title: string) => (what.includes("joined") ? { base: { title } } : undefined);
    portal.merges = true;
    // The store has a waiting change at once, and says so a moment later: the queue that is being sent can be quicker.
    const { set, compareExchange } = kv, slow = async <R>(r: R): Promise<R> => { await new Promise((ok) => setTimeout(ok, 60)); return r; };
    const isDraft = (key: string, value: unknown) => key.includes("/q2/") && JSON.stringify(value ?? "").includes("on the way back");
    kv.set = async (key: string, value: unknown, ws?: string) => { const r = await set.call(kv, key, value, ws); return isDraft(key, value) ? slow(r) : r; };
    kv.compareExchange = async (key: string, was: unknown, value: unknown, ws?: string) => { const r = !!(await compareExchange.call(kv, key, was, value, ws)); return isDraft(key, value) ? slow(r) : r; };
    const h = fakeCollabHost(teamScope("member"), { kv, async request(method, path, body) { if (method === "POST" && path.includes("/ops")) await tick(10); return portal.request(method, path, body); } });
    const room = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    portal.up = false;
    await room.update("b", { title: "two, offline" });
    if (what !== "a new one") await room.update("a", { title: "one, offline" }, on("one"));
    portal.up = true;
    h.hostEmit("hello", {});
    await tick(3);
    await room.update("a", { title: "one, on the way back" }, on("one, offline"));
    await vi.waitFor(() => expect(portal.entries.a.value).toEqual({ title: "one, on the way back" }));
    await tick(150);
    expect([room.get("a")?.pending, room.waiting()]).toEqual([undefined, []]);
    portal.set("a", { title: "Ben has it" });
    h.hostEmit("hello", {});
    await vi.waitFor(() => expect(room.get("a")?.value).toEqual({ title: "Ben has it" }));
    expect(portal.entries.b.value).toEqual({ title: "two, offline" });
    room.close();
  });
  it("goes on from the one before it, whenever that one arrives, and never clashes with it", async () => {
    const lost: string[] = [];
    await Promise.all(Array.from({ length: 200 }, async (_, run) => {
      let seed = run + 1;
      const some = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; };
      const portal = fakePortal(), kv = fakeKv("ws_1");
      portal.merges = true;
      portal.set("a", { title: "0", note: "" });
      // Storage and the Portal both take a moment, as they do.
      for (const name of ["get", "set", "delete", "list", "compareExchange"] as const) { const was = kv[name] as (...a: unknown[]) => Promise<unknown>; (kv as unknown as Record<string, unknown>)[name] = async (...a: unknown[]) => { await tick(some(4)); return was.apply(kv, a); }; }
      const h = fakeCollabHost(teamScope("member"), { kv, async request(method, path, body) { if (method === "POST" && path.includes("/ops")) await tick(some(30)); return portal.request(method, path, body); } });
      const room = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
      room.subscribe("conflict", (e) => lost.push(`${run}: ${(e.mine as Card).title}`));
      portal.up = false;
      let had: Card = { title: "0", note: "" };
      const say = (title: string) => { const next = { ...had, title }, base = had; had = next; return room.update("a", next, { base }).catch((e: Error) => { lost.push(`${run}: ${e.message}`); }); };
      await say("1");
      portal.up = true;
      h.hostEmit("hello", {});
      const later: Promise<unknown>[] = [];
      for (let n = 2; n < 10; n++) { await tick(some(12)); later.push(say(String(n))); }
      await Promise.all(later);
      await vi.waitFor(() => expect(portal.entries.a.value).toEqual({ title: "9", note: "" }), { timeout: 3000 }).catch(() => lost.push(`${run}: stays ${portal.entries.a.value.title}`));
      room.close();
    }));
    expect(lost).toEqual([]);
  }, 20_000);
});
