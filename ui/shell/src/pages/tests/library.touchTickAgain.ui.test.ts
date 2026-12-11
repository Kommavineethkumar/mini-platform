// @vitest-environment happy-dom
// Lab "What it can touch", round fifty-three: "Undo for 10 minutes (tick it again)" (portal.html#touch, Installed). A tile
// revoked from an installed app's map, whose every grant the Trust ledger struck, stays pressable for 10 minutes, and a
// press on it puts back exactly what that press took (the same Trust line, never a new or wider grant). The toast's Undo
// still lasts 10 seconds. A revoke with no undo (an install grant) offers no put-back and goes after 10 seconds. A tile
// held again by a newer yes drops its put-back, so a press can never add a second grant.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Grant } from "@mini/types";
import { CapabilityMap, useMapRevoke, type MapNotify } from "../common/CapabilityMap";
import { TILE_UNDO_MS, TOUCH_UNDO_MS, heldAnew, heldLines, putBackText } from "../common/touchMap";
import { api } from "../../api/client";
import { AppSettings } from "../library/AppSettings";
import { labTouch, resetLabsForTest } from "../../state/labs";

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root); resetLabsForTest();
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); vi.useRealTimers(); resetLabsForTest(); });

function must<T>(v: T | null | undefined): T { if (v == null) throw new Error("missing"); return v; }
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const ticks = async () => { await act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); }); };

const grant = (id: string, capability: string, grantedBy: string, decision: Grant["decision"] = "allow", constraints: unknown = {}): Grant =>
  ({ id, appId: "dev.test.term", capability, constraints, scope: { kind: "user" }, decision, grantedBy, createdAt: 1, expiresAt: 9e15 }) as Grant;

