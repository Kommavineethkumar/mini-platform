// @vitest-environment happy-dom
// What it can touch, round seventy-one: the app is told in every window (portal.html#touch, "The app is told at once"). Round
// sixty-nine told only the app's views in the window where the person pressed. Now that window also posts the change (app id
// and capability ids only) to the other shell windows; a window with a ready view of the app tells it and answers, and the
// toast says the app was told when a view in any window heard it. A window never passes the word on, tells nothing with the
// switch off, and nothing here grants or puts anything back. The real shell bridge and a real SDK frame stand in for the
// other window's view; a stand-in BroadcastChannel stands in for the other window.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { createMini } from "@mini/sdk";
import type { AccessChange } from "@mini/types/accessChange";
import type { Grant } from "@mini/types";

/** A stand-in BroadcastChannel: what this window posted, and a way to deliver another window's message to its listeners. */
const posted: Record<string, unknown>[] = [];
const open = new Set<FakeChannel>();
class FakeChannel {
  private readonly fns = new Set<(e: MessageEvent) => void>();
  constructor(readonly name: string) { open.add(this); }
  postMessage(data: Record<string, unknown>) { posted.push(data); }
  addEventListener(_t: string, fn: (e: MessageEvent) => void) { this.fns.add(fn); }
  removeEventListener(_t: string, fn: (e: MessageEvent) => void) { this.fns.delete(fn); }
  close() { open.delete(this); }
  deliver(data: unknown) { for (const fn of this.fns) fn({ data } as MessageEvent); }
}
vi.stubGlobal("BroadcastChannel", FakeChannel);

const { CapabilityMap, useMapRevoke } = await import("../pages/common/CapabilityMap");
const { heldLines } = await import("../pages/common/touchMap");
const { labTouch, resetLabsForTest } = await import("../state/labs");
const { markReady, post, registerFrame } = await import("./bridge");
const { tellAccess } = await import("./touchTold");
const { ACK_MS, TOLD_CHANNEL, onToldWord, readAccessWord, readReplyWord, startToldRelay } = await import("./touchToldWindows");

const HOST = "http://127.0.0.1:7410";
const APP = "dev.test.term";
const regs: { unregister(): void }[] = [];
let root: HTMLElement;

function must<T>(v: T | null | undefined): T { if (v == null) throw new Error("missing"); return v; }
const channel = (): FakeChannel => must([...open].find((c) => c.name === TOLD_CHANNEL));
const asks = () => posted.filter((w) => w.kind === "access");
const replies = () => posted.filter((w) => w.kind === "views" || w.kind === "told");

/** A view of the app in this window running the real SDK, registered with the real bridge. What its `access` listeners heard. */
async function sdkView(appId = APP) {
  const appListeners = new Set<(d: unknown, fromParent: boolean) => void>();
  const win = { postMessage: (m: unknown) => { queueMicrotask(() => { for (const cb of appListeners) cb(m, true); }); } } as unknown as Window;
  const init = { hostUrl: HOST, token: "tok_0123456789abcdef", app: { id: appId, version: "1.0.0" }, view: { id: "main", instance: "i1", slot: "pane" }, context: { workspace: "local:ws" }, settings: {}, theme: "light" };
  const r = registerFrame({
    itemId: `${appId}-sdk`, appId, win, hostOrigin: HOST,
    handler: (msg) => { if (msg.type === "hello") { post(r.ctx, { type: "init", ...init }); markReady(r.ctx); } },
  });
  regs.push(r);
  const mini = createMini({
    bridge: {
      parent: { postMessage: (m) => { window.dispatchEvent(new MessageEvent("message", { data: m, source: win as unknown as MessageEventSource, origin: "null" })); } },
      isTop: false,
      listen: (cb) => { appListeners.add(cb); return () => { appListeners.delete(cb); }; },
    },
    fetch: async () => new Response("{}"),
    root: { classList: { toggle: () => {} }, style: { setProperty: () => {}, removeProperty: () => {} }, setAttribute: () => {}, removeAttribute: () => {} } as never,
  });
  await mini.ready();
  const heard: AccessChange[] = [];
  mini.on("access", (c) => { heard.push(c); });
  return { heard };
}

