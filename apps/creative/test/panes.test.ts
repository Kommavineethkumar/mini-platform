// Several panes of Creative (panes.ts): what is sent to the one that shows the list goes to the one with an open session.
import { describe, expect, it, vi } from "vitest";
import { ASK_MS, PASS_KEY, paneRelay, TAKE_MS, type PaneNow } from "../src/panes";

/** One computer: events that reach every pane, and one storage. */
function computer(o: { events?: boolean } = {}) {
  const heard = new Set<(e: Record<string, unknown>) => void>(), kv = new Map<string, unknown>();
  const said: { name: string; data: unknown }[] = [];
  const host = {
    request: async (_m: string, _p: string, body?: unknown) => { if (o.events === false) throw new Error("404"); said.push(body as never); await Promise.resolve(); for (const f of [...heard]) f(structuredClone(body) as Record<string, unknown>); return {}; },
    on: (_e: string, cb: (e: Record<string, unknown>) => void) => { heard.add(cb); return () => { heard.delete(cb); }; },
    kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => { kv.set(k, v); }, delete: async (k: string) => { kv.delete(k); } },
  };
  const pane = (now: PaneNow | null) => { const at = { now }, take = vi.fn(); return { at, take, ...paneRelay(host, () => at.now, take) }; };
  return { pane, kv, said };
}
const sent = { intent: "share.text", from: "dev.mini.notes", data: { text: "Buns" } };

describe("something sent to the pane on the list", () => {
  it("is taken once, whole and with who sent it, by the pane with a session used last", async () => {
    const c = computer(), home = c.pane(null), older = c.pane({ scope: "k", used: 1 }), latest = c.pane({ scope: "k", used: 2 }), elsewhere = c.pane({ scope: "other", used: 3 });
    expect(await home.pass(sent, "k")).toBe(true);
    expect(latest.take).toHaveBeenCalledExactlyOnceWith(sent);
    for (const p of [home, older, elsewhere]) expect(p.take).not.toHaveBeenCalled();
    expect(c.kv.has(PASS_KEY)).toBe(false);
    // The words never go in an event, which holds 4 KB: only ids do.
    expect(JSON.stringify(c.said)).not.toContain("Buns");
  });
  it("stays where it came when no other pane has a session, or this Mini has no such events", async () => {
    const c = computer(), home = c.pane(null), other = c.pane(null);
    expect(await home.pass(sent, "k")).toBe(false);
    expect(other.take).not.toHaveBeenCalled();
    expect(await computer({ events: false }).pane(null).pass(sent, "k")).toBe(false);
  });
  it("comes back when the pane that answered is gone before it takes it, and nothing is left behind", async () => {
    vi.useFakeTimers();
    try {
      const c = computer(), home = c.pane(null), other = c.pane({ scope: "k", used: 1 });
      const passed = home.pass(sent, "k");
      await vi.advanceTimersByTimeAsync(ASK_MS / 2);
      other.at.now = null; // it went back to its list
      await vi.advanceTimersByTimeAsync(ASK_MS + TAKE_MS);
      expect(await passed).toBe(false);
      expect(other.take).not.toHaveBeenCalled();
      expect(c.kv.has(PASS_KEY)).toBe(false);
    } finally { vi.useRealTimers(); }
  });
  it("hears nothing once the pane is closed", async () => {
    const c = computer(), home = c.pane(null), other = c.pane({ scope: "k", used: 1 });
    other.stop();
    expect(await home.pass(sent, "k")).toBe(false);
  });
});
