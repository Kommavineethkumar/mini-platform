// @vitest-environment happy-dom
// Round two hundred and sixty-two: the Granted table's Revoke in an app's settings. With What it can touch on, a grant given on a
// request (a Trust line, `grant:<id>`) is struck through the Trust ledger as the map strikes it (`revokeOneGrant`), never deleted
// outright, so the ledger can restore that very grant for 30 days. An install grant, and every grant on a host without the
// ledger (it answers 404), is deleted as before; with the lab off the table deletes as before (library.touchUndo.ui.test.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Grant } from "@mini/types";
import { api } from "../../api/client";
import { AppSettings } from "../library/AppSettings";
import { REVOKED_RESTORABLE, revokeOneGrant } from "../common/touchMap";
import { labTouch, resetLabsForTest } from "../../state/labs";

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root); resetLabsForTest();
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); resetLabsForTest(); });

function must<T>(v: T | null | undefined): T { if (v == null) throw new Error("missing"); return v; }
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

const grant = (id: string, capability: string, grantedBy: string): Grant =>
  ({ id, appId: "dev.test.term", capability, constraints: {}, scope: { kind: "user" }, decision: "allow", grantedBy, createdAt: 1, expiresAt: 9e15 }) as Grant;

/**
 * A host that keeps grants and the ledger's struck lines like crates/mini-host/src/trust.rs: striking a `request` grant keeps it
 * whole, restoring re-inserts that very grant; any other line is 404. Every call is recorded.
 */
function fakeHost(initial: Grant[], o: { ledger?: boolean } = {}) {
  let grants = [...initial];
  const stones = new Map<string, Grant>();
  const calls: string[] = [];
  const host = {
    get grants() { return grants; },
    calls,
    revokeGrant: vi.fn(async (id: string) => { calls.push(`delete ${id}`); grants = grants.filter((g) => g.id !== id); return {}; }),
    revokeTrust: vi.fn(async (line: string) => {
      calls.push(`strike ${line}`);
      const g = o.ledger === false ? undefined : grants.find((x) => `grant:${x.id}` === line && x.grantedBy === "request");
      if (!g) throw Object.assign(new Error("No such line."), { status: 404 });
      stones.set(line, g); grants = grants.filter((x) => x !== g);
      return { line: {} };
    }),
    restoreTrust: vi.fn(async (line: string) => {
      calls.push(`restore ${line}`);
      const g = stones.get(line);
      if (!g) throw Object.assign(new Error("There is no struck line to restore."), { status: 404 });
      stones.delete(line); grants = [...grants, g];
      return { line: {} };
    }),
  };
  return host;
}

const appWith = (grants: () => Grant[]) => () => ({
  id: "dev.test.term", version: "1.0.0", scope: { kind: "user" }, enabled: true, required: false, source: "local", sha256: "x", installedAt: 1, dir: "/x",
  manifest: { id: "dev.test.term", name: "Terminal Buddy", version: "1.0.0", publisher: { name: "Lantern" }, views: [], actions: [], capabilities: [{ id: "host.pty", reason: "Run your build" }, { id: "net.fetch", reason: "Fetch builds" }], settings: [] },
  grants: grants(), settings: {},
});

const mountPage = async (host: ReturnType<typeof fakeHost>) => {
  vi.spyOn(api, "app").mockImplementation((async () => appWith(() => host.grants)()) as never);
  vi.spyOn(api, "activity").mockResolvedValue([]);
  vi.spyOn(api, "revokeGrant").mockImplementation(host.revokeGrant as never);
  vi.spyOn(api, "revokeTrust").mockImplementation(host.revokeTrust as never);
  vi.spyOn(api, "restoreTrust").mockImplementation(host.restoreTrust as never);
  const toast = vi.fn();
  act(() => render(h(AppSettings, { appId: "dev.test.term", tree: undefined, onBack: () => {}, openApp: () => {}, toast, onGone: () => {} }), root));
  await flush(); await flush();
  return toast;
};
/** The table's own Revoke on the row for `cap` (the map's tiles and Don't allow any of it are other controls). */
const tableRevoke = (cap: string) => {
  const row = must([...root.querySelectorAll("table tr")].find((r) => r.querySelector(`[title="${cap}"]`)));
  return must([...row.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Revoke"));
};
const press = async (b: HTMLButtonElement) => { await act(async () => { b.click(); }); await flush(); await flush(); };

describe("the Granted table's Revoke with What it can touch on", () => {
  beforeEach(() => { labTouch.value = true; });

  it("strikes a grant given on a request through the ledger, and the ledger can restore that very grant", async () => {
    const host = fakeHost([grant("g1", "host.pty", "request"), grant("g2", "net.fetch", "user")]);
    const toast = await mountPage(host);
    await press(tableRevoke("host.pty"));
    expect(host.calls).toEqual(["strike grant:g1"]);
    expect(host.revokeGrant).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith(REVOKED_RESTORABLE);
    expect(REVOKED_RESTORABLE).toContain("What you've allowed");
    // The row stays and says what is true now, with Allow in place of Revoke.
    const row = must([...root.querySelectorAll("table tr")].find((r) => r.querySelector('[title="host.pty"]')));
    expect(row.textContent).toContain("Not allowed");
    expect([...row.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Allow"]);
    // Restore in the ledger puts back exactly that grant.
    await host.restoreTrust("grant:g1");
    expect(host.grants.find((g) => g.id === "g1")).toEqual(grant("g1", "host.pty", "request"));
  });

  it("deletes an install grant as before, with the same words", async () => {
    const host = fakeHost([grant("g1", "host.pty", "request"), grant("g2", "net.fetch", "user")]);
    const toast = await mountPage(host);
    await press(tableRevoke("net.fetch"));
    expect(host.calls).toEqual(["delete g2"]);
    expect(host.revokeTrust).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith("Permission revoked");
  });

  it("deletes a request grant on a host without the ledger (404), as the map does", async () => {
    const host = fakeHost([grant("g1", "host.pty", "request")], { ledger: false });
    const toast = await mountPage(host);
    await press(tableRevoke("host.pty"));
    expect(host.calls).toEqual(["strike grant:g1", "delete g1"]);
    expect(toast).toHaveBeenCalledWith("Permission revoked");
  });

  it("a strike that fails otherwise is said and nothing is deleted", async () => {
    const host = fakeHost([grant("g1", "host.pty", "request")]);
    host.revokeTrust.mockImplementationOnce(async () => { throw Object.assign(new Error("Mini couldn't revoke that permission."), { status: 500 }); });
    const toast = await mountPage(host);
    await press(tableRevoke("host.pty"));
    expect(host.revokeGrant).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
    expect(root.querySelector('[role="alert"]')).not.toBeNull();
    expect(host.grants.map((g) => g.id)).toEqual(["g1"]);
  });
});

describe("revokeOneGrant", () => {
  it("answers the struck line for a request grant and nothing for a deleted one", async () => {
    const host = fakeHost([grant("g1", "host.pty", "request"), grant("g2", "net.fetch", "user"), grant("g3", "net.fetch", "dev")]);
    expect(await revokeOneGrant(host, grant("g1", "host.pty", "request"))).toBe("grant:g1");
    expect(await revokeOneGrant(host, grant("g2", "net.fetch", "user"))).toBeUndefined();
    expect(await revokeOneGrant(host, grant("g3", "net.fetch", "dev"))).toBeUndefined();
    expect(host.calls).toEqual(["strike grant:g1", "delete g2", "delete g3"]);
  });
});
