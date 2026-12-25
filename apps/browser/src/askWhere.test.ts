// Labs, Ask from where it asked, end to end against a fake host.webview: an answer "for this task" lets the same request through
// without asking while the tab stays on the site; a move to another site or closing the tab ends it, and the page is asked again.
// With the switch off, every request is queued as before.
import { beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, unknown>();
let events: ((e: unknown) => void) | null = null;
let n = 0;

const wv = {
  create: vi.fn(async (_a: unknown) => ({ id: `wv${++n}` })),
  navigate: vi.fn(async () => ({})), setBounds: vi.fn(async () => ({})), show: vi.fn(async () => ({})), hide: vi.fn(async () => ({})), close: vi.fn(async () => ({})), zoom: vi.fn(async () => ({})),
  eval: vi.fn(async (_id: string, _s: string): Promise<unknown> => ({})),
  capture: vi.fn(), overlay: vi.fn(async () => ({})),
  setStorePolicy: vi.fn(async (_s: string, _p: string) => ({})),
  inspect: vi.fn(async (_id: string) => ({})),
  answerDialog: vi.fn(async () => ({})), answerPermission: vi.fn(async (..._a: unknown[]) => ({})), answerFileChooser: vi.fn(async () => ({})), answerAuth: vi.fn(async () => ({})),
  onEvent: vi.fn((fn: any) => { events = fn; return () => {}; }),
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
const A = await import("./askWhere");
const Reg = await import("./engines/registry");
const { DEFAULT_SETTINGS } = await import("./core/types");

const open = (id: string, url: string, extra: Record<string, unknown> = {}) => S.dispatch({ type: "open", id, url, now: Date.now(), ...extra } as never);
const ready = async (tabId: string) => { await vi.waitFor(() => expect(P.pages.value[tabId]?.wvId, tabId).toBeTruthy()); return P.pages.value[tabId].wvId!; };
const tabOf = (id: string) => S.tabs.value.tabs.find((t) => t.id === id)!;
const flush = () => new Promise((r) => setTimeout(r, 0));

let stop: (() => void)[] = [];
let tn = 0;
let tid = "";
let wid = "";
let rn = 0;
/** The page asks for its camera; true when it was let through without asking (answered yes, nothing queued). */
const askCamera = (origin = "https://meet.example.com") => {
  const requestId = `r${++rn}`;
  const before = wv.answerPermission.mock.calls.length;
  events!({ type: "webview.event", id: wid, event: "permission", requestId, permission: "camera", origin });
  const answered = wv.answerPermission.mock.calls.slice(before).some((c) => c[1] === requestId && c[2] === true);
  const queued = Live.prompts.value.some((p) => p.requestId === requestId);
  Live.prompts.value = [];
  expect(answered).not.toBe(queued);
  return answered;
};

beforeEach(async () => {
  stop.forEach((s) => s()); stop = [];
  store.clear(); n = 0; events = null;
  Object.values(wv).forEach((f) => (f as any).mockClear?.());
  for (const id of Object.keys(P.pages.value)) await P.closePage(id);
  S.tabs.value = { tabs: [], groups: [], activeId: null, rev: 0 };
  P.mode.value = "unknown"; P.visible.value = true; P.cover.value = false;
  Reg.engines.value = []; Reg.currentEngine.value = undefined;
  Live.prompts.value = []; Live.sitePerms.value = {}; A.taskAnswers.value = [];
  S.settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: true };
  const el = document.createElement("div");
  (el as any).getBoundingClientRect = () => ({ left: 0, top: 0, width: 900, height: 600, right: 900, bottom: 600 });
  P.setContainer(el);
  stop = P.startPageEffects();
  tid = `t${++tn}`;
  await open(tid, "https://meet.example.com/room");
  wid = await ready(tid);
});

describe("Ask from where it asked, through the page events", () => {
  it("after Allow for this task the page's next request is let through, on the same site only", async () => {
    expect(askCamera()).toBe(false); // asked: the card would show
    A.noteTaskAnswer(tabOf(tid), "https://meet.example.com", "camera", "allow");
    expect(askCamera()).toBe(true);
    expect(askCamera("https://other.example.net")).toBe(false); // another origin asks for itself
    await S.dispatch({ type: "update", id: tid, patch: { url: "https://www.example.com/lobby" } }); // same site
    await flush();
    expect(askCamera()).toBe(true);
  });

  it("moving to another site ends the task: coming back asks again", async () => {
    A.noteTaskAnswer(tabOf(tid), "https://meet.example.com", "camera", "allow");
    events!({ type: "webview.event", id: wid, event: "navigated", url: "https://news.example.org/" });
    await vi.waitFor(() => expect(tabOf(tid).url).toBe("https://news.example.org/"));
    await vi.waitFor(() => expect(A.taskAnswers.value).toEqual([]));
    await S.dispatch({ type: "update", id: tid, patch: { url: "https://meet.example.com/room" } });
    await flush();
    expect(askCamera()).toBe(false);
  });

  it("closing the tab ends the task", async () => {
    A.noteTaskAnswer(tabOf(tid), "https://meet.example.com", "camera", "allow");
    expect(A.taskAnswers.value).toHaveLength(1);
    await S.dispatch({ type: "close", id: tid });
    await vi.waitFor(() => expect(A.taskAnswers.value).toEqual([]));
  });

  it("Allow once and Don't allow leave nothing behind: the next request asks again", () => {
    A.noteTaskAnswer(tabOf(tid), "https://meet.example.com", "camera", "deny");
    expect(askCamera()).toBe(false);
  });

  it("with the switch off nothing is let through for a task: every request asks, as before", () => {
    A.noteTaskAnswer(tabOf(tid), "https://meet.example.com", "camera", "allow");
    S.settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: false };
    expect(askCamera()).toBe(false);
  });

  it("the switch going off while the Browser is open forgets the answers, and turning it on again does not bring them back", () => {
    A.noteTaskAnswer(tabOf(tid), "https://meet.example.com", "camera", "allow");
    A.noteOnceAnswer(tabOf(tid), "https://meet.example.com", "microphone");
    expect(A.taskAnswersOf(tid)).toHaveLength(1);
    expect(A.onceAnswersOf(tid)).toHaveLength(1);
    S.settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: false };
    expect(A.taskAnswers.value).toEqual([]);
    expect(A.onceAnswers.value).toEqual([]);
    S.settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: true };
    expect(A.taskAnswers.value).toEqual([]);
    expect(askCamera()).toBe(false);
  });
});

