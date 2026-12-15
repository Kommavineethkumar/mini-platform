import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createCollabRoom, MiniApiError, type CollabEvents, type CollabHost, type CollabRoomOptions, type Kv } from "@mini/sdk";
import { guardedHostFixture } from "../../../../tools/e2e/guarded-host-fixture";
import { fakeCollabHost, fakePortal } from "../../../../sdk/js/test/harness";
import { profiles } from "../profileState";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { capabilitiesFor, collabScopeKey, type CollabPeer, type CollabScope, type MiniEvent } from "@mini/types";
import { walkthroughProblem, type WalkthroughEntry, followReducer, followTarget, initialFollow, type FollowAction, type FollowState, type WalkthroughPerson, type WalkthroughStep } from "../core/walkthrough";
import type { Follower, FollowerView, Presenter, WalkthroughRoom } from "../walkthroughRoom";

interface FakeTab { id: string; url: string; title: string; private: boolean; openedAt?: number; profile?: string }
let syntheticTabProfile: string | undefined;
const commitReviewedBackgroundTab = vi.fn<(url: string, profile: string | null, current: () => boolean) => Promise<string | undefined>>();
const activeTab = signal<FakeTab | null>(null);
const tabs = signal<{ tabs: FakeTab[] }>({ tabs: [] });
const pages = signal<Record<string, { failed?: string; wvId?: string; loadStart?: number; loadCompletion?: number; loading?: boolean }>>({});
type SharedSelection = { url: string; highlight: string };
const evalIn = vi.fn(async (): Promise<SharedSelection> => ({ url:activeTab.value?.url ?? "", highlight:"" }));
const navigate = vi.fn(async (tabId: string, url: string): Promise<void> => {
  tabs.value = { tabs: tabs.value.tabs.map((t) => (t.id === tabId ? { ...t, url } : t)) };
});
const waitLoaded = vi.fn(async (): Promise<boolean> => true);
const findIn = vi.fn(async () => ({ found: true, count: 1 }));
const webviewIdOf = vi.fn((tabId: string): string | undefined => `wv-${tabId}`);
type LogRow = { seq: number; url: string; type?: string; status?: number; ts: number };
const network = vi.fn(async (_id: string, _a: { since?: number; limit?: number }) => ({ entries: [] as LogRow[], next: 0, complete: true }));
// The first walkthrough tab is "w"; each further page opens in its own tab ("w2", "w3", …, flow BRW-26).
const openTab = vi.fn(async (url: string, opts: { private?: boolean }): Promise<string> => {
  const id = tabs.value.tabs.some((t) => t.id === "w") ? `w${tabs.value.tabs.length + 1}` : "w";
  tabs.value = { tabs: [...tabs.value.tabs, { id, url, title: "", private: !!opts.private, openedAt: tabs.value.tabs.length + 1,
    ...(syntheticTabProfile ? { profile: syntheticTabProfile } : {}) }] };
  return id;
});
const activate = vi.fn(async (): Promise<void> => undefined);
const copyText = vi.fn<typeof import("../clipboard").copyText>(async () => true);
const toast = vi.fn<(text: string) => void>();
const toastError = vi.fn<(text: string) => void>();
const room = { name: "walkthrough-abc", status: "live", get scope(): CollabScope { return mini.collab.scope(); }, close: vi.fn(), get: vi.fn() };
const savedWalkthroughs = new Map<string, unknown>();
const localWalkthrough = {
  list: vi.fn(async (prefix = "", _workspace?: string) => [...savedWalkthroughs.keys()].filter((key) => key.startsWith(prefix))),
  get: vi.fn(async (key: string) => savedWalkthroughs.get(key)),
  compareExchange: vi.fn(async (key: string, before: unknown, after: unknown) => {
    if (JSON.stringify(savedWalkthroughs.get(key)) !== JSON.stringify(before)) return false;
    if (after === undefined) savedWalkthroughs.delete(key); else savedWalkthroughs.set(key, after);
    return true;
  }),
};
const checkWalkthrough = vi.fn();
const readExactWalkthrough = vi.fn();
let fixtureScope: CollabScope | undefined;
let fixtureRoomName: string | undefined;

let presenter: Presenter & { shared: unknown[]; people: WalkthroughPerson[]; waitingList: WalkthroughPerson[]; views: FollowerView[] };
let follower: Follower & { apply(a: FollowAction): void };
const follow = vi.fn((_room?: unknown, _presenter?: string, options?: { paused?: boolean }): Follower => {
  if (options?.paused) follower.explore();
  return follower;
});
const openRoom = vi.fn(async (_collab?: unknown, _name?: string, _options?: { observeSteps: true }) => room);
const presentRoom = vi.fn(async () => presenter);

const originalContext = { account:"acct-a", org:"org-a", workspace:"ws-a", project:"project-a" };
const contextListeners = new Set<() => void>();
// The SDK's `activeInterval`, small: a timer only while the frame is active, and on return one run at once if it is due.
let frameActive = true;
const activeWatchers = new Set<(a: boolean) => void>();
const setFrameActive = (a: boolean) => { frameActive = a; for (const w of [...activeWatchers]) w(a); };
function activeInterval(fn: () => void, ms: number) {
  let t: ReturnType<typeof setInterval> | undefined;
  let last = Date.now();
  const run = () => { last = Date.now(); fn(); };
  const w = (a: boolean) => {
    if (!a) { clearInterval(t); t = undefined; return; }
    if (t === undefined) { t = setInterval(run, ms); if (Date.now() - last >= ms) run(); }
  };
  activeWatchers.add(w); w(frameActive);
  return () => { activeWatchers.delete(w); clearInterval(t); };
}
const mini = { collab:{ onScope: () => () => {}, scope: (): CollabScope => fixtureScope ?? ({
  kind: "project", account: mini.context.account, orgId: mini.context.org, workspaceId: mini.context.workspace,
  projectId: mini.context.project, self: { id: "u-me", name: "Me" }, capabilities: capabilitiesFor("member", "project"),
  key: "fixture-project", label: { workspace: "Fixture" }, role: "member",
}) }, kv: localWalkthrough, cap: readExactWalkthrough, request: checkWalkthrough, ui:{toast, toastError}, context:originalContext, activeInterval, on: (event: string, fn: () => void) => {
  if (event === "context") contextListeners.add(fn);
  return () => { contextListeners.delete(fn); };
}};
const changeContext = (next: typeof originalContext) => act(async () => {
  mini.context = next;
  for (const fn of [...contextListeners]) fn();
});
vi.mock("../mini", () => ({ mini }));
vi.mock("../pages", () => ({ pages, evalIn, navigate, waitLoaded, findIn, webviewIdOf }));
vi.mock("../webview", () => ({ wv: { network } }));
vi.mock("../state", () => ({ activeTab, tabs, commitReviewedBackgroundTab }));
vi.mock("../tabActions", () => ({ activate, copyText, openTab, copyAndToast: async (text: string, done: string, failed: string) => { const ok = await copyText(text); if (ok) toast(done); else toastError(failed); return ok; } }));
vi.mock("../walkthroughRoom", async (actual) => ({
  ...(await actual<typeof import("../walkthroughRoom")>()),
  newWalkthroughRoomName: () => fixtureRoomName ?? "walkthrough-abc",
  openWalkthroughRoom: openRoom,
  present: presentRoom,
  follow,
}));
const { WalkthroughBar, WalkthroughDialog, walkthroughOn } = await import("./Walkthrough");

function fakePresenter(): typeof presenter {
  const subs = new Set<() => void>();
  const p: typeof presenter = {
    self: { id: "u-asha", name: "Asha" }, shared: [], people: [], waitingList: [], views: [],
    invite: vi.fn(async (people: WalkthroughPerson[]) => { p.people.push(...people); }),
    revoke: vi.fn(async () => undefined),
    guests: () => p.people,
    share: vi.fn(async (tab: { private: boolean }, highlight?: string) => { if (tab.private) return "Private tabs are never shared in a walkthrough."; p.shared.push({ tab, highlight }); return null; }),
    end: vi.fn(async () => "confirmed" as const),
    endStatus: vi.fn(() => "active" as const),
    followers: () => p.views,
    waiting: () => p.waitingList,
    subscribe: (cb) => { subs.add(cb); return () => { subs.delete(cb); }; },
    close: vi.fn(),
  };
  return p;
}

function fakeFollower(): typeof follower {
  let state: FollowState = initialFollow();
  const subs = new Set<(s: FollowState) => void>();
  const f: typeof follower = {
    state: () => state,
    apply: (a) => { const next = followReducer(state, a); if (next === state) return; state = next; subs.forEach((cb) => cb(state)); },
    explore: () => f.apply({ type: "explore" }),
    rejoin: () => f.apply({ type: "rejoin" }),
    opened: vi.fn((seq: number) => f.apply({ type: "opened", seq })),
    failed: vi.fn((seq: number, reason: string) => f.apply({ type: "failed", seq, reason })),
    subscribe: (cb) => { subs.add(cb); return () => { subs.delete(cb); }; },
    close: vi.fn(),
  };
  return f;
}

const step = (seq: number, url: string, highlight?: string): WalkthroughStep => ({ seq, url, title: `Page ${seq}`, at: seq, ...(highlight ? { highlight } : {}) });
const guest = { id: "u-ben", name: "Ben" };

let root: HTMLDivElement;
const flush = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); });
const button = (name: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === name || b.getAttribute("aria-label") === name);
const press = (name: string) => { const b = button(name); if (!b) throw new Error(`no ${name} button`); b.click(); };
async function type(label: string, value: string) {
  const id = need(need([...root.querySelectorAll("label")].find((l) => l.textContent === label), "[...root.querySelectorAll('label')].find((l) => l.").getAttribute("for"), "need([...root.querySelectorAll('label')].find((l) ");
  const input = need(root.querySelector<HTMLInputElement>(`#${CSS.escape(id)}`), "root.querySelector<HTMLInputElement>('#$ {CSS.escap");
  await act(async () => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
}
async function open() {
  const close = vi.fn();
  await act(async () => render(h("div", null, h(WalkthroughBar, null), walkthroughOn() ? null : h(WalkthroughDialog, { onClose: close })), root));
}
async function rerender() { await act(async () => render(h("div", null, h(WalkthroughBar, null)), root)); }

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  mini.context = originalContext;
  fixtureScope = undefined;
  syntheticTabProfile = undefined;
  commitReviewedBackgroundTab.mockReset().mockResolvedValue("reviewed-tab");
  profiles.value = [];
  presenter = fakePresenter(); follower = fakeFollower();
  activeTab.value = { id: "t1", url: "https://docs.example/guide", title: "Guide", private: false };
  tabs.value = { tabs: [activeTab.value] }; pages.value = {};
  vi.clearAllMocks();
  savedWalkthroughs.clear();
  room.get.mockReset();
  checkWalkthrough.mockReset();
  readExactWalkthrough.mockReset();
});
afterEach(async () => {
  setFrameActive(true);
  const leave = button("Leave") ?? button("Close") ?? button("End");
  if (leave) await act(async () => { leave.click(); });
  await flush();
  render(null, root); root.remove();
});

describe("private saved share reference", () => {
  it("admits one competing window, preserves a newer marker and isolates the exact owner", async () => {
    const { walkthroughShareStore, walkthroughBindingKey } = await import("../walkthroughResume");
    const binding = { account:"acct-a", org:"org-a", workspace:"ws-a", project:"project-a", person:"u-me" };
    const saved = { v: 1 as const, owner:walkthroughBindingKey(binding), room:"walkthrough-abc",
      presenter:binding.person, started:12, savedAt:Date.now() };
    const fence = { started:12, expectedEpoch:42, expectedHead:3 };
    const kv: Pick<Kv, "get" | "compareExchange"> = {
      get: async <T,>(key: string) => await localWalkthrough.get(key) as T | undefined,
      compareExchange: localWalkthrough.compareExchange,
    };
    const a = walkthroughShareStore(kv, binding);
    const b = walkthroughShareStore(kv, binding);
    const results = await Promise.all([a.reserve(saved, fence, () => true), b.reserve(saved, fence, () => true)]);
    expect(results.filter(Boolean)).toHaveLength(1);
    const first = need(await a.read(), "one saved share operation");
    expect(first).toEqual(results.find(Boolean));
    expect(await b.read()).toEqual(first);
    expect(await a.read(first.reservedAt + 24 * 60 * 60 * 1000)).toBeUndefined();
    expect(await walkthroughShareStore(kv, { ...binding, person:"other" }).read()).toBeUndefined();
    expect(await walkthroughShareStore(kv, { ...binding, project:"elsewhere" }).read()).toBeUndefined();

    expect(await a.clear(first)).toBe(true);
    const next = need(await b.reserve(saved, { ...fence, expectedHead:4 }, () => true), "new reference");
    expect(await a.clear(first)).toBe(false);
    expect(await a.read()).toEqual(next);
    expect(next.operationId).not.toBe(first.operationId);
  });
});

