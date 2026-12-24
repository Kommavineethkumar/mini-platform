// @vitest-environment happy-dom
// Lab "What it can touch", round fifty-nine: "tick an area again" after Don't allow any of it (portal.html#touch, Installed:
// "All access revoked. Undo for 10 minutes: tick an area again."). Each area the press took is kept as its own put-back, so
// its tile on the map stays a revoked button for 10 minutes that puts back only that area's lines, and Settings can list it.
// The press's one Undo then puts back whatever is still off: never a line twice, never one a newer yes holds again. The
// Undo cell under the map counts the press's agent yeses too. Nothing is granted or widened.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Grant } from "@mini/types";
import { api } from "../../api/client";
import { AppSettings } from "../library/AppSettings";
import { DontAllowAll, areaRevokes, useDontAllow } from "../library/DontAllowAll";
import { dontAllowUndoText } from "../library/dontAllowPlan";
import { installedCells } from "../library/reviewCells";
import { putBack, putBacks, putBacksFor, resetPutBacksForTest } from "../common/touchPutBack";
import { labTouch, resetLabsForTest } from "../../state/labs";

const APP = "dev.test.term";
let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root); resetLabsForTest(); resetPutBacksForTest();
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); vi.useRealTimers(); resetLabsForTest(); resetPutBacksForTest(); });

const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const grant = (id: string, capability: string, grantedBy = "request"): Grant =>
  ({ id, appId: APP, capability, constraints: {}, scope: { kind: "user" }, decision: "allow", grantedBy, createdAt: 1, expiresAt: 9e15 }) as Grant;

/** A host that strikes and restores like the Trust ledger: a struck grant comes back whole, once. Records every call. */
function fakeHost(initial: Grant[]) {
  let grants = [...initial];
  const stones = new Map<string, Grant>();
  const calls: string[] = [];
  return {
    get grants() { return grants; },
    set grants(gs: Grant[]) { grants = gs; },
    calls,
    revokeGrant: vi.fn(async () => { throw new Error("never deleted"); }),
    revokeTrust: vi.fn(async (line: string) => {
      calls.push(`strike ${line}`);
      const g = grants.find((x) => `grant:${x.id}` === line && x.grantedBy === "request");
      if (!g) throw Object.assign(new Error("No such line."), { status: 404 });
      stones.set(line, g); grants = grants.filter((x) => x !== g);
    }),
    restoreTrust: vi.fn(async (line: string) => {
      calls.push(`restore ${line}`);
      const g = stones.get(line);
      if (!g) throw Object.assign(new Error("There is no struck line to restore."), { status: 404 });
      stones.delete(line); grants = [...grants, g];
    }),
  };
}

describe("each area is its own put-back, in words", () => {
  it("groups the struck grants by area, each with exactly its own lines", () => {
    expect(areaRevokes([grant("g1", "host.pty"), grant("g2", "net.fetch"), grant("g3", "net.fetch")])).toEqual([
      { capability: "host.pty", struck: ["grant:g1"], deleted: [], undoable: true },
      { capability: "net.fetch", struck: ["grant:g2", "grant:g3"], deleted: [], undoable: true },
    ]);
  });

  it("says a press on an area puts it back only where the map can", () => {
    expect(dontAllowUndoText(false, 2)).toBe("You can undo this for 10 minutes.");
    expect(dontAllowUndoText(true, 0)).toBe("You can undo this for 10 minutes.");
    expect(dontAllowUndoText(true, 1)).toBe("You can undo this for 10 minutes, or press the area on the map again to put it back.");
    expect(dontAllowUndoText(true, 2)).toBe("You can undo this for 10 minutes, or press an area on the map again to put just that one back.");
  });

  it("the Undo cell counts the press's agent permissions, alone or beside the tiles", () => {
    const base = { lines: [{ id: "host.pty", on: true }], grants: [grant("g1", "host.pty")], where: "Just me", scopeKind: "user" };
    expect(installedCells({ ...base, heldAgents: 1 }).undo).toEqual({ state: "undoable", text: "Undo for 10 minutes", sub: "1 agent permission can still come back, from Undo under the map" });
    expect(installedCells({ ...base, lines: [], grants: [], pending: ["net.fetch"], held: ["net.fetch"], heldAgents: 2 }).undo).toEqual({
      state: "undoable", text: "Undo for 10 minutes",
      sub: "Network can still come back: press its tile again. 2 agent permissions can still come back, from Undo under the map",
    });
    // Unchanged with no agent yes in the press.
    expect(installedCells({ ...base, lines: [], grants: [], pending: ["net.fetch"] }).undo.sub).toBe("Network can still come back: press its tile again");
  });
});

