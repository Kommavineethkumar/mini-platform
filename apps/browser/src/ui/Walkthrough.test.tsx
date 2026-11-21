import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { followReducer, initialFollow, type FollowAction, type FollowState, type WalkthroughPerson, type WalkthroughStep } from "../core/walkthrough";
import type { Follower, FollowerView, Presenter } from "../walkthroughRoom";

interface FakeTab { id: string; url: string; title: string; private: boolean }
const activeTab = signal<FakeTab | null>(null);
const tabs = signal<{ tabs: FakeTab[] }>({ tabs: [] });
const pages = signal<Record<string, { failed?: string }>>({});
const evalIn = vi.fn(async (): Promise<string> => "");
const navigate = vi.fn(async (tabId: string, url: string): Promise<void> => {
  tabs.value = { tabs: tabs.value.tabs.map((t) => (t.id === tabId ? { ...t, url } : t)) };
});
const waitLoaded = vi.fn(async (): Promise<boolean> => true);
const findIn = vi.fn(async () => ({ found: true, count: 1 }));
const webviewIdOf = vi.fn((tabId: string): string | undefined => `wv-${tabId}`);
type LogRow = { seq: number; url: string; type?: string; status?: number; ts: number };
const network = vi.fn(async (_id: string, _a: { since?: number; limit?: number }) => ({ entries: [] as LogRow[], next: 0, complete: true }));
const openTab = vi.fn(async (url: string, opts: { private?: boolean }): Promise<string> => {
  tabs.value = { tabs: [...tabs.value.tabs, { id: "w", url, title: "", private: !!opts.private }] };
  return "w";
});
const activate = vi.fn(async (): Promise<void> => undefined);
const copyText = vi.fn(async (): Promise<boolean> => true);
const toast = vi.fn();
const room = { scope: { kind: "project" }, close: vi.fn() };

let presenter: Presenter & { shared: unknown[]; people: WalkthroughPerson[]; waitingList: WalkthroughPerson[]; views: FollowerView[] };
let follower: Follower & { apply(a: FollowAction): void };
const follow = vi.fn((): Follower => follower);

