// @vitest-environment happy-dom
// Lab "What it can touch", round twenty-one: across your apps. Settings, Privacy and data shows every installed app on
// one map: a lit tile names the apps that can reach it, a press picks it and lists them, each with how it came to hold
// the access and its own Revoke. It only shows and revokes on the person's press: nothing is ever granted, Undo puts back
// only the grant the press took, and automatic access has nothing to revoke.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { CapabilityRequest, Grant, InstalledApp } from "@mini/types";
import { acrossApps, acrossSummary, holdText, holdersText, plainWords, tileStatus, touchAreas } from "../common/touchMap";
import { TouchAcross, TouchSection, acrossAppsOf } from "../settings/PrivacyTouch";
import { labTouch, resetLabsForTest } from "../../state/labs";

const DAY = 86_400_000;
const NOW = Date.now();

const grant = (id: string, appId: string, capability: string, grantedBy = "request", decision: Grant["decision"] = "allow", createdAt = NOW - 40 * DAY): Grant =>
  ({ id, appId, capability, constraints: {}, scope: { kind: "user" }, decision, grantedBy, createdAt }) as Grant;
const app = (id: string, name: string, caps: string[]): InstalledApp =>
  ({ id, version: "1.0.0", manifest: { name, capabilities: caps.map((c) => ({ id: c }) as CapabilityRequest) }, scope: { kind: "user" }, enabled: true, required: false, source: "local", sha256: "", installedAt: 0, dir: "" }) as unknown as InstalledApp;

const APPS = [
  app("dev.okra.meet", "Meeting Notes", ["device.microphone", "model", "storage.kv"]),
  app("dev.mini.voice", "Voice", ["device.microphone", "speech", "notify"]),
  app("dev.lumen.term", "Terminal Buddy", ["host.pty", "host.fs", "device.microphone"]),
];
const GRANTS = [
  grant("g1", "dev.okra.meet", "device.microphone", "user"),
  grant("g2", "dev.okra.meet", "model", "user"),
  grant("g3", "dev.mini.voice", "device.microphone", "request"),
  grant("g4", "dev.mini.voice", "speech", "user"),
  grant("g5", "dev.lumen.term", "host.pty", "request"),
  grant("g6", "dev.lumen.term", "host.fs", "user"),
  grant("g7", "dev.lumen.term", "device.microphone", "user", "deny"),
  // Another context's app: never on this map.
  grant("g8", "dev.elsewhere.app", "vault", "user"),
];

describe("acrossApps", () => {
  it("lights what at least one app holds now and names who holds it, sorted, with how", () => {
    const a = acrossApps(acrossAppsOf(APPS), GRANTS);
    expect(a.apps).toBe(3);
    expect(a.lines.map((l) => l.id).sort()).toEqual(["device.microphone", "host.fs", "host.pty", "model", "notify", "speech", "storage.kv"]);
    const mic = must(a.byCap["device.microphone"]);
    expect(mic.holders.map((x) => [x.name, x.how])).toEqual([["Meeting Notes", "install"], ["Voice", "request"]]);
    expect(must(mic.holders[1]).grants.map((g) => g.id)).toEqual(["g3"]);
    // Terminal Buddy asked for the microphone and holds a denial: not lit for it, listed as not allowed.
    expect(mic.refused.map((x) => x.name)).toEqual(["Terminal Buddy"]);
    expect(a.byCap.vault).toBeUndefined();
  });

  it("marks access the host allows without asking as automatic, with nothing to revoke", () => {
    const a = acrossApps(acrossAppsOf(APPS), GRANTS);
    expect(a.byCap["storage.kv"]?.holders).toEqual([expect.objectContaining({ name: "Meeting Notes", how: "auto", grants: [] })]);
    expect(a.lines.find((l) => l.id === "notify")?.autoGranted).toBe(true);
    expect(a.lines.find((l) => l.id === "device.microphone")?.autoGranted).toBeUndefined();
  });

  it("reads nothing as lit with no apps or no grants beyond denials", () => {
    expect(acrossApps([], GRANTS).lines).toEqual([]);
    const a = acrossApps(acrossAppsOf([app("x.a", "A", ["vault"])]), [grant("d", "x.a", "vault", "user", "deny")]);
    expect(a.lines).toEqual([]);
    expect(must(a.byCap.vault).refused.map((r) => r.name)).toEqual(["A"]);
  });

  it("says it in words: who, how many, which are sensitive, how each holds it", () => {
    expect(holdersText(["A"])).toBe("A");
    expect(holdersText(["A", "B", "C"])).toBe("A, B and C");
    expect(holdersText(["A", "B", "C", "D"])).toBe("A, B and 2 more");
    const a = acrossApps(acrossAppsOf(APPS), GRANTS);
    const areas = touchAreas(a.lines);
    expect(acrossSummary(areas, 3)).toEqual(["Your 3 apps can reach 7 areas of Mini and this computer.", "2 are sensitive: Terminal and Microphone."]);
    expect(acrossSummary(touchAreas([]), 0)).toEqual(["No apps are installed here."]);
    expect(acrossSummary(touchAreas([]), 1)).toEqual(["Your app reaches nothing outside itself."]);
    expect(holdText({ how: "install", since: NOW })).toBe("Allowed when you installed it, today.");
    expect(holdText({ how: "request" })).toBe("Always allowed when it asked.");
    expect(holdText({ how: "auto" })).toMatch(/nothing to revoke/);
    const mic = must(areas.flatMap((x) => x.tiles).find((t) => t.id === "device.microphone"));
    expect(tileStatus(mic, "across")).toContain("Press to see which apps can reach it.");
    expect(tileStatus(mic, "across")).not.toContain("revoke");
    const line = plainWords(areas, "across", undefined, (id) => (id === "device.microphone" ? "Meeting Notes and Voice" : undefined)).find((l) => l.id === "device.microphone");
    expect(line?.text).toBe("Meeting Notes and Voice can use your microphone while you talk to it.");
  });
});

