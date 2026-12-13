// @vitest-environment happy-dom
// Lab "What it can touch", round one hundred and three: the record of what was taken back, on Settings' across-apps map.
// Round one hundred kept a record in the window's memory of each revoke made from a map (when, and whether the app heard it),
// but only an app's own map showed it. Now Settings, What your apps can touch, says on a tile which apps it was taken back
// from and when, even once no app reaches it; picking that tile lists each such app with what it heard. It only shows: it
// never grants, revokes or puts back, and it goes with the record (put back, a newer yes, a day, another context).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { createMini } from "@mini/sdk";
import type { CapabilityRequest, Grant, InstalledApp } from "@mini/types";
import { api } from "../../api/client";
import { AppSettings } from "../library/AppSettings";
import { TouchAcross } from "../settings/PrivacyTouch";
import { TILE_UNDO_MS, type MapRevoke } from "../common/touchMap";
import { resetPutBacksForTest } from "../common/touchPutBack";
import { noteTaken, resetTakenForTest, taken, takenAcross, takenAcrossText, takenToldText } from "../common/touchTaken";
import { clock } from "../common/format";
import { markReady, post, registerFrame } from "../../frame/bridge";
import { labTouch, resetLabsForTest } from "../../state/labs";
import { contexts } from "../../state/store";

const VOICE = "dev.mini.voice";
const MEET = "dev.okra.meet";
const TERM = "dev.lumen.term";
const regs: { unregister(): void }[] = [];
let root: HTMLElement;

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  resetLabsForTest(); resetPutBacksForTest(); resetTakenForTest(); labTouch.value = true;
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); regs.splice(0).forEach((r) => { r.unregister(); });
  vi.restoreAllMocks(); vi.useRealTimers(); resetLabsForTest(); resetPutBacksForTest(); resetTakenForTest(); contexts.value = null;
});

