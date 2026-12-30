// Controls for what's playing (Labs, `labsPlayer`), the Browser's half: what the shell is told, what a press does, what a private or
// an Agent tab gives away, the person's voice, and that nothing runs with the switch off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Tab } from "./core/types";
import type { PlayerItem } from "./core/player";

vi.mock("./webview", () => ({ wv: { setMuted: vi.fn(), eval: vi.fn() } }));
vi.mock("./live", () => ({ quietToast: vi.fn() }));
const toast = vi.fn();
let command: ((c: unknown) => void) | undefined;
vi.mock("./mini", async (original) => ({ ...(await original<object>()), mini: { on: (_: string, fn: (c: unknown) => void) => { command = fn; return () => { command = undefined; }; }, ui: { toast: (...a: unknown[]) => toast(...a), toastError: vi.fn() }, kv: { get: vi.fn(async () => null), set: vi.fn(async () => {}) } } }));

/** A page with one player, and what each script did to it. */
interface Page { on: boolean; at: number; length: number; rate: number; title?: string; video?: boolean; pip?: "can" | "on"; none?: boolean; keepsRate?: boolean; keepsPlace?: boolean; ended?: boolean }
const world = new Map<string, Page>();
const scripts: { id: string; script: string }[] = [];
let slow: Promise<void> | undefined;
async function evalIn(id: string, script: string): Promise<unknown> {
  scripts.push({ id, script });
  const p = world.get(id);
  if (!p) throw new Error("gone");
  await slow;
  if (script === audibleScript) return p.on;
  const media = /var op="(pause|play|state)"/.exec(script)?.[1];
  if (media) {
    if (media === "state") return { found: 1, changed: 0, playing: p.on };
    const did = media === "pause" ? p.on : !p.on;
    if (did) p.on = media === "play";
    return { found: did ? 1 : 0, changed: did ? 1 : 0, playing: false };
  }
  const [, op, to] = /var op="(\w+)",to=(-?[\d.]+)/.exec(script) ?? [];
  if (p.none) return { found: 0, on: false };
  const from = p.at;
  let shown: Partial<Page> = {};
  if (op === "seek" || op === "skip") { const v = op === "skip" ? p.at + Number(to) : Number(to); if (p.keepsPlace) shown = { at: v }; else p.at = v; }
  if (op === "rate") { if (p.keepsRate) shown = { rate: Number(to) }; else p.rate = Number(to); }
  if (op === "pip") p.pip = "on";
  return { found: 1, sound: true, seek: p.length > 0, title: p.title ?? "", by: "", ...p, from, video: !!p.video, ...shown };
}

vi.mock("./pages", async () => {
  const { signal } = await import("@preact/signals");
  return {
    pages: signal({}), visible: signal(true), answersScripts: () => true, engineOfTab: () => "system", pollAudible: vi.fn(),
    evalIn: (id: string, s: string) => evalIn(id, s),
    setTabMuted: vi.fn(async (id: string, muted: boolean) => { const { tabs } = await import("./state"); tabs.value = { ...tabs.value, tabs: tabs.value.tabs.map((t) => (t.id === id ? { ...t, muted } : t)) }; }),
  };
});
const { audibleScript } = await import("./core/scripts");
const { pages, visible, pollAudible } = await import("./pages");
const { settings, tabs } = await import("./state");
const A = await import("./pageAudio");
const P = await import("./player");
const G = await import("./playerGate");

