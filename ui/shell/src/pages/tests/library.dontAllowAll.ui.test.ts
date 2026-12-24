// @vitest-environment happy-dom
// Lab "What it can touch", round forty-nine: "Don't allow any of it" on an installed app's Library page (portal.html#touch,
// Installed). One press strikes every permission given on a request through the Trust ledger, never deletes one, and never
// touches a grant from the install review or a dev folder, which it names instead. One Undo for 10 minutes, shared with the
// toast's, puts back exactly those lines, once. Nothing is granted or widened; with the lab off the page is as before.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Grant } from "@mini/types";
import { api } from "../../api/client";
import { AppSettings } from "../library/AppSettings";
import { DontAllowAll, useDontAllow } from "../library/DontAllowAll";
import {
  DONT_ALLOW_UNDO_MS, dontAllowPlan, dontAllowRestoredText, dontAllowStayText, dontAllowStruckText, dontAllowText,
} from "../library/dontAllowPlan";
import { labTouch, resetLabsForTest } from "../../state/labs";
import { resetPutBacksForTest } from "../common/touchPutBack";

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root); resetLabsForTest();
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); vi.useRealTimers(); resetLabsForTest(); resetPutBacksForTest(); });

const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const grant = (id: string, capability: string, grantedBy: string, decision: Grant["decision"] = "allow", constraints: unknown = {}): Grant =>
  ({ id, appId: "dev.test.term", capability, constraints, scope: { kind: "user" }, decision, grantedBy, createdAt: 1, expiresAt: 9e15 }) as Grant;

/**
 * A host that keeps grants and the ledger's tombstones like crates/mini-host/src/trust.rs: striking a `request` grant keeps
 * it whole, restoring re-inserts that very grant. Every call is recorded; a delete or anything that could grant throws.
 */
