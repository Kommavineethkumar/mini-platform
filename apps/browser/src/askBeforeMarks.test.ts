// Labs, Ask from where it asked, round thirty-one, end to end against a fake host.webview: when a lasting answer settles a request
// without a card, the button that asked keeps a small mark (askBeforeMarks.ts). It asks the engine's page layer first, falls back to
// the page-script guess, goes when the answer is taken back, the tab navigates or closes, or the switch goes off, and is never drawn
// on a private or agent tab, for another origin, or with the switch off. The request's answer itself is unchanged.
import { beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, unknown>();
let events: ((e: unknown) => void) | null = null;
let n = 0;
/** What the fake engine's page layer answers to `anchor`; undefined throws (an engine without the op). */
let anchorAnswer: unknown;
/** Whether the page script says it drew the mark. */
let drawn = true;

const wv = {
  create: vi.fn(async (_a: unknown) => ({ id: `wv${++n}` })),
  navigate: vi.fn(async () => ({})), setBounds: vi.fn(async () => ({})), show: vi.fn(async () => ({})), hide: vi.fn(async () => ({})), close: vi.fn(async () => ({})), zoom: vi.fn(async () => ({})),
  eval: vi.fn(async (_id: string, s: string): Promise<unknown> => (s.includes("var ID=\"before:") && s.includes("PATHS=") ? { drawn } : {})),
  anchor: vi.fn(async (_id: string, _a: unknown): Promise<unknown> => { if (anchorAnswer === undefined) throw new Error("unsupported"); return anchorAnswer; }),
  capture: vi.fn(), overlay: vi.fn(async () => ({})),
  setStorePolicy: vi.fn(async (_s: string, _p: string) => ({})),
  inspect: vi.fn(async (_id: string) => ({})),
  answerDialog: vi.fn(async () => ({})), answerPermission: vi.fn(async (..._a: unknown[]) => ({})), answerFileChooser: vi.fn(async () => ({})), answerAuth: vi.fn(async () => ({})),
  onEvent: vi.fn((fn: (e: unknown) => void) => { events = fn; return () => {}; }),
};

vi.mock("./webview", () => ({ wv }));
vi.mock("./mini", () => ({
  standalone: false, isVisible: () => true,
  iframeRect: async () => ({ x: 0, y: 0, w: 900, h: 700 }), refreshRect: async () => ({ x: 0, y: 0, w: 900, h: 700 }),
  hostRole: async () => null, viewId: () => "main", viewInstance: () => "i1", viewParams: () => ({}),
  ready: async () => ({ view: { id: "main", instance: "i1", slot: "pane" }, settings: {} }),
  mini: {
    handle: () => {}, on: () => () => {},
    kv: {
      get: async (k: string) => store.get(k),
      set: async (k: string, v: unknown) => { store.set(k, JSON.parse(JSON.stringify(v))); },
      delete: async (k: string) => { store.delete(k); }, list: async () => [],
    },
    ui: { toast: vi.fn(), openView: vi.fn(), askDeveloperMode: vi.fn(async () => ({ enabled: true })) }, cap: vi.fn(async () => ({})),
  },
}));

const P = await import("./pages");
const S = await import("./state");
const Live = await import("./live");
const B = await import("./askBeforeMarks");
const Reg = await import("./engines/registry");
const { DEFAULT_SETTINGS } = await import("./core/types");

const ME = "https://meet.example.com";
const open = (id: string, url: string, extra: Record<string, unknown> = {}) => S.dispatch({ type: "open", id, url, now: Date.now(), ...extra } as Parameters<typeof S.dispatch>[0]);
const ready = async (tabId: string) => {
  await vi.waitFor(() => expect(P.pages.value[tabId]?.wvId, tabId).toBeTruthy());
  const w = P.pages.value[tabId]?.wvId;
  if (!w) throw new Error(`no webview for ${tabId}`);
  return w;
};
const flush = () => new Promise((r) => setTimeout(r, 0));
const isMark = (s: string) => s.includes("var ID=\"before:") && s.includes("PATHS=");
const markScripts = () => wv.eval.mock.calls.map((c) => c[1] as string).filter(isMark);
const clears = () => wv.eval.mock.calls.map((c) => c[1] as string).filter((s) => s.includes("data-mini-ask-mark") && s.includes("\"before:") && !isMark(s));

let stop: (() => void)[] = [];
let tn = 0;
let tid = "";
let wid = "";
let rn = 0;
/** The page asks; resolves with what the Browser answered (true, false, or null when it queued a card). */
const ask = async (permission = "camera", origin = ME, includes?: string[], id = wid) => {
  const requestId = `r${++rn}`;
  if (!events) throw new Error("no event listener");
  events({ type: "webview.event", id, event: "permission", requestId, permission, origin, ...(includes ? { includes } : {}) });
  const call = wv.answerPermission.mock.calls.find((c) => c[1] === requestId);
  Live.prompts.value = [];
  await flush(); await flush();
  return call ? (call[2] as boolean) : null;
};

beforeEach(async () => {
  for (const s of stop) s();
  stop = [];
  store.clear(); n = 0; rn = 0; events = null; anchorAnswer = undefined; drawn = true;
  for (const f of Object.values(wv)) (f as { mockClear?: () => void }).mockClear?.();
  B.resetBeforeMarksForTests();
  for (const id of Object.keys(P.pages.value)) await P.closePage(id);
  S.tabs.value = { tabs: [], groups: [], activeId: null, rev: 0 };
  P.mode.value = "unknown"; P.visible.value = true; P.cover.value = false;
  Reg.engines.value = []; Reg.currentEngine.value = undefined;
  Live.prompts.value = []; Live.sitePerms.value = {};
  S.settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: true };
  const el = document.createElement("div");
  el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 900, height: 600, right: 900, bottom: 600 }) as DOMRect;
  P.setContainer(el);
  stop = P.startPageEffects();
  tid = `t${++tn}`;
  await open(tid, `${ME}/room`);
  wid = await ready(tid);
});