/** A host like crates/mini-host/src/trust.rs: a struck `request` grant is kept whole and restored as that very grant. */
function fakeHost(initial: Grant[]) {
  let grants = [...initial];
  const stones = new Map<string, Grant>();
  const calls: string[] = [];
  return {
    get grants() { return grants; },
    set grants(g: Grant[]) { grants = g; },
    calls,
    revokeGrant: vi.fn(async (id: string) => { calls.push(`delete ${id}`); grants = grants.filter((g) => g.id !== id); }),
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
const foot = () => root.querySelector(".cmap-foot")?.textContent ?? "";

describe("tick it again", () => {
  it("a revoked tile is a button for 10 minutes, and pressing it puts back exactly that grant", async () => {
    vi.useFakeTimers();
    const { host, notify, draw } = mountHarness([grant("g1", "host.pty", "request", "allow", { cwd: "~/src" }), grant("g2", "net.fetch", "request")]);
    await act(async () => { tile("host.pty").click(); });
    await ticks(); draw();
    const t = tile("host.pty");
    expect(t.tagName).toBe("BUTTON");
    expect(t.dataset.state).toBe("dim");
    expect(t.hasAttribute("data-revoked")).toBe(true);
    expect(t.textContent).toContain("Revoked");
    expect(t.querySelector(".sr-only")?.textContent).toMatch(/Revoked\. Press to put it back, until /);
    expect(foot()).toContain("Press a revoked area again to put it back.");
    // Past the toast's 10 seconds, the tile still puts it back.
    act(() => { vi.advanceTimersByTime(TOUCH_UNDO_MS * 3); });
    draw();
    expect(tile("host.pty").tagName).toBe("BUTTON");
    await act(async () => { tile("host.pty").click(); });
    await ticks(); draw();
    expect(host.calls).toEqual(["strike grant:g1", "restore grant:g1"]);
    expect(host.grants.find((g) => g.id === "g1")?.constraints).toEqual({ cwd: "~/src" });
    expect(tile("host.pty").dataset.state).toBe("lit");
    expect(tile("host.pty").hasAttribute("data-revoked")).toBe(false);
    expect(notify).toHaveBeenLastCalledWith("Terminal Buddy can reach Terminal again");
    expect(foot()).not.toContain("put it back");
  });

  it("the tile, its Undo and the toast are one undo: restored once", async () => {
    const { host, notify, draw } = mountHarness([grant("g1", "host.pty", "request")]);
    await act(async () => { tile("host.pty").click(); });
    await flush(); draw();
    const onAction = must(must(must(notify.mock.calls[0])[1]).onAction);
    await act(async () => { tile("host.pty").click(); onAction(); root.querySelector<HTMLButtonElement>(".cmap-undo-btn")?.click(); });
    await flush(); draw();
    expect(host.restoreTrust).toHaveBeenCalledTimes(1);
    expect(host.revokeTrust).toHaveBeenCalledTimes(1);
  });

  it("after 10 minutes the tile is plain again and a press does nothing", async () => {
    vi.useFakeTimers();
    const { host, draw } = mountHarness([grant("g1", "host.pty", "request")]);
    await act(async () => { tile("host.pty").click(); });
    await ticks(); draw();
    act(() => { vi.advanceTimersByTime(TILE_UNDO_MS + 10); });
    draw();
    expect(tile("host.pty").tagName).toBe("DIV");
    await act(async () => { tile("host.pty").click(); });
    await ticks();
    expect(host.restoreTrust).not.toHaveBeenCalled();
  });

  it("an install grant offers no put-back, and its note goes after 10 seconds", async () => {
    vi.useFakeTimers();
    const { host, draw } = mountHarness([grant("g1", "host.pty", "user")]);
    await act(async () => { tile("host.pty").click(); });
    await ticks(); draw();
    expect(tile("host.pty").tagName).toBe("DIV");
    expect(root.querySelector('[data-testid="cmap-undo"]')?.textContent).toContain("no undo here");
    expect(foot()).not.toContain("put it back");
    act(() => { vi.advanceTimersByTime(TOUCH_UNDO_MS + 10); });
    draw();
    expect(root.querySelector('[data-testid="cmap-undo"]')).toBeNull();
    expect(host.restoreTrust).not.toHaveBeenCalled();
  });

  it("held again by a newer yes: the put-back goes, and no second grant is added", async () => {
    const { host, notify, draw } = mountHarness([grant("g1", "host.pty", "request")]);
    await act(async () => { tile("host.pty").click(); });
    await flush(); draw();
    const onAction = must(must(must(notify.mock.calls[0])[1]).onAction);
    // The app asked again and the person allowed it: a new grant holds Terminal.
    host.grants = [...host.grants, grant("g9", "host.pty", "request")];
    draw();
    expect(tile("host.pty").dataset.state).toBe("lit");
    expect(root.querySelector('[data-testid="cmap-undo"]')).toBeNull();
    await act(async () => { onAction(); });
    await flush(); draw();
    expect(host.restoreTrust).not.toHaveBeenCalled();
    expect(host.grants.map((g) => g.id)).toEqual(["g9"]);
    expect(notify).toHaveBeenLastCalledWith("Terminal Buddy can already reach Terminal again, from a newer yes");
  });

  it("a refused put-back is said, and the tile stays revoked", async () => {
    const { host, draw } = mountHarness([grant("g1", "host.pty", "request")]);
    await act(async () => { tile("host.pty").click(); });
    await flush(); draw();
    host.restoreTrust.mockRejectedValueOnce(Object.assign(new Error("x"), { detail: { reason: "expired_while_struck" } }));
    await act(async () => { tile("host.pty").click(); });
    await flush(); draw();
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("ended while it was revoked");
    expect(tile("host.pty").dataset.state).toBe("dim");
    expect(tile("host.pty").tagName).toBe("DIV");
  });
});

describe("words and checks", () => {
  it("says until when a tile can be put back", () => {
    expect(putBackText()).toBe("Revoked. Press to put it back.");
    expect(putBackText(Date.UTC(2026, 0, 1, 15, 42))).toMatch(/^Revoked\. Press to put it back, until .+\.$/);
  });
  it("a grant the press took is not a newer yes; another holding grant is", () => {
    const r = { capability: "host.pty", struck: ["grant:g1"], deleted: ["g2"] };
    expect(heldAnew(r, [grant("g1", "host.pty", "request"), grant("g2", "host.pty", "user")])).toBe(false);
    expect(heldAnew(r, [grant("g3", "host.pty", "request", "deny")])).toBe(false);
    expect(heldAnew(r, [grant("g3", "net.fetch", "request")])).toBe(false);
    expect(heldAnew(r, [grant("g3", "host.pty", "request")])).toBe(true);
  });
});

describe("the Library page", () => {
  const app = (grants: Grant[]) => ({
    id: "dev.test.term", version: "1.0.0", scope: { kind: "user" }, enabled: true, required: false, source: "local", sha256: "x", installedAt: 1, dir: "/x",
    manifest: { id: "dev.test.term", name: "Terminal Buddy", version: "1.0.0", publisher: { name: "Lantern" }, views: [], actions: [], capabilities: [{ id: "host.pty" }], settings: [] },
    grants, settings: {},
  });

  it("with the lab on, pressing the revoked tile puts it back through the ledger and the Undo cell says 10 minutes", async () => {
    labTouch.value = true;
    const g1 = grant("g1", "host.pty", "request");
    const load = vi.spyOn(api, "app").mockResolvedValue(app([g1]) as never);
    vi.spyOn(api, "activity").mockResolvedValue([]);
    const revokeTrust = vi.spyOn(api, "revokeTrust").mockResolvedValue({ line: {} } as never);
    const restoreTrust = vi.spyOn(api, "restoreTrust").mockResolvedValue({ line: {} } as never);
    const revokeGrant = vi.spyOn(api, "revokeGrant");
    act(() => render(h(AppSettings, { appId: "dev.test.term", tree: undefined, onBack: () => {}, openApp: () => {}, toast: () => {}, onGone: () => {} }), root));
    await flush(); await flush();
    load.mockResolvedValue(app([]) as never);
    await act(async () => { tile("host.pty").click(); });
    await flush(); await flush();
    expect(revokeTrust).toHaveBeenCalledWith("grant:g1");
    const cell = root.querySelector('[data-testid="installed-cells"] [data-cell="undo"]')?.textContent ?? "";
    expect(cell).toContain("Undo for 10 minutes");
    expect(cell).toContain("Terminal can still come back: press its tile again");
    load.mockResolvedValue(app([g1]) as never);
    await act(async () => { tile("host.pty").click(); });
    await flush(); await flush();
    expect(restoreTrust).toHaveBeenCalledWith("grant:g1");
    expect(revokeGrant).not.toHaveBeenCalled();
    expect(tile("host.pty").dataset.state).toBe("lit");
  });

  it("with the lab off: no map at all", async () => {
    vi.spyOn(api, "app").mockResolvedValue(app([grant("g1", "host.pty", "request")]) as never);
    vi.spyOn(api, "activity").mockResolvedValue([]);
    act(() => render(h(AppSettings, { appId: "dev.test.term", tree: undefined, onBack: () => {}, openApp: () => {}, toast: () => {}, onGone: () => {} }), root));
    await flush(); await flush();
    expect(root.querySelector('[data-testid="capability-map"]')).toBeNull();
  });
});