/** Another window answering this window's latest ask: it has a view (`views`), then whether the view heard it (`told`). */
function answer(from: string, told: boolean | "views-only") {
  const ask = must(asks().at(-1));
  channel().deliver({ kind: "views", id: from, to: ask.id, ask: ask.ask });
  if (told !== "views-only") channel().deliver({ kind: "told", id: from, to: ask.id, ask: ask.ask, told });
}

beforeAll(() => { startToldRelay(); });
beforeEach(() => { resetLabsForTest(); labTouch.value = true; root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); for (const r of regs.splice(0)) r.unregister(); posted.length = 0; vi.restoreAllMocks(); resetLabsForTest(); });

describe("the pressing window asks the other windows", () => {
  it("posts the app id and capability ids only, and is told when a view in another window heard it", async () => {
    const tell = must(tellAccess(APP, ["host.pty", "host.pty", "bad id"], ["net.fetch"]));
    const word = must(asks()[0]);
    expect(Object.keys(word).sort()).toEqual(["appId", "ask", "back", "id", "kind", "lost", "ms"]);
    expect(word).toMatchObject({ kind: "access", appId: APP, lost: ["host.pty"], back: ["net.fetch"] });
    answer("winB", true);
    await expect(tell).resolves.toBe(true);
  });

  it("with no other window holding a view, it says not told once the short wait is over", async () => {
    const started = Date.now();
    await expect(must(tellAccess(APP, ["host.pty"]))).resolves.toBe(false);
    expect(Date.now() - started).toBeGreaterThanOrEqual(ACK_MS - 20);
  });

  it("waits for a window that said it has a view, and counts its view as not told when it did not hear", async () => {
    const tell = must(tellAccess(APP, ["host.pty"]));
    answer("winB", false);
    await expect(tell).resolves.toBe(false);
  });

  it("a window that never answers ends at the cap, as not told", async () => {
    const tell = must(tellAccess(APP, ["host.pty"], [], 30));
    answer("winB", "views-only");
    await expect(tell).resolves.toBe(false);
  });

  it("ignores answers to another window or to another ask", async () => {
    const tell = must(tellAccess(APP, ["host.pty"]));
    const ask = must(asks()[0]);
    channel().deliver({ kind: "told", id: "winB", to: "someone-else", ask: ask.ask, told: true });
    channel().deliver({ kind: "told", id: "winB", to: ask.id, ask: "other-1", told: true });
    await expect(tell).resolves.toBe(false);
  });

  it("a view here that heard it is enough, and other windows are still asked", async () => {
    const view = await sdkView();
    await expect(must(tellAccess(APP, [], ["host.pty"]))).resolves.toBe(true);
    expect(view.heard).toEqual([{ lost: [], back: ["host.pty"] }]);
    expect(asks()).toHaveLength(1);
  });

  it("asks nothing with the switch off, or with nothing to say", () => {
    labTouch.value = false;
    expect(tellAccess(APP, ["host.pty"])).toBeUndefined();
    labTouch.value = true;
    expect(tellAccess(APP, ["host.pty"], ["host.pty"])).toBeUndefined();
    expect(posted).toEqual([]);
  });
});