describe("presenter", () => {
  async function start() {
    await open();
    await type("Start a walkthrough", "Onboarding");
    await act(async () => { press("Start"); });
    await flush(); if (walkthroughOn()) await rerender();
  }

  it("does not start a presentation with an unfinished title and uses the committed title before repaint", async () => {
    await open();
    const label = need([...root.querySelectorAll("label")].find(el => el.textContent === "Start a walkthrough"), "title label");
    const field = need(root.querySelector<HTMLInputElement>(`#${CSS.escape(label.htmlFor)}`), "title field");
    const send = () => press("Start");
    await act(async () => {
      field.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      field.value = "あん";
      field.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true }));
      field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, isComposing: true }));
      send();
    });
    expect(openRoom).not.toHaveBeenCalled();
    expect(presentRoom).not.toHaveBeenCalled();
    expect(walkthroughOn()).toBe(false);
    await act(async () => {
      field.value = "案内の確認";
      field.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: field.value }));
      field.dispatchEvent(new InputEvent("input", { bubbles: true }));
      send();
      send();
    });
    await flush();
    await rerender();
    expect(openRoom).toHaveBeenCalledTimes(1);
    expect(presentRoom).toHaveBeenCalledExactlyOnceWith(room, "案内の確認");
    expect(root.textContent).toContain("Presenting 案内の確認");
  });

  it("checks the original presenter's saved walkthrough without opening it or publishing anything", async () => {
    const scope = mini.collab.scope();
    fixtureScope = { ...scope, self: presenter.self };
    const meta = { by: presenter.self.id, seq: 1, value: { title: "Private title", started: 15 } };
    room.get.mockImplementation((id: string) => id === "meta" ? meta : undefined);
    await start();
    await act(async () => { press("Remember as presenter"); });
    await vi.waitFor(() => expect(toast).toHaveBeenCalledWith("Presentation remembered in this project."));
    expect(savedWalkthroughs.size).toBe(1);
    expect([...savedWalkthroughs.keys()][0]).toMatch(/^browser\.walkthrough\.presenter\.v1\./);
    expect(JSON.stringify([...savedWalkthroughs.values()])).not.toContain("Private title");
    expect(checkWalkthrough).not.toHaveBeenCalled();

    await changeContext({ ...originalContext, project: "other-project" });
    await act(async () => render(null, root));
    await open(); await flush();
    expect(button("Check saved presentation")).toBeUndefined();
    await act(async () => render(null, root));
    fixtureScope = { ...scope, self: { id: "u-different", name: "Different" } };
    await changeContext(originalContext);
    await open(); await flush();
    expect(button("Check saved presentation")).toBeUndefined();
    await act(async () => render(null, root));
    fixtureScope = { ...scope, self: presenter.self, role: "viewer", capabilities: capabilitiesFor("viewer", "project") };
    await open(); await flush();
    expect(button("Check saved presentation")).toBeUndefined();
    expect(checkWalkthrough).not.toHaveBeenCalled();
    await act(async () => render(null, root));
    fixtureScope = { ...scope, self: presenter.self };
    await open();
    await vi.waitFor(() => expect(button("Check saved presentation")).toBeDefined());
    expect(button("Check saved walkthrough")).toBeUndefined();
    expect(checkWalkthrough).not.toHaveBeenCalled();

    checkWalkthrough.mockResolvedValueOnce({ doc: { v: 1, room: "walkthrough-abc", entries: { meta } } });
    await act(async () => { press("Check saved presentation"); });
    await vi.waitFor(() => expect(root.textContent).toContain("Your saved presentation is still active. Nothing was opened."));
    expect(checkWalkthrough).toHaveBeenCalledExactlyOnceWith("GET", "/api/v1/collab/project/project-a/walkthrough-abc?account=acct-a&org=org-a");
    expect(button("Review ending presentation")).toBeUndefined(); // An older Portal has no End fence.
    expect(openRoom).toHaveBeenCalledTimes(1);
    expect(presentRoom).toHaveBeenCalledTimes(1);
    expect(presenter.end).not.toHaveBeenCalled();
    expect(presenter.share).not.toHaveBeenCalled();

    checkWalkthrough.mockResolvedValueOnce({ doc: { v: 1, room: "walkthrough-abc", entries: { meta: {
      ...meta, value: { ...meta.value, started: 16 },
    } } } });
    await act(async () => { press("Check saved presentation"); });
    await vi.waitFor(() => expect(root.textContent).toContain("Mini could not verify the saved presentation"));
    checkWalkthrough.mockResolvedValueOnce({ v: 1, room: "walkthrough-abc", entries: { meta: {
      ...meta, value: { ...meta.value, ended: 19 },
    } } });
    await act(async () => { press("Check saved presentation"); });
    await vi.waitFor(() => expect(root.textContent).toContain("Your saved presentation has ended."));
    await act(async () => { press("Forget saved presentation"); });
    await vi.waitFor(() => expect(savedWalkthroughs.size).toBe(0));
    expect(presenter.end).not.toHaveBeenCalled();
    expect(openTab).not.toHaveBeenCalled();
  });

  it("announces saved presenter presence only after an explicit exact check", async () => {
    fixtureScope = { ...mini.collab.scope(), self: presenter.self };
    const meta = { by: presenter.self.id, seq: 1, value: { title: "Original walkthrough", started: 12 } };
    const doc = (head = 3) => ({ v: 1, room: "walkthrough-abc", head, walkthroughEpoch: 42, restoreEpoch: 42,
      walkthroughPresence: true, capabilities: { canWrite: true }, entries: { meta } });
    room.get.mockReturnValue(meta);
    await start();
    await act(async () => { press("Remember as presenter"); });
    await vi.waitFor(() => expect(savedWalkthroughs.size).toBe(1));
    await changeContext({ ...originalContext, project: "elsewhere" });
    await act(async () => render(null, root));
    await changeContext(originalContext);
    await open();
    await vi.waitFor(() => expect(button("Check saved presentation")).toBeDefined());
    expect(button("Show I’m here")).toBeUndefined();
    expect(checkWalkthrough).not.toHaveBeenCalled();
    checkWalkthrough.mockResolvedValueOnce(doc());
    await act(async () => { press("Check saved presentation"); });
    await vi.waitFor(() => expect(button("Show I’m here")).toBeDefined());
    const sent = () => checkWalkthrough.mock.calls.filter(([method]) => method === "POST");
    expect(sent()).toHaveLength(0);
    checkWalkthrough.mockResolvedValueOnce(doc(4));
    await act(async () => { press("Show I’m here"); });
    await vi.waitFor(() => expect(root.textContent).toContain("Check the saved presentation again"));
    expect(sent()).toHaveLength(0);
    expect(button("Show I’m here")).toBeUndefined();
    checkWalkthrough.mockResolvedValueOnce(doc(4));
    await act(async () => { press("Check saved presentation"); });
    await vi.waitFor(() => expect(button("Show I’m here")?.disabled).toBe(false));
    const interval = vi.spyOn(mini, "activeInterval");
    checkWalkthrough.mockResolvedValueOnce(doc(4)).mockResolvedValueOnce({ok:true});
    await act(async () => { press("Show I’m here"); });
    await vi.waitFor(() => expect(button("Show I’m away")).toBeDefined());
    const route = "/api/v1/collab/project/project-a/walkthrough-abc/walkthrough-presence?account=acct-a&org=org-a";
    expect(sent()).toEqual([["POST", route, {expectedEpoch:42,expectedHead:4,started:12,session:expect.any(String)}]]);
    const first = sent()[0]?.[2] as {session:string};
    const beat = interval.mock.calls.find(([, ms]) => ms === 15_000)?.[0];
    interval.mockRestore();
    expect(beat).toBeTypeOf("function");
    checkWalkthrough.mockResolvedValueOnce(doc(5)).mockResolvedValueOnce({ok:true});
    await act(async () => { beat?.(); });
    await vi.waitFor(() => expect(sent()).toHaveLength(2));
    expect(sent()[1]).toEqual(["POST", route, {expectedEpoch:42,expectedHead:5,started:12,session:first.session}]);
    await vi.waitFor(() => expect(button("Show I’m away")?.disabled).toBe(false));
    checkWalkthrough.mockResolvedValueOnce(doc(5)).mockResolvedValueOnce({ok:true});
    await act(async () => { press("Show I’m away"); });
    await vi.waitFor(() => expect(root.textContent).toContain("Your presence was cleared"));
    expect(sent()[2]).toEqual(["POST", route, {expectedEpoch:42,expectedHead:5,started:12,session:first.session,bye:true}]);
    const before = checkWalkthrough.mock.calls.length;
    await act(async () => { beat?.(); });
    expect(checkWalkthrough.mock.calls).toHaveLength(before);

    checkWalkthrough.mockResolvedValueOnce(doc(5));
    await act(async () => { press("Check saved presentation"); });
    await vi.waitFor(() => expect(button("Show I’m here")?.disabled).toBe(false));
    const nextInterval = vi.spyOn(mini, "activeInterval");
    checkWalkthrough.mockResolvedValueOnce(doc(5)).mockResolvedValueOnce({ok:true});
    await act(async () => { press("Show I’m here"); });
    await vi.waitFor(() => expect(button("Show I’m away")?.disabled).toBe(false));
    const nextBeat = nextInterval.mock.calls.find(([, ms]) => ms === 15_000)?.[0];
    nextInterval.mockRestore();
    expect(nextBeat).toBeTypeOf("function");
    expect(need(sent()[3]?.[2] as { session: string } | undefined, "fourth send").session).not.toBe(first.session);
    const key = `collab/v1/t/${mini.collab.scope().key}/walkthrough-abc/q2/pending-fixture`;
    const queued = {id:"unconfirmed",op:{op:"del",id:"step"}};
    savedWalkthroughs.set(key, queued);
    checkWalkthrough.mockResolvedValueOnce(doc(5));
    await act(async () => { nextBeat?.(); });
    await vi.waitFor(() => expect(button("Show I’m away")).toBeUndefined());
    expect(sent()).toHaveLength(4);
    expect(savedWalkthroughs.get(key)).toEqual(queued);
    savedWalkthroughs.delete(key); // Fixture cleanup; the app never consumed it.

    // Starting a different walkthrough must stop the saved room's heartbeat even while open is pending.
    checkWalkthrough.mockResolvedValueOnce(doc(5));
    await act(async () => { press("Check saved presentation"); });
    await vi.waitFor(() => expect(button("Show I’m here")?.disabled).toBe(false));
    const lastInterval = vi.spyOn(mini, "activeInterval");
    checkWalkthrough.mockResolvedValueOnce(doc(5)).mockResolvedValueOnce({ok:true});
    await act(async () => { press("Show I’m here"); });
    await vi.waitFor(() => expect(button("Show I’m away")?.disabled).toBe(false));
    const lastBeat = lastInterval.mock.calls.find(([, ms]) => ms === 15_000)?.[0];
    lastInterval.mockRestore();
    expect(lastBeat).toBeTypeOf("function");
    let finishOpen!: (opened: typeof room) => void;
    openRoom.mockImplementationOnce(() => new Promise(resolve => { finishOpen = resolve; }));
    await act(async () => { press("Start"); });
    const beforeNew = checkWalkthrough.mock.calls.length;
    await act(async () => { lastBeat?.(); });
    await flush();
    expect(checkWalkthrough.mock.calls).toHaveLength(beforeNew);
    await act(async () => { finishOpen(room); });
    await vi.waitFor(() => expect(walkthroughOn()).toBe(true));
    expect(openRoom).toHaveBeenCalledTimes(2);
    expect(presentRoom).toHaveBeenCalledTimes(2);
    expect(presenter.share).not.toHaveBeenCalled();
    expect(presenter.end).not.toHaveBeenCalled();
    expect(openTab).not.toHaveBeenCalled();
    expect(savedWalkthroughs.size).toBe(1);
    await changeContext({ ...originalContext, project: "elsewhere" });
    expect(walkthroughOn()).toBe(false);
  });

  it("retires a saved walkthrough End confirmation as soon as Keep presentation active is pressed", async () => {
    const owner = JSON.stringify(["acct-a", "org-a", "ws-a", "project-a", "u-me"]);
    const key = `browser.walkthrough.presenter.v1.${createHash("sha256").update(owner).digest("hex")}`;
    savedWalkthroughs.set(key, { v: 1, owner, room: "walkthrough-abc", presenter: "u-me", started: 12, savedAt: Date.now() });
    const meta = { by: "u-me", seq: 1, value: { title: "Fixture walkthrough", started: 12 } };
    const snapshot = (ended?: number) => ({ v: 1, room: "walkthrough-abc", head: ended ? 4 : 3,
      walkthroughEpoch: 42, restoreEpoch: 42, capabilities: { canWrite: true }, entries: {
        meta: ended ? { ...meta, seq: 4, value: { ...meta.value, ended } } : meta,
      } });
    await open();
    await vi.waitFor(() => expect(button("Check saved presentation")).toBeDefined());
    checkWalkthrough.mockResolvedValue(snapshot());
    await act(async () => { press("Check saved presentation"); });
    await vi.waitFor(() => expect(button("Review ending presentation")).toBeDefined());
    await act(() => { press("Review ending presentation"); });
    const oldConfirm = need(button("Confirm end presentation"), "old End confirmation");
    const before = checkWalkthrough.mock.calls.length;
    await act(() => { press("Keep presentation active"); oldConfirm.click(); });
    await flush();
    expect(checkWalkthrough.mock.calls.slice(before)).toEqual([]);
    expect(button("Confirm end presentation")).toBeUndefined();

    checkWalkthrough.mockResolvedValueOnce(snapshot()).mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce(snapshot(58));
    await act(() => { press("Review ending presentation"); });
    await act(async () => { press("Confirm end presentation"); });
    await vi.waitFor(() => expect(root.textContent).toContain("Your saved presentation has ended."));
    expect(checkWalkthrough.mock.calls.filter(([method]) => method === "POST")).toEqual([[
      "POST", "/api/v1/collab/project/project-a/walkthrough-abc/walkthrough-end?account=acct-a&org=org-a",
      { expectedEpoch: 42, expectedHead: 3, started: 12 },
    ]]);
    expect(openRoom).not.toHaveBeenCalled();
  });

  it("requires a fresh deliberate confirmation to end the exact saved presentation and reads back a lost reply", async () => {
    const scope = mini.collab.scope();
    fixtureScope = { ...scope, self: presenter.self };
    const meta = { by: presenter.self.id, seq: 1, value: { title: "Original walkthrough", started: 12 } };
    const doc = (head = 3, ended?: number, walkthroughEpoch = 42) => ({ v: 1, room: "walkthrough-abc", head,
      walkthroughEpoch, restoreEpoch: walkthroughEpoch, capabilities: { canWrite: true }, entries: {
        meta: ended === undefined ? meta : { ...meta, seq: head, value: { ...meta.value, ended } },
      },
    });
    room.get.mockReturnValue(meta);
    await start();
    await act(async () => { press("Remember as presenter"); });
    await vi.waitFor(() => expect(savedWalkthroughs.size).toBe(1));
    // Leave without ending it, then return to the original scope.
    await changeContext({ ...originalContext, project: "elsewhere" });
    await act(async () => render(null, root));
    await changeContext(originalContext);
    await open();
    await vi.waitFor(() => expect(button("Check saved presentation")).toBeDefined());
    expect(button("Review ending presentation")).toBeUndefined();
    checkWalkthrough.mockResolvedValueOnce(doc());
    await act(async () => { press("Check saved presentation"); });
    await vi.waitFor(() => expect(button("Review ending presentation")).toBeDefined());
    await act(async () => { press("Review ending presentation"); });
    expect(checkWalkthrough.mock.calls.map(([method]) => method)).toEqual(["GET"]);
    expect(root.textContent).toContain("This ends the walkthrough for everyone");
    checkWalkthrough.mockResolvedValueOnce(doc(4)); // An intervening share changed the exact reviewed revision.
    await act(async () => { press("Confirm end presentation"); });
    await vi.waitFor(() => expect(root.textContent).toContain("Check it again before ending it."));
    expect(checkWalkthrough.mock.calls.map(([method]) => method)).toEqual(["GET", "GET"]);
    expect(button("Confirm end presentation")).toBeUndefined();

    checkWalkthrough.mockResolvedValueOnce(doc(4));
    await act(async () => { press("Check saved presentation"); });
    await vi.waitFor(() => expect(button("Review ending presentation")).toBeDefined());
    await act(async () => { press("Review ending presentation"); });
    checkWalkthrough.mockResolvedValueOnce(doc(4)).mockRejectedValueOnce(new Error("Fixture lost End reply")).mockResolvedValueOnce(doc(5, 58));
    await act(async () => { press("Confirm end presentation"); });
    await vi.waitFor(() => expect(root.textContent).toContain("Your saved presentation has ended."));
    const writes = checkWalkthrough.mock.calls.filter(([method]) => method !== "GET");
    expect(writes).toEqual([["POST", "/api/v1/collab/project/project-a/walkthrough-abc/walkthrough-end?account=acct-a&org=org-a",
      { expectedEpoch: 42, expectedHead: 4, started: 12 }]]);
    expect(checkWalkthrough.mock.calls.map(([method]) => method)).toEqual(["GET", "GET", "GET", "GET", "POST", "GET"]);
    expect(openRoom).toHaveBeenCalledTimes(1);
    expect(presenter.end).not.toHaveBeenCalled();
    expect(savedWalkthroughs.size).toBe(1);
  });

  it.each(["saved", "absent", "switched project", "dismissed", "moved focus", "still unreadable"] as const)(
    "recovers only the exact saved presenter marker after a failed local read (%s)", async outcome => {
      const owner = JSON.stringify(["acct-a", "org-a", "ws-a", "project-a", "u-me"]);
      const key = "browser.walkthrough.presenter.v1." + createHash("sha256").update(owner).digest("hex");
      const saved = { v: 1, owner, room: "walkthrough-abc", presenter: "u-me", started: 12, savedAt: Date.now() };
      if (outcome !== "absent") savedWalkthroughs.set(key, saved);
      const get = need(localWalkthrough.get.getMockImplementation(), "local storage fixture");
      let accesses = 0;
      let release!: () => void;
      const pending = new Promise<void>(resolve => { release = resolve; });
      localWalkthrough.get.mockImplementation(async name => {
        if (name === key) {
          if (++accesses === 1) throw new Error("Fixture temporarily unreadable");
          await pending;
          if (outcome === "still unreadable") throw new Error("Fixture still unreadable");
        }
        return get(name);
      });
      try {
        const closed = vi.fn();
        await act(() => render(h(WalkthroughDialog, { onClose: closed }), root));
        await flush();
        expect(accesses).toBe(1);
        const retry = need(button("Retry saved presentation"), "presentation retry");
        retry.focus();
        expect(document.activeElement).toBe(retry);
        expect(root.textContent).toContain("Couldn’t load your saved presentation from this device.");
        expect(button("Check saved presentation")).toBeUndefined();
        expect(button("Retry saved walkthrough")).toBeUndefined();
        expect(button("Retry saved share check")).toBeUndefined();

        await act(() => { retry.click(); retry.click(); });
        await vi.waitFor(() => expect(accesses).toBe(2));
        expect(root.textContent).toContain("Reading the saved presentation…");
        expect(document.activeElement).toBe(retry);
        expect(retry.getAttribute("aria-disabled")).toBe("true");
        await act(() => retry.click());
        expect(accesses).toBe(2);
        const outside = outcome === "moved focus" ? need(button("Cancel"), "other recovery control") : undefined;
        outside?.focus();
        if (outcome === "switched project") {
          await changeContext({ ...originalContext, project: "another-fixture" });
          expect(closed).toHaveBeenCalledTimes(1);
          await act(() => render(null, root)); // The real parent removes the dismissed dialog.
        }
        if (outcome === "dismissed") await act(() => { press("Cancel"); render(null, root); });
        await act(async () => { release(); await pending; });
        await flush();

        const check = button("Check saved presentation");
        const missing = root.querySelector('[role="status"][tabindex="-1"]');
        expect(check !== undefined).toBe(outcome === "saved" || outcome === "moved focus");
        expect(button("Retry saved presentation") !== undefined).toBe(outcome === "still unreadable");
        expect(root.textContent.includes("Couldn’t load your saved presentation")).toBe(outcome === "still unreadable");
        expect(root.textContent).not.toContain("Reading the saved presentation…");
        if (outcome === "saved") expect(document.activeElement).toBe(check);
        if (outcome === "moved focus") expect(document.activeElement).toBe(outside);
        if (outcome === "absent") {
          expect(missing?.textContent).toBe("No saved presentation was found on this device.");
          expect(document.activeElement).toBe(missing);
        } else expect(missing).toBeNull();
        if (outcome === "still unreadable") {
          expect(document.activeElement).toBe(retry);
          expect(retry.hasAttribute("aria-disabled")).toBe(false);
        }
        if (outcome === "switched project" || outcome === "dismissed") expect(retry.isConnected).toBe(false);
        expect(navigate).not.toHaveBeenCalled();
        expect(localWalkthrough.get.mock.calls.filter(([name]) => name === key)).toEqual([[key, "ws-a"], [key, "ws-a"]]);
        expect(checkWalkthrough).not.toHaveBeenCalled();
        expect(readExactWalkthrough).not.toHaveBeenCalled();
        expect(openRoom).not.toHaveBeenCalled();
        expect(openTab).not.toHaveBeenCalled();
        expect(localWalkthrough.compareExchange).not.toHaveBeenCalled();
      } finally { release(); localWalkthrough.get.mockImplementation(get); }
    },
  );

  it.each(["same project", "switched project"] as const)("retries only the saved presenter share read (%s)", async (scope) => {
    const owner = JSON.stringify(["acct-a", "org-a", "ws-a", "project-a", "u-me"]);
    const key = `browser.walkthrough.share.v1.${createHash("sha256").update(owner).digest("hex")}`;
    const saved = { v: 1, owner, room: "walkthrough-abc", operationId: "fixture-operation-001",
      started: 12, expectedHead: 3, expectedEpoch: 42, reservedAt: Date.now() };
    savedWalkthroughs.set(key, saved);
    const get = need(localWalkthrough.get.getMockImplementation(), "local storage fixture");
    let readCount = 0;
    let allowRead!: () => void;
    const held = new Promise<void>(resolve => { allowRead = resolve; });
    localWalkthrough.get.mockImplementation(async (name) => {
      if (name !== key) return get(name);
      if (++readCount === 1) throw new Error("Fixture read temporarily unavailable");
      if (readCount === 2) await held;
      return get(name);
    });
    try {
      await open();
      await vi.waitFor(() => expect(root.textContent).toContain("could not read the saved share check"));
      expect(button("Check recorded share")).toBeUndefined();
      expect(readCount).toBe(1);
      await act(() => { press("Retry saved share check"); press("Retry saved share check"); });
      await vi.waitFor(() => expect(readCount).toBe(2));
      expect(localWalkthrough.get).toHaveBeenCalledWith(key, "ws-a");
      if (scope === "switched project") await changeContext({ ...originalContext, project: "elsewhere" });
      await act(async () => { allowRead(); await held; });
      await flush();
      expect(readCount).toBe(2);
      expect(button("Retry saved share check")).toBeUndefined();
      expect(button("Review sharing current page")).toBeUndefined();
      expect(checkWalkthrough).not.toHaveBeenCalled();
      expect(openRoom).not.toHaveBeenCalled();
      expect(openTab).not.toHaveBeenCalled();
      expect(evalIn).not.toHaveBeenCalled();
      expect(localWalkthrough.compareExchange).not.toHaveBeenCalled();
      if (scope === "switched project") expect(button("Check recorded share")).toBeUndefined();
      else {
        await act(async () => { press("Check recorded share"); });
        await vi.waitFor(() => expect(checkWalkthrough).toHaveBeenCalledExactlyOnceWith("GET",
          "/api/v1/collab/project/project-a/walkthrough-abc/walkthrough-share-receipt?account=acct-a&org=org-a&operationId=fixture-operation-001"));
      }
    } finally { allowRead(); localWalkthrough.get.mockImplementation(get); }
  });

  it.each(["cleared", "expired", "replaced", "unchanged"] as const)(
    "never infers the earlier Walkthrough share outcome from its local check (%s)", async (caseName) => {
      const owner = JSON.stringify(["acct-a", "org-a", "ws-a", "project-a", "u-me"]);
      const key = `browser.walkthrough.share.v1.${createHash("sha256").update(owner).digest("hex")}`;
      const original = { v: 1, owner, room: "walkthrough-abc", operationId: "fixture-operation-001",
        expectedHead: 3, expectedEpoch: 42, started: 12, reservedAt: Date.now() };
      const replacement = { ...original, operationId: "fixture-operation-002", expectedHead: 5 };
      savedWalkthroughs.set(key, original);
      const receipt = (reference: typeof original, stepSeq: number) => ({
        operationId: reference.operationId, started: reference.started, expectedEpoch: reference.expectedEpoch,
        head: reference.expectedHead + 1, stepSeq, expiresAt: Date.now() + 60_000,
      });
      const receiptPath = (reference: typeof original) =>
        `/api/v1/collab/project/project-a/walkthrough-abc/walkthrough-share-receipt?account=acct-a&org=org-a&operationId=${reference.operationId}`;
      await open();
      await vi.waitFor(() => expect(button("Check recorded share")).toBeDefined());
      expect(checkWalkthrough).not.toHaveBeenCalled();
      expect(localWalkthrough.compareExchange).not.toHaveBeenCalled();

      if (caseName === "cleared") savedWalkthroughs.delete(key);
      if (caseName === "expired") savedWalkthroughs.set(key, { ...original, reservedAt: Date.now() - 25 * 60 * 60 * 1000 });
      if (caseName === "replaced") savedWalkthroughs.set(key, replacement);
      if (caseName === "unchanged") checkWalkthrough.mockResolvedValueOnce(receipt(original, 5));
      const beforeCheck = savedWalkthroughs.get(key);
      await act(async () => { press("Check recorded share"); });
      if (caseName === "unchanged") {
        await vi.waitFor(() => expect(root.textContent).toContain("Confirmed shared step 5. Nothing was sent again."));
        expect(checkWalkthrough.mock.calls).toEqual([["GET", receiptPath(original)]]);
        expect(localWalkthrough.compareExchange).toHaveBeenCalledExactlyOnceWith(key, original, undefined, "ws-a");
      } else {
        await vi.waitFor(() => expect(root.textContent).toMatch(/The saved share/));
        expect(root.textContent).toContain("Mini couldn’t confirm the earlier share. Nothing was sent again.");
        expect(root.textContent).not.toContain("Nothing was shared.");
        expect(checkWalkthrough).not.toHaveBeenCalled();
        expect(localWalkthrough.compareExchange).not.toHaveBeenCalled();
        expect(savedWalkthroughs.get(key)).toEqual(beforeCheck);
        if (caseName === "replaced") {
          checkWalkthrough.mockResolvedValueOnce(receipt(replacement, 6));
          await act(async () => { press("Check recorded share"); });
          await vi.waitFor(() => expect(root.textContent).toContain("Confirmed shared step 6. Nothing was sent again."));
          expect(checkWalkthrough.mock.calls).toEqual([["GET", receiptPath(replacement)]]);
          expect(localWalkthrough.compareExchange).toHaveBeenCalledExactlyOnceWith(key, replacement, undefined, "ws-a");
        }
      }
      expect(button("Check recorded share")).toBeUndefined();
      expect(openRoom).not.toHaveBeenCalled();
      expect(openTab).not.toHaveBeenCalled();
      expect(navigate).not.toHaveBeenCalled();
      expect(evalIn).not.toHaveBeenCalled();
      expect(presenter.share).not.toHaveBeenCalled();
    },
  );

  it.each(["clears exact check", "lost cleanup reply", "replacement", "explicit null", "scope changed"] as const)(
    "keeps the verified share separate from local cleanup (%s)", async outcome => {
      const owner = JSON.stringify(["acct-a", "org-a", "ws-a", "project-a", "u-me"]);
      const key = `browser.walkthrough.share.v1.${createHash("sha256").update(owner).digest("hex")}`;
      const ref = { v: 1, owner, room: "walkthrough-abc", operationId: "fixture-operation-001",
        expectedHead: 3, expectedEpoch: 42, started: 12, reservedAt: Date.now() };
      const replacement = { ...ref, operationId: "fixture-operation-002" };
      savedWalkthroughs.set(key, ref);
      const receipt = { operationId: ref.operationId, started: ref.started, expectedEpoch: ref.expectedEpoch,
        head: ref.expectedHead + 1, stepSeq: 5, expiresAt: Date.now() + 60_000 };
      checkWalkthrough.mockResolvedValueOnce(receipt);
      localWalkthrough.compareExchange.mockImplementationOnce(async () => {
        if (outcome === "lost cleanup reply") savedWalkthroughs.delete(key);
        throw new Error("Fixture could not confirm local cleanup");
      });

      await open();
      await vi.waitFor(() => expect(button("Check recorded share")).toBeDefined());
      await act(async () => { press("Check recorded share"); });
      await vi.waitFor(() => expect(root.textContent).toContain("Confirmed shared step 5."));
      await vi.waitFor(() => expect(button("Retry clearing saved check")).toBeDefined());
      expect(root.textContent).toContain("Confirmed shared step 5. The saved check could not be cleared.");
      expect(root.querySelector('[aria-label="Unconfirmed walkthrough share"]')).toBeNull();
      expect(button("Check recorded share")).toBeUndefined();
      expect(checkWalkthrough).toHaveBeenCalledExactlyOnceWith("GET",
        "/api/v1/collab/project/project-a/walkthrough-abc/walkthrough-share-receipt?account=acct-a&org=org-a&operationId=fixture-operation-001");
      expect(localWalkthrough.compareExchange).toHaveBeenCalledExactlyOnceWith(key, ref, undefined, "ws-a");

      if (outcome === "replacement") savedWalkthroughs.set(key, replacement);
      if (outcome === "explicit null") savedWalkthroughs.set(key, null);
      let release!: (v: unknown) => void;
      const held = new Promise<unknown>(resolve => { release = resolve; });
      const values = () => savedWalkthroughs.has(key) ? { [key]: savedWalkthroughs.get(key) } : {};
      readExactWalkthrough.mockImplementationOnce(async () => outcome === "scope changed" ? held : { values: values() });
      try {
        await act(async () => { press("Retry clearing saved check"); press("Retry clearing saved check"); });
        await vi.waitFor(() => expect(readExactWalkthrough).toHaveBeenCalledExactlyOnceWith("storage.kv", "getMany", {
          keys: [key], expectedWorkspace: "ws-a",
        }));
        if (outcome === "scope changed") {
          await changeContext({ ...originalContext, project: "elsewhere" });
          await act(async () => render(null, root));
          await open();
        }
        await act(async () => { release({ values: values() }); await held; });
        await flush();

        if (outcome === "clears exact check" || outcome === "lost cleanup reply") {
          expect(button("Retry clearing saved check")).toBeUndefined();
          expect(root.textContent).toContain("Confirmed shared step 5. No saved check remains.");
          expect(savedWalkthroughs.size).toBe(0);
        } else {
          expect(savedWalkthroughs.get(key)).toEqual(outcome === "replacement" ? replacement : outcome === "explicit null" ? null : ref);
          if (outcome === "replacement") expect(root.textContent).toContain("The saved check changed.");
          if (outcome === "explicit null") expect(root.textContent).toContain("Mini could not confirm the saved check was cleared.");
          if (outcome === "scope changed") expect(button("Retry clearing saved check")).toBeUndefined();
        }
        expect(localWalkthrough.compareExchange).toHaveBeenCalledTimes(outcome === "clears exact check" ? 2 : 1);
        expect(checkWalkthrough).toHaveBeenCalledTimes(1);
        expect(openRoom).not.toHaveBeenCalled();
        expect(openTab).not.toHaveBeenCalled();
        expect(evalIn).not.toHaveBeenCalled();
      } finally { release({}); }
    },
  );

  it("reviews only the loaded public visit and checks the exact saved share after a lost reply and reopening Browser", async () => {
    const scope = mini.collab.scope();
    fixtureScope = { ...scope, self: presenter.self };
    const meta = { by: presenter.self.id, seq: 1, value: { title: "Original walkthrough", started: 12 } };
    const snapshot = (head = 3) => ({ v: 1, room: "walkthrough-abc", head, walkthroughEpoch: 42, restoreEpoch: 42,
      walkthroughShare: true, capabilities: { canWrite: true }, entries: { meta } });
    room.get.mockReturnValue(meta);
    await start();
    await act(async () => { press("Remember as presenter"); });
    await vi.waitFor(() => expect(savedWalkthroughs.size).toBe(1));
    await changeContext({ ...originalContext, project: "elsewhere" });
    await act(async () => render(null, root));
    await changeContext(originalContext);
    const tab = { id: "t1", url: "https://example.test/guide?access_token=opaque&ok=yes", title: "Guide", private: false };
    activeTab.value = { ...tab, private: true };
    pages.value = { t1: { wvId: "fixture-view", loadStart: 10, loadCompletion: 1 } };
    await open();
    await vi.waitFor(() => expect(button("Check saved presentation")).toBeDefined());
    expect(button("Review sharing current page")).toBeUndefined();
    const check = async () => {
      checkWalkthrough.mockResolvedValueOnce(snapshot());
      await act(async () => { press("Check saved presentation"); });
      await vi.waitFor(() => expect(button("Review sharing current page")).toBeDefined());
    };
    await check();
    await act(async () => { press("Review sharing current page"); });
    expect(evalIn).not.toHaveBeenCalled();
    expect(root.textContent).toContain("Private tabs are never shared");

    const review = async () => {
      evalIn.mockResolvedValueOnce({ url: tab.url, highlight: "Exact selection" });
      await act(async () => { press("Review sharing current page"); });
      await vi.waitFor(() => expect(button("Confirm share current page")).toBeDefined());
      expect(root.textContent).toContain("https://example.test/guide?ok=yes");
      expect(root.textContent).toContain("Exact selection");
      expect(root.textContent).not.toContain("access_token");
    };
    activeTab.value = tab;
    await review();
    pages.value = { t1: { ...pages.value.t1, loadCompletion: 2 } }; // Same address/title, but a different visit.
    await act(async () => { press("Confirm share current page"); });
    await vi.waitFor(() => expect(root.textContent).toContain("The page changed. Nothing was shared."));
    expect(checkWalkthrough.mock.calls.every(([method]) => method === "GET")).toBe(true);

    await check();
    await review();
    checkWalkthrough.mockResolvedValueOnce(snapshot()).mockRejectedValueOnce(new MiniApiError("not_found", "Older fixture", 404));
    await act(async () => { press("Confirm share current page"); });
    await vi.waitFor(() => expect(root.textContent).toContain("could not verify share recovery"));
    expect(checkWalkthrough.mock.calls.filter(([method]) => method === "POST")).toEqual([]);
    expect(savedWalkthroughs.size).toBe(1);

    await check();
    await review();
    checkWalkthrough.mockResolvedValueOnce(snapshot())
      .mockResolvedValueOnce({ walkthroughShareReceiptVersion: 1, expectedEpoch: 42, head: 3, started: 12 })
      .mockRejectedValueOnce(new Error("Fixture lost Share reply"));
    await act(async () => { press("Confirm share current page"); });
    await vi.waitFor(() => expect(root.textContent).toContain("Mini could not confirm this share"));
    const writes = () => checkWalkthrough.mock.calls.filter(([method]) => method !== "GET");
    expect(writes()).toEqual([[
      "POST", "/api/v1/collab/project/project-a/walkthrough-abc/walkthrough-share?account=acct-a&org=org-a",
      { expectedEpoch: 42, expectedHead: 3, started: 12, url: "https://example.test/guide?ok=yes", title: "Guide",
        highlight: "Exact selection", operationId: expect.any(String) },
    ]]);
    const operationId = writes()[0]![2].operationId;
    expect(JSON.stringify([...savedWalkthroughs.values()])).not.toMatch(/https?:|Guide|Exact selection|opaque/);
    expect(button("Confirm share current page")).toBeUndefined();
    expect(button("Check recorded share")).toBeDefined();
    const beforeReopen = checkWalkthrough.mock.calls.length;
    await act(async () => render(null, root));
    await changeContext({ ...originalContext, account: "acct-b" });
    await open();
    await flush();
    expect(button("Check recorded share")).toBeUndefined();
    await act(async () => render(null, root));
    await changeContext(originalContext);
    await open();
    await vi.waitFor(() => expect(button("Check recorded share")).toBeDefined());
    expect(checkWalkthrough.mock.calls).toHaveLength(beforeReopen);
    expect(button("Review sharing current page")).toBeUndefined();

    const recorded = { operationId, started: 12, expectedEpoch: 42, head: 4, stepSeq: 2, expiresAt: Date.now() + 60_000 };
    checkWalkthrough.mockResolvedValueOnce({ ...recorded, stepSeq: 3, head: 5 }); // A later step is not this operation.
    await act(async () => { press("Check recorded share"); });
    await vi.waitFor(() => expect(root.textContent).toContain("Nothing was sent again."));
    expect(button("Check recorded share")).toBeDefined();
    checkWalkthrough.mockResolvedValueOnce(recorded);
    await act(async () => { press("Check recorded share"); });
    await vi.waitFor(() => expect(root.textContent).toContain("Confirmed shared step 2."));
    expect(button("Check recorded share")).toBeUndefined();
    const receiptPath = `/api/v1/collab/project/project-a/walkthrough-abc/walkthrough-share-receipt?account=acct-a&org=org-a&operationId=${operationId}`;
    expect(checkWalkthrough.mock.calls.slice(beforeReopen)).toEqual([["GET", receiptPath], ["GET", receiptPath]]);
    expect(writes()).toHaveLength(1);
    expect(savedWalkthroughs.size).toBe(1);
    expect(presenter.share).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(openRoom).toHaveBeenCalledTimes(1);
  });

  it("reviews the exact saved guest when names match and reads back removal without retrying", async () => {
    const scope = mini.collab.scope();
    fixtureScope = { ...scope, self: presenter.self };
    const meta = { by: presenter.self.id, seq: 1, value: { title: "Original walkthrough", started: 12 } };
    const one = { id: "u-one", name: "Sam" }, two = { id: "u-two", name: "Sam" };
    const doc = (head = 3, guests = [one, two]) => ({
      v: 1, room: "walkthrough-abc", head, walkthroughEpoch: 42, restoreEpoch: 42, walkthroughRemoveGuest: true,
      capabilities: { canWrite: true }, entries: { meta, access: { by: presenter.self.id, seq: head, value: { guests } } },
    });
    room.get.mockReturnValue(meta);
    await start();
    await act(async () => { press("Remember as presenter"); });
    await vi.waitFor(() => expect(savedWalkthroughs.size).toBe(1));
    await changeContext({ ...originalContext, project: "elsewhere" });
    await act(async () => render(null, root));
    await changeContext(originalContext);
    await open();
    await vi.waitFor(() => expect(button("Check saved presentation")).toBeDefined());
    expect(button("Manage invited guests")).toBeUndefined();
    const choose = async (head: number) => {
      checkWalkthrough.mockResolvedValueOnce(doc(head));
      await act(async () => { press("Check saved presentation"); });
      await vi.waitFor(() => expect(button("Manage invited guests")).toBeDefined());
      await act(async () => { press("Manage invited guests"); });
      expect(button("Review removing Sam (u-two)")).toBeDefined();
      await act(async () => { press("Review removing Sam (u-one)"); });
      expect(root.textContent).toContain("Remove Sam (u-one) from this walkthrough?");
    };
    await choose(3);
    checkWalkthrough.mockResolvedValueOnce(doc(4));
    await act(async () => { press("Confirm remove guest"); });
    await vi.waitFor(() => expect(root.textContent).toContain("Check it again before removing a guest."));
    expect(checkWalkthrough.mock.calls.every(([method]) => method === "GET")).toBe(true);
    await choose(4);
    checkWalkthrough.mockResolvedValueOnce(doc(4)).mockRejectedValueOnce(new Error("Fixture lost removal reply")).mockResolvedValueOnce(doc(5, [two]));
    await act(async () => { press("Confirm remove guest"); });
    await vi.waitFor(() => expect(root.textContent).toContain("Sam (u-one) is no longer listed as an invited guest."));
    expect(checkWalkthrough.mock.calls.filter(([method]) => method !== "GET")).toEqual([[
      "POST", "/api/v1/collab/project/project-a/walkthrough-abc/walkthrough-remove-guest?account=acct-a&org=org-a",
      { expectedEpoch: 42, expectedHead: 4, started: 12, guestId: "u-one" },
    ]]);
    expect(openRoom).toHaveBeenCalledTimes(1);
  });

  it("finds only reviewed candidates and invites one exact same-name teammate without replay", async () => {
    const scope = mini.collab.scope();
    fixtureScope = { ...scope, self: presenter.self };
    const meta = { by: presenter.self.id, seq: 1, value: { title: "Original walkthrough", started: 12 } };
    const one = { id: "u-one", name: "Sam" }, two = { id: "u-two", name: "Sam" };
    const snapshot = (head = 1, guests?: WalkthroughPerson[]) => ({ v: 1, room: "walkthrough-abc", head, walkthroughEpoch: 42, restoreEpoch: 42,
      walkthroughInviteGuest: true, capabilities: { canWrite: true }, entries: {
        meta, ...(guests ? { access: { by: presenter.self.id, seq: head, value: { guests } } } : {}),
      },
    });
    room.get.mockReturnValue(meta);
    await start();
    await act(async () => { press("Remember as presenter"); });
    await vi.waitFor(() => expect(savedWalkthroughs.size).toBe(1));
    await changeContext({ ...originalContext, project: "elsewhere" });
    await act(async () => render(null, root));
    await changeContext(originalContext);
    await open();
    await vi.waitFor(() => expect(button("Check saved presentation")).toBeDefined());
    expect(button("Manage invited guests")).toBeUndefined();
    checkWalkthrough.mockResolvedValueOnce(snapshot());
    await act(async () => { press("Check saved presentation"); });
    await vi.waitFor(() => expect(button("Manage invited guests")).toBeDefined());
    await act(async () => { press("Manage invited guests"); });
    await type("Find project teammate", "Earlier query");
    const field = need(root.querySelector<HTMLInputElement>('section[aria-label="Find invitees"] input'), "teammate search field");
    const edit = (text: string) => {
      field.value = text;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    };
    expect(checkWalkthrough.mock.calls.map(([method]) => method)).toEqual(["GET"]);
    checkWalkthrough.mockResolvedValueOnce({ candidates: [one, two], moreMatches: false });
    await act(async () => { edit("Sam"); press("Find teammate"); });
    await vi.waitFor(() => expect(checkWalkthrough.mock.calls.at(-1)?.[2]).toMatchObject({ query: "Sam" }));
    await vi.waitFor(() => expect(button("Review inviting Sam (u-two)")).toBeDefined());
    expect(button("Review inviting Sam (u-one)")).toBeDefined();
    const retiredResult = need(button("Review inviting Sam (u-two)"), "previous reviewed result");
    await act(() => { edit("Jordan"); retiredResult.click(); });
    expect(button("Confirm invite guest")).toBeUndefined();
    expect(button("Review inviting Sam (u-one)")).toBeUndefined();
    expect(field.value).toBe("Jordan");

    await type("Find project teammate", "Sam");
    checkWalkthrough.mockResolvedValueOnce({ candidates: [one, two], moreMatches: false });
    await act(async () => { press("Find teammate"); });
    await vi.waitFor(() => expect(button("Review inviting Sam (u-two)")).toBeDefined());
    await act(async () => { press("Review inviting Sam (u-two)"); });
    expect(root.textContent).toContain("Invite Sam (u-two) to this walkthrough?");
    checkWalkthrough.mockResolvedValueOnce(snapshot()).mockRejectedValueOnce(new Error("Fixture lost the invite reply")).mockResolvedValueOnce(snapshot(2, [two]));
    await act(async () => { press("Confirm invite guest"); });
    await vi.waitFor(() => expect(root.textContent).toContain("Sam (u-two) is listed as an invited guest."));
    expect(checkWalkthrough.mock.calls.filter(([method]) => method !== "GET")).toEqual([
      ["POST", "/api/v1/collab/project/project-a/walkthrough-abc/walkthrough-invite-candidates?account=acct-a&org=org-a",
        { expectedEpoch: 42, expectedHead: 1, started: 12, query: "Sam" }],
      ["POST", "/api/v1/collab/project/project-a/walkthrough-abc/walkthrough-invite-candidates?account=acct-a&org=org-a",
        { expectedEpoch: 42, expectedHead: 1, started: 12, query: "Sam" }],
      ["POST", "/api/v1/collab/project/project-a/walkthrough-abc/walkthrough-invite?account=acct-a&org=org-a",
        { expectedEpoch: 42, expectedHead: 1, started: 12, guestId: "u-two" }],
    ]);
    expect(openRoom).toHaveBeenCalledTimes(1);
  });

  it("blocks saved presenter commands when local recovery is pending at check or before confirmation", async () => {
    const scope = mini.collab.scope();
    fixtureScope = { ...scope, self: presenter.self };
    const meta = { by: presenter.self.id, seq: 1, value: { title: "Original walkthrough", started: 12 } };
    const snapshot = { v: 1, room: "walkthrough-abc", head: 3, walkthroughEpoch: 42, restoreEpoch: 42,
      walkthroughShare: true, capabilities: { canWrite: true }, entries: { meta } };
    const key = `collab/v1/t/${scope.key}/walkthrough-abc/q2/pending-fixture`;
    const queued = { id: "pending", op: { op: "del", id: "step" } };
    room.get.mockReturnValue(meta);
    await start();
    await act(async () => { press("Remember as presenter"); });
    await vi.waitFor(() => expect(savedWalkthroughs.size).toBe(1));
    await changeContext({ ...originalContext, project: "elsewhere" });
    await act(async () => render(null, root));
    await changeContext(originalContext);
    await open();
    await vi.waitFor(() => expect(button("Check saved presentation")).toBeDefined());
    savedWalkthroughs.set(key, queued);
    checkWalkthrough.mockResolvedValueOnce(snapshot);
    await act(async () => { press("Check saved presentation"); });
    await vi.waitFor(() => expect(root.textContent).toContain("This device has unconfirmed changes for this presentation."));
    expect(button("Review ending presentation")).toBeUndefined();
    expect(button("Review sharing current page")).toBeUndefined();
    expect(savedWalkthroughs.get(key)).toEqual(queued);

    savedWalkthroughs.delete(key); // Only the fixture resolves the synthetic pending state.
    checkWalkthrough.mockResolvedValueOnce({ ...snapshot, restoreEpoch: 41 });
    await act(async () => { press("Check saved presentation"); });
    await vi.waitFor(() => expect(root.textContent).toContain("Mini could not verify local recovery"));
    expect(button("Review ending presentation")).toBeUndefined();
    checkWalkthrough.mockResolvedValueOnce(snapshot);
    await act(async () => { press("Check saved presentation"); });
    await vi.waitFor(() => expect(button("Review ending presentation")).toBeDefined());
    await act(async () => { press("Review ending presentation"); });
    savedWalkthroughs.set(key, queued);
    checkWalkthrough.mockResolvedValueOnce(snapshot);
    await act(async () => { press("Confirm end presentation"); });
    await vi.waitFor(() => expect(root.textContent).toContain("This device has unconfirmed changes for this presentation."));
    expect(checkWalkthrough.mock.calls.every(([method]) => method === "GET")).toBe(true);
    expect(savedWalkthroughs.get(key)).toEqual(queued);
    expect(openRoom).toHaveBeenCalledTimes(1);
  });

  it("closes a presenter that finishes starting after the dialog was dismissed", async () => {
    let finish = () => {};
    const pending = new Promise<typeof presenter>((resolve) => { finish = () => resolve(presenter); });
    presentRoom.mockReturnValueOnce(pending);
    await open();
    await act(async () => { press("Start"); });
    await flush();
    expect(presentRoom).toHaveBeenCalledTimes(1);
    await act(async () => { press("Cancel"); });
    await rerender();
    await act(async () => { finish(); await pending; });
    await flush();
    expect(presenter.close).toHaveBeenCalledTimes(1);
    expect(presenter.share).not.toHaveBeenCalled();
    expect(walkthroughOn()).toBe(false);
  });

  it("closes the original presenter after switching project without ending it for teammates", async () => {
    await start();
    await changeContext({ ...originalContext });
    expect(walkthroughOn()).toBe(true);
    await changeContext({ ...originalContext, project:"project-other" });
    await flush();
    expect(walkthroughOn()).toBe(false);
    expect(presenter.close).toHaveBeenCalledTimes(1);
    expect(presenter.end).not.toHaveBeenCalled();
    expect(button("Copy invite code")).toBeUndefined();
  });

  it("closes a delayed room connection after Mini switches workspace, even if the user switches back", async () => {
    let connect = () => {};
    const pending = new Promise<typeof room>((resolve) => { connect = () => resolve(room); });
    openRoom.mockReturnValueOnce(pending);
    await open();
    await type("Start a walkthrough", "Onboarding");
    await act(async () => { press("Start"); });
    expect(openRoom).toHaveBeenCalledTimes(1);
    await changeContext({ ...originalContext, workspace:"ws-other" });
    await changeContext(originalContext);
    await act(async () => { connect(); await pending; });
    await flush();
    expect(room.close).toHaveBeenCalledTimes(1);
    expect(presentRoom).not.toHaveBeenCalled();
    expect(walkthroughOn()).toBe(false);
  });

  it.each([0, 1, 3])("labels %s as the invited teammates in the walkthrough room, not the number following", async (count) => {
    const roomViews: FollowerView[] = [
      { id: "following-fixture", name: "Following guest", signal: { mode: "following", on: 2 } },
      { id: "exploring-fixture", name: "Exploring guest", signal: { mode: "exploring" } },
      { id: "joining-fixture", name: "Joining guest", signal: null },
    ];
    presenter.views = roomViews.slice(0, count);
    presenter.people = presenter.views.map(({ id, name }) => ({ id, name }));
    presenter.waitingList = [{ id: "waiting-fixture", name: "Waiting teammate" }];
    await start();

    const header = need(root.querySelector('[aria-label="Live walkthrough"] .prompt-t'), "presenter header");
    expect(header.textContent).toContain(`${count} invited teammate${count === 1 ? "" : "s"} in the room`);
    const people = need(root.querySelector('[aria-label="People in this walkthrough"]'), "walkthrough people");
    expect(people.querySelectorAll("li")).toHaveLength(count + 1);
    expect(people.textContent).toContain("Waiting teammate wants to join");
    if (count > 0) expect(people.textContent).toContain("Following guest on step 2");
    if (count > 1) {
      expect(people.textContent).toContain("Exploring guest exploring on their own");
      expect(people.textContent).toContain("Joining guest joining");
    }
    expect(presenter.share).not.toHaveBeenCalled();
    expect(presenter.invite).not.toHaveBeenCalled();
    expect(presenter.revoke).not.toHaveBeenCalled();
    expect(presenter.end).not.toHaveBeenCalled();
    expect(checkWalkthrough).not.toHaveBeenCalled();
    expect(readExactWalkthrough).not.toHaveBeenCalled();
    expect(openTab).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it("shares the current page and selected text only when asked, and copies a code with no address in it", async () => {
    await start();
    expect(root.textContent).toContain("Presenting Onboarding");
    expect(presenter.share).not.toHaveBeenCalled();
    evalIn.mockResolvedValueOnce({ url:"https://docs.example/guide", highlight:"Step two" });
    await act(async () => { press("Share this page"); });
    await flush();
    expect(presenter.share).toHaveBeenCalledWith({ url: "https://docs.example/guide", title: "Guide", private: false }, "Step two");
    expect(need(root.querySelector('[data-layout="bleed"] [aria-live="polite"]'), "root.querySelector('[role='status']')").textContent).toContain("Shared docs.example and the selected text.");
    await act(async () => { press("Copy invite code"); });
    expect(copyText.mock.lastCall?.[0]).toBe("walkthrough:walkthrough-abc/u-asha");
    expect(toast).toHaveBeenCalledWith("Invite code copied");
  });

  it.each(["current project", "left project"] as const)("limits invite clipboard fallback to the same walkthrough (%s)", async (scope) => {
    const { copyText: copy } = await import("../clipboard");
    await start();
    let refuse!: (reason: Error) => void;
    const pending = new Promise<void>((_resolve, reject) => { refuse = reject; });
    void pending.catch(() => {});
    const writeText = vi.fn().mockReturnValueOnce(pending);
    const fallback = vi.fn(() => true);
    const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const command = Object.getOwnPropertyDescriptor(document, "execCommand");
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    Object.defineProperty(document, "execCommand", { value: fallback, configurable: true });
    copyText.mockImplementationOnce(copy);
    try {
      await act(() => { press("Copy invite code"); });
      expect(writeText).toHaveBeenCalledExactlyOnceWith("walkthrough:walkthrough-abc/u-asha");
      if (scope === "left project") await changeContext({ ...originalContext, project: "project-replacement" });
      await act(async () => { refuse(new Error("Fixture clipboard unavailable")); await pending.catch(() => {}); });
      expect(fallback).toHaveBeenCalledTimes(scope === "current project" ? 1 : 0);
      if (scope === "current project") expect(toast).toHaveBeenCalledExactlyOnceWith("Invite code copied");
      else expect(toast).not.toHaveBeenCalled();
      expect(toastError).not.toHaveBeenCalled();
    } finally {
      refuse(new Error("Fixture cleanup"));
      if (command) Object.defineProperty(document, "execCommand", command); else Reflect.deleteProperty(document, "execCommand");
      if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard); else Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  it("does not announce a live walkthrough page as shared when the room only queued it", async () => {
    const { present } = await vi.importActual<typeof import("../walkthroughRoom")>("../walkthroughRoom");
    let queued = true;
    const entries = new Map<string, Awaited<ReturnType<WalkthroughRoom["update"]>>>();
    const update = vi.fn<WalkthroughRoom["update"]>(async (id, value) => {
      const entry = { id, value, seq: id === "meta" ? 1 : 2, by: "u-me", at: 1, ...(id === "step" && queued ? { pending: true as const } : {}) };
      entries.set(id, entry);
      return entry;
    });
    const liveRoom: Parameters<typeof present>[0] = {
      scope: room.scope, get: (id) => entries.get(id), update, presence: () => [],
      setPresence: () => {}, subscribe: () => () => {}, close: () => {},
    };
    presentRoom.mockImplementationOnce(async () => ({ ...presenter, ...await present(liveRoom, "Onboarding") }));
    await start();
    evalIn.mockResolvedValueOnce({ url: "https://docs.example/guide", highlight: "Fixture selection" });
    await act(async () => { press("Share this page"); });
    await flush();
    expect(root.textContent).toContain("Page share is queued and not yet confirmed by Portal.");
    expect(root.textContent).not.toContain("Shared docs.example");
    expect(update.mock.calls.filter(([id]) => id === "step")).toHaveLength(1);
    queued = false;
    await act(async () => { press("Share this page"); });
    await flush();
    expect(root.textContent).toContain("Shared docs.example.");
    expect(update.mock.calls.filter(([id]) => id === "step")).toHaveLength(2);
  });

  it("keeps a guest refusal separate from page sharing and clears it on a successful retry", async () => {
    presenter.waitingList = [guest];
    await start();
    let decline!: (error: Error) => void;
    const firstInvite = new Promise<void>((_, reject) => { decline = reject; });
    vi.mocked(presenter.invite).mockReturnValueOnce(firstInvite);
    await act(async () => { press("Invite Ben"); press("Share this page"); });
    await flush();
    expect(root.textContent).toContain("Shared docs.example.");
    await act(async () => { decline(new Error("Portal refused this invitation")); });
    expect(root.textContent).toContain("Portal refused this invitation");
    expect(root.textContent).toContain("Shared docs.example.");
    await act(async () => { press("Invite Ben"); });
    expect(presenter.invite).toHaveBeenCalledTimes(2);
    expect(root.textContent).not.toContain("Portal refused this invitation");
    expect(root.textContent).toContain("Shared docs.example.");
  });

  it.each([true, false])("drops stale walkthrough invite copy feedback after switching project (%s)", async copied => {
    await start();
    let finish!: (ok: boolean) => void;
    const pending = new Promise<boolean>(resolve => { finish = resolve; });
    copyText.mockReturnValueOnce(pending);
    try {
      await act(async () => { press("Copy invite code"); });
      expect(copyText.mock.calls.map(([code]) => code)).toEqual(["walkthrough:walkthrough-abc/u-asha"]);
      await changeContext({ ...originalContext, project: "project-other" });
      expect(walkthroughOn()).toBe(false);
      await act(async () => { finish(copied); await pending; });
      expect(toast).not.toHaveBeenCalled();
      expect(copyText).toHaveBeenCalledTimes(1);
    } finally {
      finish(copied);
    }
  });

  it("does not publish a highlight that finished reading after its tab navigated", async () => {
    await start();
    let finish: (value: SharedSelection) => void = () => {};
    const pending = new Promise<SharedSelection>(resolve => { finish = resolve; });
    evalIn.mockReturnValueOnce(pending);
    await act(async () => { press("Share this page"); });
    expect(evalIn).toHaveBeenCalledTimes(1);
    const next = { id:"t1", url:"https://docs.example/unshared", title:"Not selected", private:false };
    await act(async () => { activeTab.value = next; tabs.value = { tabs:[next] }; finish({ url:next.url, highlight:"Unshared selection" }); });
    await flush();
    expect(presenter.share).not.toHaveBeenCalled();
    expect(root.textContent).toContain("The page changed. Nothing was shared.");
  });

  it("does not publish a selection captured during a same-address reload", async () => {
    await start();
    pages.value = { t1:{ wvId:"wv-t1", loadStart:1, loadCompletion:1 } };
    let finish: (value: SharedSelection) => void = () => {};
    evalIn.mockReturnValueOnce(new Promise<SharedSelection>(resolve => { finish = resolve; }));
    await act(async () => { press("Share this page"); });
    await act(async () => {
      pages.value = { t1:{ wvId:"wv-t1", loadStart:1, loadCompletion:2 } };
      finish({ url:"https://docs.example/guide", highlight:"Text from reloaded page" });
    });
    await flush();
    expect(presenter.share).not.toHaveBeenCalled();
    expect(root.textContent).toContain("The page changed. Nothing was shared.");
  });

  it("refuses a foreign document address even before the tab observes the change, then lets the presenter retry", async () => {
    await start();
    evalIn.mockResolvedValueOnce({ url:"https://other.example/unshared", highlight:"Not the selected page" });
    await act(async () => { press("Share this page"); });
    await flush();
    expect(presenter.share).not.toHaveBeenCalled();
    expect(root.textContent).toContain("The page changed. Nothing was shared.");
    await act(async () => { press("Share this page"); });
    await flush();
    expect(presenter.share).toHaveBeenCalledExactlyOnceWith({ url:"https://docs.example/guide", title:"Guide", private:false }, undefined);
  });

  it("never reads a private tab and says why it was not shared", async () => {
    await start();
    activeTab.value = { id: "p1", url: "https://bank.example/", title: "Bank", private: true };
    await rerender();
    await act(async () => { press("Share this page"); });
    await flush();
    expect(evalIn).not.toHaveBeenCalled();
    expect(need(root.querySelector('[data-layout="bleed"] [aria-live="polite"]'), "root.querySelector('[role='status']')").textContent).toContain("Private tabs are never shared");
  });

  it("keeps the presenter bar open when End fails so End can be attempted again", async () => {
    await start();
    vi.mocked(presenter.end).mockRejectedValueOnce(new Error("Temporary connection failure"));
    await act(async () => { press("End"); });
    await flush();
    expect(root.textContent).toContain("Could not end the walkthrough. Try End again.");
    expect(presenter.close).not.toHaveBeenCalled();
    expect(walkthroughOn()).toBe(true);
    await act(async () => { press("End"); });
    await flush();
    expect(presenter.end).toHaveBeenCalledTimes(2);
    expect(presenter.close).toHaveBeenCalledTimes(1);
    expect(walkthroughOn()).toBe(false);
  });

  it("shows queued End until Portal confirms it, without closing or sharing again", async () => {
    await start();
    vi.mocked(presenter.end).mockResolvedValueOnce("pending");
    vi.mocked(presenter.endStatus).mockReturnValue("pending");
    await act(async () => { press("End"); });
    await flush();
    expect(root.textContent).toContain("End is waiting for confirmation from Portal.");
    expect(button("End queued")?.disabled).toBe(true);
    expect(button("Share this page")?.disabled).toBe(true);
    expect(presenter.close).not.toHaveBeenCalled();
    await act(async () => {
      vi.mocked(presenter.endStatus).mockReturnValue("confirmed");
      await new Promise((r) => setTimeout(r, 600));
    });
    expect(presenter.close).toHaveBeenCalledTimes(1);
    expect(walkthroughOn()).toBe(false);
  });

  it("retires unsent Share when the selected text arrives after End fails", async () => {
    await start();
    let finish!: (result: SharedSelection) => void;
    const reading = new Promise<SharedSelection>(resolve => { finish = resolve; });
    evalIn.mockReturnValueOnce(reading);
    try {
      await act(async () => { press("Share this page"); });
      expect(evalIn).toHaveBeenCalledTimes(1);
      expect(presenter.share).not.toHaveBeenCalled();
      vi.mocked(presenter.end).mockRejectedValueOnce(new Error("Temporary fixture refusal"));
      await act(async () => { press("End"); });
      const feedback = "Could not end the walkthrough. Try End again.";
      await vi.waitFor(() => expect(root.textContent).toContain(feedback));
      expect(walkthroughOn()).toBe(true);

      await act(async () => { finish({ url: "https://docs.example/guide", highlight: "Prepared before End" }); await reading; });
      expect(presenter.share).not.toHaveBeenCalled();
      expect(root.textContent).toContain(feedback);

      evalIn.mockResolvedValueOnce({ url: "https://docs.example/guide", highlight: "Explicit new share" });
      await act(async () => { press("Share this page"); });
      expect(presenter.share).toHaveBeenCalledExactlyOnceWith({ url: "https://docs.example/guide", title: "Guide", private: false }, "Explicit new share");
      await vi.waitFor(() => expect(root.textContent).toContain("Shared docs.example and the selected text."));
      expect(presenter.end).toHaveBeenCalledTimes(1);
    } finally { finish({ url: "https://docs.example/guide", highlight: "" }); }
  });

  it("retires the still-painted Share action when End starts in the same turn", async () => {
    await start();
    const oldShare = need(button("Share this page"), "Share this page");
    vi.mocked(presenter.end).mockRejectedValueOnce(new Error("Temporary fixture refusal"));
    await act(async () => { press("End"); oldShare.click(); });
    expect(evalIn).not.toHaveBeenCalled();
    expect(presenter.share).not.toHaveBeenCalled();
    expect(presenter.end).toHaveBeenCalledTimes(1);
    expect(root.textContent).toContain("Could not end the walkthrough. Try End again.");
  });

  it.each(["queued", "failed"] as const)("keeps newer %s End feedback after an earlier Share reply", async (outcome) => {
    await start();
    let finishShare!: (result: null) => void;
    const sharing = new Promise<null>(resolve => { finishShare = resolve; });
    vi.mocked(presenter.share).mockReturnValueOnce(sharing);
    try {
      await act(async () => { press("Share this page"); });
      await vi.waitFor(() => expect(presenter.share).toHaveBeenCalledOnce());
      if (outcome === "queued") {
        vi.mocked(presenter.end).mockResolvedValueOnce("pending");
        vi.mocked(presenter.endStatus).mockReturnValue("pending");
      } else {
        vi.mocked(presenter.end).mockRejectedValueOnce(new Error("Fixture connection failed"));
      }
      await act(async () => { press("End"); });
      const feedback = outcome === "queued" ? "End is waiting for confirmation from Portal."
        : "Could not end the walkthrough. Try End again.";
      await vi.waitFor(() => expect(root.textContent).toContain(feedback));

      await act(async () => { finishShare(null); await sharing; });
      expect(root.textContent).toContain(feedback);
      expect(root.textContent).not.toContain("Shared docs.example");
      expect(presenter.share).toHaveBeenCalledOnce();
      expect(presenter.end).toHaveBeenCalledOnce();
      expect(presenter.close).not.toHaveBeenCalled();
      expect(button(outcome === "queued" ? "End queued" : "End")?.disabled).toBe(outcome === "queued");
    } finally {
      finishShare(null);
      await changeContext({ ...originalContext, project: "fixture-teardown" });
    }
  });

  it("does not poll a queued End while the Browser is parked, and checks it at once on return", async () => {
    await start();
    vi.mocked(presenter.end).mockResolvedValueOnce("pending");
    vi.mocked(presenter.endStatus).mockReturnValue("pending");
    await act(async () => { press("End"); });
    await flush();
    await act(async () => { setFrameActive(false); });
    const before = vi.mocked(presenter.endStatus).mock.calls.length;
    await act(async () => { await new Promise((r) => setTimeout(r, 1600)); });
    const polls = vi.mocked(presenter.endStatus).mock.calls.length - before;
    console.log(`[measure] queued-End checks over 1.6 s parked: ${polls}`);
    expect(polls).toBe(0);
    vi.mocked(presenter.endStatus).mockReturnValue("confirmed");
    await act(async () => { setFrameActive(true); });
    expect(presenter.close).toHaveBeenCalledTimes(1);
    expect(walkthroughOn()).toBe(false);
  });

  it("reports a refusal after an offline End without closing the walkthrough or sharing again", async () => {
    await start();
    vi.mocked(presenter.end).mockResolvedValueOnce("pending");
    vi.mocked(presenter.endStatus).mockReturnValue("pending");
    await act(async () => { press("End"); });
    await flush();
    expect(button("End queued")?.disabled).toBe(true);
    vi.mocked(presenter.endStatus).mockReturnValue("refused");
    await vi.waitFor(() => expect(root.textContent).toContain("Portal refused End"));
    expect(presenter.close).not.toHaveBeenCalled();
    expect(button("Share this page")?.disabled).toBe(true);
    expect(button("End")?.disabled).toBe(false);
    await act(async () => { press("End"); });
    await flush();
    expect(presenter.end).toHaveBeenCalledTimes(2);
    expect(presenter.close).toHaveBeenCalledTimes(1);
  });

  it("can still remove an invited guest who leaves the room, without changing another guest", async () => {
    const { present } = await vi.importActual<typeof import("../walkthroughRoom")>("../walkthroughRoom");
    const peer = (person: WalkthroughPerson, session: string, at: number, live?: Record<string, unknown>): CollabPeer =>
      ({ ...person, session, at, live, role: "member", hue: 0 });
    const ben = peer(guest, "ben-session", 1, { mode: "exploring" });
    const cara = peer({ id: "u-cara", name: "Cara" }, "cara-session", 1, { mode: "following", on: 2 });
    const dina = peer({ id: "u-dina", name: "Dina" }, "dina-session", 1);
    let peers = [ben, cara, dina];
    type Events = CollabEvents<WalkthroughEntry, never>;
    const listeners: Partial<{ [K in keyof Events]: Set<(event: Events[K]) => void> }> = { change: new Set(), presence: new Set() };
    const subscribe: WalkthroughRoom["subscribe"] = <K extends keyof Events>(type: K, listener: (event: Events[K]) => void) => {
      const set = listeners[type];
      if (!set) return () => {};
      set.add(listener);
      return () => { set.delete(listener); };
    };
    const presence = (next: CollabPeer[]) => {
      const left = peers.filter((person) => !next.includes(person));
      const joined = next.filter((person) => !peers.includes(person));
      peers = next;
      listeners.presence?.forEach((listener) => listener({ peers, left, joined }));
    };
    let seq = 0, refuseRemoval = false;
    const entries = new Map<string, Awaited<ReturnType<WalkthroughRoom["update"]>>>();
    const update = vi.fn<WalkthroughRoom["update"]>(async (id, value) => {
      if (id === "access" && refuseRemoval) throw new Error("Portal could not remove Ben");
      const entry = { id, value, seq: ++seq, by: "u-me", at: seq };
      entries.set(id, entry);
      listeners.change?.forEach((listener) => listener({ entries: [entry], removed: [], origin: "local" }));
      return entry;
    });
    const liveRoom: Parameters<typeof present>[0] = {
      scope: room.scope, get: (id) => entries.get(id), update,
      presence: () => peers, setPresence: () => {}, subscribe, close: () => {},
    };
    const revoke = vi.fn<Presenter["revoke"]>();
    presentRoom.mockImplementationOnce(async () => {
      const live = await present(liveRoom, "Onboarding");
      revoke.mockImplementation(live.revoke);
      return { ...presenter, ...live, revoke };
    });
    const count = () => root.querySelector('[aria-label="Live walkthrough"] .prompt-t')?.textContent;
    const benRow = () => button("Remove Ben")?.closest("li")?.textContent;
    await start();
    await act(async () => press("Invite Ben"));
    await act(async () => press("Invite Cara"));
    await vi.waitFor(() => expect(count()).toContain("2 invited teammates in the room"));
    expect(benRow()).toContain("Ben exploring on their own");
    expect(button("Remove Dina")).toBeUndefined();
    expect(button("Invite Dina")).toBeDefined();

    update.mockClear();
    await act(async () => presence([cara, dina]));
    expect(count()).toContain("1 invited teammate in the room");
    expect(benRow()).toContain("Ben Not in the room");
    expect(update).not.toHaveBeenCalled();
    expect(revoke).not.toHaveBeenCalled();

    await act(async () => presence([ben, peer(guest, "ben-returned", 2, { mode: "following", on: 3 }), cara, dina]));
    expect(count()).toContain("2 invited teammates in the room");
    expect(benRow()).toContain("Ben on step 3");
    expect(root.querySelectorAll('button[aria-label="Remove Ben"]')).toHaveLength(1);
    await act(async () => presence([cara, dina]));
    expect(update).not.toHaveBeenCalled();

    refuseRemoval = true;
    await act(async () => { press("Remove Ben"); press("Remove Ben"); });
    expect(revoke).toHaveBeenCalledExactlyOnceWith("u-ben");
    await vi.waitFor(() => expect(benRow()).toContain("Portal could not remove Ben"));
    expect(entries.get("access")?.value).toEqual({ guests: [guest, { id: "u-cara", name: "Cara" }] });

    refuseRemoval = false;
    await act(async () => press("Remove Ben"));
    await vi.waitFor(() => expect(button("Remove Ben")).toBeUndefined());
    expect(update.mock.calls).toEqual([
      ["access", { guests: [{ id: "u-cara", name: "Cara" }] }],
      ["access", { guests: [{ id: "u-cara", name: "Cara" }] }],
    ]);
    expect(entries.get("access")?.value).toEqual({ guests: [{ id: "u-cara", name: "Cara" }] });
    expect(button("Remove Ben")).toBeUndefined();
    expect(button("Remove Cara")).toBeDefined();
    expect(button("Invite Dina")).toBeDefined();
    expect(count()).toContain("1 invited teammate in the room");
  });

  it("keeps an offline-only invite roster but ignores retired Remove controls", async () => {
    presenter.people = [guest];
    await start();
    const remove = need(button("Remove Ben"), "existing offline invite");
    expect(remove.closest("li")?.textContent).toContain("Not in the room");
    expect(root.textContent).toContain("0 invited teammates in the room");

    await act(async () => {
      presenter.people = []; // the current invite was removed while the old button is still painted
      expect(remove.isConnected).toBe(true);
      remove.click();
    });
    expect(presenter.revoke).not.toHaveBeenCalled();

    presenter.people = [guest];
    room.status = "access-removed";
    try { remove.click(); } finally { room.status = "live"; }
    expect(presenter.revoke).not.toHaveBeenCalled();
    await changeContext({ ...originalContext, project: "different-project" });
    expect(walkthroughOn()).toBe(false);
    remove.click();
    expect(presenter.revoke).not.toHaveBeenCalled();
  });

  it("invites people from the waiting list and removes followers, showing a page they could not open", async () => {
    presenter.waitingList = [guest];
    presenter.views = [{ id: "u-cara", name: "Cara", signal: { mode: "following", blocked: 2 } }];
    presenter.people = [{ id: "u-cara", name: "Cara" }];
    await start();
    expect(root.textContent).toContain("Ben wants to join");
    expect(root.textContent).toContain("Cara can't open step 2");
    await act(async () => { press("Invite Ben"); });
    expect(presenter.invite).toHaveBeenCalledWith([guest]);
    await act(async () => { press("Remove Cara"); });
    expect(presenter.revoke).toHaveBeenCalledWith("u-cara");
    await act(async () => { press("End"); });
    await flush();
    expect(presenter.end).toHaveBeenCalled();
    expect(presenter.close).toHaveBeenCalled();
    expect(walkthroughOn()).toBe(false);
  });
});

describe("teammate", () => {
  async function join(code = "walkthrough:walkthrough-abc/u-asha") {
    await open();
    await type("Join with an invite code", code);
    await act(async () => { press("Join"); });
    await flush(); if (walkthroughOn()) await rerender();
  }
  const status = () => need(root.querySelector('.prompt-t[role="status"]'), "root.querySelector('.prompt-t[role='status']')").textContent;

  describe("paused guest recap", () => {
    const recap = () => root.querySelector<HTMLDetailsElement>('details[aria-label="Walkthrough recap"]');
    const first = "https://walkthrough.fixture.invalid/first";
    const same = "https://walkthrough.fixture.invalid/reused";
    const last = "https://walkthrough.fixture.invalid/current";
    const presentingId = "u-asha";
    const guestId = "u-me";
    const roomName = "walkthrough-abc";
    async function dual(mode: "modern" | "sessionless" = "modern", profile: string | undefined = "project-recap") {
      const actual = await vi.importActual<typeof import("../walkthroughRoom")>("../walkthroughRoom");
      const portal = fakePortal();
      syntheticTabProfile = profile;
      profiles.value = [{ key: "recap", projectId: "project-a", name: "Reviewed project", createdAt: 1 }];
      const guestScope = { ...mini.collab.scope(), key: "j:acct-a/org-a/ws-a/project-a" };
      fixtureScope = guestScope;
      const guideScope = { ...guestScope, self: { id: presentingId, name: "Guide" } };
      const guideHost = fakeCollabHost(guideScope, {
        appId: "dev.mini.browser",
        async request(method, path, body) {
          const result = await portal.request(method, path, body);
          if (path.includes("/ops")) for (const entry of Object.values(portal.entries)) entry.by = presentingId;
          return result;
        },
      });
      const reads: number[] = [];
      let nextRead: (() => Promise<void>) | undefined;
      const guestHost = fakeCollabHost(guestScope, {
        appId: "dev.mini.browser",
        async request(method, path, body) {
          if (method !== "GET") return portal.request(method, path, body);
          const { doc, ...rest } = await portal.request(method, path, body) as { doc: { head: number; entries: Record<string, unknown> } };
          const since = Number(new URL(path, "https://portal.fixture.invalid").searchParams.get("since"));
          reads.push(since);
          const entries = { ...doc.entries };
          if (!portal.entries.access?.value.guests.some((person: WalkthroughPerson) => person.id === guestId)) delete entries.step;
          const result = since === doc.head ? { ...rest, head: doc.head, since, ops: [] } : { ...doc, ...rest, entries, room: roomName };
          const wait = nextRead;
          nextRead = undefined;
          if (wait) await wait();
          return result;
        },
      });
      const guideRoom = await createCollabRoom<WalkthroughEntry, never>(guideHost.host, roomName, { validate: walkthroughProblem, presenceMs: 0 });
      const guide = await actual.present(guideRoom, "Fixture walkthrough", () => 100);
      const invited = { id: guestId, name: "Guest" };
      await guide.invite([invited]);
      const share = async (url: string) => {
        expect(await guide.share({ url, private: false, title: "Shared fixture" }, "not retained in recap")).toBeNull();
      };
      await share(first);
      let joined: WalkthroughRoom | undefined;
      openRoom.mockImplementationOnce(async (_collab, requested, options) => {
        expect(requested).toBe(roomName);
        const transport = {
          room: <T, A>(name: string, opts?: CollabRoomOptions<T>) =>
            createCollabRoom<T, A>(guestHost.host, name, { ...opts, presenceMs: 0 }),
        } as unknown as Parameters<typeof actual.openWalkthroughRoom>[0];
        joined = await actual.openWalkthroughRoom(transport, roomName, options);
        return joined as unknown as typeof room;
      });
      follow.mockImplementationOnce((r, by, options) => actual.follow(r as WalkthroughRoom, by ?? "", options));
      const announce = (data: Record<string, unknown> = {}) => guestHost.hostEmit("portal.collab.ops", {
        account: guestScope.account, orgId: guestScope.orgId,
        scope: { kind: "project", workspaceId: guestScope.workspaceId, projectId: guestScope.projectId },
        target: { kind: "collab", id: "dev.mini.browser/" + roomName },
        data: { head: portal.head, roomGeneration: portal.roomGeneration, session: mode === "modern" ? "fixture-presenter-session" : "", ...data },
      });
      const hold = () => {
        let release!: () => void;
        const deferred = new Promise<void>(resolve => { release = resolve; });
        nextRead = () => deferred;
        return release;
      };
      return { guide, share, announce, reads, hold, invited, portal, guestHost, guestScope,
        joined: () => need(joined, "joined room fixture"), close: () => { guide.close(); joined?.close(); } };
    }

    it("recaps only fully observed paused steps and opens an exact background tab without rejoining", async () => {
      const f = await dual();
      let release: (() => void) | undefined;
      try {
        await join();
        expect(openTab).toHaveBeenCalledExactlyOnceWith(first, { private: false });
        await act(async () => { press("Explore on my own"); });
        expect(recap()).toBeNull();
        expect(f.reads).toEqual([0]);
        await f.share(same);
        await act(async () => { f.announce(); });
        await vi.waitFor(() => expect(recap()).not.toBeNull());
        const details = need(recap(), "steps from exact observed snapshots");
        expect(details.querySelector("summary")?.textContent).toBe("Review 2 observed steps");
        details.open = true;
        expect(details.textContent).not.toContain("not retained in recap");
        const stale = need(button("Open step 1 in a new tab"), "seen first step");
        // Step 3 was overwritten before this client saw a full snapshot; never invent it.
        await f.share("https://walkthrough.fixture.invalid/not-observed");
        await f.share(same);
        release = f.hold();
        await act(async () => { f.announce(); stale.click(); });
        expect(recap()).toBeNull();
        expect(commitReviewedBackgroundTab).not.toHaveBeenCalled();
        release();
        await vi.waitFor(() => expect(recap()?.querySelector("summary")?.textContent).toBe("Review 3 observed steps"));
        expect(button("Open step 3 in a new tab")).toBeUndefined();
        need(recap(), "current observed steps").open = true;
        let settle!: (id: string) => void;
        const pending = new Promise<string>(resolve => { settle = resolve; });
        commitReviewedBackgroundTab.mockReturnValueOnce(pending);
        await act(async () => { press("Open step 2 in a new tab"); press("Open step 2 in a new tab"); });
        expect(commitReviewedBackgroundTab).toHaveBeenCalledExactlyOnceWith(same, "project-recap", expect.any(Function));
        const stillCurrent = need(commitReviewedBackgroundTab.mock.calls[0]?.[2], "guest review guard");
        expect(stillCurrent()).toBe(true);
        expect(openTab).toHaveBeenCalledTimes(1);
        expect(navigate).not.toHaveBeenCalled();
        expect(activate).not.toHaveBeenCalled();
        expect(status()).toContain("Exploring on your own");
        expect(tabs.value.tabs.find(tab => tab.id === "w")?.url).toBe(first);
        expect(f.reads).toEqual([0, 3, 0, 4, 0]);
        expect(f.guestHost.requests.every(request => request.method === "GET")).toBe(true);
        expect(checkWalkthrough).not.toHaveBeenCalled();
        expect(localWalkthrough.compareExchange).not.toHaveBeenCalled();
        await f.share(last);
        await act(async () => { f.announce(); });
        expect(stillCurrent()).toBe(false);
        await act(async () => { settle("explicit-background-tab"); await pending; });
        await vi.waitFor(() => expect(button("Open step 5 in a new tab")).toBeDefined());
        await act(async () => { press("Rejoin presenter"); });
        await vi.waitFor(() => expect(openTab).toHaveBeenLastCalledWith(last, { private: false }));
        expect(openTab).toHaveBeenCalledTimes(2);
        expect(recap()).toBeNull();
      } finally { release?.(); f.close(); }
    });

    it.each(["revoke", "end", "scope", "actor", "start", "audience revision", "leave"] as const)(
      "retires old recap actions after %s", async reason => {
        const f = await dual();
        try {
          await join();
          await act(async () => { press("Explore on my own"); });
          await f.share(same);
          await act(async () => { f.announce(); });
          await vi.waitFor(() => expect(recap()?.querySelector("summary")?.textContent).toBe("Review 2 observed steps"));
          const details = need(recap(), "guest recap");
          details.open = true;
          const old = need(button("Open step 1 in a new tab"), "old observed step");
          if (reason === "revoke") await f.guide.revoke(guestId);
          else if (reason === "end") await f.guide.end();
          else if (reason === "start") f.portal.set("meta", { title: "New fixture walkthrough", started: 800 }).by = presentingId;
          else if (reason === "audience revision") await f.guide.invite([{ id: "another-guest", name: "Another" }]);
          await act(async () => {
            if (reason === "leave") press("Leave");
            else if (reason === "scope") {
              mini.context = { ...originalContext, project: "different-project" };
              for (const fn of [...contextListeners]) fn();
            } else if (reason === "actor") {
              const next = { ...f.guestScope, self: { id: "different-guest", name: "Different" } };
              fixtureScope = next;
              f.guestHost.setScope(next);
            } else f.announce();
            old.click();
          });
          await vi.waitFor(() => expect(recap()).toBeNull());
          expect(commitReviewedBackgroundTab).not.toHaveBeenCalled();
          expect(openTab).toHaveBeenCalledTimes(1);
          if (reason === "revoke" || reason === "audience revision") {
            if (reason === "revoke") await f.guide.invite([f.invited]);
            await f.share(last);
            await act(async () => { f.announce(); });
            await flush();
            expect(recap()).toBeNull(); // A previously reviewed list never survives new access.
          }
        } finally { f.close(); }
      },
    );

    it("does not advertise recap for a recovered presenter without a proven session", async () => {
      const f = await dual("sessionless");
      try {
        await join();
        await act(async () => { press("Explore on my own"); });
        await f.share(same);
        await act(async () => { f.announce(); });
        await vi.waitFor(() => expect(status()).toContain("step 2"));
        expect(recap()).toBeNull();
        expect(commitReviewedBackgroundTab).not.toHaveBeenCalled();
        expect(openTab).toHaveBeenCalledTimes(1);
      } finally { f.close(); }
    });

    it("caps independently observed steps and preserves the verified Personal identity", async () => {
      const f = await dual();
      // Absence is Personal; set it before the ordinary follower's first open.
      syntheticTabProfile = undefined;
      try {
        await join();
        await act(async () => { press("Explore on my own"); });
        for (let seq = 2; seq <= 14; seq++) {
          await f.share(same);
          await act(async () => { f.announce(); });
          await vi.waitFor(() => expect(button("Open step " + seq + " in a new tab")).toBeDefined());
        }
        expect(recap()?.querySelector("summary")?.textContent).toBe("Review 12 observed steps");
        expect(button("Open step 1 in a new tab")).toBeUndefined();
        expect(button("Open step 2 in a new tab")).toBeUndefined();
        need(recap(), "Personal recap").open = true;
        await act(async () => { press("Open step 3 in a new tab"); });
        expect(commitReviewedBackgroundTab).toHaveBeenCalledExactlyOnceWith(same, null, expect.any(Function));
        expect(openTab).toHaveBeenCalledTimes(1);
      } finally { f.close(); }
    });
  });

  it("retries a failed saved-walkthrough read without contacting Portal or joining", async () => {
    const owner = JSON.stringify(["acct-a", "org-a", "ws-a", "project-a", "u-me"]);
    const key = `browser.walkthrough.follow.v1.${createHash("sha256").update(owner).digest("hex")}`;
    savedWalkthroughs.set(key, { v: 1, owner, room: "walkthrough-abc", presenter: "u-asha", started: 17, savedAt: Date.now() });
    const get = need(localWalkthrough.get.getMockImplementation(), "local storage fixture");
    const rejected = new Error("Fixture read temporarily unavailable");
    let readCount = 0;
    localWalkthrough.get.mockImplementation(async (name) => {
      if (name === key && ++readCount === 1) throw rejected;
      return get(name);
    });
    try {
      await open();
      await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent).toContain("Couldn’t load your saved walkthrough"));
      expect(button("Check saved walkthrough")).toBeUndefined();
      expect(readCount).toBe(1);
      await act(() => { press("Retry saved walkthrough"); press("Retry saved walkthrough"); });
      await vi.waitFor(() => expect(button("Check saved walkthrough")).toBeDefined());
      expect(root.querySelector('[role="alert"]')).toBeNull();
      expect(readCount).toBe(2);
      expect(checkWalkthrough).not.toHaveBeenCalled();
      expect(openRoom).not.toHaveBeenCalled();
      expect(openTab).not.toHaveBeenCalled();
      expect(localWalkthrough.compareExchange).not.toHaveBeenCalled();
    } finally { localWalkthrough.get.mockImplementation(get); }
  });

  it("remembers one invited walkthrough locally and checks it without joining or opening a page", async () => {
    const meta = { by: "u-asha", seq: 1, value: { title: "A confidential title", started: 17 } };
    room.get.mockReturnValue(meta);
    await join();
    follower.apply({ type: "access", guests: [{ id: "u-me", name: "Me" }], self: "u-me" });
    await flush();
    await act(async () => { press("Remember walkthrough"); });
    await vi.waitFor(() => expect(savedWalkthroughs.size).toBe(1));
    expect(JSON.stringify([...savedWalkthroughs.values()])).not.toContain("A confidential title");
    expect(checkWalkthrough).not.toHaveBeenCalled();
    await act(async () => { press("Leave"); });
    const joinsSoFar = openRoom.mock.calls.length;
    await changeContext({ ...originalContext, project: "project-b" });
    await open(); await flush();
    expect(button("Check saved walkthrough")).toBeUndefined();
    await act(async () => render(null, root));
    await changeContext({ ...originalContext, account: "acct-b" });
    await open(); await flush();
    expect(button("Check saved walkthrough")).toBeUndefined();
    await act(async () => render(null, root));
    await changeContext(originalContext);
    await open();
    await vi.waitFor(() => expect(button("Check saved walkthrough")).toBeDefined());
    expect(checkWalkthrough).not.toHaveBeenCalled();
    checkWalkthrough.mockResolvedValueOnce({ doc: { v: 1, room: "walkthrough-abc", entries: {
      meta, access: { by: "u-asha", seq: 2, value: { guests: [{ id: "u-me", name: "Me" }] } },
    } } });
    await act(async () => { press("Check saved walkthrough"); });
    await vi.waitFor(() => expect(root.textContent).toContain("Your invitation is still listed"));
    expect(checkWalkthrough).toHaveBeenCalledExactlyOnceWith("GET", "/api/v1/collab/project/project-a/walkthrough-abc?account=acct-a&org=org-a");
    expect(openRoom).toHaveBeenCalledTimes(joinsSoFar);
    expect(openTab).not.toHaveBeenCalled();
    checkWalkthrough.mockResolvedValueOnce({ doc: { v: 1, room: "walkthrough-abc", entries: { meta: {
      ...meta, value: { ...meta.value, started: 45 },
    } } } });
    await act(async () => { press("Check saved walkthrough"); });
    await vi.waitFor(() => expect(root.textContent).toContain("Mini could not verify the saved walkthrough"));
    expect(savedWalkthroughs.size).toBe(1);
    await act(async () => { press("Forget saved walkthrough"); });
    await vi.waitFor(() => expect(savedWalkthroughs.size).toBe(0));
    expect(presenter.end).not.toHaveBeenCalled();
  });

  it("starts one private Remember action before repaint and allows a deliberate retry after refusal", async () => {
    room.get.mockReturnValue({ by: "u-asha", seq: 1, value: { title: "Private fixture title", started: 17 } });
    await join();
    follower.apply({ type: "access", guests: [{ id: "u-me", name: "Me" }], self: "u-me" });
    await flush();
    let release!: (value: boolean) => void;
    const held = new Promise<boolean>(resolve => { release = resolve; });
    localWalkthrough.compareExchange.mockReturnValueOnce(held);
    try {
      await act(async () => { press("Remember walkthrough"); press("Remember walkthrough"); });
      await vi.waitFor(() => expect(localWalkthrough.compareExchange).toHaveBeenCalled());
      await flush();
      expect(localWalkthrough.compareExchange).toHaveBeenCalledTimes(1);
      expect(button("Remember walkthrough")?.disabled).toBe(true);
      expect(savedWalkthroughs.size).toBe(0);
      await act(async () => { release(false); await held; });
      await vi.waitFor(() => expect(toastError).toHaveBeenCalledExactlyOnceWith("Mini could not remember this walkthrough."));
      expect(button("Remember walkthrough")?.disabled).toBe(false);
      expect(localWalkthrough.compareExchange).toHaveBeenCalledTimes(1);
      await act(async () => { press("Remember walkthrough"); });
      await vi.waitFor(() => expect(savedWalkthroughs.size).toBe(1));
      expect(localWalkthrough.compareExchange).toHaveBeenCalledTimes(2);
      expect(toastError.mock.calls.map(([message]) => message)).toEqual(["Mini could not remember this walkthrough."]);
      expect(toast.mock.calls.map(([message]) => message)).toEqual(["Walkthrough remembered in this project."]);
      const [saved] = savedWalkthroughs.values();
      expect(saved).toMatchObject({ room: "walkthrough-abc", presenter: "u-asha", started: 17 });
      expect(JSON.stringify(saved)).not.toContain("Private fixture title");
      expect(checkWalkthrough).not.toHaveBeenCalled();
      expect(openRoom).toHaveBeenCalledTimes(1);
      expect(openTab).not.toHaveBeenCalled();
    } finally {
      release(false);
    }
  });

  it("does not remember a room that ends during the local bookmark read", async () => {
    const meta = { by: "u-asha", seq: 1, value: { title: "Walkthrough", started: 17 } };
    room.get.mockReturnValue(meta);
    await join();
    follower.apply({ type: "access", guests: [{ id: "u-me", name: "Me" }], self: "u-me" });
    await flush();
    localWalkthrough.get.mockClear();
    let release!: (entry: undefined) => void;
    const held = new Promise<undefined>(resolve => { release = resolve; });
    localWalkthrough.get.mockReturnValueOnce(held);
    try {
      await act(async () => { press("Remember walkthrough"); });
      await vi.waitFor(() => expect(localWalkthrough.get).toHaveBeenCalledTimes(1));
      room.get.mockReturnValue({ ...meta, seq: 2, value: { ...meta.value, ended: 18 } });
      await act(async () => { release(undefined); await held; });
      await vi.waitFor(() => expect(toastError).toHaveBeenCalled());
      expect(localWalkthrough.compareExchange).not.toHaveBeenCalled();
      expect(savedWalkthroughs.size).toBe(0);
      expect(toastError).toHaveBeenCalledExactlyOnceWith("Mini could not remember this walkthrough.");
      expect(checkWalkthrough).not.toHaveBeenCalled();
      expect(openRoom).toHaveBeenCalledTimes(1);
      expect(openTab).not.toHaveBeenCalled();
    } finally {
      release(undefined);
    }
  });

  it("rechecks a saved invitation before explicitly resuming paused and opens only the latest step when asked", async () => {
    const me = { id: "u-me", name: "Me" };
    const meta = { by: "u-asha", seq: 1, value: { title: "Walkthrough", started: 17 } };
    const access = { by: "u-asha", seq: 2, value: { guests: [me] } };
    const snapshot = (guests = [me]) => ({ doc: { v: 1, room: "walkthrough-abc", entries: {
      meta, access: { ...access, value: { guests } },
    } } });
    room.get.mockImplementation((id: string) => id === "meta" ? meta : access);
    await join();
    follower.apply({ type: "access", guests: [me], self: me.id });
    await flush();
    await act(async () => { press("Remember walkthrough"); });
    await vi.waitFor(() => expect(savedWalkthroughs.size).toBe(1));
    await act(async () => { press("Leave"); });
    await open();
    await vi.waitFor(() => expect(button("Check saved walkthrough")).toBeDefined());
    checkWalkthrough.mockResolvedValueOnce(snapshot());
    await act(async () => { press("Check saved walkthrough"); });
    await vi.waitFor(() => expect(button("Resume paused")).toBeDefined());
    expect(openRoom).toHaveBeenCalledTimes(1);
    checkWalkthrough.mockResolvedValueOnce(snapshot([]));
    await act(async () => { press("Resume paused"); });
    await vi.waitFor(() => expect(root.textContent).toContain("Your invitation is no longer listed"));
    expect(openRoom).toHaveBeenCalledTimes(1);
    expect(openTab).not.toHaveBeenCalled();

    checkWalkthrough.mockResolvedValueOnce(snapshot()).mockResolvedValueOnce(snapshot());
    await act(async () => { press("Check saved walkthrough"); });
    await vi.waitFor(() => expect(button("Resume paused")).toBeDefined());
    room.get.mockImplementation((id: string) => id === "meta" ? { ...meta, value: { ...meta.value, ended: 20 } } : access);
    await act(async () => { press("Resume paused"); });
    await vi.waitFor(() => expect(root.textContent).toContain("could not verify the saved walkthrough"));
    expect(walkthroughOn()).toBe(false);
    expect(follow).toHaveBeenCalledTimes(1);
    expect(openTab).not.toHaveBeenCalled();

    checkWalkthrough.mockResolvedValueOnce(snapshot()).mockResolvedValueOnce(snapshot());
    room.get.mockImplementation((id: string) => id === "meta" ? meta : access);
    await act(async () => { press("Check saved walkthrough"); });
    await vi.waitFor(() => expect(button("Resume paused")).toBeDefined());
    follower = fakeFollower();
    follower.apply({ type: "access", guests: [me], self: me.id });
    follower.apply({ type: "step", step: step(2, "https://docs.example/second", "Second") });
    await act(async () => { press("Resume paused"); });
    await vi.waitFor(() => expect(walkthroughOn()).toBe(true));
    await rerender();
    expect(follow).toHaveBeenLastCalledWith(room, "u-asha", { paused: true });
    expect(status()).toContain("Exploring on your own");
    expect(openTab).not.toHaveBeenCalled();
    follower.apply({ type: "step", step: step(3, "https://docs.example/latest", "Latest") });
    await flush();
    expect(openTab).not.toHaveBeenCalled();
    await act(async () => { press("Rejoin presenter"); });
    await flush();
    expect(openTab).toHaveBeenCalledExactlyOnceWith("https://docs.example/latest", { private: false });
    expect(findIn).toHaveBeenCalledExactlyOnceWith("w", "Latest");
  });

  it.skipIf(!process.env.MINI_P120_HOST)("reopens the installed Browser profiles for read-only presenter checks and latest-only follower rejoin", async () => {
    const {
      MINI_P120_HOST: binary, MINI_P120_HOST_SHA256: hostHash, MINI_P120_APP: appPath, MINI_P120_APP_SHA256: appHash,
      MINI_P120_PORTAL: base, MINI_P120_ORG: org, MINI_P120_WORKSPACE: workspaceId, MINI_P120_PROJECT: projectId,
      MINI_P120_PRESENTER: presenterId, MINI_P120_FOLLOWER: followerId,
    } = process.env;
    const portal = new URL(base ?? "");
    if (portal.protocol !== "http:" || portal.hostname !== "127.0.0.1" || !portal.port || portal.pathname !== "/"
        || !org || !workspaceId || !projectId || !presenterId || !followerId || presenterId === followerId
        || !binary || !appPath || createHash("sha256").update(readFileSync(binary)).digest("hex") !== hostHash
        || createHash("sha256").update(readFileSync(appPath)).digest("hex") !== appHash) throw new Error("Expected pinned loopback fixture inputs.");
    const app = "dev.mini.browser";
    const fault = (code: string, message: string, status: number) => new MiniApiError(code as ConstructorParameters<typeof MiniApiError>[0], message, status);
    const guideHost = await guardedHostFixture(binary, app, fault);
    const guestHost = await guardedHostFixture(binary, app, fault);
    type Host = Awaited<ReturnType<typeof guideHost.open>>;
    const roomName = "walkthrough-reopen-fixture";
    const verifyJoinIdentity = process.env.MINI_P236_JOIN_FIXTURE === "1";
    const guide = { id: presenterId, name: "Guide" }, guest = { id: followerId, name: "Guest" };
    const methodLog: Array<{ method: string; path: string; body: unknown }> = [];
    type Bridge = { context: typeof originalContext; scope: CollabScope; request: NonNullable<CollabHost["request"]>; kv: Kv };
    const getMock = need(localWalkthrough.get.getMockImplementation(), "localWalkthrough.get.getMockImplementation()"), casMock = need(localWalkthrough.compareExchange.getMockImplementation(), "localWalkthrough.compareExchange.getMockImplementa");
    const listMock = need(localWalkthrough.list.getMockImplementation(), "localWalkthrough.list.getMockImplementation()");
    const oldOpen = need(openRoom.getMockImplementation(), "openRoom.getMockImplementation()"), oldFollow = need(follow.getMockImplementation(), "follow.getMockImplementation()"), oldPresent = need(presentRoom.getMockImplementation(), "presentRoom.getMockImplementation()");
    let source: Presenter | undefined;
    let liveFollower: Follower | undefined;
    let openedRoom: WalkthroughRoom | undefined;
    let markerKey = "";
    const actualRoom = await vi.importActual<typeof import("../walkthroughRoom")>("../walkthroughRoom");
    async function install(host: Host, email: string) {
      const { id: account } = await host.shell("POST", "/accounts", { portalUrl: portal.origin, email, password: "correct horse" });
      expect(typeof account).toBe("string");
      const context = { account, org: need(org, "org"), workspace: `${account}/${workspaceId}`, project: need(projectId, "projectId") };
      await host.shell("PUT", "/contexts/active", context);
      const bundled = process.env.MINI_P184_REQUIRE_RECEIPT_RESTART === "1" && !verifyJoinIdentity;
      if (bundled) expect(await host.shell("GET", "/models/providers")).toEqual([]);
      const source = bundled ? { kind:"catalog", from:"local", packageId:app } : { kind:"file", path:appPath };
      const installed = await host.shell("POST", "/apps/install", { source });
      if (installed.status === "review") await host.shell("POST", "/apps/install/confirm", {
        reviewId: installed.review.id,
        grants: installed.review.capabilities.filter((cap: { id: string; autoGranted: boolean }) =>
          !cap.autoGranted && cap.id === "storage.kv").map((cap: { id: string }) => cap.id),
      });
      return context;
    }
    async function bridge(host: Host, context: typeof originalContext, self: typeof guide, log: boolean): Promise<Bridge> {
      expect(await host.shell("GET", `/apps/${app}`)).toMatchObject({ id: app, sha256: appHash, enabled: true });
      const ids = { account: context.account, workspaceId: need(workspaceId, "workspaceId"), orgId: need(org, "org"), projectId: need(projectId, "projectId") };
      const scope: CollabScope = { ...ids, key: collabScopeKey("project", ids), kind: "project", self, role: "member",
        label: { workspace: "Fixture" }, capabilities: capabilitiesFor("member", "project") };
      const request: Bridge["request"] = (method, path, body) => {
        if (!path.startsWith(`/api/v1/collab/project/${projectId}/${roomName}`)) throw new Error("Unexpected fixture room");
        if (log) methodLog.push({ method, path, body });
        return host.appRequest(method, path.slice("/api/v1".length), body);
      };
      const kv = await host.appKv();
      return { context, scope, request, kv: { ...kv,
        async set(key, value, ws) { await host.appRequest("POST", "/cap/storage.kv/setGuarded", { key, value, expectedWorkspace: ws }); },
        async delete(key, ws) { await host.appRequest("POST", "/cap/storage.kv/deleteGuarded", { key, expectedWorkspace: ws }); },
        async list(prefix, ws) { return (await host.appRequest<{ keys: string[] }>("POST", "/cap/storage.kv/listGuarded", { prefix, expectedWorkspace: ws })).keys; },
      } };
    }
    const openLive = (b: Bridge, previewExisting?: CollabRoomOptions<WalkthroughEntry>["previewExisting"], hostEvent?: CollabHost["hostEvent"]) =>
      createCollabRoom<WalkthroughEntry, never>({
        kv: b.kv, scope: () => b.scope, workspace: () => b.context.workspace, onScope: () => () => {}, appId: () => app, request: b.request, hostEvent,
      }, roomName, { validate: walkthroughProblem, presenceMs: 1000, previewExisting });
    function bind(b: Bridge) {
      fixtureScope = b.scope;
      mini.context = b.context;
      localWalkthrough.get.mockImplementation((k, ws?: string) => b.kv.get(k, ws));
      localWalkthrough.list.mockImplementation((prefix, ws) => b.kv.list(prefix, ws));
      localWalkthrough.compareExchange.mockImplementation(async (k, before, next, ws?: string) => { if (next) markerKey = k; return !!await b.kv.compareExchange?.(k, before, next, ws); });
      checkWalkthrough.mockImplementation(b.request);
      openRoom.mockImplementation(async () => {
        openedRoom = await openLive(b);
        return openedRoom as unknown as typeof room;
      });
      follow.mockImplementation((opened, author, options) => {
        liveFollower = actualRoom.follow(opened as WalkthroughRoom, need(author, "author"), options);
        return liveFollower;
      });
    }
    try {
      const a = await guideHost.open(), b = await guestHost.open();
      const aContext = await install(a, "guide-p120@fixture.test"), bContext = await install(b, "guest-p120@fixture.test");
      const guideBridge = await bridge(a, aContext, guide, true);
      const guestBridge = await bridge(b, bContext, guest, false);
      const pathFor = (bridge: Bridge) => `/api/v1/collab/project/${projectId}/${roomName}?account=${bridge.context.account}&org=${org}`;
      const snapshot = (bridge: Bridge) => bridge.request<{
        head: number; walkthroughPresence?: boolean; entries: Record<string, { seq: number; value: WalkthroughEntry }>;
      }>("GET", pathFor(bridge));
      const reads = () => methodLog.map(({ method, path }) => [method, path]);
      const share = async (name: string) => {
        expect(await need(source, "source").share({ url: `https://example.test/${name}`, title: name, private: false }, `${name} highlight`)).toBeNull();
      };

      // Start and remember through the rendered presenter UI, backed by installed-app KV and collab.
      bind(guideBridge);
      fixtureRoomName = roomName;
      presentRoom.mockImplementationOnce(async () => {
        source = await actualRoom.present(need(openedRoom, "openedRoom"), "Disposable walkthrough");
        return source as typeof presenter;
      });
      await open();
      await type("Start a walkthrough", "Disposable walkthrough");
      await act(async () => { press("Start"); });
      await vi.waitFor(() => expect(walkthroughOn()).toBe(true), { timeout: 4000 });
      await rerender();
      await need(source, "source").invite([guest]);
      await share("initial");
      const beforeGuideRestart = await snapshot(guestBridge);
      expect(beforeGuideRestart.entries.access?.value).toMatchObject({ guests: [guest] });
      expect(beforeGuideRestart.entries.step?.value).toMatchObject({ seq: 1, url: "https://example.test/initial" });
      if (verifyJoinIdentity) {
        await changeContext(bContext);
        await act(async () => render(null, root));
        const invitedBridge = await bridge(b, bContext, guest, true);
        bind(invitedBridge);
        methodLog.length = 0;
        openRoom.mockClear();
        presentRoom.mockClear();
        follow.mockClear();
        openTab.mockClear();
        fixtureRoomName = "walkthrough-unintended-start";
        let sendJoin!: () => void;
        const joinHeld = new Promise<void>(resolve => { sendJoin = resolve; });
        openRoom.mockImplementationOnce(async (_collab, name) => {
          expect(name).toBe(roomName);
          await joinHeld;
          openedRoom = await openLive(invitedBridge);
          return openedRoom as unknown as typeof room;
        });
        try {
          await open();
          await type("Join with an invite code", actualRoom.inviteCode({ room: roomName, presenter: guide.id }));
          await act(() => { press("Join"); press("Start"); });
          expect(openRoom.mock.calls.map(c => c[1])).toEqual([roomName]);
          expect(openTab).not.toHaveBeenCalled();
          await act(async () => { sendJoin(); await joinHeld; });
          await vi.waitFor(() => expect(openTab).toHaveBeenCalledWith("https://example.test/initial", expect.anything()), { timeout: 4000 });
          expect(openTab).toHaveBeenCalledTimes(1);
          expect(presentRoom).not.toHaveBeenCalled();
          expect(follow).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: roomName }), guide.id);
          const joined = await snapshot(invitedBridge);
          expect(joined).toMatchObject({ head: beforeGuideRestart.head, entries: beforeGuideRestart.entries });
          expect(methodLog.every(({ path }) => path.split("?")[0]?.split("/")[6] === roomName)).toBe(true);
          return;
        } finally { sendJoin(); fixtureRoomName = roomName; }
      }
      await act(async () => { press("Remember as presenter"); });
      await vi.waitFor(() => expect(toast).toHaveBeenCalledWith("Presentation remembered in this project."), { timeout: 4000 });
      const guideKey = markerKey;
      expect(guideKey).toMatch(/^browser\.walkthrough\.presenter\.v1\./);
      await changeContext(bContext); // Leave the presenter UI without ending or updating its Portal room.
      await act(async () => render(null, root));
      expect(walkthroughOn()).toBe(false);
      const guideReopened = await guideHost.restart();
      expect(guideReopened.pid).not.toBe(a.pid);
      expect(await guideReopened.shell("GET", "/contexts")).toMatchObject({ active: aContext });
      let reopenedGuideBridge = await bridge(guideReopened, aContext, guide, true);
      const saved = await reopenedGuideBridge.kv.get(guideKey, aContext.workspace);
      expect(saved).toMatchObject({ room: roomName, presenter: guide.id, started: (need(beforeGuideRestart.entries.meta, "beforeGuideRestart.entries.meta").value as { started: number }).started });
      expect(JSON.stringify(saved)).not.toContain("Disposable walkthrough");
      expect(JSON.stringify(saved)).not.toContain("initial");
      bind(reopenedGuideBridge);
      methodLog.length = 0;
      const startCalls = presentRoom.mock.calls.length, openCalls = openRoom.mock.calls.length;
      await open();
      await vi.waitFor(() => expect(button("Check saved presentation")).toBeDefined(), { timeout: 4000 });
      expect(reads()).toEqual([]);
      if (process.env.MINI_P120_REQUIRE_FENCED_INVITE === "1") {
        const queueKey = `collab/v1/t/${reopenedGuideBridge.scope.key}/${roomName}/q2/pending-fixture`;
        const queued = { id: "pending", op: { op: "del", id: "step" } };
        await reopenedGuideBridge.kv.set(queueKey, queued, aContext.workspace);
        await act(async () => { press("Check saved presentation"); });
        await vi.waitFor(() => expect(root.textContent).toContain("This device has unconfirmed changes for this presentation."), { timeout: 4000 });
        expect(button("Review ending presentation")).toBeUndefined();
        expect(reads()).toEqual([["GET", pathFor(reopenedGuideBridge)]]);
        expect(await reopenedGuideBridge.kv.get(queueKey, aContext.workspace)).toEqual(queued);
        expect(await snapshot(guestBridge)).toMatchObject({ head: beforeGuideRestart.head, entries: beforeGuideRestart.entries });
        await reopenedGuideBridge.kv.delete(queueKey, aContext.workspace); // Fixture cleanup only, never application behavior.
        methodLog.length = 0;
      }
      await act(async () => { press("Check saved presentation"); });
      await vi.waitFor(() => expect(root.textContent).toContain("Your saved presentation is still active. Nothing was opened."), { timeout: 4000 });
      expect(reads()).toEqual([["GET", pathFor(reopenedGuideBridge)]]);
      expect(openRoom).toHaveBeenCalledTimes(openCalls);
      expect(presentRoom).toHaveBeenCalledTimes(startCalls);
      expect(openTab).not.toHaveBeenCalled();
      expect(findIn).not.toHaveBeenCalled();
      expect(await snapshot(guestBridge)).toMatchObject({ head: beforeGuideRestart.head, entries: beforeGuideRestart.entries });
      if (beforeGuideRestart.walkthroughPresence) {
        // The guest is a separate installed Browser profile. Deliver Portal's actual authenticated live event
        // to its SDK listener; the fixture replaces only the host event transport, not room or follower logic.
        const guestToken = process.env.MINI_P120_FOLLOWER_EVENTS_TOKEN;
        if (!guestToken) throw new Error("Missing disposable follower event token");
        const abort = new AbortController();
        const listeners = new Set<(e: MiniEvent) => void>();
        const guestEvents: NonNullable<CollabHost["hostEvent"]> = (type, listener) => {
          if (type === "portal.collab.presence") listeners.add(listener);
          return () => { listeners.delete(listener); };
        };
        const guestRoom = await openLive(guestBridge, undefined, guestEvents);
        const paused = actualRoom.follow(guestRoom, guide.id, {paused:true});
        try {
          const feed = await fetch(`${portal.origin}/portal/v1/orgs/${org}/events`, {
            headers: { Accept: "text/event-stream", Authorization: `Bearer ${guestToken}` },
            signal: AbortSignal.any([abort.signal, AbortSignal.timeout(10_000)]), redirect: "error",
          });
          if (!feed.ok || !feed.body) throw new Error("Disposable follower event feed did not open");
          const reader = feed.body.getReader();
          const decode = new TextDecoder();
          let pending = "";
          async function nextFrame(type: string): Promise<MiniEvent> {
            for (;;) {
              const end = /\r?\n\r?\n/.exec(pending);
              if (!end) {
                const part = await reader.read();
                if (part.done) throw new Error("Disposable follower event feed ended");
                pending += decode.decode(part.value, {stream:true});
                continue;
              }
              const lines = pending.slice(0, end.index).split(/\r?\n/);
              pending = pending.slice(end.index + end[0].length);
              if (lines.includes(`event: ${type}`)) return JSON.parse(lines.filter(line => line.startsWith("data: ")).map(line => line.slice(6)).join("\n"));
            }
          }
          await nextFrame("ready");
          const guideEvent = async (session: string, bye: boolean) => {
            for (;;) {
              const event = await nextFrame("collab.presence");
              const data = event.data as {session?:string; bye?:boolean; peer?:{id?:string}};
              if (data.peer?.id !== guide.id || data.session !== session) continue;
              expect(event.target).toMatchObject({kind:"collab",id:`${app}/${roomName}`});
              expect(data.bye === true).toBe(bye);
              for (const listener of listeners) listener(event);
              return;
            }
          };
          expect(paused.state().mode).toBe("exploring");
          methodLog.length = 0;
          await act(async () => { press("Show I’m here"); });
          await vi.waitFor(() => expect(button("Show I’m away")?.disabled).toBe(false), { timeout: 4000 });
          const path = pathFor(reopenedGuideBridge).replace("?", "/walkthrough-presence?");
          const post = () => methodLog.filter(({ method }) => method !== "GET");
          expect(post()).toEqual([{ method: "POST", path, body: { expectedEpoch: expect.any(Number),
            expectedHead: beforeGuideRestart.head, started: (need(beforeGuideRestart.entries.meta, "beforeGuideRestart.entries.meta").value as { started: number }).started,
            session: expect.any(String) } }]);
          const first = need(post()[0], "post()[0]").body as { session: string };
          await guideEvent(first.session, false);
          expect(paused.state()).toMatchObject({mode:"exploring", presenterHere:true});
          expect(followTarget(paused.state())).toBeNull();
          await act(async () => { press("Show I’m away"); });
          await vi.waitFor(() => expect(root.textContent).toContain("Your presence was cleared"), { timeout: 4000 });
          expect(post()[1]).toEqual({ method: "POST", path, body: { ...need(post()[0], "post()[0]").body as object, session: first.session, bye: true } });
          expect(post()).toHaveLength(2);
          await guideEvent(first.session, true);
          expect(paused.state()).toMatchObject({mode:"exploring", presenterHere:false});
          expect(followTarget(paused.state())).toBeNull();
          expect(await snapshot(guestBridge)).toMatchObject({ head: beforeGuideRestart.head, entries: beforeGuideRestart.entries });
          expect(openRoom).toHaveBeenCalledTimes(openCalls);
          expect(presentRoom).toHaveBeenCalledTimes(startCalls);
          expect(openTab).not.toHaveBeenCalled();
        } finally {
          abort.abort();
          paused.close();
        }
      } else {
        expect(button("Show I’m here")).toBeUndefined();
      }
      await act(async () => render(null, root));

      methodLog.length = 0;
      const preview = await openLive(reopenedGuideBridge, { expected: reopenedGuideBridge.scope,
        accept: (doc) => {
          const meta = (doc.entries as typeof beforeGuideRestart.entries).meta;
          return JSON.stringify(meta) === JSON.stringify(beforeGuideRestart.entries.meta);
        },
      });
      try {
        expect(preview.readOnly).toBe(true);
        expect(preview.get("step")?.value).toEqual(beforeGuideRestart.entries.step?.value);
        preview.setPresence({ live: { mode: "presenting" } });
        expect(reads()).toEqual([["GET", pathFor(reopenedGuideBridge)]]);
      } finally { preview.close(); }

      // Only the fixture driver reopens a room to advance the guide. The saved check above never does.
      const guideAdvanceBridge = await bridge(guideReopened, aContext, guide, false);
      source = await actualRoom.present(await openLive(guideAdvanceBridge), "Disposable walkthrough");
      bind(await bridge(b, bContext, guest, true));
      await join(actualRoom.inviteCode({ room: roomName, presenter: guide.id }));
      await vi.waitFor(() => expect(button("Remember walkthrough")).toBeDefined(), { timeout: 4000 });
      await act(async () => { press("Remember walkthrough"); });
      await vi.waitFor(() => expect(toast).toHaveBeenCalledWith("Walkthrough remembered in this project."), { timeout: 4000 });
      await act(async () => { press("Leave"); render(null, root); });
      await flush();
      const reopened = await guestHost.restart();
      expect(reopened.pid).not.toBe(b.pid);
      await share("intermediate");
      await share("latest");
      expect(await reopened.shell("GET", "/contexts")).toMatchObject({ active: bContext });
      const reopenedBridge = await bridge(reopened, bContext, guest, true);
      expect(markerKey).toMatch(/^browser\.walkthrough\.follow\.v1\./);
      expect(await reopenedBridge.kv.get(markerKey, bContext.workspace)).toMatchObject({ room: roomName, presenter: guide.id });
      bind(reopenedBridge);
      methodLog.length = 0;
      openTab.mockClear(); findIn.mockClear(); navigate.mockClear();
      await open();
      await vi.waitFor(() => expect(button("Check saved walkthrough"), root.textContent ?? "").toBeDefined(), { timeout: 4000 });
      expect(methodLog).toEqual([]);
      await act(async () => { press("Check saved walkthrough"); });
      await vi.waitFor(() => expect(button("Resume paused")).toBeDefined(), { timeout: 4000 });
      expect(methodLog.map(({ method, path }) => [method, path.split("?")[0]])).toEqual([["GET", `/api/v1/collab/project/${projectId}/${roomName}`]]);
      await act(async () => { press("Resume paused"); });
      await vi.waitFor(() => expect(walkthroughOn()).toBe(true), { timeout: 4000 });
      await rerender();
      expect(status()).toContain("Exploring on your own");
      expect(openTab).not.toHaveBeenCalled();
      expect(findIn).not.toHaveBeenCalled();
      expect(navigate).not.toHaveBeenCalled();
      await vi.waitFor(() => expect(methodLog.filter(({ method, path }) => method === "POST" && path.includes("/presence"))
        .map(({ body }) => (body as { live?: { mode: string } }).live?.mode).filter(Boolean)).toContain("exploring"), { timeout: 4000 });
      expect(methodLog.some(({ method, path }) => method === "POST" && path.includes("/ops"))).toBe(false);
      expect(methodLog.some(({ body }) => (body as { live?: { mode: string } } | undefined)?.live?.mode === "following")).toBe(false);
      await act(async () => { press("Rejoin presenter"); });
      await vi.waitFor(() => expect(openTab).toHaveBeenCalledExactlyOnceWith("https://example.test/latest", { private: false }), { timeout: 4000 });
      const rejoinedTab = await openTab.mock.results[0].value;
      await vi.waitFor(() => expect(findIn).toHaveBeenCalledExactlyOnceWith(rejoinedTab, "latest highlight"), { timeout: 4000 });
      expect(navigate).not.toHaveBeenCalled();

      // The new host fixture ends the saved presentation from the rendered dialog. The older fixture still covers
      // read-only recovery and deliberately cannot exercise the guarded End command.
      await act(async () => { press("Leave"); render(null, root); });
      let beforeEnd = await snapshot(reopenedBridge);
      const priorOpenCalls = openRoom.mock.calls.length;
      if (process.env.MINI_P120_REQUIRE_FENCED_SHARE === "1") {
        source.close();
        bind(reopenedGuideBridge);
        methodLog.length = 0;
        const reviewedTab = { id: "presenter-page", url: "https://example.test/reviewed?token=strip-me&view=1", title: "Reviewed", private: false };
        activeTab.value = reviewedTab;
        pages.value = { ...pages.value, [reviewedTab.id]: { wvId: "presenter-view", loadStart: 5, loadCompletion: 1 } };
        evalIn.mockResolvedValueOnce({ url: reviewedTab.url, highlight: "Reviewed selection" });
        await open();
        await vi.waitFor(() => expect(button("Check saved presentation")).toBeDefined(), { timeout: 4000 });
        await act(async () => { press("Check saved presentation"); });
        await vi.waitFor(() => expect(button("Review sharing current page")).toBeDefined(), { timeout: 4000 });
        await act(async () => { press("Review sharing current page"); });
        await vi.waitFor(() => expect(button("Confirm share current page")).toBeDefined(), { timeout: 4000 });
        expect(reads()).toEqual([["GET", pathFor(reopenedGuideBridge)]]);
        expect(root.textContent).toContain("https://example.test/reviewed?view=1");
        expect(root.textContent).not.toContain("strip-me");
        await act(async () => { press("Confirm share current page"); });
        await vi.waitFor(() => expect(root.textContent).toContain("Shared step 4."), { timeout: 4000 });
        expect(methodLog.map(({ method }) => method)).toEqual(["GET", "GET", "GET", "POST"]);
        expect(methodLog[2]?.path).toContain("walkthrough-share-receipt?");
        expect(methodLog[2]?.path).toContain("&probe=1");
        expect(methodLog.filter(({ method }) => method === "POST")).toEqual([expect.objectContaining({
          path: expect.stringContaining(`/${roomName}/walkthrough-share?`),
          body: expect.objectContaining({ url: "https://example.test/reviewed?view=1", title: "Reviewed", highlight: "Reviewed selection" }),
        })]);
        const shared = await snapshot(reopenedBridge);
        expect(shared.head).toBe(beforeEnd.head + 1);
        expect(shared.entries.access).toEqual(beforeEnd.entries.access);
        expect(shared.entries.step?.value).toMatchObject({ seq: 4, url: "https://example.test/reviewed?view=1", highlight: "Reviewed selection" });
        beforeEnd = shared;
        await act(async () => render(null, root));
      }
      if (process.env.MINI_P184_REQUIRE_RECEIPT_RESTART === "1") {
        let dropped = false;
        let original: { operationId: string; expectedEpoch: number; expectedHead: number; started: number } | undefined;
        const origin = reopenedGuideBridge;
        bind({
          ...origin,
          async request<T>(method: string, path: string, body?: unknown): Promise<T> {
            const result = await origin.request<T>(method, path, body);
            if (method === "POST") {
              expect(dropped).toBe(false);
              expect(path).toContain(`/${roomName}/walkthrough-share?`);
              original = body as typeof original;
              const saved = need(original, "original share request");
              expect(result).toMatchObject({ head: beforeEnd.head + 1, stepSeq: 5,
                shareReceipt: { operationId: saved.operationId, head: beforeEnd.head + 1, stepSeq: 5 } });
              dropped = true;
              throw new Error("Fixture dropped the committed share reply");
            }
            return result;
          },
        });
        const reviewedTab = { id: "receipt-page", url: "https://example.test/receipt-original",
          title: "Original receipt page", private: false };
        activeTab.value = reviewedTab;
        pages.value = { ...pages.value, [reviewedTab.id]: { wvId: "receipt-view", loadStart: 8, loadCompletion: 1 } };
        evalIn.mockResolvedValueOnce({ url: reviewedTab.url, highlight: "Original receipt selection" });
        methodLog.length = 0;
        await open();
        await vi.waitFor(() => expect(button("Check saved presentation")).toBeDefined(), { timeout: 4000 });
        await act(async () => { press("Check saved presentation"); });
        await vi.waitFor(() => expect(button("Review sharing current page")).toBeDefined(), { timeout: 4000 });
        await act(async () => { press("Review sharing current page"); });
        await vi.waitFor(() => expect(button("Confirm share current page")).toBeDefined(), { timeout: 4000 });
        await act(async () => { press("Confirm share current page"); });
        await vi.waitFor(() => expect(root.textContent).toContain("Mini could not confirm this share"), { timeout: 4000 });
        expect(dropped).toBe(true);
        expect(methodLog.filter(({ method }) => method === "POST")).toHaveLength(1);
        const sent = need(original, "committed share");
        const first = await snapshot(reopenedBridge);
        expect(first.head).toBe(beforeEnd.head + 1);
        expect(first.entries.step?.value).toMatchObject({ seq:5, url:reviewedTab.url });
        const receiptKeys = await origin.kv.list("browser.walkthrough.share.v1.", aContext.workspace);
        expect(receiptKeys).toHaveLength(1);
        const receiptKey = need(receiptKeys[0], "saved receipt key");
        const savedReceipt = await origin.kv.get(receiptKey, aContext.workspace);
        expect(savedReceipt).toMatchObject({ operationId:sent.operationId, expectedHead:sent.expectedHead });
        expect(JSON.stringify(savedReceipt)).not.toMatch(/https?:|Original receipt/);
        expect(await reopenedBridge.kv.list("browser.walkthrough.share.v1.", bContext.workspace)).toEqual([]);

        // A separate Browser request for the same presenter commits a legit later step without touching this window's journal.
        const laterPath = pathFor(origin).replace("?", "/walkthrough-share?").slice("/api/v1".length);
        const laterReply = await guideReopened.appRequest("POST", laterPath, {
          expectedEpoch:sent.expectedEpoch, expectedHead:first.head, started:sent.started,
          operationId:"p184_later_independent_window", url:"https://example.test/receipt-later", title:"Later receipt page",
        });
        expect(laterReply).toMatchObject({ head:first.head + 1, stepSeq:6 });
        const later = await snapshot(reopenedBridge);
        expect(later.entries.step?.value).toMatchObject({ seq:6, url:"https://example.test/receipt-later" });

        await act(async () => render(null, root));
        const recheckHost = await guideHost.restart();
        expect(recheckHost.pid).not.toBe(guideReopened.pid);
        expect(await recheckHost.shell("GET", "/contexts")).toMatchObject({ active:aContext });
        expect(await recheckHost.shell("GET", "/models/providers")).toEqual([]);
        reopenedGuideBridge = await bridge(recheckHost, aContext, guide, true);
        expect(await reopenedGuideBridge.kv.get(receiptKey, aContext.workspace)).toEqual(savedReceipt);
        bind(reopenedGuideBridge);
        methodLog.length = 0;
        const navigations = navigate.mock.calls.length, opens = openTab.mock.calls.length;
        await open();
        await vi.waitFor(() => expect(button("Check recorded share")).toBeDefined(), { timeout: 4000 });
        expect(reads()).toEqual([]);
        await act(async () => { press("Check recorded share"); });
        await vi.waitFor(() => expect(root.textContent).toContain("Confirmed shared step 5. Nothing was sent again."), { timeout: 4000 });
        expect(reads()).toEqual([["GET", pathFor(reopenedGuideBridge).replace("?", "/walkthrough-share-receipt?")
          + `&operationId=${sent.operationId}`]]);
        expect(await reopenedGuideBridge.kv.get(receiptKey, aContext.workspace)).toBeUndefined();
        expect(await snapshot(reopenedBridge)).toEqual(later);
        expect(navigate.mock.calls).toHaveLength(navigations);
        expect(openTab.mock.calls).toHaveLength(opens);
        beforeEnd = later;
        await act(async () => render(null, root));
      }
      const lastSharedStep = beforeEnd.entries.step;
      if (process.env.MINI_P120_REQUIRE_FENCED_REMOVE === "1") {
        const revision = beforeEnd.head;
        let droppedRemoval = false;
        bind({
          ...reopenedGuideBridge,
          async request<T>(method: string, path: string, body?: unknown): Promise<T> {
            const result = await reopenedGuideBridge.request<T>(method, path, body);
            if (method === "POST") {
              expect(droppedRemoval).toBe(false);
              expect(path).toContain(`/${roomName}/walkthrough-remove-guest?`);
              expect(body).toMatchObject({ expectedHead: revision, guestId: guest.id });
              expect(result).toMatchObject({ head: revision + 1, applied: [{ seq: revision + 1 }] });
              droppedRemoval = true;
              throw new Error("Fixture lost the committed removal reply");
            }
            return result;
          },
        });
        methodLog.length = 0;
        await open();
        await vi.waitFor(() => expect(button("Check saved presentation")).toBeDefined(), { timeout: 4000 });
        await act(async () => { press("Check saved presentation"); });
        await vi.waitFor(() => expect(button("Manage invited guests")).toBeDefined(), { timeout: 4000 });
        await act(async () => { press("Manage invited guests"); });
        await act(async () => { press("Review removing Guest"); });
        expect(root.textContent).toContain("Remove Guest from this walkthrough?");
        expect(methodLog.map(({ method }) => method)).toEqual(["GET"]);
        await act(async () => { press("Confirm remove guest"); });
        await vi.waitFor(() => expect(root.textContent).toContain("Guest is no longer listed as an invited guest."), { timeout: 4000 });
        expect(droppedRemoval).toBe(true);
        expect(methodLog.map(({ method }) => method)).toEqual(["GET", "GET", "POST", "GET"]);
        const removed = await snapshot(reopenedBridge);
        expect(removed.head).toBe(beforeEnd.head + 1);
        expect(removed.entries.access?.value).toEqual({ guests: [] });
        expect(removed.entries.step).toBeUndefined();
        expect((await snapshot(reopenedGuideBridge)).entries.step).toEqual(lastSharedStep);
        expect(removed.entries.meta).toEqual(beforeEnd.entries.meta);
        beforeEnd = removed;
        await act(async () => render(null, root));
      }
      if (process.env.MINI_P120_REQUIRE_FENCED_INVITE === "1") {
        const revision = beforeEnd.head;
        let droppedInvite = false;
        const route = `/${roomName}/walkthrough-invite?`;
        bind({
          ...reopenedGuideBridge,
          async request<T>(method: string, path: string, body?: unknown): Promise<T> {
            const result = await reopenedGuideBridge.request<T>(method, path, body);
            if (method === "POST" && path.includes(route)) {
              expect(droppedInvite).toBe(false);
              expect(body).toMatchObject({ expectedHead: revision, guestId: guest.id });
              expect(result).toMatchObject({ head: revision + 1, applied: [{ seq: revision + 1 }] });
              droppedInvite = true;
              throw new Error("Fixture lost the committed invitation reply");
            }
            return result;
          },
        });
        methodLog.length = 0;
        await open();
        await vi.waitFor(() => expect(button("Check saved presentation")).toBeDefined(), { timeout: 4000 });
        await act(async () => { press("Check saved presentation"); });
        await vi.waitFor(() => expect(button("Manage invited guests")).toBeDefined(), { timeout: 4000 });
        await act(async () => { press("Manage invited guests"); });
        await type("Find project teammate", "Guest");
        expect(methodLog.map(({ method }) => method)).toEqual(["GET"]);
        await act(async () => { press("Find teammate"); });
        await vi.waitFor(() => expect(button("Review inviting Guest")).toBeDefined(), { timeout: 4000 });
        expect(await snapshot(reopenedBridge)).toMatchObject({ head: revision, entries: beforeEnd.entries });
        await act(async () => { press("Review inviting Guest"); });
        expect(root.textContent).toContain("Invite Guest to this walkthrough?");
        await act(async () => { press("Confirm invite guest"); });
        await vi.waitFor(() => expect(root.textContent).toContain("Guest is listed as an invited guest."), { timeout: 4000 });
        expect(droppedInvite).toBe(true);
        expect(methodLog.filter(({ method }) => method === "POST").map(({ path }) => path.split("?")[0].split("/").at(-1)))
          .toEqual(["walkthrough-invite-candidates", "walkthrough-invite"]);
        const invited = await snapshot(reopenedBridge);
        expect(invited.head).toBe(revision + 1);
        expect(invited.entries.access?.value).toEqual({ guests: [guest] });
        expect(invited.entries.step).toEqual(lastSharedStep);
        expect(invited.entries.meta).toEqual(beforeEnd.entries.meta);
        beforeEnd = invited;
        await act(async () => render(null, root));
      }
      const requireFencedEnd = process.env.MINI_P120_REQUIRE_FENCED_END === "1";
      if (requireFencedEnd) {
        source.close();
        let dropped = false;
        bind({
          ...reopenedGuideBridge,
          async request<T>(method: string, path: string, body?: unknown): Promise<T> {
            const result = await reopenedGuideBridge.request<T>(method, path, body);
            if (method === "POST") {
              expect(dropped).toBe(false);
              expect(result).toMatchObject({ head: beforeEnd.head + 1, applied: [{ seq: beforeEnd.head + 1 }] });
              dropped = true;
              throw new Error("Fixture lost the committed End reply");
            }
            return result;
          },
        });
        methodLog.length = 0;
        await open();
        await vi.waitFor(() => expect(button("Check saved presentation")).toBeDefined(), { timeout: 4000 });
        expect(reads()).toEqual([]);
        await act(async () => { press("Check saved presentation"); });
        await vi.waitFor(() => expect(button("Review ending presentation")).toBeDefined(), { timeout: 4000 });
        expect(reads()).toEqual([["GET", pathFor(reopenedGuideBridge)]]);
        await act(async () => { press("Review ending presentation"); });
        expect(methodLog.every(({ method }) => method === "GET")).toBe(true);
        await act(async () => { press("Confirm end presentation"); });
        await vi.waitFor(() => expect(root.textContent).toContain("Your saved presentation has ended."), { timeout: 4000 });
        expect(dropped).toBe(true);
        expect(methodLog.map(({ method }) => method)).toEqual(["GET", "GET", "POST", "GET"]);
        expect(methodLog.filter(({ method }) => method === "POST")).toEqual([expect.objectContaining({
          path: expect.stringContaining(`/${roomName}/walkthrough-end?`),
        })]);
      } else {
        expect(await source.end()).toBe("confirmed");
        source.close();
        bind(reopenedGuideBridge);
        methodLog.length = 0;
        await open();
        await vi.waitFor(() => expect(button("Check saved presentation")).toBeDefined(), { timeout: 4000 });
        expect(reads()).toEqual([]);
        await act(async () => { press("Check saved presentation"); });
        await vi.waitFor(() => expect(root.textContent).toContain("Your saved presentation has ended."), { timeout: 4000 });
        expect(reads()).toEqual([["GET", pathFor(reopenedGuideBridge)]]);
      }
      expect(openRoom).toHaveBeenCalledTimes(priorOpenCalls);
      expect(presentRoom).toHaveBeenCalledTimes(startCalls);
      const afterEnd = await snapshot(reopenedBridge);
      expect(afterEnd.head).toBe(beforeEnd.head + 1);
      expect(afterEnd.entries.access).toEqual(beforeEnd.entries.access);
      expect(afterEnd.entries.step).toEqual(beforeEnd.entries.step);
    } finally {
      const leave = button("Leave");
      if (leave) await act(async () => { leave.click(); });
      liveFollower?.close();
      openedRoom?.close();
      source?.close();
      fixtureScope = undefined;
      fixtureRoomName = undefined;
      localWalkthrough.get.mockImplementation(getMock);
      localWalkthrough.list.mockImplementation(listMock);
      localWalkthrough.compareExchange.mockImplementation(casMock);
      openRoom.mockImplementation(oldOpen);
      follow.mockImplementation(oldFollow);
      presentRoom.mockImplementation(oldPresent);
      await Promise.all([guestHost.close(), guideHost.close()]);
    }
  }, 25000);

  it("stops an active follower when switching account, and does not open later old-room steps", async () => {
    await join();
    await act(async () => {
      follower.apply({ type:"access", guests:[guest], self:guest.id });
      follower.apply({ type:"step", step:step(1,"https://docs.example/one") });
    });
    await flush();
    expect(openTab).toHaveBeenCalledTimes(1);
    await changeContext({ ...originalContext, account:"acct-other" });
    await act(async () => { follower.apply({ type:"step", step:step(2,"https://docs.example/two") }); });
    await flush();
    expect(follower.close).toHaveBeenCalledTimes(1);
    expect(walkthroughOn()).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
    expect(openTab).toHaveBeenCalledTimes(1);
  });

  it("does not activate a late join after the teammate cancels", async () => {
    let connect = () => {};
    const pending = new Promise<typeof room>((resolve) => { connect = () => resolve(room); });
    openRoom.mockReturnValueOnce(pending);
    await open();
    await type("Join with an invite code", "walkthrough:walkthrough-abc/u-asha");
    await act(async () => { press("Join"); });
    expect(openRoom).toHaveBeenCalledTimes(1);
    await act(async () => { press("Cancel"); });
    await rerender(); // the real parent removes the dialog on close
    await act(async () => { connect(); await pending; });
    await flush();
    expect(follow).not.toHaveBeenCalled();
    expect(room.close).toHaveBeenCalledTimes(1);
    expect(openTab).not.toHaveBeenCalled();
    expect(walkthroughOn()).toBe(false);

    await join();
    expect(follow).toHaveBeenCalledTimes(1);
    expect(walkthroughOn()).toBe(true);
  });

  it.each(["Enter after paste", "Join after paste", "Join during composition"] as const)(
    "uses only the finished walkthrough invite when using %s", async action => {
      await open();
      await type("Join with an invite code", "walkthrough:walkthrough-prior/u-asha");
      const label = need([...root.querySelectorAll("label")].find(el => el.textContent === "Join with an invite code"), "invite label");
      const field = need(root.querySelector<HTMLInputElement>(`#${CSS.escape(label.htmlFor)}`), "invite field");
      const code = "walkthrough:walkthrough-final/u-bea";
      if (action === "Join during composition") {
        await act(() => {
          field.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
          field.value = "unfinished";
          press("Join");
        });
        expect(openRoom).not.toHaveBeenCalled();
        expect(follow).not.toHaveBeenCalled();
        await act(() => {
          field.value = code;
          field.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: code }));
          press("Join");
        });
      } else {
        await act(() => {
          field.value = code;
          field.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertFromPaste" }));
          if (action === "Enter after paste") field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
          else press("Join");
        });
      }
      await flush();
      expect(openRoom).toHaveBeenCalledExactlyOnceWith(mini.collab, "walkthrough-final", { observeSteps: true });
      expect(follow).toHaveBeenCalledExactlyOnceWith(room, "u-bea");
    },
  );

  it("refuses something that is not an invite code", async () => {
    await join("https://docs.example/guide");
    expect(need(root.querySelector('[role="alert"]'), "root.querySelector('[role='alert']')").textContent).toContain("not a walkthrough invite code");
    expect(follow).not.toHaveBeenCalled();
  });

  it("opens nothing until invited, then opens each step in its own normal tab and finds the highlight", async () => {
    await join();
    expect(follow).toHaveBeenCalledWith(room, "u-asha");
    follower.apply({ type: "step", step: step(1, "https://docs.example/a", "Install") });
    await flush(); await rerender();
    expect(status()).toContain("presenter has to invite you");
    expect(openTab).not.toHaveBeenCalled();

    // The room re-reads access, then the current step, on every change.
    follower.apply({ type: "access", guests: [{ id: "u-me", name: "Me" }], self: "u-me" });
    follower.apply({ type: "step", step: step(1, "https://docs.example/a", "Install") });
    await flush(); await rerender();
    expect(openTab).toHaveBeenCalledWith("https://docs.example/a", { private: false });
    expect(follower.opened).toHaveBeenCalledWith(1);
    expect(findIn).toHaveBeenCalledWith("w", "Install");
    expect(status()).toContain("Following: Page 1 · docs.example");

    // BRW-26: a new page opens in its own tab; a step back to a page already opened goes to that tab again.
    follower.apply({ type: "step", step: step(2, "https://docs.example/b") });
    await flush();
    expect(openTab).toHaveBeenLastCalledWith("https://docs.example/b", { private: false });
    expect(openTab).toHaveBeenCalledTimes(2);
    expect(navigate).not.toHaveBeenCalled();
    follower.apply({ type: "step", step: step(3, "https://docs.example/a#install", "Install") });
    await flush();
    expect(activate).toHaveBeenLastCalledWith("w");
    expect(navigate).toHaveBeenCalledWith("w", "https://docs.example/a#install");
    expect(openTab).toHaveBeenCalledTimes(2);
  });

  it.each(["already loaded", "needs recovery"] as const)("follows a new highlight on the same address when the original page is %s", async state => {
    await join();
    const url = "https://docs.example/guide";
    await act(() => {
      follower.apply({ type: "access", guests: [guest], self: guest.id });
      follower.apply({ type: "step", step: step(1, url) });
    });
    await flush();
    expect(follower.opened).toHaveBeenCalledExactlyOnceWith(1);
    expect(openTab).toHaveBeenCalledTimes(1);

    pages.value = { w: { wvId: "wv-w", loadStart: 10, loadCompletion: 11,
      ...(state === "needs recovery" ? { failed: "Page did not load" } : {}) } };
    if (state === "needs recovery") navigate.mockImplementationOnce(async () => {
      pages.value = { w: { wvId: "wv-w", loadStart: 12, loadCompletion: 13 } };
    });
    await act(() => follower.apply({ type: "step", step: step(2, url, "New selection on this page") }));
    await flush();

    if (state === "already loaded") expect(navigate).not.toHaveBeenCalled();
    else expect(navigate).toHaveBeenCalledExactlyOnceWith("w", url);
    expect(openTab).toHaveBeenCalledTimes(1);
    expect(follower.opened).toHaveBeenLastCalledWith(2);
    expect(findIn).toHaveBeenCalledExactlyOnceWith("w", "New selection on this page");
  });

  it.each([
    ["Explore on my own", "Rejoin presenter", "exploring"],
    ["Rejoin presenter", "Explore on my own", "following"],
  ] as const)("keeps focus on the Walkthrough mode control after %s", async (before, after, mode) => {
    await join();
    await act(() => follower.apply({ type: "access", guests: [{ id: "u-me", name: "Me" }], self: "u-me" }));
    if (mode === "following") await act(() => follower.explore());
    const control = need(button(before), before);
    control.focus();
    expect(document.activeElement).toBe(control);
    await act(() => control.click());
    expect(follower.state().mode).toBe(mode);
    const next = need(button(after), after);
    expect(document.activeElement === next).toBe(true);
    expect(next === control).toBe(true);
    for (const [key, repeat, prevented] of [["Enter", true, true], ["Enter", false, false], [" ", true, false]] as const) {
      const keydown = new KeyboardEvent("keydown", { key, repeat, bubbles: true, cancelable: true });
      await act(() => { next.dispatchEvent(keydown); });
      expect(keydown.defaultPrevented).toBe(prevented);
    }
    expect(follower.state().mode).toBe(mode);
    expect(openTab).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it("does not take focus from Leave when the Walkthrough mode changes elsewhere", async () => {
    await join();
    await act(() => follower.apply({ type: "access", guests: [{ id: "u-me", name: "Me" }], self: "u-me" }));
    const leave = need(button("Leave"), "Leave");
    leave.focus();
    await act(() => follower.explore());
    expect(button("Rejoin presenter")).toBeDefined();
    expect(document.activeElement).toBe(leave);
    expect(openTab).not.toHaveBeenCalled();
  });

  it("does not let the old failed-step retry take the teammate out of Explore", async () => {
    await join();
    waitLoaded.mockResolvedValueOnce(false);
    const url = "https://docs.example/unavailable";
    await act(() => {
      follower.apply({ type: "access", guests: [guest], self: guest.id });
      follower.apply({ type: "step", step: step(1, url) });
    });
    await flush();
    const retry = need(button("Try again"), "original failed-step retry");
    const originalOpens = openTab.mock.calls.length;
    const originalWaits = waitLoaded.mock.calls.length;
    await act(() => {
      press("Explore on my own");
      retry.click(); // The old failure was still painted before the next rendering turn.
    });
    await flush();
    expect(follower.state().mode).toBe("exploring");
    expect(openTab.mock.calls).toHaveLength(originalOpens);
    expect(waitLoaded.mock.calls).toHaveLength(originalWaits);
    expect(follower.opened).not.toHaveBeenCalled();
    expect(button("Try again")).toBeUndefined();

    await act(() => press("Rejoin presenter"));
    await flush();
    expect(follower.opened).toHaveBeenCalledExactlyOnceWith(1);
  });

  it.each(["retry owns focus", "leave owns focus", "moves to leave"] as const)(
    "keeps keyboard focus while retrying an exact failed walkthrough step (%s)", async place => {
      await join();
      waitLoaded.mockResolvedValueOnce(false);
      await act(() => {
        follower.apply({ type: "access", guests: [guest], self: guest.id });
        follower.apply({ type: "step", step: step(1, "https://docs.example/exact-step") });
      });
      await flush();
      const retry = need(button("Try again"), "failed-step recovery");
      const mode = need(button("Explore on my own"), "persistent mode control");
      const leave = need(button("Leave"), "Leave");
      const before = waitLoaded.mock.calls.length;
      let finish!: (ok: boolean) => void;
      const held = new Promise<boolean>(resolve => { finish = resolve; });
      waitLoaded.mockReturnValueOnce(held);
      try {
        (place === "leave owns focus" ? leave : retry).focus();
        await act(() => {
          retry.click();
          if (place === "moves to leave") leave.focus();
        });
        await flush();
        expect(button("Try again")).toBeUndefined();
        expect(follower.state().step?.seq).toBe(1);
        expect(follower.state().mode).toBe("following");
        expect(waitLoaded.mock.calls).toHaveLength(before + 1);
        expect(document.activeElement).toBe(place === "retry owns focus" ? mode : leave);
        await act(async () => finish(true));
        await flush();
        expect(follower.opened).toHaveBeenCalledExactlyOnceWith(1);
        expect(document.activeElement).toBe(place === "retry owns focus" ? mode : leave);
      } finally { finish(false); }
    },
  );

  it("retires an older walkthrough failure while the presenter’s next page loads", async () => {
    await join();
    waitLoaded.mockResolvedValueOnce(false);
    await act(() => {
      follower.apply({ type: "access", guests: [guest], self: guest.id });
      follower.apply({ type: "step", step: step(1, "https://docs.example/unavailable") });
    });
    await flush();
    const oldRetry = need(button("Try again"), "older retry");
    let finish!: (value: boolean) => void;
    const pending = new Promise<boolean>(resolve => { finish = resolve; });
    waitLoaded.mockReturnValueOnce(pending);
    try {
      await act(() => follower.apply({ type: "step", step: step(2, "https://docs.example/latest") }));
      await flush();
      expect(oldRetry.isConnected).toBe(false);
      expect(button("Try again")).toBeUndefined();
      expect(follower.opened).not.toHaveBeenCalled();
      expect(status()).toBe("Waiting for step 2 to open: Page 2 · docs.example.");
    } finally { await act(async () => { finish(true); await pending; }); }
    await flush();
    expect(follower.opened).toHaveBeenCalledExactlyOnceWith(2);
    expect(status()).toBe("Following: Page 2 · docs.example.");
  });

  it("shows Exploring when a teammate pauses before the presenter shares a first page", async () => {
    await join();
    await act(() => follower.apply({ type: "access", guests: [{ id: "u-me", name: "Me" }], self: "u-me" }));
    expect(status()).toContain("Waiting for the presenter to share a page.");
    await act(() => press("Explore on my own"));
    expect(status()).toBe("Exploring on your own.");
    expect(button("Rejoin presenter")).toBeDefined();
    expect(openTab).not.toHaveBeenCalled();

    await act(() => press("Rejoin presenter"));
    expect(status()).toContain("Waiting for the presenter to share a page.");
    expect(openTab).not.toHaveBeenCalled();
    await act(() => press("Explore on my own"));

    const url = "https://walkthrough.fixture.invalid/first";
    await act(() => follower.apply({ type: "step", step: step(1, url) }));
    await flush();
    expect(status()).toContain("Exploring on your own. The presenter is on step 1.");
    expect(openTab).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(presentRoom).not.toHaveBeenCalled();
    expect(openRoom).toHaveBeenCalledTimes(1);
    expect(follow).toHaveBeenCalledTimes(1);
  });

  it("opens another walkthrough tab instead of overwriting one the follower navigated away in", async () => {
    await join();
    follower.apply({ type: "access", guests: [{ id: "u-me", name: "Me" }], self: "u-me" });
    follower.apply({ type: "step", step: step(1, "https://docs.example/a") });
    await flush();
    expect(follower.opened).toHaveBeenCalledWith(1);
    tabs.value = { tabs: tabs.value.tabs.map(t => t.id === "w" ? { ...t, url: "https://docs.example/personal-work" } : t) };
    follower.apply({ type: "step", step: step(2, "https://docs.example/a#next") });
    await flush();
    expect(navigate).not.toHaveBeenCalled();
    expect(openTab).toHaveBeenCalledTimes(2);
    expect(openTab).toHaveBeenLastCalledWith("https://docs.example/a#next", { private: false });
    expect(tabs.value.tabs.find(t => t.id === "w")?.url).toBe("https://docs.example/personal-work");
  });

  it.each(["activation", "navigation preparation"] as const)(
    "does not overwrite a reused Walkthrough tab repurposed during %s", async stage => {
      await join();
      const first = "https://docs.example/guide";
      const next = `${first}#install`;
      const myPage = "https://docs.example/my-own-work";
      await act(() => {
        follower.apply({ type: "access", guests: [guest], self: guest.id });
        follower.apply({ type: "step", step: step(1, first) });
      });
      await flush();
      expect(follower.opened).toHaveBeenCalledExactlyOnceWith(1);
      expect(openTab).toHaveBeenCalledTimes(1);

      let finish!: () => void;
      const held = new Promise<void>(resolve => { finish = resolve; });
      if (stage === "activation") activate.mockReturnValueOnce(held);
      else network.mockImplementationOnce(async () => { await held; return { entries: [], next: 7, complete: true }; });
      try {
        await act(() => follower.apply({ type: "step", step: step(2, next, "Installation") }));
        await flush();
        if (stage === "activation") expect(activate).toHaveBeenCalledExactlyOnceWith("w");
        else expect(network).toHaveBeenLastCalledWith("wv-w", { limit: 1 });

        await act(async () => {
          tabs.value = { tabs: tabs.value.tabs.map(t => t.id === "w" ? { ...t, url: myPage } : t) };
          finish();
          await held;
        });
        await flush();
        expect(tabs.value.tabs.find(t => t.id === "w")?.url).toBe(myPage);
        expect(navigate).not.toHaveBeenCalled();
        expect(openTab).toHaveBeenCalledTimes(1);
        expect(findIn).not.toHaveBeenCalled();
        expect(follower.failed).toHaveBeenCalledWith(2, "The walkthrough tab changed before Mini could open this step.");

        await act(() => press("Try again"));
        await flush();
        expect(openTab).toHaveBeenCalledTimes(2);
        expect(openTab).toHaveBeenLastCalledWith(next, { private: false });
        expect(tabs.value.tabs.find(t => t.id === "w")?.url).toBe(myPage);
        const fresh = need(tabs.value.tabs.find(t => t.url === next), "new walkthrough tab");
        expect(fresh.id).not.toBe("w");
        expect(findIn).toHaveBeenCalledExactlyOnceWith(fresh.id, "Installation");
        expect(follower.opened).toHaveBeenLastCalledWith(2);
      } finally { finish(); }
    },
  );

  it("shows a page it cannot open, never retries it on its own, and lets the teammate explore and rejoin", async () => {
    await join();
    follower.apply({ type: "access", guests: [{ id: "u-me", name: "Me" }], self: "u-me" });
    pages.value = { w: { failed: "403 Forbidden" } };
    follower.apply({ type: "step", step: step(1, "https://intranet.example/x") });
    await flush(); await rerender();
    expect(follower.failed).toHaveBeenCalledWith(1, "403 Forbidden");
    expect(status()).toBe("Step 1 didn't open.");
    expect(need(root.querySelector('[data-tone="warn"] [aria-live="assertive"]'), "root.querySelector('[data-tone=warn] [aria-live=assertive]')").textContent).toContain("can't open step 1 (intranet.example) with your own sign-in: 403 Forbidden");
    expect(openTab).toHaveBeenCalledTimes(1);

    pages.value = {};
    await act(async () => { press("Explore on my own"); });
    follower.apply({ type: "step", step: step(2, "https://docs.example/c") });
    await flush(); await rerender();
    expect(navigate).not.toHaveBeenCalled();
    expect(status()).toContain("Exploring on your own. The presenter is on step 2.");

    await act(async () => { press("Rejoin presenter"); });
    await flush(); await rerender();
    // Step 2 is another page: it opens in its own tab (BRW-26), not over the page that could not open.
    expect(openTab).toHaveBeenLastCalledWith("https://docs.example/c", { private: false });
    expect(navigate).not.toHaveBeenCalled();
    expect(follower.opened).toHaveBeenCalledWith(2);
  });

  it("counts a page that loaded with 401 or 403 as not opened, reading only the status the host logged after navigating", async () => {
    await join();
    follower.apply({ type: "access", guests: [{ id: "u-me", name: "Me" }], self: "u-me" });
    network.mockResolvedValueOnce({ entries: [{ seq: 1, url: "https://intranet.example/x#top", type: "document", status: 401, ts: 1 }], next: 2, complete: true });
    follower.apply({ type: "step", step: step(1, "https://intranet.example/x") });
    await flush(); await rerender();
    expect(follower.failed).toHaveBeenCalledWith(1, "401 Unauthorized");
    expect(follower.opened).not.toHaveBeenCalled();
    expect(findIn).not.toHaveBeenCalled();

    // The tab now exists: the log's end is taken before navigating, so the old 401 can't be mistaken for the next page.
    tabs.value = { tabs: [need(activeTab.value, "activeTab.value"), { id: "w", url: "https://docs.example/b", title: "B", private: false }] };
    network.mockResolvedValueOnce({ entries: [], next: 7, complete: true });
    network.mockResolvedValueOnce({ entries: [{ seq: 7, url: "https://docs.example/b", type: "document", status: 200, ts: 2 }], next: 8, complete: true });
    follower.apply({ type: "step", step: step(2, "https://docs.example/b") });
    await flush(); await rerender();
    expect(network).toHaveBeenLastCalledWith("wv-w", { since: 7, limit: 500 });
    expect(follower.opened).toHaveBeenCalledWith(2);
  });

  it.each(["another page", "same-address reload", "closed tab"] as const)(
    "does not acknowledge a stale walkthrough visit after %s during status inspection", async change => {
      await join();
      const expected = "https://docs.example/guide";
      pages.value = { w: { wvId: "wv-w", loadStart: 10, loadCompletion: 11 } };
      let reply!: (answer: Awaited<ReturnType<typeof network>>) => void;
      const pending = new Promise<Awaited<ReturnType<typeof network>>>(resolve => { reply = resolve; });
      network.mockReturnValueOnce(pending);
      follower.apply({ type: "access", guests: [guest], self: guest.id });
      follower.apply({ type: "step", step: step(1, expected, "Find the installation step") });
      try {
        await flush();
        expect(network).toHaveBeenCalledWith("wv-w", { since: undefined, limit: 500 });
        await act(async () => {
          if (change === "closed tab") {
            tabs.value = { tabs: tabs.value.tabs.filter(t => t.id !== "w") };
            pages.value = {};
          } else {
            if (change === "another page") {
              tabs.value = { tabs: tabs.value.tabs.map(t => t.id === "w" ? { ...t, url: "https://docs.example/my-own-page" } : t) };
            }
            pages.value = { w: { wvId: "wv-w", loadStart: 12, loadCompletion: 13 } };
          }
          reply({ entries: [{ seq: 1, url: expected, type: "document", status: 200, ts: 1 }], next: 2, complete: true });
        });
        await flush();
        expect(follower.opened).not.toHaveBeenCalled();
        expect(findIn).not.toHaveBeenCalled();
        expect(follower.failed).toHaveBeenCalledWith(1, "The tab changed before Mini could confirm the walkthrough page.");
        expect(openTab).toHaveBeenCalledTimes(1);
        expect(navigate).not.toHaveBeenCalled();
        await act(async () => { press("Try again"); });
        await flush();
        expect(follower.opened).toHaveBeenCalledExactlyOnceWith(1);
        const retried = need(tabs.value.tabs.find(t => t.id.startsWith("w") && t.url === expected), "walkthrough after retry");
        expect(findIn).toHaveBeenCalledExactlyOnceWith(retried.id, "Find the installation step");
        if (change === "another page") {
          expect(retried.id).not.toBe("w");
          expect(tabs.value.tabs.find(t => t.id === "w")?.url).toBe("https://docs.example/my-own-page");
        } else expect(retried.id).toBe("w");
      } finally { reply({ entries: [], next: 0, complete: true }); }
    },
  );

  it("counts a redirect to another site or to a sign-in page as not opened, and never retries it", async () => {
    await join();
    follower.apply({ type: "access", guests: [{ id: "u-me", name: "Me" }], self: "u-me" });
    // The host follows redirects; the tab's address is where it landed.
    const landOn = (url: string) => { tabs.value = { tabs: [...tabs.value.tabs.filter((t) => t.id !== "w"), { id: "w", url, title: "Sign in", private: false }] }; };
    openTab.mockImplementationOnce(async () => { landOn("https://accounts.idp.example/authorize?x=1"); return "w"; });
    follower.apply({ type: "step", step: step(1, "https://docs.example/a") });
    await flush(); await rerender();
    expect(follower.failed).toHaveBeenCalledWith(1, "Sent to another site instead (accounts.idp.example)");

    // The next page opens in its own tab (BRW-26), which lands on a sign-in page.
    openTab.mockImplementationOnce(async () => { tabs.value = { tabs: [...tabs.value.tabs, { id: "w2", url: "https://docs.example/login?next=%2Fb", title: "Sign in", private: false }] }; return "w2"; });
    follower.apply({ type: "step", step: step(2, "https://docs.example/b") });
    await flush(); await rerender();
    expect(follower.failed).toHaveBeenCalledWith(2, "Sent to a sign-in page instead");
    expect(follower.opened).not.toHaveBeenCalled();
    expect(openTab).toHaveBeenCalledTimes(2);
    expect(navigate).not.toHaveBeenCalled();
  });

  it("starts a new walkthrough while a step from the previous walkthrough is still loading", async () => {
    await join();
    let finish = (_loaded: boolean) => {};
    waitLoaded.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const old = follower;
    const access: FollowAction = { type: "access", guests: [{ id: "u-me", name: "Me" }], self: "u-me" };
    try {
      old.apply(access);
      old.apply({ type: "step", step: step(1, "https://docs.example/old", "Old highlight") });
      await flush();
      expect(waitLoaded).toHaveBeenCalledTimes(1);
      await act(async () => { press("Leave"); });

      follower = fakeFollower();
      await join("walkthrough:walkthrough-next/u-asha");
      openTab.mockImplementationOnce(async (url) => {
        tabs.value = { tabs: [...tabs.value.tabs, { id: "next", url, title: "", private: false }] };
        return "next";
      });
      follower.apply(access);
      follower.apply({ type: "step", step: step(1, "https://docs.example/new", "New highlight") });
      await flush();
      expect(follower.opened).toHaveBeenCalledWith(1);
      expect(findIn).toHaveBeenCalledWith("next", "New highlight");
    } finally { finish(true); await flush(); }
    expect(old.opened).not.toHaveBeenCalled();
    expect(findIn).not.toHaveBeenCalledWith("w", "Old highlight");
  });

  it("does not apply the presenter's highlight after the teammate pauses during a page load", async () => {
    await join();
    let finish = (_loaded: boolean) => {};
    waitLoaded.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    try {
      follower.apply({ type: "access", guests: [{ id: "u-me", name: "Me" }], self: "u-me" });
      follower.apply({ type: "step", step: step(1, "https://docs.example/a", "Do not highlight while paused") });
      await flush();
      expect(waitLoaded).toHaveBeenCalledTimes(1);
      await act(async () => { press("Explore on my own"); });
    } finally { finish(true); await flush(); }
    expect(follower.opened).not.toHaveBeenCalled();
    expect(findIn).not.toHaveBeenCalled();
    expect(status()).toContain("Exploring on your own");
  });

  it("defers a late step and highlight while the presenter is known away, then follows only the latest step", async () => {
    await join();
    let finish = (_loaded: boolean) => {};
    waitLoaded.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    try {
      follower.apply({ type: "access", guests: [{ id: "u-me", name: "Me" }], self: "u-me" });
      follower.apply({ type: "presenter", here: true });
      follower.apply({ type: "step", step: step(1, "https://docs.example/a", "Old highlight") });
      await flush();
      expect(waitLoaded).toHaveBeenCalledTimes(1);
      follower.apply({ type: "presenter", here: false });
      follower.apply({ type: "step", step: step(2, "https://docs.example/b", "Newest highlight") });
    } finally { finish(true); await flush(); }
    expect(navigate).not.toHaveBeenCalled();
    expect(follower.opened).not.toHaveBeenCalled();
    expect(findIn).not.toHaveBeenCalled();
    expect(status()).toBe("The presenter is away right now. Step 2 has not opened.");
    follower.apply({ type: "presenter", here: true });
    await flush();
    // Only the latest step is followed, in a tab of its own (BRW-26).
    expect(navigate).not.toHaveBeenCalled();
    expect(openTab).toHaveBeenCalledTimes(2);
    expect(openTab).toHaveBeenLastCalledWith("https://docs.example/b", { private: false });
    expect(follower.opened).toHaveBeenCalledExactlyOnceWith(2);
    const own = await openTab.mock.results.at(-1)?.value;
    expect(own).not.toBe("w");
    expect(findIn).toHaveBeenCalledExactlyOnceWith(own, "Newest highlight");
  });

  it("stops at once when the presenter takes the teammate off", async () => {
    await join();
    follower.apply({ type: "access", guests: [{ id: "u-me", name: "Me" }], self: "u-me" });
    follower.apply({ type: "access", guests: [], self: "u-me" });
    follower.apply({ type: "step", step: step(1, "https://docs.example/a") });
    await flush(); await rerender();
    expect(status()).toContain("took you off");
    expect(openTab).not.toHaveBeenCalled();
    await act(async () => { press("Close"); });
    expect(follower.close).toHaveBeenCalled();
  });
});

