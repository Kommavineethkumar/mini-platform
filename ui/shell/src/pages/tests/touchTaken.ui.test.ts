// @vitest-environment happy-dom
// Lab "What it can touch", round one hundred: a record of what was taken back (portal.html#touch, Installed: "It takes effect
// now; the app is told it lost access."). The toast that says "Notes was told at once" is gone after 10 seconds; now an area
// taken back from any map keeps a record in the window's memory, and the app's installed map says on that tile, while the
// area stays out of reach, when it was taken back and whether the app heard it. It only remembers and shows: it never grants,
// revokes or puts back, and it goes once the area is held again, after a day, or in another context.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { createMini } from "@mini/sdk";
import type { CapabilityRequest, Grant, InstalledApp } from "@mini/types";
import { api } from "../../api/client";
import { AppSettings } from "../library/AppSettings";
import { useDontAllow } from "../library/DontAllowAll";
import { TouchAcross } from "../settings/PrivacyTouch";
import { CapabilityMap, useMapRevoke, type MapNotify } from "../common/CapabilityMap";
import { TOUCH_UNDO_MS, heldLines, type MapRevoke } from "../common/touchMap";
import { putBack, resetPutBacksForTest } from "../common/touchPutBack";
import { TAKEN_KEEP_MS, TAKEN_MAX, noteTaken, resetTakenForTest, taken, takenFor, takenStands, takenText } from "../common/touchTaken";
import { clock } from "../common/format";
import { markReady, post, registerFrame } from "../../frame/bridge";
import { labTouch, resetLabsForTest } from "../../state/labs";
import { contexts } from "../../state/store";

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
const q = <T extends Element = HTMLElement>(s: string) => root.querySelector<T>(s);
const tile = (id: string) => must(q<HTMLElement>(`.cmap-tile[data-cap="${id}"]`));
const record = (id: string) => q<HTMLElement>(`.cmap-cell:has(.cmap-tile[data-cap="${id}"]) [data-testid="cmap-taken"]`)?.textContent ?? null;
const byLabel = (label: string) => must([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label") === label));

const grant = (id: string, appId: string, capability: string, grantedBy = "request", decision: Grant["decision"] = "allow"): Grant =>
  ({ id, appId, capability, constraints: {}, scope: { kind: "user" }, decision, grantedBy, createdAt: 1, expiresAt: 9e15 }) as Grant;
const rev = (struck: string[], capability = "host.pty", deleted: string[] = []): MapRevoke => ({ capability, struck, deleted, undoable: struck.length > 0 && deleted.length === 0 });

/** A view of the app running the real SDK, registered with the real bridge (as frame/touchTold.ui.test.ts). */
async function sdkView(appId = TERM) {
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

describe("what the tile says", () => {
  const at = new Date(2026, 11, 13, 15, 32).getTime();
  it("names when and whether the app heard it, in plain words", () => {
    const hm = clock(at);
    expect(takenText({ appName: "Notes", at, told: true }, at + 60_000)).toBe(`Taken back today at ${hm}. Notes was told at once.`);
    expect(takenText({ appName: "Notes", at, told: false }, at + 60_000))
      .toBe(`Taken back today at ${hm}. Nothing open in Notes heard it, so Notes finds out the next time it tries.`);
    expect(takenText({ appName: "Notes", at }, at)).toBe(`Taken back today at ${hm}. Telling Notes…`);
    expect(takenText({ appName: "Notes", at, told: true }, at + 86_400_000)).toBe(`Taken back yesterday at ${hm}. Notes was told at once.`);
    expect(takenText({ appName: "Notes", at, told: true }, at + 3 * 86_400_000)).toMatch(/^Taken back on .+ at .+\. Notes was told at once\.$/);
  });
});

describe("the window's records", () => {
  it("keeps nothing with the switch off, and one record per app and area, the newest", () => {
    labTouch.value = false;
    expect(noteTaken({ appId: "a", appName: "A", r: rev(["grant:g1"]) }, undefined)).toBeUndefined();
    expect(taken.value).toEqual([]);
    labTouch.value = true;
    noteTaken({ appId: "a", appName: "A", r: rev(["grant:g1"]) }, undefined, 1_000);
    const second = must(noteTaken({ appId: "a", appName: "A", r: rev(["grant:g2"]) }, undefined, 2_000));
    noteTaken({ appId: "a", appName: "A", r: rev(["grant:g3"], "net.fetch") }, undefined, 2_000);
    expect(taken.value.map((t) => t.r.struck[0])).toEqual(["grant:g2", "grant:g3"]);
    expect(takenFor("a", [], 3_000)["host.pty"]).toBe(second);
    expect(second.told).toBe(false);
  });

  it("says what the app's views answered once they answer, and a failed ask as not heard", async () => {
    let answer: (v: boolean) => void = () => {};
    const t = must(noteTaken({ appId: "a", appName: "A", r: rev(["grant:g1"]) }, new Promise<boolean>((r) => { answer = r; })));
    expect(t.told).toBeUndefined();
    answer(true);
    await Promise.resolve(); await Promise.resolve();
    expect(must(taken.value[0]).told).toBe(true);
    noteTaken({ appId: "b", appName: "B", r: rev(["grant:g2"]) }, Promise.reject(new Error("gone")));
    await Promise.resolve(); await Promise.resolve();
    expect(must(taken.value.find((x) => x.appId === "b")).told).toBe(false);
  });

  it("keeps at most a day and at most the newest records", () => {
    const t = must(noteTaken({ appId: "a", appName: "A", r: rev(["grant:g1"]) }, undefined, 0));
    expect(takenStands(t, [], TAKEN_KEEP_MS - 1)).toBe(true);
    expect(takenStands(t, [], TAKEN_KEEP_MS)).toBe(false);
    for (let i = 0; i < TAKEN_MAX + 5; i++) noteTaken({ appId: `app${i}`, appName: "X", r: rev([`grant:g${i}`]) }, undefined, TAKEN_KEEP_MS);
    expect(taken.value).toHaveLength(TAKEN_MAX);
    expect(must(taken.value[0]).appId).toBe("app5");
  });

  it("stands right after the press, and goes for a newer yes, a line put back another way, or another context", () => {
    contexts.value = { local: [], accounts: [], active: { workspace: "personal" } } as never;
    const t = must(noteTaken({ appId: "a", appName: "A", r: rev(["grant:g1"]) }, undefined));
    // A page that has not read the grants again since the press still holds g1: that is not a return.
    expect(takenStands(t, [grant("g1", "a", "host.pty")])).toBe(true);
    expect(takenStands(t, [])).toBe(true);
    // Read gone once, then g1 is back: put back from the Trust ledger. It never shows again, even once gone a second time.
    expect(takenStands(t, [grant("g1", "a", "host.pty")])).toBe(false);
    expect(takenStands(t, [])).toBe(false);
    // A newer yes holds it again; when that one goes too, the old time is not shown as if it were the newer revoke.
    const t2 = must(noteTaken({ appId: "b", appName: "B", r: rev(["grant:g5"]) }, undefined));
    expect(takenStands(t2, [grant("g9", "b", "host.pty", "request", "deny")])).toBe(true);
    expect(takenStands(t2, [grant("g9", "b", "host.pty")])).toBe(false);
    expect(takenStands(t2, [])).toBe(false);
    // An install grant deleted for good: its id never comes back, so only a newer yes ends it.
    const t3 = must(noteTaken({ appId: "c", appName: "C", r: rev([], "net.fetch", ["g7"]) }, undefined));
    expect(takenStands(t3, [grant("g7", "c", "net.fetch", "user")])).toBe(true);
    expect(takenStands(t3, [])).toBe(true);
    // Another workspace never sees it.
    contexts.value = { local: [], accounts: [], active: { workspace: "ws_eng" } } as never;
    expect(takenStands(t3, [])).toBe(false);
    expect(takenFor("c", [])).toEqual({});
  });

  it("a put-back ends the record; one refused keeps it", async () => {
    const r = rev(["grant:g1"]);
    noteTaken({ appId: "a", appName: "A", r }, undefined);
    const refused = vi.fn(async () => { throw Object.assign(new Error("gone"), { status: 404 }); });
    expect(await putBack({ restoreTrust: refused }, { appName: "A", r }, [])).toHaveProperty("error");
    expect(takenFor("a", [])).toHaveProperty("host.pty");
    const r2 = rev(["grant:g2"]);
    noteTaken({ appId: "a", appName: "A", r: r2 }, undefined);
    expect(await putBack({ restoreTrust: vi.fn(async () => undefined) }, { appName: "A", r: r2 }, [])).toHaveProperty("said");
    expect(takenFor("a", [])).toEqual({});
  });
});

/** A host that keeps grants and the ledger's tombstones, and throws on anything that grants. */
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
  const m = useMapRevoke({ api: host, grants: host.grants, appId: TERM, appName: "Terminal Buddy", notify, reload: onReload });
  const asked = [{ id: "host.pty" }, { id: "net.fetch" }] as CapabilityRequest[];
  return h(CapabilityMap, { lines: heldLines(asked, host.grants), onRevoke: (id: string) => { void m.revoke(id); }, busy: m.busy, recent: m.recent, taken: m.taken });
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

describe("on an installed app's map", () => {
  it("a revoked tile says when it was taken back and that the open app was told, after the toast is gone", async () => {
    await sdkView();
    const { host, notify, draw } = mount([grant("g1", TERM, "host.pty"), grant("g2", TERM, "net.fetch")]);
    expect(record("host.pty")).toBeNull();
    await act(async () => { tile("host.pty").click(); });
    await vi.waitFor(() => { expect(notify).toHaveBeenCalled(); });
    draw();
    expect(record("host.pty")).toMatch(/^Taken back today at .+\. Terminal Buddy was told at once\.$/);
    // The tile is still the put-back button; the record sits beside what it says, and lit tiles say nothing of it.
    expect(tile("host.pty").hasAttribute("data-revoked")).toBe(true);
    expect(record("net.fetch")).toBeNull();
    // Putting it back ends the record, and nothing was granted beyond the very line struck.
    const onAction = must(must(must(notify.mock.calls[0])[1]).onAction);
    await act(async () => { onAction(); });
    await vi.waitFor(() => { expect(notify).toHaveBeenCalledTimes(2); });
    draw();
    expect(tile("host.pty").dataset.state).toBe("lit");
    expect(record("host.pty")).toBeNull();
    expect(taken.value).toEqual([]);
    expect(host.restoreTrust.mock.calls).toEqual([["grant:g1"]]);
    expect(host.createTrustLine).not.toHaveBeenCalled();
  });

  it("with nothing open, says the app finds out on its next try", async () => {
    const { notify, draw } = mount([grant("g1", TERM, "host.pty")]);
    await act(async () => { tile("host.pty").click(); });
    await flush();
    expect(notify).toHaveBeenCalled();
    draw();
    expect(record("host.pty")).toMatch(/Nothing open in Terminal Buddy heard it, so Terminal Buddy finds out the next time it tries\.$/);
  });

  it("an install grant can be allowed again, and its record stays after the 10-second note", async () => {
    await sdkView();
    const { host, notify, draw } = mount([grant("g1", TERM, "host.pty", "user")]);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await act(async () => { tile("host.pty").click(); });
    await vi.waitFor(() => { expect(notify).toHaveBeenCalled(); });
    draw();
    expect(q('[data-testid="cmap-undo"]')?.textContent).toMatch(/You can allow it again/);
    act(() => { vi.advanceTimersByTime(TOUCH_UNDO_MS + 1); });
    vi.useRealTimers();
    draw();
    expect(q('[data-testid="cmap-undo"]')).toBeNull();
    expect(tile("host.pty").tagName).toBe("DIV");
    expect(record("host.pty")).toMatch(/Terminal Buddy was told at once\.$/);
    expect(host.revokeGrant.mock.calls).toEqual([["g1"]]);
  });

  it("with the switch off, no record is kept or shown", async () => {
    labTouch.value = false;
    const { draw } = mount([grant("g1", TERM, "host.pty")]);
    await act(async () => { tile("host.pty").click(); });
    await flush();
    draw();
    expect(taken.value).toEqual([]);
    expect(record("host.pty")).toBeNull();
  });
});

describe("Don't allow any of it", () => {
  it("records each area it took, never one an install grant still holds, and its Undo ends them", async () => {
    const host = fakeHost([grant("g1", TERM, "host.pty"), grant("g2", TERM, "net.fetch"), grant("g3", TERM, "net.fetch", "user")]);
    const notify = vi.fn<MapNotify>();
    let state: ReturnType<typeof useDontAllow> | undefined;
    function DontAllowHarness() {
      state = useDontAllow({ api: host, appId: TERM, grants: host.grants, appName: "Terminal Buddy", notify, reload: () => {} });
      return null;
    }
    act(() => render(h(DontAllowHarness, null), root));
    await act(async () => { await must(state).press([...host.grants]); });
    await vi.waitFor(() => { expect(notify).toHaveBeenCalled(); });
    expect(Object.keys(takenFor(TERM, host.grants))).toEqual(["host.pty"]);
    expect(must(takenFor(TERM, host.grants)["host.pty"]).told).toBe(false);
    act(() => render(h(DontAllowHarness, null), root));
    const onAction = must(must(must(notify.mock.calls[0])[1]).onAction);
    await act(async () => { onAction(); });
    await vi.waitFor(() => { expect(notify).toHaveBeenCalledTimes(2); });
    expect(takenFor(TERM, host.grants)).toEqual({});
    expect(host.createTrustLine).not.toHaveBeenCalled();
  });
});

describe("revoked on Settings, read on the app's Library page", () => {
  const installed = (id: string, name: string, caps: string[]): InstalledApp =>
    ({ id, version: "1.0.0", manifest: { id, name, version: "1.0.0", publisher: { name: "Lantern" }, views: [], actions: [], settings: [], capabilities: caps.map((c) => ({ id: c }) as CapabilityRequest) },
      scope: { kind: "user" }, enabled: true, required: false, source: "local", sha256: "x", installedAt: 1, dir: "/x" }) as unknown as InstalledApp;

  it("the app's own map shows the record of a revoke made across apps", async () => {
    const APPS = [installed(TERM, "Terminal Buddy", ["host.pty", "net.fetch"])];
    // Settings revokes only what it can put back (a yes on a request); an install grant is revoked on the app's own page.
    const host = fakeHost([grant("g1", TERM, "host.pty"), grant("g2", TERM, "net.fetch")]);
    const across = { ...host, apps: vi.fn(async () => APPS), grants: vi.fn(async () => host.grants), activity: vi.fn(async () => []) };
    vi.spyOn(api, "app").mockImplementation(async () => ({ ...must(APPS[0]), grants: host.grants, settings: {} }) as never);
    vi.spyOn(api, "activity").mockImplementation(async () => [] as never);
    vi.spyOn(api, "revokeGrant").mockImplementation(host.revokeGrant as never);
    vi.spyOn(api, "revokeTrust").mockImplementation(host.revokeTrust as never);
    vi.spyOn(api, "restoreTrust").mockImplementation(host.restoreTrust as never);
    act(() => render(h(TouchAcross, { api: across as never, notify: vi.fn(), navigate: vi.fn() }), root));
    await flush();
    act(() => { tile("host.pty").click(); });
    await act(async () => { byLabel("Revoke Terminal for Terminal Buddy").click(); });
    await flush(); await flush();
    expect(host.revokeTrust.mock.calls).toEqual([["grant:g1"]]);
    act(() => render(null, root));
    act(() => render(h(AppSettings, { appId: TERM, tree: undefined, onBack: () => {}, openApp: () => {}, toast: () => {}, onGone: () => {} }), root));
    await flush(); await flush();
    expect(record("host.pty")).toMatch(/^Taken back today at .+\. Nothing open in Terminal Buddy heard it/);
    expect(tile("host.pty").hasAttribute("data-revoked")).toBe(true);
    expect(record("net.fetch")).toBeNull();
    expect(host.revokeGrant).not.toHaveBeenCalled();
  });
});
