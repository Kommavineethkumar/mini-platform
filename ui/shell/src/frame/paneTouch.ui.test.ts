// @vitest-environment happy-dom
// Lab "What it can touch", round sixty-three: the map from a pane. A pane's View options menu has "What Notes can touch",
// which opens that app's installed map over the pane in its compact form, with when agents last used each tile and one
// line on what agents may do in the app without asking. A press on a lit tile revokes it through the same path as the
// Library page, so its put-back is the one the Library page and Settings share; an install grant has no undo. Nothing
// here grants: the fake host throws on anything that could. With the lab off there is no menu item and no sheet.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Grant, InstalledApp, TrustLine as HostTrustLine } from "@mini/types";
import { labTouch, resetLabsForTest } from "../state/labs";
import { apps } from "../state/store";
import { CORE, type ViewItem } from "../state/layout";
import { PaneTouchMenuItem, PaneTouchMount, paneTouchFor, paneTouchLabel } from "./PaneTouch";
import { PANE_TOUCH_SUB, PaneTouchSheet, paneAgentLine, type PaneTouchApi } from "./PaneTouchSheet";
import { putBacksFor, resetPutBacksForTest } from "../pages/common/touchPutBack";
import { askedPresses, resetAskedForTest } from "../pages/library/askFirstPutBack";
import { AppAgentTouch } from "../pages/library/AppAgentTouch";
import { probation, resetProbationForTest } from "../state/probation";
import { paneUpdate } from "./PaneTouchSheet";

const APP = "dev.mini.notes";
const NOW = Date.now();
const DAY = 86_400_000;

let root: HTMLElement;
let savedApps: typeof apps.value;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  resetLabsForTest(); resetPutBacksForTest(); resetAskedForTest(); resetProbationForTest();
  savedApps = apps.peek();
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  paneTouchFor.value = null; apps.value = savedApps;
  vi.restoreAllMocks(); vi.useRealTimers(); resetLabsForTest(); resetPutBacksForTest(); resetAskedForTest(); resetProbationForTest();
});

function must<T>(v: T | null | undefined): T { if (v == null) throw new Error("missing"); return v; }
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

const grant = (id: string, capability: string, grantedBy: string, decision: Grant["decision"] = "allow"): Grant =>
  ({ id, appId: APP, capability, constraints: {}, scope: { kind: "user" }, decision, grantedBy, createdAt: NOW - 40 * DAY, expiresAt: 9e15 }) as Grant;

const ACTIONS = [
  { id: "notes.create.v1", title: "Create note", sideEffect: "local" },
  { id: "notes.delete.v1", title: "Delete note", sideEffect: "destructive" },
];

const manifest = {
  id: APP, name: "Notes", version: "1.0.0", views: [], actions: ACTIONS,
  capabilities: [{ id: "net.fetch", reason: "Sync" }, { id: "host.pty" }, { id: "storage.kv" }],
};

const ledgerLine = (id: string, o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id, ref: { store: "rule", id: id.split(":")[1] }, source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "delete",
  action: "notes.delete.v1", where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" }, risk: "high",
  givenAt: NOW - 3 * DAY, expiresAt: NOW + 20 * DAY, endsWith: "time", revocable: "now", status: "active", uses: 2, lastUsedAt: NOW - DAY,
  ...o,
}) as HostTrustLine;