vi.mock("../mini", () => ({ mini: { collab: {}, ui: { toast } } }));
vi.mock("../pages", () => ({ pages, evalIn, navigate, waitLoaded, findIn, webviewIdOf }));
vi.mock("../webview", () => ({ wv: { network } }));
vi.mock("../state", () => ({ activeTab, tabs }));
vi.mock("../tabActions", () => ({ activate, copyText, openTab }));
vi.mock("../walkthroughRoom", async (actual) => ({
  ...(await actual<typeof import("../walkthroughRoom")>()),
  newWalkthroughRoomName: () => "walkthrough-abc",
  openWalkthroughRoom: vi.fn(async () => room),
  present: vi.fn(async () => presenter),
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
    end: vi.fn(async () => undefined),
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
async function type(label: string, value: string) {
  const id = [...root.querySelectorAll("label")].find((l) => l.textContent === label)!.getAttribute("for")!;
  const input = root.querySelector<HTMLInputElement>(`#${CSS.escape(id)}`)!;
  await act(async () => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
}
async function open() {
  const close = vi.fn();
  await act(async () => render(h("div", null, h(WalkthroughBar, null), walkthroughOn() ? null : h(WalkthroughDialog, { onClose: close })), root));
}
async function rerender() { await act(async () => render(h("div", null, h(WalkthroughBar, null)), root)); }

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  presenter = fakePresenter(); follower = fakeFollower();
  activeTab.value = { id: "t1", url: "https://docs.example/guide", title: "Guide", private: false };
  tabs.value = { tabs: [activeTab.value] }; pages.value = {};
  vi.clearAllMocks();
});
afterEach(async () => {
  const leave = button("Leave") ?? button("Close") ?? button("End");
  if (leave) await act(async () => { leave.click(); });
  await flush();
  render(null, root); root.remove();
});

describe("presenter", () => {
  async function start() {
    await open();
    await type("Start a walkthrough", "Onboarding");
    await act(async () => { button("Start")!.click(); });
    await flush(); if (walkthroughOn()) await rerender();
  }

  it("shares the current page and selected text only when asked, and copies a code with no address in it", async () => {
    await start();
    expect(root.textContent).toContain("Presenting Onboarding");
    expect(presenter.share).not.toHaveBeenCalled();
    evalIn.mockResolvedValueOnce("Step two");
    await act(async () => { button("Share this page")!.click(); });
    await flush();
    expect(presenter.share).toHaveBeenCalledWith({ url: "https://docs.example/guide", title: "Guide", private: false }, "Step two");
    expect(root.querySelector('[role="status"]')!.textContent).toContain("Shared docs.example and the selected text.");
    await act(async () => { button("Copy invite code")!.click(); });
    expect(copyText).toHaveBeenCalledWith("walkthrough:walkthrough-abc/u-asha");
  });

  it("never reads a private tab and says why it was not shared", async () => {
    await start();
    activeTab.value = { id: "p1", url: "https://bank.example/", title: "Bank", private: true };
    await rerender();
    await act(async () => { button("Share this page")!.click(); });
    await flush();
    expect(evalIn).not.toHaveBeenCalled();
    expect(root.querySelector('[role="status"]')!.textContent).toContain("Private tabs are never shared");
  });

  it("invites people from the waiting list and removes followers, showing a page they could not open", async () => {
    presenter.waitingList = [guest];
    presenter.views = [{ id: "u-cara", name: "Cara", signal: { mode: "following", blocked: 2 } }];
    await start();
    expect(root.textContent).toContain("Ben wants to join");
    expect(root.textContent).toContain("Cara can't open step 2");
    await act(async () => { button("Invite Ben")!.click(); });
    expect(presenter.invite).toHaveBeenCalledWith([guest]);
    await act(async () => { button("Remove Cara")!.click(); });
    expect(presenter.revoke).toHaveBeenCalledWith("u-cara");
    await act(async () => { button("End")!.click(); });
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
    await act(async () => { button("Join")!.click(); });
    await flush(); if (walkthroughOn()) await rerender();
  }
  const status = () => root.querySelector('.prompt-t[role="status"]')!.textContent;

  it("refuses something that is not an invite code", async () => {
    await join("https://docs.example/guide");
    expect(root.querySelector('[role="alert"]')!.textContent).toContain("not a walkthrough invite code");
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

    follower.apply({ type: "step", step: step(2, "https://docs.example/b") });
    await flush();
    expect(navigate).toHaveBeenCalledWith("w", "https://docs.example/b");
    expect(openTab).toHaveBeenCalledTimes(1);
  });

  it("shows a page it cannot open, never retries it on its own, and lets the teammate explore and rejoin", async () => {
    await join();
    follower.apply({ type: "access", guests: [{ id: "u-me", name: "Me" }], self: "u-me" });
    pages.value = { w: { failed: "403 Forbidden" } };
    follower.apply({ type: "step", step: step(1, "https://intranet.example/x") });
    await flush(); await rerender();
    expect(follower.failed).toHaveBeenCalledWith(1, "403 Forbidden");
    expect(root.querySelector('.br-note[role="alert"]')!.textContent).toContain("can't open step 1 (intranet.example) with your own sign-in: 403 Forbidden");
    expect(openTab).toHaveBeenCalledTimes(1);

    pages.value = {};
    await act(async () => { button("Explore on my own")!.click(); });
    follower.apply({ type: "step", step: step(2, "https://docs.example/c") });
    await flush(); await rerender();
    expect(navigate).not.toHaveBeenCalled();
    expect(status()).toContain("Exploring on your own. The presenter is on step 2.");

    await act(async () => { button("Rejoin presenter")!.click(); });
    await flush(); await rerender();
    expect(navigate).toHaveBeenCalledWith("w", "https://docs.example/c");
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
    tabs.value = { tabs: [activeTab.value!, { id: "w", url: "https://docs.example/b", title: "B", private: false }] };
    network.mockResolvedValueOnce({ entries: [], next: 7, complete: true });
    network.mockResolvedValueOnce({ entries: [{ seq: 7, url: "https://docs.example/b", type: "document", status: 200, ts: 2 }], next: 8, complete: true });
    follower.apply({ type: "step", step: step(2, "https://docs.example/b") });
    await flush(); await rerender();
    expect(network).toHaveBeenLastCalledWith("wv-w", { since: 7, limit: 500 });
    expect(follower.opened).toHaveBeenCalledWith(2);
  });

  it("counts a redirect to another site or to a sign-in page as not opened, and never retries it", async () => {
    await join();
    follower.apply({ type: "access", guests: [{ id: "u-me", name: "Me" }], self: "u-me" });
    // The host follows redirects; the tab's address is where it landed.
    const landOn = (url: string) => { tabs.value = { tabs: [...tabs.value.tabs.filter((t) => t.id !== "w"), { id: "w", url, title: "Sign in", private: false }] }; };
    openTab.mockImplementationOnce(async () => { landOn("https://accounts.idp.example/authorize?x=1"); return "w"; });
    follower.apply({ type: "step", step: step(1, "https://docs.example/a") });
    await flush(); await rerender();
    expect(follower.failed).toHaveBeenCalledWith(1, "Sent to another site instead (accounts.idp.example)");

    navigate.mockImplementationOnce(async () => landOn("https://docs.example/login?next=%2Fb"));
    follower.apply({ type: "step", step: step(2, "https://docs.example/b") });
    await flush(); await rerender();
    expect(follower.failed).toHaveBeenCalledWith(2, "Sent to a sign-in page instead");
    expect(follower.opened).not.toHaveBeenCalled();
    expect(openTab).toHaveBeenCalledTimes(1);
  });

  it("stops at once when the presenter takes the teammate off", async () => {
    await join();
    follower.apply({ type: "access", guests: [{ id: "u-me", name: "Me" }], self: "u-me" });
    follower.apply({ type: "access", guests: [], self: "u-me" });
    follower.apply({ type: "step", step: step(1, "https://docs.example/a") });
    await flush(); await rerender();
    expect(status()).toContain("took you off");
    expect(openTab).not.toHaveBeenCalled();
    await act(async () => { button("Close")!.click(); });
    expect(follower.close).toHaveBeenCalled();
  });
});
