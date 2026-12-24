// Creative open in several panes: what another app sends is mostly about the session that is open, and Mini may hand it to the pane
// that shows the list. That pane then asks the others, and the one with an open session takes it (the last used, when several have one).
//
// App views are frames of their own that share nothing, so they talk through the host: `POST /api/v1/app-events`, an event only this
// app's views hear, at most 4 KB. What was sent can be a picture, so it waits in this app's storage for the moment it takes to be
// picked up; whoever takes it out of there has it, so it is offered once. Without an answer, and in an older Mini, nothing is lost:
// the pane that got it offers it itself.

export const PASS_KEY = "mini.creative.pass.v1";
const WHO = "creative.who", HERE = "creative.here", TAKE = "creative.take", TOOK = "creative.took";
/** How long the others have to answer: a message through this computer and back. */
export const ASK_MS = 150;
/** How long the one that was asked has to take it. */
export const TAKE_MS = 1500;

export interface PaneHost {
  request(method: string, path: string, body?: unknown): Promise<unknown>;
  on(event: string, cb: (e: Record<string, unknown>) => void): () => void;
  kv: { get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<unknown>; delete(key: string): Promise<unknown> };
}
/** What a pane says of itself: the workspace its session is in, and when the person last did something there. Null: no session, or out of sight. */
export interface PaneNow { scope: string; used: number }

const newId = () => Math.random().toString(36).slice(2, 12);

export function paneRelay(host: PaneHost, now: () => PaneNow | null, take: (params: unknown) => void) {
  const me = newId();
  const say = (name: string, data: Record<string, unknown>) => Promise.resolve().then(() => host.request("POST", "/api/v1/app-events", { name, data }));
  const heard = new Set<(name: string, data: Record<string, unknown>) => void>();
  let off = () => {};
  try {
    off = host.on("app.event", (e) => {
      const { name, data } = e as { name?: unknown; data?: unknown };
      if (typeof name !== "string" || !data || typeof data !== "object") return;
      const d = data as Record<string, unknown>;
      for (const f of heard) f(name, d);
      if (name === WHO && d.pane !== me) {
        const here = now();
        if (here && here.scope === d.scope) void say(HERE, { id: d.id, pane: me, used: here.used }).catch(() => undefined);
      } else if (name === TAKE && d.pane === me) void pickUp(d.id);
    });
  } catch { /* no events here: this pane keeps what it gets */ }
  const waiting = async (id: unknown): Promise<{ params: unknown } | null> => {
    const w = (await host.kv.get(PASS_KEY).catch(() => null)) as { id?: unknown; params?: unknown } | null;
    return w && typeof w === "object" && w.id === id ? { params: w.params } : null;
  };
  const pickUp = async (id: unknown) => {
    const got = await waiting(id);
    if (!got || !now()) return;
    await host.kv.delete(PASS_KEY).catch(() => undefined);
    void say(TOOK, { id }).catch(() => undefined);
    take(got.params);
  };
  /** Another pane with an open session took what was sent. False: it is this pane's. */
  const pass = async (params: unknown, scope: string): Promise<boolean> => {
    const id = newId();
    let best: { pane: string; used: number } | null = null, took = () => {};
    const taken = new Promise<true>((ok) => { took = () => ok(true); });
    const hear = (name: string, d: Record<string, unknown>) => {
      if (d.id !== id) return;
      if (name === HERE && typeof d.pane === "string" && typeof d.used === "number" && (!best || d.used > best.used)) best = { pane: d.pane, used: d.used };
      if (name === TOOK) took();
    };
    heard.add(hear);
    try {
      await say(WHO, { id, pane: me, scope });
      await new Promise((ok) => setTimeout(ok, ASK_MS));
      const to = best as { pane: string } | null;
      if (!to) return false;
      await host.kv.set(PASS_KEY, { id, params });
      await say(TAKE, { id, pane: to.pane });
      if (await Promise.race([taken, new Promise<false>((ok) => setTimeout(() => ok(false), TAKE_MS))])) return true;
      // No word from it: gone from storage means it has it after all.
      if (!(await waiting(id))) return true;
      await host.kv.delete(PASS_KEY).catch(() => undefined);
      return false;
    } catch { return false; } finally { heard.delete(hear); }
  };
  return { pass, stop: () => off() };
}
