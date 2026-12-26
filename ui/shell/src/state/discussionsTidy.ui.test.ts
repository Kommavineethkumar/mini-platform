// @vitest-environment happy-dom
// The index of discussions gives up settled lines when somebody starts one more, against a stand-in for the Portal's room that holds
// 2 000 entries and checks versions as the real one does: near the limit, at it, two at once, and who never does it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CollabScope } from "@mini/types";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import { LINES_KEEP, LINES_MAX, OFF_ID, QUIET_MS, TAKE_NEWER } from "@mini/types/discussionTidy";

interface Row { value?: unknown; seq: number; by: string; at: number; tomb?: true }
const portal = vi.hoisted(() => ({ rows: new Map<string, unknown>(), head: 0, now: 0, posts: 0, gets: 0, before: null as null | ((ops: { op: string; id: string }[]) => void) }));
const rows = portal.rows as Map<string, Row>;
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const req = async (method: string, path: string, body?: { ops: { op: "set" | "del"; id: string; value?: unknown; ifSeq?: number }[] }) => {
    if (!path.includes("/items")) return {};
    const at = portal.rows as Map<string, Row>;
    if (method === "GET") {
      portal.gets++;
      const since = Number(/since=(\d+)/.exec(path)?.[1] ?? 0);
      if (since) return JSON.parse(JSON.stringify({ head: portal.head, ops: [...at].filter(([, e]) => e.seq > since).map(([id, e]) => ({ op: e.tomb ? "del" : "set", id, ...e })) }));
      return JSON.parse(JSON.stringify({ head: portal.head, entries: Object.fromEntries(at) }));
    }
    portal.posts++;
    const ops = body?.ops ?? [], then = new Map(at), out = { applied: [] as unknown[], rejected: [] as unknown[] };
    if (portal.before) { const f = portal.before; portal.before = null; f(ops); return req(method, path, body); }
    let head = portal.head;
    if (ops.length > 50) throw new m.HostError(413, { code: "invalid_input", message: "Send at most 50 changes at a time." } as never);
    for (const [i, op] of ops.entries()) {
      const was = then.get(op.id);
      if (op.ifSeq !== undefined && op.ifSeq !== (was && !was.tomb ? was.seq : 0)) { out.rejected.push({ i, code: "conflict", current: was }); continue; }
      then.set(op.id, { ...(op.op === "del" ? { tomb: true as const } : { value: JSON.parse(JSON.stringify(op.value)) }), seq: ++head, by: "u_me", at: portal.now });
      out.applied.push({ i, seq: head });
    }
    if ([...then.values()].filter((e) => !e.tomb).length > 2000) throw new m.HostError(413, { code: "invalid_input", message: "This room is full (2000 entries, 4 MB)." } as never);
    at.clear(); for (const [k, v] of then) at.set(k, v);
    portal.head = head;
    return JSON.parse(JSON.stringify(out));
  };
  return { ...m, req, api: { ...m.api, portal: async () => ({}) } };
});

import { changeEntry, entryOf, indexOf, loadIndex, offIndex, resetDiscussionsForTests } from "./itemDiscussions";
import { tidyIndex } from "./discussionsTidy";

const APP = "dev.mini.notes", NOW = 1_790_000_000_000, OLD = NOW - QUIET_MS - 1;
const scope = { key: "acc/ws", kind: "workspace", account: "acc", orgId: "org", workspaceId: "acc/ws", self: { id: "u_me", name: "Sara" }, capabilities: { canRead: true, canWrite: true } } as unknown as CollabScope;
const item = (key: string, s = scope) => ({ appId: APP, key, title: key, scope: s });
const said = { kind: "said", seq: 1, at: NOW, by: { id: "u_me", name: "Sara" } } as const;
/** Lines teammates left, `settled` of them settled long ago and the rest open. */
function fill(total: number, settled: number, o: { by?: string; at?: number } = {}): void {
  for (let i = 0; i < total; i++) {
    const key = `k${i}`, done = i < settled;
    rows.set(discussionEntryId(APP, key), { seq: ++portal.head, by: o.by ?? "u_priya", at: done ? o.at ?? OLD : NOW, value: { v: 1, app: APP, key, title: key, conversation: `c${i}`, count: 3, lastSeq: 3, lastAt: 1, lastBy: "u_priya", lastByName: "Priya", ...(done ? { resolved: { by: "u_priya", byName: "Priya", at: 1 } } : {}) } });
  }
}
const live = () => [...rows].filter(([, e]) => !e.tomb).map(([id]) => id);
const has = (key: string) => live().includes(discussionEntryId(APP, key));
const noted = () => ((rows.get(OFF_ID)?.value as { items: [string, number][] } | undefined)?.items ?? []).map(([id]) => id);
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setTimeout(r, 0)); };

beforeEach(async () => { Object.assign(portal, { head: 0, now: NOW, posts: 0, gets: 0, before: null }); rows.clear(); resetDiscussionsForTests(); });
afterEach(async () => { await settle(); resetDiscussionsForTests(); });

