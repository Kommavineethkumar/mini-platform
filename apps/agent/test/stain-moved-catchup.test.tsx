// @vitest-environment happy-dom
// Labs: Stain, round one hundred and twenty-two (round one hundred and thirteen's gap). Mini's window now tells an Agent view
// that gets ready later the kept renames of its workspace it missed, oldest first, in the same `command labs.stain.moved`.
// A rename may then reach the Agent's storage twice (a view open at the time and one opened later in another window, or a
// window reloaded before it marked it told), so following one is safe to repeat: a second time changes nothing. The view listens
// before anything awaits, since the SDK keeps no command for a listener that comes later.
import { readFileSync } from "node:fs";
import { URL as NodeURL, fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { STAIN_CARRY_KEY, cleanCarried, moveCarriedIn, renameSpots, type CarriedSpot, type CarriedStain } from "../src/core/stain-carry";
import { MemoryKv } from "../src/core/store";
import { Controller } from "../src/ui/controller";
import { STAIN_MOVED_COMMAND, answerStainMoved, type StainMoved, type StainMovedAnswer } from "../src/ui/stainMovedHeard";

const SITE = "harbourferries.example";
const NOW = Date.now();
const H = 60 * 60 * 1000;
const NOTE: CarriedSpot = { app: "notes", note: "n_abc1", title: "Ferry refund" };
const FILE_E: CarriedSpot = { app: "editor", path: "docs/refund.md" };
const FILE_F: CarriedSpot = { app: "files", path: "docs/old/claims.txt" };
const entry = (value: string, spots: CarriedSpot[], workspace = "w1"): CarriedStain =>
  ({ value, origin: SITE, via: "Editor", workspace, at: NOW - H, spots });

describe("following a rename is safe to repeat (Labs: Stain)", () => {
  it("a second time changes nothing, for a file, a folder and a chain heard again in order", async () => {
    const kv = new MemoryKv();
    await kv.set(STAIN_CARRY_KEY, [entry("refunds@harbourferries-claims.example", [NOTE, FILE_E, FILE_F]), entry("desk@harbourferries.example", [FILE_E], "w2")]);
    const chain: [string, string][] = [["docs/refund.md", "docs/refund-v2.md"], ["docs/old", "docs/2024"], ["docs/refund-v2.md", "papers/refund-final.md"]];
    for (const [from, to] of chain) await moveCarriedIn(kv, "w1", from, to, NOW);
    const once = JSON.stringify(await kv.get(STAIN_CARRY_KEY));
    for (const [from, to] of chain) expect(await moveCarriedIn(kv, "w1", from, to, NOW)).toBe(0);
    expect(JSON.stringify(await kv.get(STAIN_CARRY_KEY))).toBe(once);
    const kept = cleanCarried(await kv.get(STAIN_CARRY_KEY), NOW);
    expect(kept.find((e) => e.workspace === "w1")?.spots).toEqual([NOTE, { app: "editor", path: "papers/refund-final.md" }, { app: "files", path: "docs/2024/claims.txt" }]);
    expect(kept.find((e) => e.workspace === "w1")?.at).toBe(NOW - H);
    expect(kept.find((e) => e.workspace === "w2")?.spots).toEqual([FILE_E]);
  });

  it("a folder moved into itself, which Files never makes and would move again each time, changes nothing", async () => {
    const list = [entry("refunds@harbourferries-claims.example", [FILE_F])];
    expect(renameSpots(list, "w1", "docs", "docs/sub")).toBeUndefined();
    expect(renameSpots(list, "w1", "docs/old/claims.txt", "docs/old/claims.txt")).toBeUndefined();
    const kv = new MemoryKv();
    await kv.set(STAIN_CARRY_KEY, list);
    expect(await moveCarriedIn(kv, "w1", "docs", "docs/sub", NOW)).toBe(0);
    expect(cleanCarried(await kv.get(STAIN_CARRY_KEY), NOW)[0]?.spots).toEqual([FILE_F]);
    // Out of a folder is a real rename, and safe to repeat.
    expect(renameSpots(list, "w1", "docs/old", "docs")?.[0]?.spots).toEqual([{ app: "files", path: "docs/claims.txt" }]);
  });
});

function stub(settings: Record<string, unknown>) {
  const data = new Map<string, unknown>();
  const commands = new Set<(cmd: { name: string; args?: unknown }) => void>();
  return {
    data, commands, settings,
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    context: { workspace: "w1" },
    on: (ev: string, fn: (cmd: { name: string; args?: unknown }) => void) => {
      if (ev !== "command") return () => undefined;
      commands.add(fn);
      return () => { commands.delete(fn); };
    },
    command(name: string, args: unknown) { for (const fn of [...commands]) fn({ name, args }); },
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, a: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
      if (cap !== "storage.kv" || op !== "compareExchange") return { actions: [] };
      const cur = data.get(a.key);
      if (JSON.stringify(cur) !== JSON.stringify(a.expected.present ? a.expected.value : undefined)) return { swapped: false };
      if (a.replacement.present) data.set(a.key, structuredClone(a.replacement.value));
      else data.delete(a.key);
      return { swapped: true };
    },
    capStream: async function* () { yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    invoke: async () => ({ status: "ok", output: {} }),
    async updateSettings(patch: Record<string, unknown>) { Object.assign(settings, patch); return settings; },
  };
}
const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w1" }, theme: "light" } as never;
const controllers: Controller[] = [];
afterEach(() => { for (const c of controllers.splice(0)) c.dispose(); });
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise<void>((r) => setTimeout(r, 0)); };
const spotsIn = (s: ReturnType<typeof stub>, workspace = "w1") =>
  cleanCarried(s.data.get(STAIN_CARRY_KEY), Date.now()).find((e) => e.workspace === workspace)?.spots;

