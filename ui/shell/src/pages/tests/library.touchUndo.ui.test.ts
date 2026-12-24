// @vitest-environment happy-dom
// Lab "What it can touch", round three: a revoke from an installed app's map can be undone, and Undo puts back exactly
// the grant that press took, through the host's restore of that same Trust line (never a new or wider grant). A grant
// from the install review has no restore on the host, so the tile says it can be allowed again. Lit tiles say when an agent
// last used them. With the lab off the Library page is as before.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Grant } from "@mini/types";
import { CapabilityMap, useMapRevoke, type MapNotify } from "../common/CapabilityMap";
import { TILE_UNDO_MS, TOUCH_UNDO_MS, heldLines, lastUsedByAgent, revokeFromMap, undoMapRevoke, undoRefusal, type RevokeApi } from "../common/touchMap";
import { api } from "../../api/client";
import { AppSettings } from "../library/AppSettings";
import { labTouch, resetLabsForTest } from "../../state/labs";

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root); resetLabsForTest();
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); vi.useRealTimers(); resetLabsForTest(); });

/** The value, or a failed test where it is missing. */
function must<T>(v: T | null | undefined): T { if (v == null) throw new Error("missing"); return v; }
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

const grant = (id: string, capability: string, grantedBy: string, decision: Grant["decision"] = "allow", constraints: unknown = {}): Grant =>
  ({ id, appId: "dev.test.term", capability, constraints, scope: { kind: "user" }, decision, grantedBy, createdAt: 1, expiresAt: 9e15 }) as Grant;

/**
 * A host that keeps grants and the ledger's tombstones like crates/mini-host/src/trust.rs: striking a `request` grant
 * keeps it whole, restoring re-inserts that very grant. Every call is recorded, and anything else that could grant
 * (install confirm, rules, ledger lines) throws.
 */
function fakeHost(initial: Grant[]) {
  let grants = [...initial];
  const stones = new Map<string, Grant>();
  const calls: string[] = [];
  const host = {
    get grants() { return grants; },
    calls,
    revokeGrant: vi.fn(async (id: string) => { calls.push(`delete ${id}`); grants = grants.filter((g) => g.id !== id); }),
    revokeTrust: vi.fn(async (line: string) => {
      calls.push(`strike ${line}`);
      const id = line.replace(/^grant:/, "");
      const g = grants.find((x) => x.id === id && x.grantedBy === "request");
      if (!g) throw Object.assign(new Error("No such line."), { status: 404 });
      stones.set(line, g); grants = grants.filter((x) => x !== g);
    }),
    restoreTrust: vi.fn(async (line: string) => {
      calls.push(`restore ${line}`);
      const g = stones.get(line);
      if (!g) throw Object.assign(new Error("There is no struck line to restore."), { status: 404 });
      stones.delete(line); grants = [...grants, g];
    }),
    confirmInstall: vi.fn(async () => { throw new Error("never"); }),
    createRule: vi.fn(async () => { throw new Error("never"); }),
    createTrustLine: vi.fn(async () => { throw new Error("never"); }),
  };
  return host;
}

describe("revokeFromMap and undoMapRevoke", () => {
  it("strikes an always-allow from a request through the ledger, and undo restores exactly that line", async () => {
    const host = fakeHost([grant("g1", "host.pty", "request"), grant("g2", "net.fetch", "request"), grant("g3", "host.pty", "user", "deny")]);
    const r = await revokeFromMap(host, host.grants, "host.pty");
    expect(r).toEqual({ capability: "host.pty", struck: ["grant:g1"], deleted: [], undoable: true });
    expect(host.grants.map((g) => g.id)).toEqual(["g2", "g3"]);
    await undoMapRevoke(host, r);
    expect(host.calls).toEqual(["strike grant:g1", "restore grant:g1"]);
    expect(host.grants.find((g) => g.id === "g1")).toEqual(grant("g1", "host.pty", "request"));
  });

  it("deletes a grant from the install review for good and offers no undo", async () => {
    const host = fakeHost([grant("g1", "host.pty", "user")]);
    const r = await revokeFromMap(host, host.grants, "host.pty");
    expect(r).toMatchObject({ struck: [], deleted: ["g1"], undoable: false });
    await expect(undoMapRevoke(host, r)).rejects.toThrow();
    expect(host.restoreTrust).not.toHaveBeenCalled();
  });

  it("has no undo when one press mixes a restorable grant with one that is not", async () => {
    const host = fakeHost([grant("g1", "host.pty", "request"), grant("g2", "host.pty", "dev")]);
    const r = await revokeFromMap(host, host.grants, "host.pty");
    expect(r).toMatchObject({ struck: ["grant:g1"], deleted: ["g2"], undoable: false });
  });

  it("falls back to deleting on a host without the ledger, without undo", async () => {
    const old: RevokeApi = {
      revokeGrant: vi.fn(async () => {}),
      revokeTrust: vi.fn(async () => { throw Object.assign(new Error("Not found"), { status: 404 }); }),
      restoreTrust: vi.fn(async () => {}),
    };
    const r = await revokeFromMap(old, [grant("g1", "host.pty", "request")], "host.pty");
    expect(r).toMatchObject({ struck: [], deleted: ["g1"], undoable: false });
    expect(old.revokeGrant).toHaveBeenCalledWith("g1");
  });

  it("says a refused restore in plain words", () => {
    expect(undoRefusal({ detail: { reason: "expired_while_struck" } })).toContain("ended while it was revoked");
    expect(undoRefusal({ status: 404 })).toContain("can no longer be put back");
  });
});