function need<T>(v: T | null | undefined, what: string): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

it.each(["Start", "Join"] as const)("does not let rapid %s and another action open two walkthrough rooms", async (firstAction) => {
  let refuse!: (error: Error) => void;
  const held = new Promise<typeof room>((_resolve, reject) => { refuse = reject; });
  await open();
  await type("Start a walkthrough", "One walkthrough only");
  await type("Join with an invite code", "walkthrough:walkthrough-abc/u-asha");
  openRoom.mockReturnValue(held);
  const connecting = () => [...root.querySelectorAll('[role="status"]')]
    .find(el => el.textContent === "Connecting to the walkthrough…");
  expect(connecting()).toBeUndefined();
  try {
    await act(() => {
      press(firstAction);
      press(firstAction === "Start" ? "Join" : "Start");
    });
    expect(openRoom).toHaveBeenCalledTimes(1);
    expect(connecting()).toBeDefined();
    expect(presentRoom).not.toHaveBeenCalled();
    expect(follow).not.toHaveBeenCalled();
  } finally {
    openRoom.mockImplementation(async () => room);
    await act(async () => { refuse(new Error("Fixture refused the connection.")); await held.catch(() => {}); });
  }
  await vi.waitFor(() => expect(button(firstAction)?.disabled).toBe(false));
  expect(root.querySelector<HTMLInputElement>('input[placeholder="Walkthrough title"]')?.value).toBe("One walkthrough only");
  expect(root.querySelector<HTMLInputElement>('input[placeholder="walkthrough:…"]')?.value).toBe("walkthrough:walkthrough-abc/u-asha");
  expect(root.textContent).toContain("Fixture refused the connection.");
  expect(connecting()).toBeUndefined();
  expect(walkthroughOn()).toBe(false);
  await act(async () => { press(firstAction); });
  await vi.waitFor(() => expect(walkthroughOn()).toBe(true));
  expect(openRoom).toHaveBeenCalledTimes(2);
  expect(firstAction === "Start" ? presentRoom : follow).toHaveBeenCalledTimes(1);
  expect(firstAction === "Start" ? follow : presentRoom).not.toHaveBeenCalled();
  await rerender();
  expect(connecting()).toBeUndefined();
});