const tab = (id: string, extra: Partial<Tab> = {}): Tab => ({ id, url: `https://${id}.example/ep`, title: id, ...extra } as Tab);
const setTabs = (...list: Tab[]) => { tabs.value = { ...tabs.value, tabs: list, activeId: "front" }; };
const load = (id: string, n = 1) => { (pages as { value: unknown }).value = { ...pages.value, [id]: { wvId: `wv_${id}`, loadStart: n, loading: false, adapter: "native" } }; };
const pageOf = (id: string): Page => { const p = world.get(id); if (!p) throw new Error(`no page ${id}`); return p; };
const long = (o: Partial<Page> = {}): Page => ({ on: true, at: 300, length: 1920, rate: 1, title: "The harbour", ...o });
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const list = async (plain = false) => ((await G.playerAnswer({ action: "player:list", plain })).players ?? null) as PlayerItem[] | null;
/** Heard now, and again once it can count. */
const heard = async (plain = false) => { await list(plain); await wait(2100); return list(plain); };
const press = async (id: string, what: string, to?: number) => {
  const done = G.playerAnswer({ action: "player:do", id, do: what, to, plain: false });
  await wait(3000);
  return done as Promise<{ players: PlayerItem[]; note?: string }>;
};

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(1_700_000_000_000);
  world.clear(); scripts.length = 0; slow = undefined; toast.mockReset();
  (pages as { value: unknown }).value = {};
  setTabs(tab("t1"), tab("t2"), tab("p1", { private: true }), tab("a1", { agent: true } as Partial<Tab>));
  for (const id of ["t1", "t2", "p1", "a1"]) { load(id); A.clearMediaPaused(id); }
  world.set("t1", long());
  A.audible.value = new Set(["t1"]);
  settings.value = { ...settings.value, labsPlayer: true };
});
afterEach(() => { P.resetPlayer(); settings.value = { ...settings.value, labsPlayer: false }; vi.useRealTimers(); });

describe("with the switch off", () => {
  it("nothing is read, answered or kept", async () => {
    await heard();
    settings.value = { ...settings.value, labsPlayer: false };
    await wait(1);
    scripts.length = 0;
    expect(await list()).toBeNull();
    expect((await press("t1", "pause")).players).toBeNull();
    expect(await P.pipOffer("t1")).toBeUndefined();
    expect(scripts).toEqual([]);
    settings.value = { ...settings.value, labsPlayer: true };
    expect(await list()).toEqual([]);
  });
});

describe("what the shell is told", () => {
  it("nothing for the first two seconds, then the page's own title and place", async () => {
    expect(await list()).toEqual([]);
    await wait(2100);
    expect(await list()).toEqual([expect.objectContaining({ id: "t1", kind: "page", playing: true, title: "The harbour", at: 300, length: 1920, seek: true, speed: true, rate: 1, reach: true })]);
  });
  it("reads only tabs that sound or stopped a moment ago", async () => {
    world.set("t2", long({ on: false }));
    await heard();
    expect(new Set(scripts.map((s) => s.id))).toEqual(new Set(["t1"]));
  });
  it("stays a minute after the page stops, then leaves and is not read again", async () => {
    await heard();
    pageOf("t1").on = false;
    expect(await list()).toEqual([expect.objectContaining({ playing: false })]);
    expect(A.audible.value.has("t1")).toBe(false);
    await wait(61_000);
    expect(await list()).toEqual([]);
    scripts.length = 0;
    await list();
    expect(scripts).toEqual([]);
  });
  it("names no page while someone else can see the screen", async () => {
    const got = await heard(true);
    expect(got).toEqual([{ id: "t1", kind: "plain", playing: true, since: expect.any(Number), reach: true }]);
    expect(JSON.stringify(await G.playerAnswer({ action: "player:list" }))).not.toContain("harbour");
  });
  it("a private tab says only that it plays, and its player is never read", async () => {
    world.set("p1", long({ title: "Secret" }));
    A.audible.value = new Set(["p1"]);
    expect(await heard()).toEqual([{ id: "p1", kind: "private", playing: true, since: expect.any(Number), reach: true }]);
    expect(scripts.filter((s) => s.id === "p1").every((s) => s.script === audibleScript)).toBe(true);
    for (const what of ["seek", "rate", "pip", "mute", "continue"]) expect((await press("p1", what, 1)).note).toBeTruthy();
    expect(world.get("p1")).toMatchObject({ at: 300, rate: 1 });
    expect((await press("p1", "pause")).players[0]).toMatchObject({ kind: "private", playing: false });
  });
  it("an Agent's tab says only that it plays, and can be muted but not paused", async () => {
    world.set("a1", long({ title: "Secret" }));
    A.audible.value = new Set(["a1"]);
    expect(await heard()).toEqual([{ id: "a1", kind: "agent", playing: true, since: expect.any(Number) }]);
    expect((await press("a1", "pause")).note).toBeTruthy();
    expect(world.get("a1")?.on).toBe(true);
    expect((await press("a1", "mute")).players[0]).toMatchObject({ muted: true });
  });
  it("an answer from a page that was replaced meanwhile is dropped", async () => {
    await heard();
    let go = () => {};
    slow = new Promise((r) => { go = r; });
    const asked = list();
    load("t1", 2);
    go();
    expect(await asked).toEqual([]);
  });
  it.each([false, true])("drops a held player read after Off and On (same turn: %s)", async (sameTurn) => {
    await heard();
    pageOf("t1").on = false;
    let finish = () => {};
    slow = new Promise<void>(resolve => { finish = resolve; });
    const retired = list();
    await wait(0);
    // The held fake page read has begun. It will return the earlier silent player.
    expect(scripts.at(-1)?.id).toBe("t1");
    settings.value = { ...settings.value, labsPlayer: false };
    if (!sameTurn) await wait(1);
    settings.value = { ...settings.value, labsPlayer: true };
    slow = undefined;
    world.set("t1", long({ title: "Fresh player" }));
    A.audible.value = new Set(["t1"]);
    await list();
    expect(A.audible.peek().has("t1")).toBe(true);
    finish();
    expect(await retired).toEqual([]);
    expect(A.audible.peek().has("t1")).toBe(true);
    await wait(2100);
    expect(await list()).toEqual([expect.objectContaining({ title: "Fresh player", playing: true })]);
    expect(scripts.every(s => s.script.includes('var op="read"'))).toBe(true);
  });
  it("a page that does not answer in time keeps what it said", async () => {
    await heard();
    slow = new Promise(() => {});
    const asked = list();
    await wait(1200);
    expect(await asked).toEqual([expect.objectContaining({ title: "The harbour", playing: true })]);
  });
  it("closed, it stays away until it plays again", async () => {
    await heard();
    expect((await press("t1", "close")).players).toEqual([]);
    expect(await list()).toEqual([]);
    pageOf("t1").on = false;
    await list(); await wait(20_000); await list();
    pageOf("t1").on = true;
    expect(await list()).toHaveLength(1);
  });
  it("a page paused here is kept awake for that minute, and no longer", async () => {
    await heard();
    expect(G.restingForPlayer("t1")).toBe(false);
    await press("t1", "pause");
    expect(G.restingForPlayer("t1")).toBe(true);
    await wait(61_000);
    expect(G.restingForPlayer("t1")).toBe(false);
  });
});

