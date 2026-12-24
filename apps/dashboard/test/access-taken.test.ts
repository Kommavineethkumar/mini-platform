// What it can touch, round one hundred and twelve: the Dashboard's own frame hears the word that the person took back one of
// its areas (other apps' actions, the activity log), stops asking for the tiles that need it, and reads them again once it is back.
import { describe, expect, it, vi } from "vitest";
import { Store, type Kv } from "../src/store";
import { DOC_KEY } from "../src/core/doc";
import { ACTIVITY_CAP, INVOKE_CAP, capBack, capLost, heard, libraryTarget, pressRefused, refusedAccess, stoppedPart, takenIn, takenLine, tileNeeds, whenWords } from "../src/core/accessTaken";
import type { HostApi, HostWidget } from "../src/client";
import type { Doc, WidgetDecl } from "../src/core/types";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const AT = new Date(2026, 11, 13, 15, 32).getTime();
const MIN = 60_000;

describe("what the Dashboard makes of the word", () => {
  it("follows only its own areas, and an id on both sides says nothing", () => {
    expect(capLost({ lost: [INVOKE_CAP], back: [] }, INVOKE_CAP)).toBe(true);
    expect(capLost({ lost: [INVOKE_CAP], back: [INVOKE_CAP] }, INVOKE_CAP)).toBe(false);
    expect(capBack({ lost: [], back: [ACTIVITY_CAP] }, ACTIVITY_CAP)).toBe(true);
    const none = {};
    expect(heard(none, { lost: ["host.fs", "storage.kv", "shell.views"], back: [] }, AT, "w")).toBe(none);
    expect(heard(none, { lost: [INVOKE_CAP], back: [INVOKE_CAP] }, AT, "w")).toBe(none);
    const one = heard(none, { lost: [INVOKE_CAP], back: [] }, AT, "w");
    expect(one).toEqual({ [INVOKE_CAP]: { at: AT, workspace: "w" } });
    expect(heard(one, { lost: [], back: [INVOKE_CAP] }, AT + MIN, "other")).toEqual({});
  });

  it("holds a word only in the workspace it was heard in", () => {
    const r = heard({}, { lost: [ACTIVITY_CAP], back: [] }, AT, "a");
    expect(takenIn(r, ACTIVITY_CAP, "a")).toBeDefined();
    expect(takenIn(r, ACTIVITY_CAP, "b")).toBeUndefined();
    expect(takenIn(r, null, "a")).toBeUndefined();
  });

  it("reads only a missing grant as taken", () => {
    expect(refusedAccess({ code: "capability_not_granted" })).toBe(true);
    expect(refusedAccess({ code: "capability_not_declared" })).toBe(false);
    expect(refusedAccess({ code: "internal" })).toBe(false);
    expect(refusedAccess(null)).toBe(false);
  });

  it("knows which tiles need which area as a whole", () => {
    expect(tileNeeds({ t: "app" })).toBe(INVOKE_CAP);
    expect(tileNeeds({ t: "custom", id: "c1" })).toBe(INVOKE_CAP);
    expect(tileNeeds({ t: "builtin", id: "activity" })).toBe(ACTIVITY_CAP);
    for (const id of ["needs-you", "today", "summary", "greeting", "clock", "links"]) expect(tileNeeds({ t: "builtin", id })).toBeNull();
    expect(tileNeeds({ t: "action" })).toBeNull();
  });

  it("says what stopped, since when, and that it looked again", () => {
    const t = { at: AT, workspace: "w" };
    expect(takenLine(INVOKE_CAP, t, AT - MIN, AT + 8 * MIN)).toBe("You took back the use of other apps from the Dashboard today at 15:32, so this widget stopped asking. Not updated since 15:31.");
    expect(takenLine(ACTIVITY_CAP, t, null, AT)).toBe("You took back the activity log from the Dashboard today at 15:32, so this widget stopped asking.");
    expect(takenLine(INVOKE_CAP, { ...t, lookedAt: AT + 8 * MIN }, null, AT + 8 * MIN)).toBe("You took back the use of other apps from the Dashboard today at 15:32, so this widget stopped asking. It looked again at 15:40 and it is still not allowed.");
    expect(whenWords(AT, AT + 86_400_000)).toBe("yesterday at 15:32");
    expect(whenWords(AT, AT + 3 * 86_400_000)).toMatch(/^on .+ at 15:32$/);
    expect(stoppedPart(INVOKE_CAP)).toBe("Stopped: you took back the use of other apps from the Dashboard.");
    expect(pressRefused()).toContain("Nothing was run");
  });

  it("opens the Dashboard's own page in the Library, a new opening each press", () => {
    expect(libraryTarget(5)).toEqual({ app: "core", view: "library", params: { appId: "dev.mini.dashboard", section: "granted", n: 5 } });
  });
});

