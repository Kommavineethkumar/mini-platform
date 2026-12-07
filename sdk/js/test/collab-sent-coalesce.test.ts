// The kept-writes list (`<room>/sent`, docs/PORTAL_API.md restore and resend) is written once per drain of the
// acknowledgements that arrived while the previous write was in flight, not once per acknowledged batch.
import { describe, expect, it, vi } from "vitest";
import { RESEND_WINDOW, createCollabRoom, retainSent, type SentWrite } from "../src/collab";
import { fakeCollabHost, fakeKv, fakePortal, teamScope } from "./harness";

type Card = { title: string };
const set = (id: string, title: string, at: number, kept = at): SentWrite => ({ op: { op: "set", id, value: { title } }, at, kept });
const ids = (list: SentWrite[]) => list.map((s) => (s.op.op === "arr" ? s.op.key : `${s.op.id}=${s.op.op === "set" ? (s.op.value as Card).title : "-"}`));

describe("retainSent over a drain", () => {
  it("one call over the batches in receipt order keeps what one call per batch keeps", () => {
    const now = 10 * 86_400_000;
    const window = { maxWrites: 4, maxAgeMs: RESEND_WINDOW.maxAgeMs };
    const start = [set("a", "0", 1, now - 5), set("b", "0", 2, now - 5), set("old", "0", 0, now - RESEND_WINDOW.maxAgeMs - 1)];
    const batches = [[set("c", "1", 3, now - 3), set("a", "1", 4, now - 3)], [set("d", "2", 5, now - 2)], [set("b", "3", 6, now - 1), set("e", "3", 7, now - 1)]];
    let stepwise = start;
    for (const b of batches) stepwise = retainSent(stepwise, b, now, window);
    const once = retainSent(start, batches.flat(), now, window);
    expect(ids(once)).toEqual(ids(stepwise));
    expect(ids(once)).toEqual(["a=1", "d=2", "b=3", "e=3"]);
  });
});

describe("kept writes are coalesced", () => {
  it("writes /sent at most twice for 6 acknowledged batches while a write is in flight, keeping receipt order", async () => {
    const kv = fakeKv(teamScope("member").workspaceId);
    const portal = fakePortal();
    // Hold every `/sent` write until released, so acknowledgements pile up behind the first one.
    let release = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    const plainSet = kv.set.bind(kv);
    const sentSets: SentWrite[][] = [];
    kv.set = async (key: string, value: unknown, ws?: string) => {
      if (key.endsWith("/sent")) { sentSets.push(value as SentWrite[]); await gate; }
      return plainSet(key, value, ws);
    };
    const h = fakeCollabHost(teamScope("member"), { kv, request: portal.request });
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    const N = 6;
    for (let i = 0; i < N; i++) {
      await room.update(`card${i}`, { title: `t${i}` });
      await vi.waitFor(() => expect(portal.entries[`card${i}`]).toBeDefined());
    }
    release();
    await vi.waitFor(() => expect(ids((kv.store.get([...kv.store.keys()].find((k) => k.endsWith("/sent")) ?? "") as SentWrite[]) ?? [])).toHaveLength(N));
    expect(sentSets.length).toBeLessThanOrEqual(2);
    const stored = kv.store.get([...kv.store.keys()].find((k) => k.endsWith("/sent")) ?? "") as SentWrite[];
    expect(ids(stored)).toEqual(Array.from({ length: N }, (_, i) => `card${i}=t${i}`));
    room.close();
  });
});