describe("a press", () => {
  beforeEach(async () => { await heard(); });
  it("pauses and plays through the same path as the sidebar", async () => {
    expect((await press("t1", "pause")).players[0]?.playing).toBe(false);
    expect(A.mediaPaused.value.has("t1")).toBe(true);
    expect((await press("t1", "play")).players[0]?.playing).toBe(true);
    expect(A.mediaPaused.value.has("t1")).toBe(false);
  });
  it("moves, skips and changes speed", async () => {
    expect((await press("t1", "seek", 900)).players[0]?.at).toBe(900);
    expect((await press("t1", "skip", -10)).players[0]?.at).toBe(890);
    const r = await press("t1", "rate", 1.5);
    expect([r.players[0]?.rate, r.note]).toEqual([1.5, undefined]);
  });
  it("says so when the page puts its speed or its place back", async () => {
    Object.assign(pageOf("t1"), { keepsRate: true, keepsPlace: true });
    expect((await press("t1", "rate", 2)).note).toBe("This page keeps its own speed.");
    expect((await press("t1", "seek", 900)).note).toBe("This page didn't let Mini move to another place.");
  });
  it("a live stream has no place, and is refused gently", async () => {
    Object.assign(pageOf("t1"), { length: -1 });
    const p = (await list())?.[0];
    expect(p).not.toHaveProperty("length");
    expect(p?.reach).toBe(true);
    expect((await press("t1", "seek", 9)).note).toBe("This page didn't let Mini move to another place.");
    expect((await press("t1", "pause")).players[0]).toMatchObject({ playing: false, reach: true });
  });
  it("muted here it stays, playing, so it can be unmuted, and can still be paused", async () => {
    A.audible.value = new Set();
    expect((await press("t1", "mute")).players[0]).toMatchObject({ playing: true, muted: true });
    expect((await press("t1", "pause")).players[0]?.playing).toBe(false);
  });
  it("Pause all leaves an Agent's page alone", async () => {
    world.set("t2", long()); world.set("a1", long());
    A.audible.value = new Set(["t1", "t2", "a1"]);
    await heard();
    const done = G.playerAnswer({ action: "player:pauseAll", plain: false });
    await wait(1000);
    expect(((await done).players as PlayerItem[]).map((p) => [p.id, p.playing]).sort()).toEqual([["a1", true], ["t1", false], ["t2", false]]);
  });
  it.each([["an unknown act", { id: "t1", do: "wipe" }], ["no tab", { do: "pause" }], ["another word", { action: "player:x" }]])("ignores %s", async (_, a) => {
    expect((await G.playerAnswer({ action: "player:do", ...a })).players).toBeNull();
    expect(world.get("t1")?.on).toBe(true);
  });
});

