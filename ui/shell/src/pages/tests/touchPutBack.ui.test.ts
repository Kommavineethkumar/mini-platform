// @vitest-environment happy-dom
// Lab "What it can touch", round fifty-five: one put-back, wherever you revoked it (portal.html#touch, Installed: "Undo for
// 10 minutes (tick it again)"). A revoke Mini can put back is kept for 10 minutes in the window's memory, shared by the
// app's Library page and Settings' across-apps map: it survives leaving the page, a revoke made on one place shows on the
// other, and either puts back exactly what that press took, once. It never grants: a capability held again by a newer yes,
// or put back another way, drops its put-back, and another context never sees it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { CapabilityRequest, Grant, InstalledApp } from "@mini/types";
import { api } from "../../api/client";
import { AppSettings } from "../library/AppSettings";
import { TouchAcross, putBackRowText } from "../settings/PrivacyTouch";
import { TILE_UNDO_MS, TOUCH_UNDO_MS, type MapRevoke } from "../common/touchMap";
import { keepPutBack, putBack, putBacks, putBacksFor, resetPutBacksForTest, standing } from "../common/touchPutBack";
import { labTouch, resetLabsForTest } from "../../state/labs";
import { contexts } from "../../state/store";

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root); resetLabsForTest(); resetPutBacksForTest();
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); vi.useRealTimers();
  resetLabsForTest(); resetPutBacksForTest(); contexts.value = null;
});