type Notify = (text: string, o?: { action?: string; onAction?: () => void; ttl?: number }) => void;

function Harness({ host, notify, onReload }: { host: ReturnType<typeof fakeHost>; notify: Notify; onReload: () => void }) {
  const s = useDontAllow({ api: host, appId: APP, grants: host.grants, appName: "Terminal Buddy", notify, reload: onReload });
  return h("div", null,
    h(DontAllowAll, { appName: "Terminal Buddy", grants: host.grants, state: s }),
    h("p", { "data-testid": "held" }, s.held.join(",")));
}

function mountHarness(host: ReturnType<typeof fakeHost>) {
  const notify = vi.fn<Notify>();
  let rerender = () => {};
  const draw = () => act(() => render(h(Harness, { host, notify, onReload: () => rerender() }), root));
  rerender = () => { void Promise.resolve().then(draw); };
  draw();
  return { notify, draw };
}
const held = () => root.querySelector('[data-testid="held"]')?.textContent;
const doneLine = () => root.querySelector('[data-testid="dont-allow-done"]');
const undoButton = () => must(doneLine()?.querySelector<HTMLButtonElement>("button"), "undo");
const press = async (draw: () => void) => {
  await act(async () => { must([...root.querySelectorAll("button")].find((b) => b.textContent === "Don't allow any of it"), "press").click(); });
  await flush(); draw();
};
/** Put one area back as its tile (or Settings' row) does: through the window's put-back. */
const tick = async (host: ReturnType<typeof fakeHost>, cap: string) => {
  const p = must(putBacks.peek().find((x) => x.cap === cap), `put-back for ${cap}`);
  await act(async () => { await putBack(host, { appName: "Terminal Buddy", r: p.r }, host.grants); });
};

describe("tick an area again", () => {
  it("each area the press took waits on its own put-back, and a press on one brings back just that area", async () => {
    const host = fakeHost([grant("g1", "host.pty"), grant("g2", "net.fetch"), grant("g3", "net.fetch"), grant("g4", "host.fs", "user")]);
    const { draw } = mountHarness(host);
    await press(draw);
    expect(host.calls).toEqual(["strike grant:g1", "strike grant:g2", "strike grant:g3"]);
    expect(putBacksFor(APP, host.grants).map((p) => [p.cap, p.r.struck])).toEqual([["host.pty", ["grant:g1"]], ["net.fetch", ["grant:g2", "grant:g3"]]]);
    expect(doneLine()?.textContent).toContain("press an area on the map again to put just that one back");
    await tick(host, "host.pty");
    draw();
    expect(host.calls.slice(3)).toEqual(["restore grant:g1"]);
    expect(held()).toBe("net.fetch");
    expect(doneLine()?.textContent).toContain("Terminal Buddy can no longer reach Network.");
    expect(doneLine()?.textContent).toContain("press the area on the map again to put it back");
    // The one Undo puts back only what is still off: Terminal is never restored a second time.
    await act(async () => { undoButton().click(); });
    await flush(); draw();
    expect(host.calls.slice(3)).toEqual(["restore grant:g1", "restore grant:g2", "restore grant:g3"]);
    expect(putBacks.peek()).toEqual([]);
    expect(doneLine()).toBeNull();
    expect(host.grants.map((g) => g.id).sort()).toEqual(["g1", "g2", "g3", "g4"]);
  });

  it("after the one Undo no tile can put the same lines back again", async () => {
    const host = fakeHost([grant("g1", "host.pty")]);
    const { draw } = mountHarness(host);
    await press(draw);
    const r = must(putBacks.peek()[0], "put-back").r;
    await act(async () => { undoButton().click(); });
    await flush(); draw();
    expect(putBacks.peek()).toEqual([]);
    expect(await putBack(host, { appName: "Terminal Buddy", r }, host.grants)).toBeUndefined();
    expect(host.restoreTrust).toHaveBeenCalledTimes(1);
  });

  it("when every area came back from its tile, the press's line goes and its Undo does nothing", async () => {
    const host = fakeHost([grant("g1", "host.pty"), grant("g2", "net.fetch")]);
    const { draw } = mountHarness(host);
    await press(draw);
    await tick(host, "host.pty");
    await tick(host, "net.fetch");
    draw();
    expect(doneLine()).toBeNull();
    expect(held()).toBe("");
    expect(host.calls.filter((c) => c.startsWith("restore"))).toEqual(["restore grant:g1", "restore grant:g2"]);
  });

  it("an area a newer yes holds again is left alone by the Undo, so it never adds a second grant", async () => {
    const host = fakeHost([grant("g1", "host.pty"), grant("g2", "net.fetch")]);
    const { notify, draw } = mountHarness(host);
    await press(draw);
    // The app asked again and the person allowed Terminal anew: a grant the press did not take.
    host.grants = [...host.grants, grant("g9", "host.pty")];
    draw();
    await act(async () => { undoButton().click(); });
    await flush(); draw();
    expect(host.calls.filter((c) => c.startsWith("restore"))).toEqual(["restore grant:g2"]);
    expect(notify).toHaveBeenLastCalledWith("Terminal Buddy can reach Network again.");
    expect(putBacks.peek()).toEqual([]);
  });

  it("a newer yes on the only area: nothing is put back, and it says why", async () => {
    const host = fakeHost([grant("g1", "host.pty")]);
    const { notify, draw } = mountHarness(host);
    await press(draw);
    host.grants = [grant("g9", "host.pty")];
    draw();
    await act(async () => { undoButton().click(); });
    await flush(); draw();
    expect(host.restoreTrust).not.toHaveBeenCalled();
    expect(notify).toHaveBeenLastCalledWith("Terminal Buddy can already reach Terminal again, from a newer yes. Nothing was put back.");
  });
});

