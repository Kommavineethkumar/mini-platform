// @vitest-environment happy-dom
// What it can touch, round sixty-nine: the app is told it lost access (portal.html#touch, "The app is told at once"; LIB-04).
// After the person's own press revokes an area on the map, or puts one back, the shell tells that app's open views
// `command access.changed {lost, back}` (capability ids only); a real SDK frame answers `{told: true}` by itself and fires
// `mini.on("access")`, and the toast then says the app was told. Lab off, no view open, an older SDK: nothing is said and the
// toast is as before. The message never grants or revokes anything. The real shell bridge and a real SDK frame.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { createMini } from "@mini/sdk";
import type { AccessChange } from "@mini/types/accessChange";
import type { Grant } from "@mini/types";
import { CapabilityMap, useMapRevoke, type MapNotify } from "../pages/common/CapabilityMap";
import { TOUCH_UNDO_MS, heldLines } from "../pages/common/touchMap";
import { useDontAllow } from "../pages/library/DontAllowAll";
import { labTouch, resetLabsForTest } from "../state/labs";
import { markReady, post, registerFrame } from "./bridge";
import { capsGone, tellAccess, withTold } from "./touchTold";

const HOST = "http://127.0.0.1:7410";
const APP = "dev.test.term";
const regs: { unregister(): void }[] = [];
let root: HTMLElement;

function must<T>(v: T | null | undefined): T { if (v == null) throw new Error("missing"); return v; }
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

const grant = (id: string, capability: string, grantedBy: string, decision: Grant["decision"] = "allow"): Grant =>
  ({ id, appId: APP, capability, constraints: {}, scope: { kind: "user" }, decision, grantedBy, createdAt: 1, expiresAt: 9e15 }) as Grant;