function must<T>(v: T | null | undefined): T { if (v == null) throw new Error("missing"); return v; }
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const ticks = async () => { await act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); }); };
const q = <T extends Element = HTMLElement>(s: string) => root.querySelector<T>(s);
const tile = (id: string) => must(q<HTMLElement>(`.cmap-tile[data-cap="${id}"]`));
const byLabel = (label: string) => must([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label") === label));

const grant = (id: string, appId: string, capability: string, grantedBy = "request", decision: Grant["decision"] = "allow"): Grant =>
  ({ id, appId, capability, constraints: { cwd: "~/src" }, scope: { kind: "user" }, decision, grantedBy, createdAt: 1, expiresAt: 9e15 }) as Grant;
const installed = (id: string, name: string, caps: string[]): InstalledApp =>
  ({ id, version: "1.0.0", manifest: { id, name, version: "1.0.0", publisher: { name: "Lantern" }, views: [], actions: [], settings: [], capabilities: caps.map((c) => ({ id: c }) as CapabilityRequest) },
    scope: { kind: "user" }, enabled: true, required: false, source: "local", sha256: "x", installedAt: 1, dir: "/x" }) as unknown as InstalledApp;

const APPS = [installed("dev.mini.voice", "Voice", ["device.microphone"]), installed("dev.lumen.term", "Terminal Buddy", ["host.pty", "net.fetch"])];

/** One host for both pages, like crates/mini-host/src/trust.rs: a struck `request` grant is kept whole and restored as itself. */
function fakeHost(initial: Grant[]) {
  let live = [...initial];
  const stones = new Map<string, Grant>();
  const calls: string[] = [];
  const host = {
    get live() { return live; },
    set live(g: Grant[]) { live = g; },
    calls,
    apps: vi.fn(async () => APPS),
    grants: vi.fn(async () => live),
    activity: vi.fn(async () => []),
    revokeGrant: vi.fn(async (id: string) => { calls.push(`delete ${id}`); live = live.filter((g) => g.id !== id); }),
    revokeTrust: vi.fn(async (line: string) => {
      calls.push(`strike ${line}`);
      const g = live.find((x) => `grant:${x.id}` === line && x.grantedBy === "request");
      if (!g) throw Object.assign(new Error("No such line."), { status: 404 });
      stones.set(line, g); live = live.filter((x) => x !== g);
    }),
    restoreTrust: vi.fn(async (line: string) => {
      calls.push(`restore ${line}`);
      const g = stones.get(line);
      if (!g) throw Object.assign(new Error("There is no struck line to restore."), { status: 404 });
      stones.delete(line); live = [...live, g];
    }),
  };
  // The Library page reads the shared client: route it to the same host.
  vi.spyOn(api, "app").mockImplementation(async (id: string) => {
    const a = must(APPS.find((x) => x.id === id));
    return { ...a, grants: live.filter((g) => g.appId === id), settings: {} } as never;
  });
  vi.spyOn(api, "activity").mockImplementation(host.activity as never);
  vi.spyOn(api, "revokeTrust").mockImplementation(host.revokeTrust as never);
  vi.spyOn(api, "restoreTrust").mockImplementation(host.restoreTrust as never);
  vi.spyOn(api, "revokeGrant").mockImplementation(host.revokeGrant as never);
  return host;
}

async function mountLibrary(appId: string) {
  act(() => render(h(AppSettings, { appId, tree: undefined, onBack: () => {}, openApp: () => {}, toast: () => {}, onGone: () => {} }), root));
  await flush(); await flush();
}
async function mountSettings(host: ReturnType<typeof fakeHost>, notify = vi.fn()) {
  act(() => render(h(TouchAcross, { api: host as never, notify, navigate: vi.fn() }), root));
  await flush();
  return notify;
}
const leave = () => act(() => render(null, root));

const rev = (struck: string[], capability = "host.pty", deleted: string[] = []): MapRevoke => ({ capability, struck, deleted, undoable: struck.length > 0 && deleted.length === 0 });

describe("the window's put-backs", () => {
  it("keeps only a revoke Mini can put back, for 10 minutes, one per app and capability", () => {
    vi.useFakeTimers();
    expect(keepPutBack({ appId: "a", appName: "A", r: rev([], "host.pty", ["g1"]) })).toBeUndefined();
    const first = must(keepPutBack({ appId: "a", appName: "A", r: rev(["grant:g1"]) }));
    const second = must(keepPutBack({ appId: "a", appName: "A", r: rev(["grant:g2"]) }));
    expect(putBacks.value.map((p) => p.r)).toEqual([second.r]);
    expect(first.until - Date.now()).toBe(TILE_UNDO_MS);
    act(() => { vi.advanceTimersByTime(TILE_UNDO_MS - 1); });
    expect(putBacksFor("a", [])).toHaveLength(1);
    act(() => { vi.advanceTimersByTime(2); });
    expect(putBacks.value).toEqual([]);
  });

  it("stands right after the press, drops for a newer yes, for a grant put back another way, and in another context", () => {
    contexts.value = { local: [], accounts: [], active: { workspace: "personal" } } as never;
    const p = must(keepPutBack({ appId: "a", appName: "A", r: rev(["grant:g1"]) }));
    // A page that has not read the grants again since the press still holds g1: that is not a put-back.
    expect(standing(p, [grant("g1", "a", "host.pty")])).toBe(true);
    expect(standing(p, [])).toBe(true);
    // Read gone once, then g1 is back: it was put back from the Trust ledger, so nothing is offered here.
    expect(standing(p, [grant("g1", "a", "host.pty")])).toBe(false);
    // A newer yes holds it again.
    const p2 = must(keepPutBack({ appId: "b", appName: "B", r: rev(["grant:g5"]) }));
    expect(standing(p2, [grant("g9", "b", "host.pty")])).toBe(false);
    expect(standing(p2, [grant("g9", "b", "host.pty", "request", "deny")])).toBe(true);
    // Another workspace never sees it.
    contexts.value = { local: [], accounts: [], active: { workspace: "ws_eng" } } as never;
    expect(standing(p2, [])).toBe(false);
    expect(putBacksFor(undefined, [])).toEqual([]);
  });

  it("puts back exactly the struck lines, once, and never over a newer yes", async () => {
    const restoreTrust = vi.fn(async () => undefined);
    const r = rev(["grant:g1", "grant:g2"]);
    keepPutBack({ appId: "a", appName: "Terminal Buddy", r });
    expect(await putBack({ restoreTrust }, { appName: "Terminal Buddy", r }, [])).toEqual({ said: "Terminal Buddy can reach Terminal again", back: "host.pty" });
    expect(restoreTrust.mock.calls).toEqual([["grant:g1"], ["grant:g2"]]);
    expect(await putBack({ restoreTrust }, { appName: "Terminal Buddy", r }, [])).toBeUndefined();
    expect(restoreTrust).toHaveBeenCalledTimes(2);
    expect(putBacks.value).toEqual([]);
    const r2 = rev(["grant:g3"]);
    keepPutBack({ appId: "a", appName: "Terminal Buddy", r: r2 });
    expect(await putBack({ restoreTrust }, { appName: "Terminal Buddy", r: r2 }, [grant("g7", "a", "host.pty")]))
      .toEqual({ said: "Terminal Buddy can already reach Terminal again, from a newer yes" });
    expect(restoreTrust).toHaveBeenCalledTimes(2);
  });

  it("says until when a row can be put back", () => {
    expect(putBackRowText()).toBe("Revoked. You can put it back.");
    expect(putBackRowText(Date.UTC(2026, 0, 1, 15, 42))).toMatch(/^Revoked\. You can put it back until .+\.$/);
  });
});

describe("on an app's Library page", () => {
  it("a revoked tile can still be put back after leaving the page and coming back", async () => {
    labTouch.value = true;
    const host = fakeHost([grant("g1", "dev.lumen.term", "host.pty"), grant("g2", "dev.lumen.term", "net.fetch")]);
    await mountLibrary("dev.lumen.term");
    await act(async () => { tile("host.pty").click(); });
    await flush(); await flush();
    expect(host.calls).toEqual(["strike grant:g1"]);
    leave();
    await mountLibrary("dev.lumen.term");
    const t = tile("host.pty");
    expect(t.tagName).toBe("BUTTON");
    expect(t.hasAttribute("data-revoked")).toBe(true);
    expect(t.querySelector(".sr-only")?.textContent).toMatch(/Press to put it back, until /);
    await act(async () => { t.click(); });
    await flush(); await flush();
    expect(host.calls).toEqual(["strike grant:g1", "restore grant:g1"]);
    expect(host.live.find((g) => g.id === "g1")?.constraints).toEqual({ cwd: "~/src" });
    expect(tile("host.pty").dataset.state).toBe("lit");
    expect(host.revokeGrant).not.toHaveBeenCalled();
  });

  it("an install grant has no put-back after leaving: its tile stays, Not allowed, and a press asks to allow it", async () => {
    labTouch.value = true;
    const host = fakeHost([grant("g1", "dev.lumen.term", "host.pty", "user")]);
    await mountLibrary("dev.lumen.term");
    await act(async () => { tile("host.pty").click(); });
    await flush(); await flush();
    expect(host.calls).toEqual(["delete g1"]);
    leave();
    await mountLibrary("dev.lumen.term");
    expect(tile("host.pty").tagName).toBe("BUTTON");
    expect(tile("host.pty").dataset.state).toBe("off");
    expect(tile("host.pty").hasAttribute("data-revoked")).toBe(false);
    expect(tile("host.pty").textContent).toContain("Not allowed");
    expect(putBacks.value).toEqual([]);
  });
});

describe("on Settings, What your apps can touch", () => {
  it("a row can be put back for 10 minutes, not 10 seconds", async () => {
    const host = fakeHost([grant("g3", "dev.mini.voice", "device.microphone"), grant("g5", "dev.lumen.term", "host.pty")]);
    const notify = await mountSettings(host);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    act(() => { tile("device.microphone").click(); });
    await act(async () => { byLabel("Revoke Microphone for Voice").click(); });
    await ticks(); await ticks();
    expect(host.calls).toEqual(["strike grant:g3"]);
    expect(notify).toHaveBeenCalledWith("Voice can no longer reach Microphone", expect.objectContaining({ action: "Undo", ttl: TOUCH_UNDO_MS }));
    act(() => { vi.advanceTimersByTime(TOUCH_UNDO_MS * 6); });
    const row = must(q('[data-testid="touch-revoked"][data-app="dev.mini.voice"]'));
    expect(row.textContent).toMatch(/Revoked\. You can put it back until /);
    // The picked tile's own list says it, so the list of recent revokes does not say it twice.
    expect(q('[data-testid="touch-put-backs"]')).toBeNull();
    // The picked tile's own list says it, so the list of recent revokes does not say it twice.
    expect(q('[data-testid="touch-put-backs"]')).toBeNull();
    await act(async () => { byLabel("Undo: allow Microphone for Voice again").click(); });
    await ticks(); await ticks();
    expect(host.calls).toEqual(["strike grant:g3", "restore grant:g3"]);
    expect(notify).toHaveBeenLastCalledWith("Voice can reach Microphone again");
  });

  it("after 10 minutes the row goes and nothing can be put back", async () => {
    const host = fakeHost([grant("g3", "dev.mini.voice", "device.microphone")]);
    const notify = await mountSettings(host);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    act(() => { tile("device.microphone").click(); });
    await act(async () => { byLabel("Revoke Microphone for Voice").click(); });
    await ticks(); await ticks();
    act(() => { vi.advanceTimersByTime(TILE_UNDO_MS + 10); });
    expect(q('[data-testid="touch-revoked"]')).toBeNull();
    expect(q('[data-testid="touch-put-backs"]')).toBeNull();
    // The toast's Undo, pressed late, still restores nothing beyond the one press; here it is past its own window too.
    expect(host.calls).toEqual(["strike grant:g3"]);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("a revoke on Settings shows on the app's Library page, and one put-back serves both", async () => {
    labTouch.value = true;
    const host = fakeHost([grant("g5", "dev.lumen.term", "host.pty"), grant("g6", "dev.lumen.term", "net.fetch")]);
    const notify = await mountSettings(host);
    act(() => { tile("host.pty").click(); });
    await act(async () => { byLabel("Revoke Terminal for Terminal Buddy").click(); });
    await flush();
    const onAction = must(must(notify.mock.calls[0])[1]).onAction as () => void;
    leave();
    await mountLibrary("dev.lumen.term");
    const t = tile("host.pty");
    expect(t.hasAttribute("data-revoked")).toBe(true);
    await act(async () => { t.click(); });
    await flush(); await flush();
    expect(host.calls).toEqual(["strike grant:g5", "restore grant:g5"]);
    // The Settings toast's Undo for the same press, pressed now, puts back nothing more.
    await act(async () => { onAction(); });
    await flush();
    expect(host.calls).toEqual(["strike grant:g5", "restore grant:g5"]);
    expect(host.live.filter((g) => g.capability === "host.pty")).toHaveLength(1);
  });

  it("a revoke on an app's page is listed under Revoked in the last 10 minutes, with its Undo", async () => {
    labTouch.value = true;
    const host = fakeHost([grant("g5", "dev.lumen.term", "host.pty"), grant("g3", "dev.mini.voice", "device.microphone")]);
    await mountLibrary("dev.lumen.term");
    await act(async () => { tile("host.pty").click(); });
    await flush(); await flush();
    leave();
    await mountSettings(host);
    const list = must(q('[data-testid="touch-put-backs"]'));
    const row = must(list.querySelector('[data-testid="touch-put-back"]'));
    expect(row.getAttribute("data-app")).toBe("dev.lumen.term");
    expect(row.textContent).toMatch(/^Terminal Buddy can no longer reach Terminal\.You can put it back until /);
    expect(tile("host.pty").dataset.state).toBe("dim");
    await act(async () => { byLabel("Undo: allow Terminal for Terminal Buddy again").click(); });
    await flush();
    expect(host.calls).toEqual(["strike grant:g5", "restore grant:g5"]);
    expect(q('[data-testid="touch-put-backs"]')).toBeNull();
    expect(tile("host.pty").dataset.state).toBe("lit");
  });

  it("a put-back made in another workspace is not shown here", async () => {
    labTouch.value = true;
    contexts.value = { local: [], accounts: [], active: { workspace: "personal" } } as never;
    const host = fakeHost([grant("g5", "dev.lumen.term", "host.pty")]);
    await mountLibrary("dev.lumen.term");
    await act(async () => { tile("host.pty").click(); });
    await flush(); await flush();
    leave();
    contexts.value = { local: [], accounts: [], active: { workspace: "ws_eng" } } as never;
    await mountSettings(host);
    expect(q('[data-testid="touch-put-backs"]')).toBeNull();
  });

  it("never calls anything that grants", async () => {
    labTouch.value = true;
    const host = fakeHost([grant("g5", "dev.lumen.term", "host.pty")]);
    const calls: string[] = [];
    vi.mocked(globalThis.fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${String(input)}`);
      return new Response(null, { status: 404 });
    });
    await mountLibrary("dev.lumen.term");
    await act(async () => { tile("host.pty").click(); });
    await flush(); await flush();
    leave();
    await mountSettings(host);
    await act(async () => { byLabel("Undo: allow Terminal for Terminal Buddy again").click(); });
    await flush();
    expect(host.calls).toEqual(["strike grant:g5", "restore grant:g5"]);
    expect(calls.filter((c) => /^(POST|PUT|PATCH)/.test(c) && /grant|rule|install/.test(c))).toEqual([]);
  });
});