describe("on the Library page", () => {
  const app = (grants: Grant[]) => ({
    id: APP, version: "1.0.0", scope: { kind: "user" }, enabled: true, required: false, source: "local", sha256: "x", installedAt: 1, dir: "/x",
    manifest: { id: APP, name: "Terminal Buddy", version: "1.0.0", publisher: { name: "Lantern" }, views: [], actions: [], capabilities: [{ id: "host.pty" }, { id: "net.fetch" }], settings: [] },
    grants, settings: {},
  });

  it("the areas the press took become revoked tiles, and pressing one puts back only that area", async () => {
    labTouch.value = true;
    const host = fakeHost([grant("g1", "host.pty"), grant("g2", "net.fetch")]);
    vi.spyOn(api, "app").mockImplementation(async () => app(host.grants) as never);
    vi.spyOn(api, "activity").mockResolvedValue([]);
    vi.spyOn(api, "revokeTrust").mockImplementation(host.revokeTrust as never);
    vi.spyOn(api, "restoreTrust").mockImplementation(host.restoreTrust as never);
    const revokeGrant = vi.spyOn(api, "revokeGrant");
    act(() => render(h(AppSettings, { appId: APP, tree: undefined, onBack: () => {}, openApp: () => {}, toast: () => {}, onGone: () => {} }), root));
    await flush(); await flush();
    await act(async () => { must([...root.querySelectorAll("button")].find((b) => b.textContent === "Don't allow any of it"), "press").click(); });
    await flush(); await flush();
    expect(revokeGrant).not.toHaveBeenCalled();
    const tile = (cap: string) => root.querySelector<HTMLButtonElement>(`[data-testid="capability-map"] button[data-cap="${cap}"][data-revoked]`);
    expect(tile("host.pty")?.title).toContain("Revoked. Press to put it back, until");
    expect(tile("net.fetch")).not.toBeNull();
    expect(root.querySelector('[data-testid="installed-cells"] [data-cell="undo"]')?.textContent).toContain("Terminal and Network can still come back: press their tiles again");
    await act(async () => { must(tile("host.pty"), "Terminal tile").click(); });
    await flush(); await flush();
    expect(host.calls).toEqual(["strike grant:g1", "strike grant:g2", "restore grant:g1"]);
    expect(tile("host.pty")).toBeNull();
    expect(tile("net.fetch")).not.toBeNull();
    expect(doneLine()?.textContent).toContain("Terminal Buddy can no longer reach Network.");
    await act(async () => { undoButton().click(); });
    await flush(); await flush();
    expect(host.calls.slice(3)).toEqual(["restore grant:g2"]);
    expect(tile("net.fetch")).toBeNull();
    expect(doneLine()).toBeNull();
  });
});