/** The installed map with press-to-revoke, as the Library page wires it, over a fake host. */
function Harness({ host, notify, onReload }: { host: ReturnType<typeof fakeHost>; notify: MapNotify; onReload: () => void }) {
  const m = useMapRevoke({ api: host, grants: host.grants, appName: "Terminal Buddy", notify, reload: onReload });
  return h("div", null,
    h(CapabilityMap, { lines: heldLines([], host.grants), onRevoke: (id: string) => { void m.revoke(id); }, busy: m.busy, recent: m.recent }),
    m.error ? h("p", { role: "alert" }, m.error) : null);
}

function mountHarness(initial: Grant[]) {
  const host = fakeHost(initial);
  const notify = vi.fn<MapNotify>();
  let rerender = () => {};
  const draw = () => act(() => render(h(Harness, { host, notify, onReload: () => rerender() }), root));
  rerender = () => { void Promise.resolve().then(draw); };
  draw();
  return { host, notify, draw };
}
const tile = (id: string) => must(root.querySelector<HTMLElement>(`.cmap-tile[data-cap="${id}"]`));
const undoButton = () => root.querySelector<HTMLButtonElement>(".cmap-undo-btn");

describe("undo on the map", () => {
  it("revoke then Undo on the tile restores that grant, and the tile lights again", async () => {
    const { host, notify, draw } = mountHarness([grant("g1", "host.pty", "request", "allow", { cwd: "~/src" }), grant("g2", "net.fetch", "request")]);
    expect(tile("host.pty").dataset.state).toBe("lit");
    await act(async () => { tile("host.pty").click(); });
    await flush(); draw();
    expect(tile("host.pty").dataset.state).toBe("dim");
    expect(root.querySelector('[data-testid="cmap-undo"]')?.textContent).toBe("Revoked · Undo");
    expect(notify).toHaveBeenCalledWith("Terminal Buddy can no longer reach Terminal", expect.objectContaining({ action: "Undo", ttl: TOUCH_UNDO_MS }));
    await act(async () => { must(undoButton()).click(); });
    await flush(); draw();
    expect(host.calls).toEqual(["strike grant:g1", "restore grant:g1"]);
    expect(host.grants.find((g) => g.id === "g1")?.constraints).toEqual({ cwd: "~/src" });
    expect(tile("host.pty").dataset.state).toBe("lit");
    expect(root.querySelector('[data-testid="cmap-undo"]')).toBeNull();
    expect(notify).toHaveBeenLastCalledWith("Terminal Buddy can reach Terminal again");
  });

  it("the toast's Undo and the tile's are one undo: never restored twice, never anything else", async () => {
    const { host, notify, draw } = mountHarness([grant("g1", "host.pty", "request"), grant("g2", "net.fetch", "request"), grant("g3", "vault", "user", "deny")]);
    await act(async () => { tile("host.pty").click(); });
    await flush(); draw();
    const onAction = must(must(must(notify.mock.calls[0])[1]).onAction);
    await act(async () => { onAction(); undoButton()?.click(); onAction(); });
    await flush(); draw();
    expect(host.restoreTrust).toHaveBeenCalledTimes(1);
    expect(host.restoreTrust).toHaveBeenCalledWith("grant:g1");
    expect(host.confirmInstall).not.toHaveBeenCalled();
    expect(host.createRule).not.toHaveBeenCalled();
    expect(host.createTrustLine).not.toHaveBeenCalled();
    // Exactly what was held before, no more: net.fetch untouched, the denial still a denial.
    expect(host.grants.map((g) => `${g.id}:${g.capability}:${g.decision}`).sort()).toEqual(["g1:host.pty:allow", "g2:net.fetch:allow", "g3:vault:deny"]);
  });

  it("an install grant: the tile says it can be allowed again, and nothing is restored", async () => {
    const { host, notify, draw } = mountHarness([grant("g1", "host.pty", "user")]);
    await act(async () => { tile("host.pty").click(); });
    await flush(); draw();
    expect(undoButton()).toBeNull();
    expect(root.querySelector('[data-testid="cmap-undo"]')?.textContent).toContain("You can allow it again on its page in the Library");
    expect(must(notify.mock.calls[0])[1]).toBeUndefined();
    expect(host.restoreTrust).not.toHaveBeenCalled();
  });

  it("the inline Undo outlasts the toast and goes after the tile's 10 minutes", async () => {
    vi.useFakeTimers();
    const { draw } = mountHarness([grant("g1", "host.pty", "request")]);
    await act(async () => { tile("host.pty").click(); await Promise.resolve(); await Promise.resolve(); });
    draw();
    expect(undoButton()).not.toBeNull();
    act(() => { vi.advanceTimersByTime(TOUCH_UNDO_MS + 10); });
    draw();
    expect(undoButton()).not.toBeNull();
    act(() => { vi.advanceTimersByTime(TILE_UNDO_MS); });
    draw();
    expect(undoButton()).toBeNull();
  });

  it("a restore the host refuses is said in plain words", async () => {
    const { host, draw } = mountHarness([grant("g1", "host.pty", "request")]);
    await act(async () => { tile("host.pty").click(); });
    await flush(); draw();
    host.restoreTrust.mockRejectedValueOnce(Object.assign(new Error("x"), { detail: { reason: "expired_while_struck" } }));
    await act(async () => { must(undoButton()).click(); });
    await flush(); draw();
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("ended while it was revoked");
    expect(tile("host.pty").dataset.state).toBe("dim");
  });
});