describe("starting a discussion where the index is nearly full", () => {
  it("does nothing more until the mark is passed", async () => {
    fill(LINES_MAX - 1, 100); await loadIndex(scope);
    await changeEntry(item("new"), "c", said); await settle();
    expect([portal.posts, live().length]).toEqual([1, LINES_MAX]);
  });

  it("puts the line in, then the oldest settled ones leave with a note, and this window knows both", async () => {
    fill(LINES_MAX, 100); await loadIndex(scope);
    await changeEntry(item("new"), "c", said); await settle();
    expect([has("new"), has("k0"), has("k1"), has("k99"), has("k100")]).toEqual([true, false, false, true, true]);
    // The note is an entry too.
    expect(live().length).toBe(LINES_MAX + 1 - 49 + 1);
    expect(live().length).toBeLessThanOrEqual(LINES_KEEP + 3);
    expect(entryOf(item("k0"))).toBeUndefined();
    expect([offIndex(item("k0")), offIndex(item("k100")), indexOf(scope)?.entries.size]).toEqual([3, undefined, live().length - 1]);
    // Not again with the next one, and not for a comment on what is there.
    const posts = portal.posts;
    await changeEntry(item("new2"), "c", said); await changeEntry(item("k100"), "c", { ...said, seq: 9 }); await settle();
    expect(portal.posts).toBe(posts + 2);
  });

  it("puts a line back when somebody writes again, open, and keeps it", async () => {
    fill(LINES_MAX, 100); await loadIndex(scope);
    await changeEntry(item("new"), "c", said); await settle();
    await changeEntry(item("k0"), "c0", { ...said, seq: 4 }); await settle();
    expect(entryOf(item("k0"))).toMatchObject({ lastSeq: 4, conversation: "c0" });
    expect(entryOf(item("k0"))?.resolved).toBeUndefined();
    expect(has("k0")).toBe(true);
  });

  it("puts a line back as it was known when it left between the read and the press", async () => {
    fill(60, 60); await loadIndex(scope);
    const id = discussionEntryId(APP, "k3");
    rows.set(id, { tomb: true, seq: ++portal.head, by: "u_priya", at: NOW });
    await changeEntry(item("k3"), "c3", { kind: "reopen" });
    expect(rows.get(id)?.value).toMatchObject({ title: "k3", lastSeq: 3, lastBy: "u_priya" });
    expect(rows.get(id)?.value).not.toHaveProperty("resolved");
  });
});

describe("a room that is full", () => {
  it("makes room and takes the line in the same go, and lets few of the newer ones leave when none is old", async () => {
    fill(2000, 30, { at: NOW }); await loadIndex(scope);
    await changeEntry(item("new"), "c", said); await settle();
    expect([has("new"), live().length, noted().length]).toEqual([true, 2000 - TAKE_NEWER + 2, TAKE_NEWER]);
  });

  it("says so in a sentence when nothing in it is settled, and leaves it as it was", async () => {
    fill(2000, 0); await loadIndex(scope);
    await expect(changeEntry(item("new"), "c", said)).rejects.toThrow("This workspace cannot list more discussions. Finish and resolve some older ones first.");
    expect([live().length, rows.has(OFF_ID)]).toEqual([2000, false]);
    // One that is there already still takes a comment.
    await changeEntry(item("k5"), "c5", { ...said, seq: 4 });
    expect(entryOf(item("k5"))?.lastSeq).toBe(4);
  });
});

describe("two at once", () => {
  it("leaves a line that was changed in between", async () => {
    fill(1_900, 100); await loadIndex(scope);
    portal.before = () => { const id = discussionEntryId(APP, "k0"), was = rows.get(id) as Row; rows.set(id, { ...was, seq: ++portal.head, at: NOW, value: { ...(was.value as object), count: 4, lastSeq: 4 } }); };
    expect(await tidyIndex(scope, "s", false)).toBe(true);
    expect([has("k0"), has("k1")]).toEqual([true, false]);
  });

  it("keeps both notes when a teammate tidied at the same moment, and takes nothing twice", async () => {
    fill(1_900, 100); await loadIndex(scope);
    const gone = discussionEntryId(APP, "k0");
    portal.before = () => { rows.set(gone, { tomb: true, seq: ++portal.head, by: "u_priya", at: NOW }); rows.set(OFF_ID, { value: { v: 1, items: [[gone, 3], ["theirs", 1]] }, seq: ++portal.head, by: "u_priya", at: NOW }); };
    expect(await tidyIndex(scope, "s", false)).toBe(true);
    expect(noted()).toHaveLength(50);
    expect(new Set(noted()).size).toBe(50);
    expect(noted().slice(0, 2)).toEqual([gone, "theirs"]);
    expect(live().filter((id) => noted().includes(id))).toEqual([]);
  });

  it("asks once when this window is asked twice", async () => {
    fill(1_900, 100);
    await Promise.all([tidyIndex(scope, "s", false), tidyIndex(scope, "s", false)]);
    expect(portal.posts).toBe(1);
  });
});

describe("who never does it", () => {
  it("is somebody who may only look, and somebody whose room it is alone", async () => {
    fill(1_900, 100);
    expect(await tidyIndex({ ...scope, capabilities: { ...scope.capabilities, canWrite: false } } as CollabScope, "s", true)).toBe(false);
    expect(portal.gets).toBe(0);
    rows.clear(); fill(1_900, 100, { by: "u_me" });
    expect(await tidyIndex(scope, "s", false)).toBe(false);
    expect(portal.posts).toBe(0);
  });
});