describe("remembered answers for a request that covers several permissions", () => {
  /** The page asks for camera and microphone in one request; "allow" / "deny" when the Browser answered it, "asked" when queued. */
  const askBoth = (): "allow" | "deny" | "asked" => {
    const requestId = `r${++rn}`;
    const before = wv.answerPermission.mock.calls.length;
    events!({ type: "webview.event", id: wid, event: "permission", requestId, permission: "camera", includes: ["camera", "microphone"], origin: "https://meet.example.com" });
    const call = wv.answerPermission.mock.calls.slice(before).find((c) => c[1] === requestId);
    const queued = Live.prompts.value.some((p) => p.requestId === requestId);
    Live.prompts.value = [];
    expect(queued).toBe(!call);
    return call ? (call[2] ? "allow" : "deny") : "asked";
  };

  it("is allowed only when every permission was allowed, refused when any was blocked, and asked otherwise", () => {
    Live.rememberAnswer("https://meet.example.com", "camera", "allow");
    expect(askBoth()).toBe("asked"); // the camera alone was allowed: the microphone was never answered
    Live.rememberAnswer("https://meet.example.com", "microphone", "allow");
    expect(askBoth()).toBe("allow");
    Live.rememberAnswer("https://meet.example.com", "microphone", "deny");
    expect(askBoth()).toBe("deny");
  });
});

describe("Labs: Ask from where it asked setting", async () => {
  const manifest = (await import("../manifest.json")).default as { settings?: { key: string; type?: string; default?: unknown }[] };
  const field = manifest.settings?.find((s) => s.key === "labsAskWhere");
  it("is off by default, in the code and in the manifest, and follows only a boolean", () => {
    expect(DEFAULT_SETTINGS.labsAskWhere).toBe(false);
    expect(S.readSettings(undefined).labsAskWhere).toBe(false);
    expect(field?.type).toBe("boolean");
    expect(field?.default).toBe(false);
    expect(S.readSettings({ labsAskWhere: true }).labsAskWhere).toBe(true);
    expect(S.readSettings({ labsAskWhere: "yes" }).labsAskWhere).toBe(false);
  });
});