/** A host that strikes and restores Trust lines like crates/mini-host/src/trust.rs, and refuses anything that grants. */
function fakeHost(initial: Grant[], ledger: HostTrustLine[] | null = [], failOn?: string) {
  let grants = [...initial];
  const stones = new Map<string, Grant>();
  const calls: string[] = [];
  const never = vi.fn(async () => { throw new Error("never grants"); });
  const host = {
    calls, never,
    get grants() { return grants; },
    app: vi.fn(async (id: string) => ({ id, version: "1.0.0", manifest, scope: { kind: "user" }, enabled: true, required: false, grants } as unknown as InstalledApp & { grants: Grant[] })),
    activity: vi.fn(async () => [{ kind: "capability.call", action: "cap:net.fetch.get", result: "ok", at: NOW - DAY, appId: APP }] as never),
    trust: vi.fn(async () => (ledger ? { lines: ledger } : null)),
    revokeGrant: vi.fn(async (id: string) => { calls.push(`delete ${id}`); grants = grants.filter((g) => g.id !== id); }),
    revokeTrust: vi.fn(async (line: string) => {
      if (line === failOn) throw new Error("The host said no.");
      calls.push(`strike ${line}`);
      const l = ledger?.find((x) => x.id === line && x.status === "active");
      if (l) { Object.assign(l, { status: "revoked", revokedAt: Date.now() }); return; }
      const g = grants.find((x) => `grant:${x.id}` === line && x.grantedBy === "request");
      if (!g) throw Object.assign(new Error("No such line."), { status: 404 });
      stones.set(line, g); grants = grants.filter((x) => x !== g);
    }),
    restoreTrust: vi.fn(async (line: string) => {
      calls.push(`restore ${line}`);
      const l = ledger?.find((x) => x.id === line && x.status === "revoked");
      if (l) { Object.assign(l, { status: "active", revokedAt: undefined }); return; }
      const g = stones.get(line);
      if (!g) throw Object.assign(new Error("There is no struck line to restore."), { status: 404 });
      stones.delete(line); grants = [...grants, g];
    }),
    confirmInstall: never, createRule: never, createTrustLine: never,
  };
  return host;
}

const pane = (appId: string): ViewItem => ({ id: "v1", appId, viewId: "main", slot: "pane" }) as unknown as ViewItem;
const tile = (id: string) => must(root.querySelector<HTMLElement>(`.cmap-tile[data-cap="${id}"]`));

describe("the menu item in a pane's View options", () => {
  beforeEach(() => { apps.value = [{ id: APP, manifest: { name: "Notes" } } as never]; });

  it("is not there with the lab off", () => {
    labTouch.value = false;
    act(() => render(h(PaneTouchMenuItem, { item: pane(APP), onClose: () => {} }), root));
    expect(root.textContent).toBe("");
  });

  it("names the app and opens its map on a press, closing the menu", () => {
    labTouch.value = true;
    const onClose = vi.fn();
    act(() => render(h(PaneTouchMenuItem, { item: pane(APP), onClose }), root));
    const item = must([...root.querySelectorAll<HTMLElement>("button,[role=menuitem]")].find((b) => b.textContent?.includes(paneTouchLabel("Notes"))));
    act(() => item.click());
    expect(onClose).toHaveBeenCalled();
    expect(paneTouchFor.value).toEqual({ appId: APP });
  });

  it("is not offered on Mini's own pages or for an app that is not installed", () => {
    labTouch.value = true;
    act(() => render(h("div", null, h(PaneTouchMenuItem, { item: pane(CORE), onClose: () => {} }), h(PaneTouchMenuItem, { item: pane("dev.gone"), onClose: () => {} })), root));
    expect(root.textContent).toBe("");
  });

  it("the sheet goes when the lab is switched off", () => {
    labTouch.value = false;
    paneTouchFor.value = { appId: APP };
    act(() => render(h(PaneTouchMount, {}), root));
    expect(root.querySelector("[data-testid=pane-touch]")).toBeNull();
  });
});