function fakeHost(initial: Grant[], o: { failOn?: string; noLedger?: boolean } = {}) {
  let grants = [...initial];
  const stones = new Map<string, Grant>();
  const calls: string[] = [];
  return {
    get grants() { return grants; },
    calls,
    revokeGrant: vi.fn(async () => { throw new Error("never deleted"); }),
    revokeTrust: vi.fn(async (line: string) => {
      calls.push(`strike ${line}`);
      if (o.noLedger) throw Object.assign(new Error("Not found"), { status: 404 });
      if (line === o.failOn) throw new Error("Mini couldn't reach the host.");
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

describe("dontAllowPlan and its words", () => {
  it("strikes only permissions given on a request; install and dev grants stay, and denials are never touched", () => {
    const p = dontAllowPlan([
      grant("g1", "host.pty", "request"), grant("g2", "net.fetch", "request"), grant("g3", "host.fs", "user"),
      grant("g4", "vault", "request", "deny"), grant("g5", "net.fetch", "dev"), grant("g6", "host.fs", "user"),
    ]);
    expect(p.strike.map((g) => g.id)).toEqual(["g1", "g2"]);
    expect(p.stay).toEqual([{ cap: "host.fs", from: "install" }, { cap: "net.fetch", from: "dev" }]);
  });

  it("says what it takes, what it leaves and why, in plain words", () => {
    const strike = [grant("g1", "host.pty", "request"), grant("g2", "net.fetch", "request")];
    expect(dontAllowText("Terminal Buddy", strike)).toBe("Takes back what you allowed when Terminal Buddy asked: Terminal and Network. It asks again next time, and you can undo this for 10 minutes.");
    expect(dontAllowStayText([])).toBe("");
    const stay = dontAllowStayText([{ cap: "host.pty", from: "install" }]);
    expect(stay).toBe("Terminal was allowed when you installed it, so it stays. Revoke it on its tile if you want to; that can't be undone.");
    expect(dontAllowStruckText("Terminal Buddy", strike)).toBe("Terminal Buddy can no longer reach Terminal and Network. It asks again next time.");
    expect(dontAllowRestoredText("Terminal Buddy", strike, 2)).toBe("Terminal Buddy can reach Terminal and Network again.");
    expect(dontAllowRestoredText("Terminal Buddy", strike.slice(0, 1), 2, "It ended.")).toBe("Put back 1 of 2 permissions. Terminal Buddy can reach Terminal again. It ended.");
    expect(dontAllowRestoredText("Terminal Buddy", [], 2, "It ended.")).toBe("Nothing was put back. It ended.");
  });
});

type Notify = (text: string, o?: { action?: string; onAction?: () => void; ttl?: number }) => void;

function Harness({ host, notify, onReload }: { host: ReturnType<typeof fakeHost>; notify: Notify; onReload: () => void }) {
  const s = useDontAllow({ api: host, appName: "Terminal Buddy", notify, reload: onReload });
  return h("div", null,
    h(DontAllowAll, { appName: "Terminal Buddy", grants: host.grants, state: s }),
    h("p", { "data-testid": "held" }, s.held.join(",")),
    s.error ? h("p", { role: "alert" }, s.error) : null);
}

function mountHarness(host: ReturnType<typeof fakeHost>) {
  const notify = vi.fn<Notify>();
  let rerender = () => {};
  const draw = () => act(() => render(h(Harness, { host, notify, onReload: () => rerender() }), root));
  rerender = () => { void Promise.resolve().then(draw); };
  draw();
  return { notify, draw };
}
const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === text);

describe("the press and its one Undo", () => {
  it("strikes every yes given on a request, leaves the install grant, and Undo puts back exactly those lines", async () => {
    const host = fakeHost([grant("g1", "host.pty", "request", "allow", { cwd: "~/src" }), grant("g2", "net.fetch", "request"), grant("g3", "host.fs", "user")]);
    const { notify, draw } = mountHarness(host);
    expect(root.querySelector('[data-testid="dont-allow-stay"]')?.textContent).toContain("Files was allowed when you installed it, so it stays.");
    await act(async () => { must(button("Don't allow any of it"), "press").click(); });
    await flush(); draw();
    expect(host.calls).toEqual(["strike grant:g1", "strike grant:g2"]);
    expect(host.revokeGrant).not.toHaveBeenCalled();
    expect(host.grants.map((g) => g.id)).toEqual(["g3"]);
    expect(notify).toHaveBeenCalledWith("Terminal Buddy can no longer reach Terminal and Network. It asks again next time.", expect.objectContaining({ action: "Undo" }));
    expect(root.querySelector('[data-testid="dont-allow-done"]')?.textContent).toContain("You can undo this for 10 minutes.");
    expect(button("Don't allow any of it")).toBeUndefined();
    expect(root.querySelector('[data-testid="held"]')?.textContent).toBe("host.pty,net.fetch");
    await act(async () => { must(button("Undo"), "undo").click(); });
    await flush(); draw();
    expect(host.calls).toEqual(["strike grant:g1", "strike grant:g2", "restore grant:g1", "restore grant:g2"]);
    expect(host.grants.find((g) => g.id === "g1")?.constraints).toEqual({ cwd: "~/src" });
    expect(notify).toHaveBeenLastCalledWith("Terminal Buddy can reach Terminal and Network again.");
    expect(root.querySelector('[data-testid="dont-allow-done"]')).toBeNull();
    expect(root.querySelector('[data-testid="held"]')?.textContent).toBe("");
  });

  it("the toast's Undo and the line's are one undo: never restored twice", async () => {
    const host = fakeHost([grant("g1", "host.pty", "request")]);
    const { notify, draw } = mountHarness(host);
    await act(async () => { must(button("Don't allow any of it")).click(); });
    await flush(); draw();
    const onAction = must(must(must(notify.mock.calls[0])[1]).onAction);
    await act(async () => { onAction(); button("Undo")?.click(); onAction(); });
    await flush(); draw();
    expect(host.restoreTrust).toHaveBeenCalledTimes(1);
  });

  it("a host without the ledger: nothing is deleted, and the press says so", async () => {
    const host = fakeHost([grant("g1", "host.pty", "request")], { noLedger: true });
    const { notify, draw } = mountHarness(host);
    await act(async () => { must(button("Don't allow any of it")).click(); });
    await flush(); draw();
    expect(host.revokeGrant).not.toHaveBeenCalled();
    expect(host.grants.map((g) => g.id)).toEqual(["g1"]);
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("can't put these permissions back, so nothing more was revoked");
    expect(notify).not.toHaveBeenCalled();
  });

  it("a failure part-way keeps what it struck with its Undo, and says the error", async () => {
    const host = fakeHost([grant("g1", "host.pty", "request"), grant("g2", "net.fetch", "request")], { failOn: "grant:g2" });
    const { draw } = mountHarness(host);
    await act(async () => { must(button("Don't allow any of it")).click(); });
    await flush(); draw();
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("couldn't reach the host");
    expect(root.querySelector('[data-testid="dont-allow-done"]')?.textContent).toContain("can no longer reach Terminal.");
    await act(async () => { must(button("Undo")).click(); });
    await flush(); draw();
    expect(host.calls).toEqual(["strike grant:g1", "strike grant:g2", "restore grant:g1"]);
  });

  it("a refused restore is said, and the rest still comes back", async () => {
    const host = fakeHost([grant("g1", "host.pty", "request"), grant("g2", "net.fetch", "request")]);
    const { notify, draw } = mountHarness(host);
    await act(async () => { must(button("Don't allow any of it")).click(); });
    await flush(); draw();
    host.restoreTrust.mockImplementationOnce(async () => { throw Object.assign(new Error("x"), { detail: { reason: "expired_while_struck" } }); });
    await act(async () => { must(button("Undo")).click(); });
    await flush(); draw();
    expect(notify).toHaveBeenLastCalledWith(expect.stringMatching(/^Put back 1 of 2 permissions\. Terminal Buddy can reach Network again\. That permission ended while it was revoked/));
    expect(host.grants.map((g) => g.id)).toEqual(["g2"]);
  });

  it("after 10 minutes the Undo is gone", async () => {
    vi.useFakeTimers();
    const host = fakeHost([grant("g1", "host.pty", "request")]);
    const { draw } = mountHarness(host);
    await act(async () => { must(button("Don't allow any of it")).click(); await vi.advanceTimersByTimeAsync(0); });
    draw();
    expect(button("Undo")).toBeDefined();
    await act(async () => { await vi.advanceTimersByTimeAsync(DONT_ALLOW_UNDO_MS); });
    draw();
    expect(button("Undo")).toBeUndefined();
    expect(host.restoreTrust).not.toHaveBeenCalled();
  });

  it("nothing to take: no press, even with install grants held", () => {
    mountHarness(fakeHost([grant("g1", "host.pty", "user"), grant("g2", "net.fetch", "request", "deny")]));
    expect(root.querySelector('[data-testid="dont-allow-all"]')).toBeNull();
  });
});

describe("the Library page", () => {
  const app = (grants: Grant[]) => ({
    id: "dev.test.term", version: "1.0.0", scope: { kind: "user" }, enabled: true, required: false, source: "local", sha256: "x", installedAt: 1, dir: "/x",
    manifest: { id: "dev.test.term", name: "Terminal Buddy", version: "1.0.0", publisher: { name: "Lantern" }, views: [], actions: [], capabilities: [{ id: "host.pty" }, { id: "net.fetch" }], settings: [] },
    grants, settings: {},
  });
  const mount = async (grants: Grant[]) => {
    const load = vi.spyOn(api, "app").mockResolvedValue(app(grants) as never);
    vi.spyOn(api, "activity").mockResolvedValue([]);
    act(() => render(h(AppSettings, { appId: "dev.test.term", tree: undefined, onBack: () => {}, openApp: () => {}, toast: () => {}, onGone: () => {} }), root));
    await flush(); await flush();
    return load;
  };
  const cell = (name: string) => root.querySelector<HTMLElement>(`[data-testid="installed-cells"] [data-cell="${name}"]`)?.textContent ?? "";

  it("with the lab off: no press", async () => {
    await mount([grant("g1", "host.pty", "request")]);
    expect(root.querySelector('[data-testid="dont-allow-all"]')).toBeNull();
  });

  it("with the lab on: the press sits in the map's card, strikes through the ledger, and the Undo cell follows it", async () => {
    labTouch.value = true;
    const revokeTrust = vi.spyOn(api, "revokeTrust").mockResolvedValue({ line: {} } as never);
    const revokeGrant = vi.spyOn(api, "revokeGrant");
    const restoreTrust = vi.spyOn(api, "restoreTrust").mockResolvedValue({ line: {} } as never);
    const load = await mount([grant("g1", "host.pty", "request"), grant("g2", "net.fetch", "user")]);
    const box = must(root.querySelector<HTMLElement>('[data-testid="dont-allow-all"]'), "press");
    expect(must(box.closest(".card"), "map card").querySelector('[data-testid="capability-map"]')).not.toBeNull();
    expect(box.textContent).toContain("Network was allowed when you installed it, so it stays.");
    load.mockResolvedValue(app([grant("g2", "net.fetch", "user")]) as never);
    await act(async () => { must(button("Don't allow any of it"), "press").click(); });
    await flush(); await flush();
    expect(revokeTrust).toHaveBeenCalledTimes(1);
    expect(revokeTrust).toHaveBeenCalledWith("grant:g1");
    expect(revokeGrant).not.toHaveBeenCalled();
    expect(cell("undo")).toContain("Undo for 10 minutes");
    // Round fifty-nine: the area the press took can come back on its own from its tile, and the cell says so.
    expect(cell("undo")).toContain("Terminal can still come back: press its tile again");
    load.mockResolvedValue(app([grant("g1", "host.pty", "request"), grant("g2", "net.fetch", "user")]) as never);
    await act(async () => { must(root.querySelector<HTMLButtonElement>('[data-testid="dont-allow-done"] button'), "undo").click(); });
    await flush(); await flush();
    expect(restoreTrust).toHaveBeenCalledWith("grant:g1");
    expect(root.querySelector('[data-testid="dont-allow-done"]')).toBeNull();
  });
});