// ---------------------------------------------------------------- the store

const decl = (id: string, o: Partial<WidgetDecl> = {}): WidgetDecl => ({ appId: "dev.mini.sysmon", appName: "System Monitor", id, title: id, action: `sysmon.${id}.v1`, sizes: ["s", "m"], defaultSize: "s", refreshSec: 30, ...o });
const app = (id: string, widget: string) => ({ id, ref: { t: "app" as const, app: "dev.mini.sysmon", widget }, size: "s" as const });
const doc = (items: Doc["items"]): Doc => ({ v: 1, items, customs: {}, edited: true, seeded: [] });
const memKv = (init: Record<string, unknown>): Kv => {
  const data = new Map<string, unknown>(Object.entries(init));
  return { async get(k) { return structuredClone(data.get(k) ?? null); }, async set(k, v) { data.set(k, structuredClone(v)); } };
};
const refused = () => Object.assign(new Error("Dashboard has not been allowed to use actions.invoke."), { code: "capability_not_granted" });
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); };

function clock() {
  let t = AT - 2 * MIN;
  const timers: { fn: () => void; at: number }[] = [];
  return {
    now: () => t,
    setTimer: (fn: () => void, ms: number) => { const h = { fn, at: t + ms }; timers.push(h); return h; },
    clearTimer: (h: unknown) => { const i = timers.indexOf(h as never); if (i >= 0) timers.splice(i, 1); },
    /** Move time on, running each timer as it falls due. */
    async advance(ms: number) {
      const end = t + ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        const next = timers[0];
        if (!next || next.at > end) break;
        timers.shift(); t = next.at; next.fn(); await settle();
      }
      t = end;
    },
  };
}

function host(over: Partial<HostApi> = {}, decls: WidgetDecl[] = [decl("cpu"), decl("top")]) {
  const reads: string[] = [], watched: string[][] = [], calls: string[] = [];
  let answer: (app: string, widget: string) => Promise<HostWidget> = async () => ({ status: "ok", data: { kind: "metric", value: 42 }, updatedAt: AT - 3 * MIN });
  const h: HostApi = {
    async widgets() { return { decls, source: "widgets" }; },
    async actions() { calls.push("actions"); return [{ id: "notes.sync.v1", appId: "dev.mini.notes", title: "Sync", sideEffect: "local" }]; },
    async invokeRead(a) { calls.push(`read:${a}`); return { runs: [], conversations: [] }; },
    async invokePerson(a) { calls.push(`person:${a}`); return {}; },
    async activity() { calls.push("activity"); return []; },
    async requests() { return { ok: true, requests: [] }; },
    async summary() { return { count: 0, apps: [], sessions: null, source: "actions" }; },
    async widgetRead(a, w) { reads.push(`${a}/${w}`); return answer(a, w); },
    async widgetWatch(list) { watched.push(list.map((x) => x.widget)); },
    appIconUrl: () => "", openView: vi.fn(), async askAgent() { return "intent"; }, toast: vi.fn(),
    ...over,
  };
  return Object.assign(h, { reads, watched, calls, answerWith(f: typeof answer) { answer = f; } });
}