describe("a view opened later hears what it missed (Labs: Stain)", () => {
  it("the window's catch-up, oldest first and heard by two views, follows the chain once", async () => {
    const s = stub({ labsStain: true });
    s.data.set(STAIN_CARRY_KEY, [entry("refunds@harbourferries-claims.example", [NOTE, FILE_E]), entry("desk@harbourferries.example", [FILE_E], "w2")]);
    const a = new Controller(s as never, init);
    const b = new Controller(s as never, init);
    controllers.push(a, b);
    a.watchStainMoved();
    b.watchStainMoved();
    s.command(STAIN_MOVED_COMMAND, { from: "docs/refund.md", path: "docs/refund-v2.md", workspace: "w1" });
    await settle();
    s.command(STAIN_MOVED_COMMAND, { from: "docs/refund-v2.md", path: "papers/refund-final.md", workspace: "w1" });
    await settle();
    expect(spotsIn(s)).toEqual([NOTE, { app: "editor", path: "papers/refund-final.md" }]);
    expect(spotsIn(s, "w2")).toEqual([FILE_E]);
    expect(cleanCarried(s.data.get(STAIN_CARRY_KEY), Date.now()).find((e) => e.workspace === "w1")?.at).toBe(NOW - H);
    // Told again (a window that had not marked it told): nothing moves.
    const before = JSON.stringify(s.data.get(STAIN_CARRY_KEY));
    s.command(STAIN_MOVED_COMMAND, { from: "docs/refund.md", path: "docs/refund-v2.md", workspace: "w1" });
    s.command(STAIN_MOVED_COMMAND, { from: "docs/refund-v2.md", path: "papers/refund-final.md", workspace: "w1" });
    await settle();
    expect(JSON.stringify(s.data.get(STAIN_CARRY_KEY))).toBe(before);
  });

  it("with the lab off the catch-up moves nothing", async () => {
    const s = stub({});
    s.data.set(STAIN_CARRY_KEY, [entry("refunds@harbourferries-claims.example", [FILE_E])]);
    const c = new Controller(s as never, init);
    controllers.push(c);
    c.watchStainMoved();
    const before = JSON.stringify(s.data.get(STAIN_CARRY_KEY));
    s.command(STAIN_MOVED_COMMAND, { from: "docs/refund.md", path: "docs/refund-v2.md", workspace: "w1" });
    await settle();
    expect(JSON.stringify(s.data.get(STAIN_CARRY_KEY))).toBe(before);
  });

  it("every view with a chat controller listens before anything awaits", () => {
    const main = readFileSync(fileURLToPath(new NodeURL("../src/main.tsx", import.meta.url)), "utf8");
    const made = main.indexOf("new Controller(mini, init)");
    const watch = main.indexOf("c.watchStainMoved()");
    expect(made).toBeGreaterThan(0);
    expect(watch).toBeGreaterThan(made);
    expect(main.slice(made, watch)).not.toMatch(/\bawait\b/);
    expect(main.indexOf("c.watchStainMoved()", watch + 1)).toBe(-1);
  });
});

// Round one hundred and twenty-five: the window marks a rename told only once a view answered that it followed it. A view with
// a chat controller answers `{followed}`; a view without one (Stream, a task plan or proposal card, the hand-off preview) has no
// handler, so the SDK answers `not_found` and the window keeps the rename for the next view.
function answering(settings: Record<string, unknown>) {
  const s = stub(settings);
  const handlers = new Map<string, (input: unknown) => Promise<unknown>>();
  const heard: string[] = [];
  const mini = {
    ...s,
    on: (ev: string, fn: (cmd: { name: string; args?: unknown }) => void) => { heard.push(ev); return s.on(ev, fn); },
    handle: (name: string, fn: (input: unknown) => Promise<unknown>) => { handlers.set(name, fn); return () => { if (handlers.get(name) === fn) handlers.delete(name); }; },
  };
  /** Ask as the window does, with an id: the handler's answer, or the SDK's `not_found` when there is none. */
  const ask = async (args: unknown): Promise<unknown> => {
    const h = handlers.get(STAIN_MOVED_COMMAND);
    return h ? { output: await h(args) } : { error: { code: "not_found" } };
  };
  return { s, mini, handlers, heard, ask };
}