// ---------------------------------------------------------------- the section

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); resetLabsForTest(); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); vi.useRealTimers(); resetLabsForTest(); });

function must<T>(v: T | null | undefined): T { if (v == null) throw new Error("missing"); return v; }
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const q = <T extends Element = HTMLElement>(s: string) => root.querySelector<T>(s);
const tile = (id: string) => must(q<HTMLElement>(`.cmap-tile[data-cap="${id}"]`));
const byLabel = (label: string) => must([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label") === label));

function fakeApi(grants = [...GRANTS]) {
  let live = grants;
  const struck = new Map<string, Grant>();
  const calls: string[] = [];
  const api = {
    apps: vi.fn(async () => APPS),
    grants: vi.fn(async () => live),
    revokeGrant: vi.fn(async (id: string) => { calls.push(`delete ${id}`); live = live.filter((g) => g.id !== id); }),
    revokeTrust: vi.fn(async (line: string) => { calls.push(`strike ${line}`); const id = line.replace(/^grant:/, ""); const g = live.find((x) => x.id === id); if (g) struck.set(line, g); live = live.filter((x) => x.id !== id); }),
    restoreTrust: vi.fn(async (line: string) => { calls.push(`restore ${line}`); const g = struck.get(line); if (g) live = [...live, g]; }),
  };
  return { api, calls };
}

async function mount(api: ReturnType<typeof fakeApi>["api"], notify = vi.fn(), navigate = vi.fn()) {
  act(() => render(h(TouchAcross, { api: api as never, notify, navigate }), root));
  await flush();
  return { notify, navigate };
}

describe("What your apps can touch", () => {
  it("is not shown with the lab off", () => {
    labTouch.value = false;
    act(() => render(h(TouchSection, { navigate: undefined }), root));
    expect(root.textContent).toBe("");
  });

  it("draws every app on one map, names who reaches each lit tile, and says it in words", async () => {
    const { api } = fakeApi();
    await mount(api);
    expect(q('[data-testid="touch-across-summary"]')?.textContent).toMatch(/^Your 3 apps can reach 7 areas/);
    const mic = tile("device.microphone");
    expect(mic.getAttribute("data-state")).toBe("lit");
    expect(mic.tagName).toBe("BUTTON");
    expect(mic.getAttribute("aria-pressed")).toBe("false");
    expect(mic.querySelector('[data-testid="cmap-who"]')?.textContent).toBe("Meeting Notes and Voice");
    expect(tile("vault").getAttribute("data-state")).toBe("dim");
    expect(root.querySelector(".cmap")?.getAttribute("data-mode")).toBe("across");
    expect(q('[data-testid="cmap-says"]')?.textContent).toContain("Meeting Notes and Voice can use your microphone");
    expect(q('[data-testid="touch-picked"]')).toBeNull();
  });

  it("a press picks the tile and lists its apps; it never revokes by itself", async () => {
    const { api, calls } = fakeApi();
    await mount(api);
    act(() => { tile("device.microphone").click(); });
    expect(tile("device.microphone").getAttribute("aria-pressed")).toBe("true");
    const panel = must(q('[data-testid="touch-picked"]'));
    expect(panel.textContent).toContain("Apps that can reach Microphone");
    const rows = [...panel.querySelectorAll('[data-testid="touch-holder"]')];
    expect(rows.map((r) => r.getAttribute("data-app"))).toEqual(["dev.okra.meet", "dev.mini.voice"]);
    expect(rows[0]?.textContent).toContain("Allowed when you installed it");
    expect(rows[1]?.textContent).toContain("Always allowed when it asked");
    expect(q('[data-testid="touch-refused"]')?.textContent).toBe("Asked for it and not allowed now: Terminal Buddy.");
    expect(calls).toEqual([]);
    // A second press closes it again.
    act(() => { tile("device.microphone").click(); });
    expect(q('[data-testid="touch-picked"]')).toBeNull();
  });

  it("Revoke on one app's row strikes only that app's grant, and Undo puts back exactly it", async () => {
    const { api, calls } = fakeApi();
    const { notify } = await mount(api);
    act(() => { tile("device.microphone").click(); });
    act(() => { byLabel("Revoke Microphone for Voice").click(); });
    await flush();
    expect(calls).toEqual(["strike grant:g3"]);
    expect(notify).toHaveBeenCalledWith("Voice can no longer reach Microphone", expect.objectContaining({ action: "Undo" }));
    // Meeting Notes still reaches it; Voice now has a Revoked row with Undo.
    expect([...root.querySelectorAll('[data-testid="touch-holder"]')].map((r) => r.getAttribute("data-app"))).toEqual(["dev.okra.meet"]);
    expect(q('[data-testid="touch-revoked"]')?.textContent).toContain("Voice");
    expect(tile("device.microphone").querySelector('[data-testid="cmap-who"]')?.textContent).toBe("Meeting Notes");
    act(() => { byLabel("Undo: allow Microphone for Voice again").click(); });
    await flush();
    expect(calls).toEqual(["strike grant:g3", "restore grant:g3"]);
    expect(notify).toHaveBeenLastCalledWith("Voice can reach Microphone again");
    expect(tile("device.microphone").querySelector('[data-testid="cmap-who"]')?.textContent).toBe("Meeting Notes and Voice");
    // The toast's Undo for the same press does nothing more.
    const onAction = must(notify.mock.calls[0])[1].onAction as () => void;
    await act(async () => { onAction(); });
    expect(calls).toEqual(["strike grant:g3", "restore grant:g3"]);
  });

  it("an install grant has no Revoke here, since it could not be undone; Open goes to the app's page instead", async () => {
    const { api, calls } = fakeApi();
    const { navigate } = await mount(api);
    act(() => { tile("host.fs").click(); });
    const row = must(q('[data-testid="touch-holder"][data-app]'));
    expect(row.querySelector('button[aria-label^="Revoke"]')).toBeNull();
    expect(calls).toEqual([]);
    act(() => { (row.querySelector('button[aria-label^="Open"]') as HTMLButtonElement).click(); });
    expect(navigate).toHaveBeenCalled();
  });

  it("a dev-folder grant, alone or beside an asked-for one, has no Revoke here: it could not be undone", async () => {
    const { api, calls } = fakeApi([
      grant("d1", "dev.lumen.term", "host.pty", "dev"),
      grant("d2", "dev.mini.voice", "device.microphone", "request"),
      grant("d3", "dev.mini.voice", "device.microphone", "dev"),
    ]);
    await mount(api);
    act(() => { tile("host.pty").click(); });
    expect(root.querySelector('button[aria-label^="Revoke"]')).toBeNull();
    act(() => { tile("device.microphone").click(); });
    expect(root.querySelector('button[aria-label^="Revoke"]')).toBeNull();
    expect(calls).toEqual([]);
  });

  it("a revoke that fails part-way puts back what it struck and shows what the host holds now", async () => {
    const { api, calls } = fakeApi([
      grant("p1", "dev.mini.voice", "device.microphone", "request"),
      grant("p2", "dev.mini.voice", "device.microphone", "request"),
    ]);
    const strike = api.revokeTrust.getMockImplementation();
    api.revokeTrust.mockImplementation(async (line: string) => {
      if (line === "grant:p2") throw Object.assign(new Error("The host is busy."), { status: 500 });
      await strike?.(line);
    });
    const { notify } = await mount(api);
    act(() => { tile("device.microphone").click(); });
    const before = api.grants.mock.calls.length;
    act(() => { byLabel("Revoke Microphone for Voice").click(); });
    await flush();
    expect(calls).toEqual(["strike grant:p1", "restore grant:p1"]);
    expect(notify).not.toHaveBeenCalled();
    expect(api.grants.mock.calls.length).toBeGreaterThan(before);
    expect(q('[data-testid="touch-revoked"]')).toBeNull();
    expect(byLabel("Revoke Microphone for Voice")).toBeTruthy();
  });

  it("automatic access has no Revoke, and Open goes to the app's Library page", async () => {
    const { api } = fakeApi();
    const { navigate } = await mount(api);
    act(() => { tile("storage.kv").click(); });
    const row = must(q('[data-testid="touch-holder"]'));
    expect(row.textContent).toContain("Automatic");
    expect(row.querySelector('button[aria-label^="Revoke"]')).toBeNull();
    act(() => { byLabel("Open Meeting Notes's page in the Library").click(); });
    expect(navigate).toHaveBeenCalledWith("library", { appId: "dev.okra.meet" });
  });

  it("never calls anything that grants", async () => {
    const { api } = fakeApi();
    await mount(api);
    for (const id of ["device.microphone", "host.pty", "model"]) { act(() => { tile(id).click(); }); }
    expect(Object.keys(api).sort()).toEqual(["apps", "grants", "restoreTrust", "revokeGrant", "revokeTrust"]);
    expect(api.restoreTrust).not.toHaveBeenCalled();
    expect(api.revokeGrant).not.toHaveBeenCalled();
    expect(api.revokeTrust).not.toHaveBeenCalled();
  });
});