describe("the map over the pane", () => {
  beforeEach(() => { labTouch.value = true; });

  it("draws the installed map in its compact form, with agent use and what agents may do without asking", async () => {
    const host = fakeHost([grant("g1", "net.fetch", "request")], [ledgerLine("rule:r1")]);
    act(() => render(h(PaneTouchSheet, { appId: APP, onClose: () => {}, api: host as unknown as PaneTouchApi, notify: () => {} }), root));
    await flush();
    expect(document.body.textContent).toContain("What Notes can touch");
    expect(document.body.textContent).toContain(PANE_TOUCH_SUB);
    expect(must(root.querySelector("[data-testid=capability-map]")).getAttribute("data-form")).toBe("compact");
    expect(tile("net.fetch").getAttribute("data-state")).toBe("lit");
    expect(tile("host.pty").getAttribute("data-state")).toBe("dim");
    expect(root.querySelector("[data-testid=cmap-use-line],[data-testid=cmap-last]")).not.toBeNull();
    expect(must(root.querySelector("[data-testid=pane-touch-agents]")).textContent).toBe(
      "Agent may run 1 of Notes' 2 actions without asking you first, from a permission you gave.");
    expect(host.never).not.toHaveBeenCalled();
  });

  it("revokes a lit tile on a press, with an Undo that puts back exactly that line, shared with the Library page", async () => {
    const host = fakeHost([grant("g1", "net.fetch", "request")]);
    const notify = vi.fn();
    act(() => render(h(PaneTouchSheet, { appId: APP, onClose: () => {}, api: host as unknown as PaneTouchApi, notify }), root));
    await flush();
    expect(host.calls).toEqual([]);
    await act(async () => { tile("net.fetch").click(); });
    await flush();
    expect(host.calls).toEqual(["strike grant:g1"]);
    expect(notify).toHaveBeenCalledWith("Notes can no longer reach Network", expect.objectContaining({ action: "Undo" }));
    // The Library page and Settings read the same put-back.
    expect(putBacksFor(APP, host.grants).map((p) => p.cap)).toEqual(["net.fetch"]);
    const undo = must(root.querySelector<HTMLButtonElement>(".cmap-undo-btn"));
    await act(async () => { undo.click(); });
    await flush();
    expect(host.calls).toEqual(["strike grant:g1", "restore grant:g1"]);
    expect(host.grants.map((g) => g.id)).toEqual(["g1"]);
    expect(putBacksFor(APP, host.grants)).toEqual([]);
    // A second Undo (the toast's) puts back nothing more.
    const toastUndo = notify.mock.calls[0][1].onAction as () => void;
    await act(async () => { toastUndo(); });
    await flush();
    expect(host.calls).toEqual(["strike grant:g1", "restore grant:g1"]);
    expect(host.never).not.toHaveBeenCalled();
  });

  it("says where to allow again what was allowed when the app was installed", async () => {
    const host = fakeHost([grant("g2", "host.pty", "user")]);
    const notify = vi.fn();
    act(() => render(h(PaneTouchSheet, { appId: APP, onClose: () => {}, api: host as unknown as PaneTouchApi, notify }), root));
    await flush();
    await act(async () => { tile("host.pty").click(); });
    await flush();
    expect(host.calls).toEqual(["delete g2"]);
    expect(notify.mock.calls[0][0]).toBe("Notes can no longer reach Terminal. You can allow it again on its page in the Library.");
    expect(putBacksFor(APP, host.grants)).toEqual([]);
  });

  it("leaves the agents line out when the ledger can't be read, and Open in Library opens the app's page", async () => {
    const host = fakeHost([grant("g1", "net.fetch", "request")], null);
    const onClose = vi.fn();
    const openLibrary = vi.fn();
    act(() => render(h(PaneTouchSheet, { appId: APP, onClose, openLibrary, api: host as unknown as PaneTouchApi, notify: () => {} }), root));
    await flush();
    expect(root.querySelector("[data-testid=pane-touch-agents]")).toBeNull();
    const open = must([...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Open in Library"));
    act(() => open.click());
    expect(onClose).toHaveBeenCalled();
    expect(openLibrary).toHaveBeenCalledWith(APP);
    expect(host.calls).toEqual([]);
  });

  it("says when a read fails instead of drawing an empty map", async () => {
    const host = fakeHost([]);
    host.app.mockRejectedValueOnce(new Error("Not found"));
    act(() => render(h(PaneTouchSheet, { appId: APP, onClose: () => {}, api: host as unknown as PaneTouchApi, notify: () => {} }), root));
    await flush();
    expect(root.querySelector("[data-testid=capability-map]")).toBeNull();
    expect(document.body.textContent).toContain("Mini couldn't read what this app can reach.");
  });
});

describe("paneAgentLine", () => {
  const a = { id: APP, manifest: { ...manifest } } as unknown as InstalledApp;
  it("says nobody may when no yes reaches the app, and nothing when the ledger is missing", () => {
    expect(paneAgentLine([ledgerLine("rule:r9", { action: "mail.send.v1" })], a, NOW)).toBe("Nothing you allowed lets an agent use Notes without asking.");
    expect(paneAgentLine(null, a, NOW)).toBeUndefined();
  });
});

describe("Ask me first in Notes, from the sheet", () => {
  beforeEach(() => { labTouch.value = true; });

  // In use for Notes only; Claude Code's yes for all of Notes; an organisation's; a yes for every app's actions; another app's.
  const LEDGER = () => [
    ledgerLine("rule:r1"),
    ledgerLine("rule:r2", { source: "guest", kind: "guest", action: "notes.*", who: { kind: "external", name: "Claude Code", id: "ag1" }, via: "mcp" } as Partial<HostTrustLine>),
    ledgerLine("rule:r3", { source: "org", kind: "other", action: "notes.create.v1", locked: { orgId: "o1" }, revocable: "admin-only", expiresAt: null } as Partial<HostTrustLine>),
    ledgerLine("rule:r4", { kind: "other", action: "*" }),
    ledgerLine("rule:r5", { action: "mail.send.v1", kind: "send" }),
  ];
  const sheet = (host: ReturnType<typeof fakeHost>, notify = vi.fn()) => {
    act(() => render(h(PaneTouchSheet, { appId: APP, onClose: () => {}, api: host as unknown as PaneTouchApi, notify }), root));
    return notify;
  };
  const press = () => must([...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Ask me first in Notes"));
  const undoBtn = () => must(root.querySelector<HTMLButtonElement>("[data-testid=pane-ask-first-done] button"));
  const testid = (id: string) => root.querySelector(`[data-testid="${id}"]`);

  it("offers the press, names what stays, and strikes nothing before it", async () => {
    const host = fakeHost([], LEDGER());
    sheet(host);
    await flush();
    expect(press().getAttribute("title")).toBe("Revoke 2 permissions so agents ask before they use Notes. Permissions for every app stay. You can undo it for 10 minutes.");
    expect(testid("pane-ask-first-text")?.textContent).toBe("Agents keep working, and ask you before they use Notes.");
    expect(testid("pane-ask-first-stay")?.textContent).toContain("Agent's permission for every app's actions (it reaches past Notes");
    expect(testid("pane-ask-first-stay")?.textContent).toContain("set by your organisation");
    expect(testid("pane-touch-agents")?.textContent).toContain("The press below takes back the ones that reach only Notes.");
    expect(host.calls).toEqual([]);
  });

  it("strikes only Notes' own permissions, and one Undo kept after the sheet closes puts back exactly those, once", async () => {
    const host = fakeHost([], LEDGER());
    const notify = sheet(host);
    await flush();
    await act(async () => { press().click(); });
    await flush();
    expect(host.calls).toEqual(["strike rule:r1", "strike rule:r2"]);
    expect(notify).toHaveBeenCalledWith("Agents will ask before they use Notes. 2 permissions revoked.", expect.objectContaining({ action: "Undo", ttl: 10_000 }));
    expect(testid("pane-ask-first-done")?.textContent).toContain("You can undo this for 10 minutes, here or on the app's Library page.");
    // Nothing left to strike here: the press goes, and the agents line now names only what stays.
    expect([...root.querySelectorAll("button")].some((b) => b.textContent === "Ask me first in Notes")).toBe(false);
    expect(testid("pane-touch-agents")?.textContent).toContain("You can take them back in the Library.");
    // Close the sheet and open it again: the Undo is still there.
    act(() => render(null, root));
    sheet(host, notify);
    await flush();
    expect(testid("pane-ask-first-done")).not.toBeNull();
    await act(async () => { undoBtn().click(); });
    await flush();
    expect(host.calls).toEqual(["strike rule:r1", "strike rule:r2", "restore rule:r1", "restore rule:r2"]);
    expect(notify).toHaveBeenLastCalledWith("Put back 2 permissions. Agents can use Notes without asking again.");
    expect(testid("pane-ask-first-done")).toBeNull();
    // The toast's Undo is the same one, so it puts back nothing more.
    const onAction = notify.mock.calls[0][1].onAction as () => void;
    await act(async () => { onAction(); });
    await flush();
    expect(host.calls).toHaveLength(4);
    expect(host.never).not.toHaveBeenCalled();
  });

  it("shows a press made in the sheet on the Library page, whose Undo is the same one", async () => {
    const host = fakeHost([], LEDGER());
    const notify = sheet(host);
    await flush();
    await act(async () => { press().click(); });
    await flush();
    act(() => render(null, root));
    act(() => render(h(AppAgentTouch, { appId: APP, appName: "Notes", actions: ACTIONS, api: host as never, notify }), root));
    await flush();
    const done = must(testid("app-ask-first-done"));
    expect(done.textContent).toContain("Agents will ask before they use Notes. 2 permissions revoked.");
    await act(async () => { must(done.querySelector<HTMLButtonElement>("button")).click(); });
    await flush();
    expect(host.calls).toEqual(["strike rule:r1", "strike rule:r2", "restore rule:r1", "restore rule:r2"]);
    expect(askedPresses.value).toEqual([]);
  });

  it("keeps what a failed press struck with its Undo, and says why it stopped", async () => {
    const host = fakeHost([], LEDGER(), "rule:r2");
    sheet(host);
    await flush();
    await act(async () => { press().click(); });
    await flush();
    expect(host.calls).toEqual(["strike rule:r1"]);
    expect(root.textContent).toContain("The host said no.");
    expect(testid("pane-ask-first-done")?.textContent).toContain("Agent will ask before it uses Notes. 1 permission revoked.");
  });

  it("drops the Undo after 10 minutes, and offers no press when no yes here can be struck", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const host = fakeHost([], LEDGER());
    sheet(host);
    await flush();
    await act(async () => { press().click(); });
    await flush();
    await act(async () => { vi.advanceTimersByTime(10 * 60_000 + 10); });
    await flush();
    expect(testid("pane-ask-first-done")).toBeNull();
    expect(testid("pane-ask-first")).toBeNull();
    vi.useRealTimers();
    act(() => render(null, root));
    const only = LEDGER().filter((l) => l.id === "rule:r3" || l.id === "rule:r4");
    sheet(fakeHost([], only));
    await flush();
    expect(testid("pane-ask-first")).toBeNull();
    expect(testid("pane-touch-agents")?.textContent).toContain("You can take them back in the Library.");
  });
});

// Round sixty-seven: the trial note in the sheet (round sixty-one's note, on the Library page only until now).
describe("what the newest update added, in the sheet", () => {
  beforeEach(() => { labTouch.value = true; });
  const HOUR = 3_600_000;
  const withHistory = (host: ReturnType<typeof fakeHost>, history: unknown[]) => {
    host.app.mockImplementation(async (id: string) => ({ id, version: "1.0.0", manifest, scope: { kind: "user" }, enabled: true, required: false, grants: host.grants, updateHistory: history }) as never);
  };
  const UPDATE = { from: "0.9.0", to: "1.0.0", at: NOW - 2 * HOUR, via: "review", result: "updated", added: ["net.fetch", "host.pty"] };

  it("marks the access the update added, says what is not allowed and how long Mini tries it out, and changes nothing", async () => {
    const host = fakeHost([grant("g1", "net.fetch", "request")]);
    withHistory(host, [UPDATE]);
    probation.value = [{ appId: APP, version: "1.0.0", scope: { kind: "user" }, at: NOW - 2 * HOUR }];
    act(() => render(h(PaneTouchSheet, { appId: APP, onClose: () => {}, api: host as unknown as PaneTouchApi, notify: () => {} }), root));
    await flush();
    const note = must(root.querySelector("[data-testid=touch-update-note]"));
    expect(note.textContent).toContain("2 hours ago, the update to 1.0.0 asked for more access");
    expect(note.textContent).toContain("Notes holds network, marked Added on the map.");
    expect(note.textContent).toContain("is not allowed.");
    expect(must(root.querySelector("[data-testid=touch-update-trial]")).textContent).toBe(
      "Mini is trying 1.0.0 out for 22 more hours and keeps 0.9.0 ready. If 1.0.0 fails to start, Mini puts 0.9.0 back with the access it had then, so network would go.");
    expect(tile("net.fetch").getAttribute("data-since")).toBe("1.0.0");
    expect(tile("host.pty").getAttribute("data-since")).toBeNull();
    expect(host.calls).toEqual([]);
    expect(host.never).not.toHaveBeenCalled();
  });

  it("names Roll back only when the Library offers it", () => {
    const a = { id: APP, version: "1.0.0", scope: { kind: "user" }, manifest, updateHistory: [UPDATE] } as never;
    const rows = [{ appId: APP, version: "1.0.0", at: NOW - HOUR }];
    expect(paneUpdate(a, [], rows, NOW, true)?.note.trial).toContain("Roll back in the Library's Installed list does the same, on your press.");
    expect(paneUpdate(a, [], rows, NOW, false)?.note.trial).not.toContain("Roll back");
  });

  it("shows no note for an old update, a roll back, or an app with no history", async () => {
    const old = { id: APP, version: "1.0.0", manifest, updateHistory: [{ ...UPDATE, at: NOW - 3 * DAY }] } as never;
    const back = { id: APP, version: "1.0.0", manifest, updateHistory: [{ ...UPDATE, result: "rolled-back" }] } as never;
    const none = { id: APP, version: "1.0.0", manifest } as never;
    for (const a of [old, back, none]) expect(paneUpdate(a, [], [], NOW, false)).toBeUndefined();
    const host = fakeHost([grant("g1", "net.fetch", "request")]);
    withHistory(host, [{ ...UPDATE, at: NOW - 3 * DAY }]);
    act(() => render(h(PaneTouchSheet, { appId: APP, onClose: () => {}, api: host as unknown as PaneTouchApi, notify: () => {} }), root));
    await flush();
    expect(root.querySelector("[data-testid=touch-update-note]")).toBeNull();
    expect(tile("net.fetch").getAttribute("data-since")).toBeNull();
  });
});

// Round sixty-seven: the narrower press in the sheet, as on the Library page.
describe("Ask me first for what went unused, from the sheet", () => {
  beforeEach(() => { labTouch.value = true; });
  // r1 in use; r6 given 40 days ago and never used; r7 given 60 days ago, last used 45 days ago.
  const LEDGER = () => [
    ledgerLine("rule:r1"),
    ledgerLine("rule:r6", { action: "notes.create.v1", kind: "other", givenAt: NOW - 40 * DAY, uses: 0, lastUsedAt: undefined } as Partial<HostTrustLine>),
    ledgerLine("rule:r7", { givenAt: NOW - 60 * DAY, uses: 3, lastUsedAt: NOW - 45 * DAY }),
  ];
  const sheet = (host: ReturnType<typeof fakeHost>, notify = vi.fn()) => {
    act(() => render(h(PaneTouchSheet, { appId: APP, onClose: () => {}, api: host as unknown as PaneTouchApi, notify }), root));
    return notify;
  };
  const narrower = () => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Ask me first for what went unused");
  const testid = (id: string) => root.querySelector(`[data-testid="${id}"]`);

  it("names the unused permissions, strikes only those on a press, and one Undo puts back exactly those", async () => {
    const host = fakeHost([], LEDGER());
    const notify = sheet(host);
    await flush();
    expect(testid("pane-unused-text")?.textContent).toBe(
      "2 permissions here were not used by any agent in the last 30 days: Agent's permission for Create note (not used) and Agent's permission for Delete note (last used 45 days ago). What agents do use stays allowed.");
    expect(must(narrower()).getAttribute("title")).toContain("Permissions in use stay. You can undo it for 10 minutes.");
    expect(host.calls).toEqual([]);
    await act(async () => { must(narrower()).click(); });
    await flush();
    expect(host.calls).toEqual(["strike rule:r6", "strike rule:r7"]);
    expect(notify).toHaveBeenCalledWith("Agent will ask before it uses Notes. 2 permissions revoked.", expect.objectContaining({ action: "Undo" }));
    // The yes in use stays, and the full press still offers it.
    expect([...root.querySelectorAll("button")].some((b) => b.textContent === "Ask me first in Notes")).toBe(true);
    await act(async () => { must(root.querySelector<HTMLButtonElement>("[data-testid=pane-ask-first-done] button")).click(); });
    await flush();
    expect(host.calls).toEqual(["strike rule:r6", "strike rule:r7", "restore rule:r6", "restore rule:r7"]);
    expect(host.never).not.toHaveBeenCalled();
  });

  it("offers no narrower press when every yes went unused, only the line", async () => {
    const host = fakeHost([], LEDGER().filter((l) => l.id !== "rule:r1"));
    sheet(host);
    await flush();
    expect(narrower()).toBeUndefined();
    expect(testid("pane-unused-text")?.textContent).toContain("2 permissions here were not used by any agent in the last 30 days");
    expect(testid("pane-unused-text")?.textContent).not.toContain("What agents do use stays allowed.");
  });

  it("says nothing about unused permissions when every yes is in use", async () => {
    sheet(fakeHost([], [ledgerLine("rule:r1")]));
    await flush();
    expect(testid("pane-unused")).toBeNull();
  });
});