describe("picture in picture", () => {
  it("is offered only where the page says so, on an engine that draws a window here", async () => {
    world.set("t1", long({ video: true, pip: "can" }));
    expect((await heard())?.[0]?.pip).toBe("can");
    expect(await P.pipOffer("t1")).toBe("can");
    (pages as { value: unknown }).value = { ...pages.value, t1: { ...pages.value.t1, adapter: "offscreen" } };
    expect((await list())?.[0]?.pip).toBeUndefined();
    expect(await P.pipOffer("t1")).toBeUndefined();
  });
});

describe("the person's own voice", () => {
  const hold = async (on: boolean) => { const d = G.playerAnswer({ action: "player:hold", on, plain: false }); await wait(1500); return ((await d).players as PlayerItem[]); };
  it("pauses what has an end, and plays it again after", async () => {
    world.set("t2", long({ length: -1 }));
    A.audible.value = new Set(["t1", "t2"]);
    await heard();
    const during = await hold(true);
    expect(during.find((p) => p.id === "t1")).toMatchObject({ playing: false, held: true });
    expect(world.get("t2")?.on).toBe(true); // a call or a stream in a tab goes on
    await wait(120_000);
    expect((await list())?.map((p) => p.id)).toContain("t1");
    await hold(false);
    expect(world.get("t1")?.on).toBe(true);
  });
  it("leaves alone what the person pressed meanwhile, and what was paused before", async () => {
    await heard();
    await hold(true);
    await press("t1", "play");
    await press("t1", "pause");
    await hold(false);
    expect(world.get("t1")?.on).toBe(false);
  });
});

describe("continue at", () => {
  it("offers the place once after a reload, in the page itself when it is in front", async () => {
    pageOf("t1").at = 1450;
    await heard();
    load("t1", 2); pageOf("t1").at = 3;
    expect((await heard())?.[0]?.continueAt).toBe(1450);
    expect(toast).not.toHaveBeenCalled();
    const r = await press("t1", "continue");
    expect(r.players[0]).toMatchObject({ at: 1450 });
    expect(r.players[0]).not.toHaveProperty("continueAt");
    tabs.value = { ...tabs.value, activeId: "t1" };
    await list();
    load("t1", 3); pageOf("t1").at = 3;
    await wait(20_000); // nobody asked: the page in front is looked at by itself, a few times
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast.mock.calls[0]?.[1]).toBe("Continue at 24:10");
    command?.({ name: "toast.action", args: { action: "Undo" } });
    await wait(3000);
    expect(world.get("t1")?.at).toBe(3);
    command?.({ name: "toast.action", args: { action: "Continue at 24:10" } });
    await wait(3000);
    expect(world.get("t1")?.at).toBe(1450);
  });
});

describe("as the Browser goes behind another app", () => {
  const show = (on: boolean) => { (visible as { value: boolean }).value = on; };
  afterEach(() => show(true));
  it("asks once more what sounds, and hears the page the person left begin a little later", async () => {
    vi.mocked(pollAudible).mockClear();
    A.audible.value = new Set();
    pageOf("t1").on = false;
    tabs.value = { ...tabs.value, activeId: "t1" };
    P.startPlayer();
    show(false);
    expect(pollAudible).toHaveBeenCalledTimes(1);
    await wait(5000);
    expect(A.audible.value.has("t1")).toBe(false);
    pageOf("t1").on = true;
    await wait(6000);
    expect(A.audible.value.has("t1")).toBe(true);
    scripts.length = 0;
    await wait(120_000);
    expect(scripts).toEqual([]);
  });
  it("stops asking when the person comes back", async () => {
    A.audible.value = new Set();
    tabs.value = { ...tabs.value, activeId: "t1" };
    P.startPlayer();
    show(false); show(true);
    scripts.length = 0;
    await wait(60_000);
    expect(scripts).toEqual([]);
  });
});