describe("a view answers whether it followed a rename (Labs: Stain)", () => {
  it("answers followed true only for a well-formed rename it followed, and nothing else in the answer", async () => {
    const got: StainMoved[] = [];
    let fn: ((input: unknown) => Promise<StainMovedAnswer>) | undefined;
    const off = answerStainMoved({ handle: (name, f) => { expect(name).toBe(STAIN_MOVED_COMMAND); fn = f; return () => { fn = undefined; }; } }, async (m) => { got.push(m); return m.from !== "fail.md"; });
    expect(await fn?.({ from: "a.md", path: "b.md", workspace: "w1", value: "x" })).toEqual({ followed: true });
    expect(await fn?.({ from: "a.md", path: "../b.md", workspace: "w1" })).toEqual({ followed: false });
    expect(await fn?.({ from: "fail.md", path: "b.md", workspace: "w1" })).toEqual({ followed: false });
    expect(got).toEqual([{ workspace: "w1", from: "a.md", to: "b.md" }, { workspace: "w1", from: "fail.md", to: "b.md" }]);
    const throws = answerStainMoved({ handle: (_n, f) => { fn = f; return () => undefined; } }, async () => { throw new Error("storage"); });
    expect(await fn?.({ from: "a.md", path: "b.md", workspace: "w1" })).toEqual({ followed: false });
    throws();
    answerStainMoved({ handle: (_n, f) => { fn = f; return () => { fn = undefined; }; } }, async () => true);
    off();
  });

  it("a chat view answers followed once its storage followed, a chain sent at once in order; not with the lab off", async () => {
    const on = answering({ labsStain: true });
    on.s.data.set(STAIN_CARRY_KEY, [entry("refunds@harbourferries-claims.example", [NOTE, FILE_E])]);
    const c = new Controller(on.mini as never, init);
    controllers.push(c);
    c.watchStainMoved();
    // It answers through the handler only, so the SDK's `command` event does not follow it a second time.
    expect(on.heard).not.toContain("command");
    const [one, two] = await Promise.all([
      on.ask({ from: "docs/refund.md", path: "docs/refund-v2.md", workspace: "w1" }),
      on.ask({ from: "docs/refund-v2.md", path: "papers/refund-final.md", workspace: "w1" }),
    ]);
    expect(one).toEqual({ output: { followed: true } });
    expect(two).toEqual({ output: { followed: true } });
    expect(spotsIn(on.s)).toEqual([NOTE, { app: "editor", path: "papers/refund-final.md" }]);
    // Heard again: followed (nothing left to move), so the window may mark it.
    expect(await on.ask({ from: "docs/refund.md", path: "docs/refund-v2.md", workspace: "w1" })).toEqual({ output: { followed: true } });
    expect(await on.ask({ from: "docs/refund.md", path: "docs/refund.md", workspace: "w1" })).toEqual({ output: { followed: false } });

    const off = answering({});
    off.s.data.set(STAIN_CARRY_KEY, [entry("refunds@harbourferries-claims.example", [FILE_E])]);
    const d = new Controller(off.mini as never, init);
    controllers.push(d);
    d.watchStainMoved();
    const before = JSON.stringify(off.s.data.get(STAIN_CARRY_KEY));
    expect(await off.ask({ from: "docs/refund.md", path: "docs/refund-v2.md", workspace: "w1" })).toEqual({ output: { followed: false } });
    expect(JSON.stringify(off.s.data.get(STAIN_CARRY_KEY))).toBe(before);
    // A closed view does not answer that it followed.
    on.s.data.set(STAIN_CARRY_KEY, [entry("refunds@harbourferries-claims.example", [FILE_E])]);
    c.dispose();
    expect(await on.ask({ from: "docs/refund.md", path: "docs/refund-v2.md", workspace: "w1" })).toEqual({ output: { followed: false } });
    expect(spotsIn(on.s)).toEqual([FILE_E]);
  });

  it("a view that is not a chat has no handler, so the window keeps the rename for the next view", () => {
    const { ask } = answering({ labsStain: true });
    return expect(ask({ from: "docs/refund.md", path: "docs/refund-v2.md", workspace: "w1" })).resolves.toEqual({ error: { code: "not_found" } });
  });

  it("the views that are not a chat return before the chat controller, and so before the handler, is made", () => {
    const main = readFileSync(fileURLToPath(new NodeURL("../src/main.tsx", import.meta.url)), "utf8");
    const made = main.indexOf("new Controller(mini, init)");
    for (const view of ["handoff-preview", "stream", "assigned-task-plan", "task-proposal"]) {
      const at = main.indexOf(`view === "${view}"`);
      expect(at).toBeGreaterThan(0);
      expect(at).toBeLessThan(made);
    }
  });
});