describe("another window's word", () => {
  const word = (over: Record<string, unknown> = {}) => ({ kind: "access", id: "winA", ask: "winA-1", appId: APP, lost: ["host.pty"], back: [], ms: 800, ...over });

  it("reaches this window's views of the app, which answer, and is never passed on", async () => {
    const view = await sdkView();
    const other = await sdkView("dev.mini.notes");
    expect(await onToldWord(word())).toBe(true);
    expect(view.heard).toEqual([{ lost: ["host.pty"], back: [] }]);
    expect(other.heard).toEqual([]);
    expect(replies()).toEqual([
      { kind: "views", id: expect.any(String), to: "winA", ask: "winA-1" },
      { kind: "told", id: expect.any(String), to: "winA", ask: "winA-1", told: true },
    ]);
    expect(asks()).toEqual([]);
  });

  it("over the channel too", async () => {
    const view = await sdkView();
    channel().deliver(word({ lost: [], back: ["net.fetch"] }));
    await vi.waitFor(() => { expect(replies()).toHaveLength(2); });
    expect(view.heard).toEqual([{ lost: [], back: ["net.fetch"] }]);
  });

  it("tells nothing and answers nothing with the switch off here, or with no view of the app here", async () => {
    const view = await sdkView();
    labTouch.value = false;
    expect(await onToldWord(word())).toBe(false);
    labTouch.value = true;
    expect(await onToldWord(word({ appId: "dev.mini.closed" }))).toBe(false);
    expect(view.heard).toEqual([]);
    expect(posted).toEqual([]);
  });

  it("is read only when well formed, and never as this window's own", () => {
    expect(readAccessWord(word(), "me")).toMatchObject({ from: "winA", appId: APP, change: { lost: ["host.pty"], back: [] }, ms: 800 });
    expect(readAccessWord(word(), "winA")).toBeNull();
    expect(readAccessWord(word({ appId: "../etc" }), "me")).toBeNull();
    expect(readAccessWord(word({ lost: ["bad id"] }), "me")).toBeNull();
    expect(readAccessWord(word({ lost: Array.from({ length: 65 }, (_, i) => `cap${i}`) }), "me")).toBeNull();
    expect(readAccessWord(word({ ms: 60_000 }), "me")?.ms).toBe(800);
    expect(readAccessWord({ kind: "cleared", id: "winA", until: 1 }, "me")).toBeNull();
    expect(readReplyWord({ kind: "told", id: "winB", to: "me", ask: "me-1", told: true }, "me")).toEqual({ from: "winB", ask: "me-1", kind: "told", told: true });
    expect(readReplyWord({ kind: "told", id: "winB", to: "you", ask: "me-1", told: true }, "me")).toBeNull();
    expect(readReplyWord({ kind: "views", id: "me", to: "me", ask: "me-1" }, "me")).toBeNull();
  });
});

/** A host that keeps grants and the ledger's tombstones, and throws on anything that grants. */
function fakeHost(initial: Grant[]) {
  let grants = [...initial];
  return {
    get grants() { return grants; },
    revokeGrant: vi.fn(async (id: string) => { grants = grants.filter((g) => g.id !== id); }),
    revokeTrust: vi.fn(async (line: string) => { grants = grants.filter((x) => `grant:${x.id}` !== line); }),
    restoreTrust: vi.fn(async () => { throw new Error("never"); }),
    createTrustLine: vi.fn(async () => { throw new Error("never"); }),
  };
}

describe("a press on the installed map", () => {
  it("says the app was told at once when only a view in another window heard it", async () => {
    const host = fakeHost([{ id: "g1", appId: APP, capability: "host.pty", constraints: {}, scope: { kind: "user" }, decision: "allow", grantedBy: "request", createdAt: 1, expiresAt: 9e15 } as Grant]);
    const notify = vi.fn();
    function Harness() {
      const m = useMapRevoke({ api: host, grants: host.grants, appId: APP, appName: "Terminal Buddy", notify, reload: () => {} });
      return h(CapabilityMap, { lines: heldLines([], host.grants), onRevoke: (id: string) => { void m.revoke(id); }, busy: m.busy, recent: m.recent });
    }
    act(() => render(h(Harness, {}), root));
    await act(async () => { must(root.querySelector<HTMLElement>('.cmap-tile[data-cap="host.pty"]')).click(); });
    await vi.waitFor(() => { expect(asks()).toHaveLength(1); });
    answer("winB", true);
    await vi.waitFor(() => { expect(notify).toHaveBeenCalled(); });
    expect(notify).toHaveBeenCalledWith("Terminal Buddy can no longer reach Terminal. Terminal Buddy was told at once", expect.objectContaining({ action: "Undo" }));
    expect(host.createTrustLine).not.toHaveBeenCalled();
    expect(host.restoreTrust).not.toHaveBeenCalled();
  });
});