describe("last used", () => {
  it("reads the newest successful capability call by an agent for each capability", () => {
    const rows = [
      { kind: "capability.call", action: "cap:host.pty.spawn", at: 100, result: "ok" },
      { kind: "capability.call", action: "cap:host.pty.write", at: 300, result: "ok" },
      { kind: "capability.call", action: "cap:host.pty.spawn", at: 500, result: "error" },
      { kind: "capability.call", action: "cap:model.chat", at: 200, result: "ok" },
      { kind: "action.invoke", action: "cap:net.fetch.get", at: 900, result: "ok" },
    ];
    expect(lastUsedByAgent(rows)).toEqual({ "host.pty": 300, model: 200 });
  });
  it("shows on lit tiles only", () => {
    act(() => render(h(CapabilityMap, { lines: [{ id: "host.pty", on: true }], onRevoke: () => {}, lastUsed: { "host.pty": Date.now(), "net.fetch": Date.now() } }), root));
    expect(tile("host.pty").querySelector('[data-testid="cmap-last"]')?.textContent).toMatch(/^Last used by an agent: Today, /);
    expect(tile("net.fetch").querySelector('[data-testid="cmap-last"]')).toBeNull();
  });
});

describe("the Library page", () => {
  const app = {
    id: "dev.test.term", version: "1.0.0", scope: { kind: "user" }, enabled: true, required: false, source: "local", sha256: "x", installedAt: 1, dir: "/x",
    manifest: { id: "dev.test.term", name: "Terminal Buddy", version: "1.0.0", publisher: { name: "Lantern" }, views: [], actions: [], capabilities: [{ id: "host.pty", reason: "Run your build" }], settings: [] },
    grants: [grant("g1", "host.pty", "request")], settings: {},
  };
  const mountPage = async () => {
    vi.spyOn(api, "app").mockResolvedValue(app as never);
    act(() => render(h(AppSettings, { appId: app.id, tree: undefined, onBack: () => {}, openApp: () => {}, toast: () => {}, onGone: () => {} }), root));
    await flush(); await flush();
  };

  it("with the lab off: no map, no activity read, the table's Revoke deletes as before", async () => {
    const activity = vi.spyOn(api, "activity").mockResolvedValue([]);
    const revokeGrant = vi.spyOn(api, "revokeGrant").mockResolvedValue({} as never);
    const revokeTrust = vi.spyOn(api, "revokeTrust");
    await mountPage();
    expect(root.querySelector('[data-testid="capability-map"]')).toBeNull();
    expect(activity).not.toHaveBeenCalled();
    const btn = must([...root.querySelectorAll("button")].find((b) => b.textContent === "Revoke"));
    await act(async () => { btn.click(); });
    await flush();
    expect(revokeGrant).toHaveBeenCalledWith("g1");
    expect(revokeTrust).not.toHaveBeenCalled();
  });

  it("with the lab on: the map reads last use and revokes through the ledger", async () => {
    labTouch.value = true;
    const at = Date.now();
    const activity = vi.spyOn(api, "activity").mockResolvedValue([{ id: "a1", at, actor: { kind: "agent" }, appId: app.id, kind: "capability.call", action: "cap:host.pty.spawn", summary: "", result: "ok", detail: {} }] as never);
    const revokeTrust = vi.spyOn(api, "revokeTrust").mockResolvedValue({ line: {} } as never);
    await mountPage();
    expect(activity).toHaveBeenCalledWith({ app: app.id, q: "capability.call", limit: 1000 });
    expect(tile("host.pty").textContent).toContain("Used by an agent 1 time in 30 days, last Today");
    await act(async () => { tile("host.pty").click(); });
    await flush();
    expect(revokeTrust).toHaveBeenCalledWith("grant:g1");
    expect(root.querySelector('[data-testid="cmap-undo"]')?.textContent).toBe("Revoked · Undo");
  });
});