describe("the mark a lasting answer leaves on the button that asked", () => {
  it("a remembered yes settles the request as before and marks the control the page script finds; the answer is unchanged", async () => {
    Live.rememberAnswer(ME, "camera", "allow");
    expect(await ask()).toBe(true);
    expect(markScripts()).toHaveLength(1);
    expect(markScripts()[0]).toContain("NO=false");
    expect(markScripts()[0]).toContain("AT=null");
    expect(B.beforeMarks()).toEqual([{ id: "before:r1", tabId: tid, perms: ["camera"], decision: "allow" }]);
    expect(wv.answerPermission).toHaveBeenCalledTimes(1);
  });

  it("a remembered block marks only the blocked permission, struck through", async () => {
    Live.rememberAnswer(ME, "camera", "allow");
    Live.rememberAnswer(ME, "microphone", "deny");
    expect(await ask("camera", ME, ["camera", "microphone"])).toBe(false);
    expect(markScripts()[0]).toContain("NO=true");
    expect(B.beforeMarks()[0]).toMatchObject({ perms: ["microphone"], decision: "deny" });
  });

  it("asks the engine's page layer first and marks the control it says was pressed, at its box", async () => {
    anchorAnswer = { kind: "element", box: { x: 100, y: 200, w: 120, h: 32 }, name: "Join with camera", vw: 900, vh: 600, armed: true };
    Live.rememberAnswer(ME, "camera", "allow");
    await ask();
    expect(wv.anchor).toHaveBeenCalledWith(wid, expect.objectContaining({ origin: ME, draw: false }));
    expect(markScripts()[0]).toContain("AT={\"x\":100,\"y\":200,\"w\":120,\"h\":32}");
    expect(B.beforeMarks()).toHaveLength(1);
  });

  it("when the engine answered that nothing was pressed, there is no guess and no mark", async () => {
    anchorAnswer = { kind: "none", vw: 900, vh: 600, armed: true };
    Live.rememberAnswer(ME, "camera", "allow");
    expect(await ask()).toBe(true);
    expect(markScripts()).toHaveLength(0);
    expect(B.beforeMarks()).toEqual([]);
  });

  it("nothing is kept when the page drew nothing", async () => {
    drawn = false;
    Live.rememberAnswer(ME, "camera", "allow");
    await ask();
    expect(markScripts()).toHaveLength(1);
    expect(B.beforeMarks()).toEqual([]);
  });

  it("goes when the answer is taken back (Ask again, Forget this site) or changed", async () => {
    Live.rememberAnswer(ME, "camera", "allow");
    await ask();
    Live.forgetAnswer(ME, "camera");
    expect(B.beforeMarks()).toEqual([]);
    expect(clears().some((s) => s.includes("before:r1"))).toBe(true);
    Live.rememberAnswer(ME, "camera", "allow");
    Live.rememberAnswer(ME, "microphone", "allow");
    await ask("camera", ME, ["camera", "microphone"]);
    expect(B.beforeMarks()).toHaveLength(1);
    Live.rememberAnswer(ME, "microphone", "deny");
    expect(B.beforeMarks()).toEqual([]);
    Live.rememberAnswer(ME, "microphone", "allow");
    await ask("camera", ME, ["camera", "microphone"]);
    Live.forgetSiteAnswers(ME);
    expect(B.beforeMarks()).toEqual([]);
  });

  it("goes when the tab navigates or closes, and when the switch goes off", async () => {
    Live.rememberAnswer(ME, "camera", "allow");
    await ask();
    await S.dispatch({ type: "update", id: tid, patch: { url: `${ME}/room/2` } });
    await flush();
    expect(B.beforeMarks()).toEqual([]);
    await ask();
    expect(B.beforeMarks()).toHaveLength(1);
    S.settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: false };
    expect(B.beforeMarks()).toEqual([]);
    S.settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: true };
    await ask();
    await S.dispatch({ type: "close", id: tid });
    await vi.waitFor(() => expect(B.beforeMarks()).toEqual([]));
  });

  it("a press asking again replaces the earlier mark for the same permissions", async () => {
    Live.rememberAnswer(ME, "camera", "allow");
    await ask();
    await ask();
    expect(B.beforeMarks().map((m) => m.id)).toEqual(["before:r2"]);
  });

  it("never with the switch off, for an embedded frame's origin, or on a private or agent tab", async () => {
    Live.rememberAnswer(ME, "camera", "allow");
    S.settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: false };
    expect(await ask()).toBe(true); // the lasting answer still applies, as before the lab
    S.settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: true };
    Live.rememberAnswer("https://video.example.net", "camera", "allow");
    expect(await ask("camera", "https://video.example.net")).toBe(true);
    expect(markScripts()).toHaveLength(0);
    const tab = { id: tid, url: `${ME}/room` };
    expect(await B.markAsBefore({ ...tab, private: true }, ME, ["camera"], "allow", "x1", { run: async () => ({ drawn: true }) })).toBe(false);
    expect(await B.markAsBefore({ ...tab, agent: true }, ME, ["camera"], "allow", "x2", { run: async () => ({ drawn: true }) })).toBe(false);
    expect(B.beforeMarks()).toEqual([]);
  });
});