async function open(items: Doc["items"], h = host(), workspace = { at: "w1" }) {
  const c = clock();
  const s = new Store({ host: h, kv: memKv({ [DOC_KEY]: doc(items) }), clock: c, now: c.now, workspace: () => workspace.at, saveDelayMs: 60_000 });
  await s.load();
  await settle();
  return { s, h, c, workspace };
}

const lostInvoke = { lost: [INVOKE_CAP], back: [] };
const backInvoke = { lost: [], back: [INVOKE_CAP] };

describe("the Dashboard's tiles when other apps' actions are taken back", () => {
  it("stops every app widget at once, keeps what it showed, and asks nothing more", async () => {
    const { s, h, c } = await open([app("a", "cpu"), app("b", "top")]);
    expect(h.reads).toEqual(["dev.mini.sysmon/cpu", "dev.mini.sysmon/top"]);
    const watches = h.watched.length;
    s.access(lostInvoke);
    await c.advance(30 * MIN);
    expect(h.reads).toHaveLength(2);
    expect(h.watched).toHaveLength(watches);
    expect(s.scheduler.has("a") || s.scheduler.has("b")).toBe(false);
    expect(s.state("a").value).toMatchObject({ status: "ok", data: { value: 42 } });
    expect(s.takenText(must(s.doc.value?.items[0]), s.state("a").value)).toBe("You took back the use of other apps from the Dashboard today at 15:30, so this widget stopped asking. Not updated since 15:29.");
    s.dispose();
  });

  it("does not turn a read refused in flight into an error", async () => {
    const h = host();
    let reject!: (e: unknown) => void;
    h.answerWith(() => new Promise((_, r) => { reject = r; }));
    const { s } = await open([app("a", "cpu")], h);
    expect(s.state("a").value.busy).toBe(true);
    s.access(lostInvoke);
    reject(refused());
    await settle();
    expect(s.state("a").value.status).not.toBe("error");
    expect(s.state("a").value.busy).toBe(false);
    expect(s.takenText(must(s.doc.value?.items[0]), s.state("a").value)).toContain("stopped asking.");
    s.dispose();
  });

  it("reads again at once when it is put back, and says the list on screen to the host again", async () => {
    const { s, h } = await open([app("a", "cpu"), app("b", "top")]);
    s.access(lostInvoke);
    h.answerWith(async () => ({ status: "ok", data: { kind: "metric", value: 7 }, updatedAt: AT }));
    s.access(backInvoke);
    await settle();
    expect(h.reads).toHaveLength(4);
    expect(h.watched.at(-1)).toEqual(["cpu", "top"]);
    expect(s.state("a").value).toMatchObject({ status: "ok", data: { value: 7 } });
    expect(s.takenText(must(s.doc.value?.items[0]), s.state("a").value)).toBeUndefined();
    s.dispose();
  });

  it("leaves a word about another area alone", async () => {
    const { s, h, c } = await open([app("a", "cpu")]);
    s.access({ lost: ["host.fs", "storage.kv"], back: [] });
    await c.advance(31_000);
    expect(h.reads).toHaveLength(2);
    expect(s.takenAreas.value).toEqual({});
    s.dispose();
  });

  it("asks once on the person's Refresh: still refused says so, allowed brings every tile back", async () => {
    const { s, h, c } = await open([app("a", "cpu"), app("b", "top")]);
    s.access(lostInvoke);
    await c.advance(8 * MIN);
    h.answerWith(async () => { throw refused(); });
    s.refresh("a");
    await settle();
    expect(h.reads).toHaveLength(3);
    expect(s.state("a").value.status).toBe("ok");
    expect(s.takenText(must(s.doc.value?.items[0]), s.state("a").value)).toContain("It looked again at 15:38 and it is still not allowed.");
    await c.advance(30 * MIN);
    expect(h.reads).toHaveLength(3);
    h.answerWith(async () => ({ status: "ok", data: { kind: "metric", value: 3 }, updatedAt: AT }));
    s.refresh("a");
    await settle();
    expect(s.takenAreas.value).toEqual({});
    expect(h.reads.filter((r) => r.endsWith("/top"))).toHaveLength(2);
    expect(s.state("b").value).toMatchObject({ status: "ok", data: { value: 3 } });
    s.dispose();
  });

  it("runs no pinned action and no item button while taken, and says why", async () => {
    const pin = { id: "p", ref: { t: "action" as const, app: "dev.mini.notes", action: "notes.sync.v1", label: "Sync" }, size: "s" as const };
    const { s, h } = await open([pin]);
    s.access(lostInvoke);
    await s.pressTile("p");
    expect(await s.runAction("p", { id: "notes.sync.v1", label: "Sync" })).toBe(false);
    expect(h.calls.filter((x) => x.startsWith("person:") || x === "actions")).toEqual([]);
    expect(s.ran.value.p).toEqual({ ok: false, text: pressRefused() });
    s.dispose();
  });

  it("keeps Needs you and Today going without asking for the agent's runs or other apps' widgets", async () => {
    const h = host({}, [decl("cpu"), { ...decl("bots"), appId: "dev.mini.agent", appName: "Agent" }]);
    const { s, c } = await open([{ id: "n", ref: { t: "builtin", id: "needs-you" }, size: "l" }, { id: "t", ref: { t: "builtin", id: "today" }, size: "xl" }], h);
    s.access(lostInvoke);
    h.calls.length = 0; h.reads.length = 0;
    await c.advance(61_000);
    expect(h.calls.filter((x) => x.startsWith("read:"))).toEqual([]);
    expect(h.reads).toEqual([]);
    expect(s.state("n").value.status).toBe("ok");
    const today = s.state("t").value.data as { runsError?: string; bots?: { installed: boolean; error?: string } };
    expect(today.runsError).toBe(stoppedPart(INVOKE_CAP));
    expect(today.bots).toMatchObject({ installed: true, error: stoppedPart(INVOKE_CAP) });
    s.dispose();
  });

  it("does not carry a word into another workspace, and holds it again on coming back", async () => {
    const { s, h, workspace } = await open([app("a", "cpu")]);
    s.access(lostInvoke);
    workspace.at = "w2";
    await s.load(); await settle();
    expect(h.reads).toHaveLength(2);
    workspace.at = "w1";
    await s.load(); await settle();
    expect(h.reads).toHaveLength(2);
    expect(s.takenText(must(s.doc.value?.items[0]), s.state("a").value)).toBe("You took back the use of other apps from the Dashboard today at 15:30, so this widget stopped asking.");
    s.dispose();
  });
});

describe("the activity log taken back", () => {
  it("stops Recent activity and the counts read from it, and leaves app widgets reading", async () => {
    const { s, h, c } = await open([{ id: "r", ref: { t: "builtin", id: "activity" }, size: "l" }, { id: "m", ref: { t: "builtin", id: "summary" }, size: "m" }, app("a", "cpu")]);
    expect(h.calls.filter((x) => x === "activity").length).toBeGreaterThan(0);
    s.access({ lost: [ACTIVITY_CAP], back: [] });
    h.calls.length = 0;
    await c.advance(2 * MIN);
    expect(h.calls.filter((x) => x === "activity")).toEqual([]);
    expect(h.reads.length).toBeGreaterThan(1);
    expect(s.scheduler.has("r")).toBe(false);
    expect(s.state("m").value.status).toBe("ok");
    expect((s.state("m").value.data as { today: unknown }).today).toBeNull();
    s.access({ lost: [], back: [ACTIVITY_CAP] });
    await settle();
    expect(h.calls).toContain("activity");
    expect(s.scheduler.has("r")).toBe(true);
    s.dispose();
  });
});
