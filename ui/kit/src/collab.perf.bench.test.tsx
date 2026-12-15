// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { useCollabRoom, type CollabEntryLike, type CollabPeerLike, type CollabRoomLike } from "./collab";

describe("Wave 7 useCollabRoom presence-storm benchmark", () => {
  it("measures entries reference churn and Preact renders during 200 peer presence updates", async () => {
    const subs = new Map<string, Set<(ev?: unknown) => void>>();
    const rawEntries: CollabEntryLike<{ x: number }>[] = Array.from({ length: 500 }, (_, i) => ({
      id: `s_${i}`,
      value: { x: i },
      seq: i + 1,
      by: "u1",
      at: 1_730_000_000_000 + i,
    }));
    let peers: CollabPeerLike[] = [{ id: "u1", session: "s1", name: "Alice", role: "member", hue: 0, at: Date.now() }];

    const room: CollabRoomLike<{ x: number }, unknown> = {
      status: "live",
      readOnly: false,
      // Simulates uncached room.entries() allocating a fresh array each call
      entries: () => rawEntries.slice(),
      arrangement: () => ({}),
      presence: () => peers.slice(),
      subscribe: (type, cb) => {
        const s = subs.get(type) ?? new Set<(ev?: unknown) => void>();
        subs.set(type, s);
        s.add(cb);
        return () => {
          s.delete(cb);
        };
      },
    };

    let renderCount = 0;
    let entriesRefChanges = 0;
    let lastEntries: unknown = null;

    function Probe() {
      const rs = useCollabRoom(room);
      renderCount++;
      if (lastEntries !== null && rs.entries !== lastEntries) entriesRefChanges++;
      lastEntries = rs.entries;
      return h("div", null, `${rs.entries.length}:${rs.peers.length}`);
    }

    const host = document.createElement("div");
    document.body.appendChild(host);
    await act(async () => {
      render(h(Probe, null), host);
    });

    const rendersBefore = renderCount;
    const t0 = performance.now();
    await act(async () => {
      for (let i = 0; i < 200; i++) {
        peers = [{ id: "u1", session: "s1", name: "Alice", role: "member", hue: 0, at: Date.now() + i }];
        subs.get("presence")?.forEach((cb) => {
          cb();
        });
      }
    });
    // Allow any rAF/microtask flush to settle
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    const ms = performance.now() - t0;
    const rendersDuringStorm = renderCount - rendersBefore;

    console.log(
      `[WAVE7 GUARD kit/useCollabRoom 200 presence bursts] ms=${ms.toFixed(2)} renders=${rendersDuringStorm} entriesRefChanges=${entriesRefChanges}`,
    );

    render(null, host);
    host.remove();
    expect(rendersDuringStorm).toBeGreaterThanOrEqual(1);
    expect(entriesRefChanges).toBe(0);
  });
});