function must<T>(v: T | null | undefined): T { if (v == null) throw new Error("missing"); return v; }
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const ticks = async () => { await act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); }); };
const q = <T extends Element = HTMLElement>(s: string) => root.querySelector<T>(s);
const tile = (id: string) => must(q<HTMLElement>(`.cmap-tile[data-cap="${id}"]`));
const record = (id: string) => tile(id).querySelector('[data-testid="cmap-taken"]')?.textContent ?? null;
const byLabel = (label: string) => must([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label") === label));

const grant = (id: string, appId: string, capability: string, grantedBy = "request", decision: Grant["decision"] = "allow"): Grant =>
  ({ id, appId, capability, constraints: {}, scope: { kind: "user" }, decision, grantedBy, createdAt: 1, expiresAt: 9e15 }) as Grant;
const installed = (id: string, name: string, caps: string[]): InstalledApp =>
  ({ id, version: "1.0.0", manifest: { id, name, version: "1.0.0", publisher: { name: "Lantern" }, views: [], actions: [], settings: [], capabilities: caps.map((c) => ({ id: c }) as CapabilityRequest) },
    scope: { kind: "user" }, enabled: true, required: false, source: "local", sha256: "x", installedAt: 1, dir: "/x" }) as unknown as InstalledApp;
const rev = (struck: string[], capability = "device.microphone"): MapRevoke => ({ capability, struck, deleted: [], undoable: struck.length > 0 });

const APPS = [
  installed(MEET, "Meeting Notes", ["device.microphone"]),
  installed(VOICE, "Voice", ["device.microphone"]),
  installed(TERM, "Terminal Buddy", ["host.pty", "net.fetch"]),
];

/** One host for Settings and the Library page: a struck `request` grant is kept whole and restored as itself; nothing grants. */
function fakeHost(initial: Grant[]) {
  let live = [...initial];
  const stones = new Map<string, Grant>();
  const calls: string[] = [];
  const host = {
    get live() { return live; },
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
    createTrustLine: vi.fn(async () => { throw new Error("never"); }),
  };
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

async function mountSettings(host: ReturnType<typeof fakeHost>) {
  const notify = vi.fn();
  const navigate = vi.fn();
  act(() => render(h(TouchAcross, { api: host as never, notify, navigate }), root));
  await flush();
  return { notify, navigate };
}

/** A view of the app running the real SDK, registered with the real bridge (as touchTaken.ui.test.ts). */
async function sdkView(appId: string) {
  const appListeners = new Set<(d: unknown, fromParent: boolean) => void>();
  const win = { postMessage: (m: unknown) => { queueMicrotask(() => appListeners.forEach((cb) => { cb(m, true); })); } } as unknown as Window;
  const init = { hostUrl: "http://127.0.0.1:7410", token: "tok_0123456789abcdef", app: { id: appId, version: "1.0.0" }, view: { id: "main", instance: "i1", slot: "pane" }, context: { workspace: "local:ws" }, settings: {}, theme: "light" };
  const r = registerFrame({
    itemId: `${appId}-sdk`, appId, win, hostOrigin: "http://127.0.0.1:7410",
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
}

describe("what the across map says", () => {
  const at = new Date(2026, 11, 13, 15, 32).getTime();
  it("names the app, when, and what it heard; for several apps, who and the latest time", () => {
    const hm = clock(at);
    expect(takenToldText({ appName: "Voice", told: true })).toBe("Voice was told at once.");
    expect(takenToldText({ appName: "Voice", told: false })).toBe("Nothing open in Voice heard it, so Voice finds out the next time it tries.");
    expect(takenToldText({ appName: "Voice" })).toBe("Telling Voice…");
    expect(takenAcrossText([], at)).toBeUndefined();
    expect(takenAcrossText([{ appName: "Voice", at, told: true }], at + 60_000)).toBe(`Taken back from Voice today at ${hm}. Voice was told at once.`);
    expect(takenAcrossText([{ appName: "Voice", at, told: false }], at + 86_400_000))
      .toBe(`Taken back from Voice yesterday at ${hm}. Nothing open in Voice heard it, so Voice finds out the next time it tries.`);
    expect(takenAcrossText([{ appName: "Meeting Notes", at: at - 3_600_000, told: true }, { appName: "Voice", at, told: false }], at + 60_000))
      .toBe(`Taken back from Meeting Notes and Voice, most recently today at ${hm}.`);
    const four = ["A", "B", "C", "D"].map((appName) => ({ appName, at, told: true }));
    expect(takenAcrossText(four, at)).toBe(`Taken back from A, B and 2 more, most recently today at ${hm}.`);
  });

  it("reads every app's standing records by area, sorted by name, leaving out an app still read as holding it", () => {
    noteTaken({ appId: VOICE, appName: "Voice", r: rev(["grant:g3"]) }, undefined);
    noteTaken({ appId: MEET, appName: "Meeting Notes", r: rev(["grant:g1"]) }, undefined);
    noteTaken({ appId: TERM, appName: "Terminal Buddy", r: rev(["grant:g5"], "host.pty") }, undefined);
    // An app not on the map (another context's) is never read.
    noteTaken({ appId: "dev.elsewhere", appName: "Elsewhere", r: rev(["grant:g9"]) }, undefined);
    const all = takenAcross([VOICE, MEET, TERM], [], () => false);
    expect(Object.keys(all).sort()).toEqual(["device.microphone", "host.pty"]);
    expect(must(all["device.microphone"]).map((t) => t.appName)).toEqual(["Meeting Notes", "Voice"]);
    // Voice read as holding the microphone (a page that has not read the grants again since): its record is left out.
    const held = takenAcross([VOICE, MEET, TERM], [], (appId, cap) => appId === VOICE && cap === "device.microphone");
    expect(must(held["device.microphone"]).map((t) => t.appName)).toEqual(["Meeting Notes"]);
    // A newer yes for Voice ends its record for good.
    const again = takenAcross([VOICE], [grant("g10", VOICE, "device.microphone")], () => false);
    expect(again).toEqual({});
    expect(takenAcross([VOICE], [], () => false)).toEqual({});
  });

  it("reads nothing with no records", () => {
    expect(takenAcross([VOICE], [], () => false)).toEqual({});
    expect(taken.value).toEqual([]);
  });
});

describe("on Settings, What your apps can touch", () => {
  it("a tile another app still reaches says whom it was taken back from, and the list says what it heard", async () => {
    const host = fakeHost([grant("g1", MEET, "device.microphone", "user"), grant("g3", VOICE, "device.microphone")]);
    await mountSettings(host);
    expect(record("device.microphone")).toBeNull();
    act(() => { tile("device.microphone").click(); });
    await act(async () => { byLabel("Revoke Microphone for Voice").click(); });
    await flush(); await flush();
    expect(host.calls).toEqual(["strike grant:g3"]);
    // Meeting Notes still reaches it, so the tile stays lit and says both who can and whom it was taken back from.
    expect(tile("device.microphone").dataset.state).toBe("lit");
    expect(tile("device.microphone").querySelector('[data-testid="cmap-who"]')?.textContent).toBe("Meeting Notes");
    expect(record("device.microphone")).toMatch(/^Taken back from Voice today at .+\. Nothing open in Voice heard it, so Voice finds out the next time it tries\.$/);
    // While it can still be put back, Voice's row says so and what it heard, with Undo.
    const row = must(q('[data-testid="touch-revoked"][data-app="dev.mini.voice"]'));
    expect(row.textContent).toMatch(/Revoked\. You can put it back until .+\. Nothing open in Voice heard it/);
    expect(q('[data-testid="touch-taken"]')).toBeNull();
  });

  it("after the put-back's 10 minutes, the app keeps a row saying when and what it heard, with Open, not 'not allowed now'", async () => {
    const host = fakeHost([grant("g1", MEET, "device.microphone", "user"), grant("g3", VOICE, "device.microphone")]);
    const { navigate } = await mountSettings(host);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    act(() => { tile("device.microphone").click(); });
    await act(async () => { byLabel("Revoke Microphone for Voice").click(); });
    await ticks(); await ticks();
    act(() => { vi.advanceTimersByTime(TILE_UNDO_MS + 10); });
    vi.useRealTimers();
    expect(q('[data-testid="touch-revoked"]')).toBeNull();
    const row = must(q('[data-testid="touch-taken"][data-app="dev.mini.voice"]'));
    expect(row.textContent).toMatch(/^VoiceTaken back today at .+\. Nothing open in Voice heard it/);
    expect(row.querySelector('button[aria-label^="Revoke"], button[aria-label^="Undo"]')).toBeNull();
    expect(q('[data-testid="touch-refused"]')).toBeNull();
    act(() => { byLabel("Open Voice's page in the Library").click(); });
    expect(navigate).toHaveBeenCalledWith("library", { appId: VOICE });
    expect(host.calls).toEqual(["strike grant:g3"]);
  });

  it("an area no app reaches now still says so, can be picked, and lists the app; the open app was told at once", async () => {
    await sdkView(VOICE);
    const host = fakeHost([grant("g3", VOICE, "device.microphone")]);
    await mountSettings(host);
    act(() => { tile("device.microphone").click(); });
    await act(async () => { byLabel("Revoke Microphone for Voice").click(); });
    await vi.waitFor(() => { expect(tile("device.microphone").dataset.state).toBe("dim"); });
    await vi.waitFor(() => { expect(record("device.microphone")).toMatch(/Voice was told at once\.$/); });
    // The list stays open on the area picked for the revoke; close it, so a press below picks the dim tile afresh.
    act(() => { tile("device.microphone").click(); });
    const t = tile("device.microphone");
    expect(t.dataset.state).toBe("dim");
    expect(t.tagName).toBe("BUTTON");
    expect(t.hasAttribute("data-taken")).toBe(true);
    expect(t.textContent).toContain("Press to see what each app heard.");
    expect(record("device.microphone")).toMatch(/^Taken back from Voice today at .+\. Voice was told at once\.$/);
    expect(q(".cmap-foot")?.textContent).toContain("Press an area that was taken back to see what each app heard.");
    // A press only picks it: the list opens and nothing is asked of the host.
    act(() => { t.click(); });
    expect(t.getAttribute("aria-pressed")).toBe("true");
    const panel = must(q('[data-testid="touch-picked"]'));
    expect(panel.textContent).toContain("No app can reach Microphone now");
    expect(must(panel.querySelector('[data-testid="touch-revoked"]')).textContent).toMatch(/Voice was told at once\./);
    expect(host.calls).toEqual(["strike grant:g3"]);
    // A dim tile with nothing taken back is still not a button.
    expect(tile("vault").tagName).toBe("DIV");
  });

  it("putting it back ends the record here: the tile lights again and says nothing of it", async () => {
    const host = fakeHost([grant("g3", VOICE, "device.microphone")]);
    await mountSettings(host);
    act(() => { tile("device.microphone").click(); });
    await act(async () => { byLabel("Revoke Microphone for Voice").click(); });
    await flush(); await flush();
    expect(record("device.microphone")).not.toBeNull();
    await act(async () => { byLabel("Undo: allow Microphone for Voice again").click(); });
    await flush(); await flush();
    expect(host.calls).toEqual(["strike grant:g3", "restore grant:g3"]);
    expect(tile("device.microphone").dataset.state).toBe("lit");
    expect(record("device.microphone")).toBeNull();
    expect(q('[data-testid="touch-taken"]')).toBeNull();
    expect(taken.value).toEqual([]);
    expect(host.createTrustLine).not.toHaveBeenCalled();
  });

  it("a revoke on an app's Library page shows here, on the tile and in Revoked in the last 10 minutes", async () => {
    const host = fakeHost([grant("g5", TERM, "host.pty"), grant("g6", TERM, "net.fetch")]);
    act(() => render(h(AppSettings, { appId: TERM, tree: undefined, onBack: () => {}, openApp: () => {}, toast: () => {}, onGone: () => {} }), root));
    await flush(); await flush();
    await act(async () => { tile("host.pty").click(); });
    await flush(); await flush();
    expect(host.calls).toEqual(["strike grant:g5"]);
    act(() => render(null, root));
    await mountSettings(host);
    expect(tile("host.pty").dataset.state).toBe("dim");
    expect(record("host.pty")).toMatch(/^Taken back from Terminal Buddy today at .+\. Nothing open in Terminal Buddy heard it/);
    expect(record("net.fetch")).toBeNull();
    const row = must(q('[data-testid="touch-put-back"][data-app="dev.lumen.term"]'));
    expect(row.textContent).toMatch(/You can put it back until .+\. Nothing open in Terminal Buddy heard it, so Terminal Buddy finds out the next time it tries\.Undo$/);
  });

  it("a newer yes, another workspace or the switch off shows no record", async () => {
    contexts.value = { local: [], accounts: [], active: { workspace: "personal" } } as never;
    noteTaken({ appId: VOICE, appName: "Voice", r: rev(["grant:g3"]) }, undefined);
    // A newer yes: Voice holds the microphone again.
    let host = fakeHost([grant("g10", VOICE, "device.microphone")]);
    await mountSettings(host);
    expect(record("device.microphone")).toBeNull();
    act(() => render(null, root));
    resetTakenForTest();
    noteTaken({ appId: VOICE, appName: "Voice", r: rev(["grant:g3"]) }, undefined);
    // Another workspace never sees it.
    contexts.value = { local: [], accounts: [], active: { workspace: "ws_eng" } } as never;
    host = fakeHost([]);
    await mountSettings(host);
    expect(record("device.microphone")).toBeNull();
    expect(tile("device.microphone").tagName).toBe("DIV");
    act(() => render(null, root));
    // With the switch off, a revoke keeps no record, so the map says nothing of it.
    resetTakenForTest();
    contexts.value = null;
    labTouch.value = false;
    host = fakeHost([grant("g1", MEET, "device.microphone", "user"), grant("g3", VOICE, "device.microphone")]);
    await mountSettings(host);
    act(() => { tile("device.microphone").click(); });
    await act(async () => { byLabel("Revoke Microphone for Voice").click(); });
    await flush(); await flush();
    expect(taken.value).toEqual([]);
    expect(record("device.microphone")).toBeNull();
  });
});