/** A view of the app running the real SDK, registered with the real bridge. What its `access` listeners heard. */
async function sdkView(appId = APP, itemId = `${appId}-sdk`) {
  const appListeners = new Set<(d: unknown, fromParent: boolean) => void>();
  const win = { postMessage: (m: unknown) => { queueMicrotask(() => appListeners.forEach((cb) => { cb(m, true); })); } } as unknown as Window;
  const init = { hostUrl: HOST, token: "tok_0123456789abcdef", app: { id: appId, version: "1.0.0" }, view: { id: "main", instance: "i1", slot: "pane" }, context: { workspace: "local:ws" }, settings: {}, theme: "light" };
  const r = registerFrame({
    itemId, appId, win, hostOrigin: HOST,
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
  return { heard, ctx: r.ctx };
}

/** A ready view that records what it is sent and never answers (an app that hangs, or an older bridge). */
function silentView(appId = APP) {
  const got: Record<string, unknown>[] = [];
  const win = { postMessage: (m: Record<string, unknown>) => { got.push(m); } } as unknown as Window;
  const r = registerFrame({ itemId: `${appId}-silent`, appId, win, hostOrigin: HOST, handler: () => {} });
  regs.push(r);
  markReady(r.ctx);
  return { got };
}

beforeEach(() => { resetLabsForTest(); labTouch.value = true; root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); regs.splice(0).forEach((r) => { r.unregister(); }); vi.restoreAllMocks(); resetLabsForTest(); });

describe("what the app really lost", () => {
  it("names an area only when no other grant of the app still reaches it", () => {
    const held = [grant("g1", "host.pty", "request"), grant("g2", "net.fetch", "request"), grant("g3", "net.fetch", "user"), grant("g4", "vault", "user", "deny")];
    expect(capsGone(held, [held[0], held[1]].map(must))).toEqual(["host.pty"]);
    expect(capsGone(held, [must(held[3])])).toEqual([]);
    expect(capsGone([], [grant("g5", "vault", "request")])).toEqual(["vault"]);
  });

  it("adds the told sentence only when a view heard it, keeping the line's own ending", () => {
    expect(withTold("Notes can no longer reach Network", "Notes", true)).toBe("Notes can no longer reach Network. Notes was told at once");
    expect(withTold("Notes can no longer reach Network. It asks again next time.", "Notes", true)).toBe("Notes can no longer reach Network. It asks again next time. Notes was told at once.");
    expect(withTold("Notes can no longer reach Network", "Notes", false)).toBe("Notes can no longer reach Network");
  });
});

describe("telling the app's open views", () => {
  it("a real SDK view hears the change and answers by itself", async () => {
    const view = await sdkView();
    const other = await sdkView("dev.mini.notes");
    await expect(must(tellAccess(APP, ["host.pty", "host.pty", "bad id"], ["net.fetch"]))).resolves.toBe(true);
    expect(view.heard).toEqual([{ lost: ["host.pty"], back: ["net.fetch"] }]);
    expect(other.heard).toEqual([]);
  });

  it("says nothing with the lab off, no app id, nothing to say or no view open", async () => {
    const view = await sdkView();
    labTouch.value = false;
    expect(tellAccess(APP, ["host.pty"])).toBeUndefined();
    labTouch.value = true;
    expect(tellAccess(undefined, ["host.pty"])).toBeUndefined();
    expect(tellAccess(APP, [], [])).toBeUndefined();
    expect(tellAccess(APP, ["host.pty"], ["host.pty"])).toBeUndefined();
    expect(tellAccess("dev.mini.closed", ["host.pty"])).toBeUndefined();
    expect(view.heard).toEqual([]);
  });

  it("a view that does not answer in time counts as not told", async () => {
    const view = silentView();
    await expect(must(tellAccess(APP, ["host.pty"], [], 20))).resolves.toBe(false);
    expect(view.got.filter((m) => m.type === "command").map((m) => [m.name, m.args])).toEqual([["access.changed", { lost: ["host.pty"], back: [] }]]);
  });
});

/** A host that keeps grants and the ledger's tombstones (as library.touchUndo.ui.test.ts), and throws on anything that grants. */
function fakeHost(initial: Grant[]) {
  let grants = [...initial];
  const stones = new Map<string, Grant>();
  return {
    get grants() { return grants; },
    revokeGrant: vi.fn(async (id: string) => { grants = grants.filter((g) => g.id !== id); }),
    revokeTrust: vi.fn(async (line: string) => {
      const g = grants.find((x) => `grant:${x.id}` === line && x.grantedBy === "request");
      if (!g) throw Object.assign(new Error("No such line."), { status: 404 });
      stones.set(line, g); grants = grants.filter((x) => x !== g);
    }),
    restoreTrust: vi.fn(async (line: string) => {
      const g = stones.get(line);
      if (!g) throw Object.assign(new Error("There is nothing to restore."), { status: 404 });
      stones.delete(line); grants = [...grants, g];
    }),
    createTrustLine: vi.fn(async () => { throw new Error("never"); }),
  };
}

function Harness({ host, notify, onReload }: { host: ReturnType<typeof fakeHost>; notify: MapNotify; onReload: () => void }) {
  const m = useMapRevoke({ api: host, grants: host.grants, appId: APP, appName: "Terminal Buddy", notify, reload: onReload });
  return h(CapabilityMap, { lines: heldLines([], host.grants), onRevoke: (id: string) => { void m.revoke(id); }, busy: m.busy, recent: m.recent });
}

function mount(initial: Grant[]) {
  const host = fakeHost(initial);
  const notify = vi.fn<MapNotify>();
  let rerender = () => {};
  const draw = () => act(() => render(h(Harness, { host, notify, onReload: () => rerender() }), root));
  rerender = () => { void Promise.resolve().then(draw); };
  draw();
  return { host, notify, draw };
}
const tile = (id: string) => must(root.querySelector<HTMLElement>(`.cmap-tile[data-cap="${id}"]`));

describe("a press on the installed map", () => {
  it("tells the open app it lost the area, and that it can reach it again after Undo", async () => {
    const view = await sdkView();
    const { host, notify, draw } = mount([grant("g1", "host.pty", "request"), grant("g2", "net.fetch", "request")]);
    await act(async () => { tile("host.pty").click(); });
    await vi.waitFor(() => { expect(notify).toHaveBeenCalled(); });
    draw();
    expect(view.heard).toEqual([{ lost: ["host.pty"], back: [] }]);
    expect(notify).toHaveBeenCalledWith("Terminal Buddy can no longer reach Terminal. Terminal Buddy was told at once", expect.objectContaining({ action: "Undo", ttl: TOUCH_UNDO_MS }));
    const onAction = must(must(must(notify.mock.calls[0])[1]).onAction);
    await act(async () => { onAction(); });
    await vi.waitFor(() => { expect(notify).toHaveBeenCalledTimes(2); });
    draw();
    expect(view.heard).toEqual([{ lost: ["host.pty"], back: [] }, { lost: [], back: ["host.pty"] }]);
    expect(notify).toHaveBeenLastCalledWith("Terminal Buddy can reach Terminal again. Terminal Buddy was told at once");
    // Only the struck line came back; nothing was granted by telling.
    expect(host.restoreTrust.mock.calls).toEqual([["grant:g1"]]);
    expect(host.createTrustLine).not.toHaveBeenCalled();
    expect(host.grants.map((g) => g.id).sort()).toEqual(["g1", "g2"]);
  });

  it("with no view open, or the lab off, the toast is as before and nothing is sent", async () => {
    const { notify } = mount([grant("g1", "host.pty", "request")]);
    await act(async () => { tile("host.pty").click(); });
    await flush();
    expect(notify).toHaveBeenCalledWith("Terminal Buddy can no longer reach Terminal", expect.objectContaining({ action: "Undo" }));
    act(() => render(null, root));
    const view = await sdkView();
    labTouch.value = false;
    const again = mount([grant("g2", "net.fetch", "request")]);
    await act(async () => { tile("net.fetch").click(); });
    await flush();
    expect(again.notify).toHaveBeenCalledWith("Terminal Buddy can no longer reach Network", expect.objectContaining({ action: "Undo" }));
    expect(view.heard).toEqual([]);
  });

  it("an install grant: the line on allowing it again says it was told too", async () => {
    const view = await sdkView();
    const { notify } = mount([grant("g1", "host.pty", "user")]);
    await act(async () => { tile("host.pty").click(); });
    await vi.waitFor(() => { expect(notify).toHaveBeenCalled(); });
    expect(view.heard).toEqual([{ lost: ["host.pty"], back: [] }]);
    expect(notify).toHaveBeenCalledWith("Terminal Buddy can no longer reach Terminal. You can allow it again on its page in the Library. Terminal Buddy was told at once.");
  });
});

describe("Don't allow any of it", () => {
  it("tells only the areas the app really lost, and what its Undo put back", async () => {
    const view = await sdkView();
    // Network also has an install grant, which the press leaves, so the app keeps Network and is not told it lost it.
    const host = fakeHost([grant("g1", "host.pty", "request"), grant("g2", "net.fetch", "request"), grant("g3", "net.fetch", "user")]);
    const notify = vi.fn<MapNotify>();
    let state: ReturnType<typeof useDontAllow> | undefined;
    function DontAllowHarness() {
      state = useDontAllow({ api: host, appId: APP, grants: host.grants, appName: "Terminal Buddy", notify, reload: () => {} });
      return null;
    }
    act(() => render(h(DontAllowHarness, null), root));
    const before = [...host.grants];
    await act(async () => { await must(state).press(before); });
    await vi.waitFor(() => { expect(notify).toHaveBeenCalled(); });
    expect(view.heard).toEqual([{ lost: ["host.pty"], back: [] }]);
    expect(must(notify.mock.calls[0])[0]).toMatch(/Terminal Buddy was told at once\.$/);
    act(() => render(h(DontAllowHarness, null), root));
    const onAction = must(must(must(notify.mock.calls[0])[1]).onAction);
    await act(async () => { onAction(); });
    await vi.waitFor(() => { expect(notify).toHaveBeenCalledTimes(2); });
    expect(view.heard).toEqual([{ lost: ["host.pty"], back: [] }, { lost: [], back: ["host.pty"] }]);
    expect(must(notify.mock.calls[1])[0]).toMatch(/Terminal Buddy was told at once\.$/);
    // Network was still held by its install grant, so its Undo leaves it as it is (the press's own rule), and nothing more comes back.
    expect(host.grants.map((g) => g.id).sort()).toEqual(["g1", "g3"]);
    expect(host.createTrustLine).not.toHaveBeenCalled();
  });
});
