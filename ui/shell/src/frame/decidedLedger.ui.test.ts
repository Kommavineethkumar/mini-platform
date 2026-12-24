// @vitest-environment happy-dom
// Round two hundred and fifty-six (TRUST-SPEC.md 5.9 and 6.11): from the approval card to the line it made. A yes for this task
// or Always allow… on the review dialog leaves a line in the Trust ledger; with What it can touch on, the toast after it
// offers Open the Trust ledger, which reads the ledger once on the press, finds the line by the request it was made from and
// opens it (the pane's sheet where a pane's app lists it, else Settings › Trust at the line), or the whole ledger when the line
// cannot be found. Nothing is read before the press, the words are unchanged, and with the switch off the toast is as before.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest, InstalledApp, TrustLine } from "@mini/types";
import { api } from "../api/client";
import { labTouch, resetLabsForTest } from "../state/labs";
import { apps, focusedId, layout, pendingRequests, reviewRequestId, setLedgerLinkOpener, toasts, winW } from "../state/store";
import { CORE, type ViewItem } from "../state/layout";
import { RequestReview } from "./Overlays";
import { paneTrustFor, paneTrustLines, wireLedgerLinks } from "./PaneTouch";
import { decidedLedgerAction, decidedLedgerParams, leavesLine, lineMadeFrom, madeLine, openLineMadeFrom } from "./decidedLedger";

const NOW = Date.now();
const DAY = 86_400_000;
const NOTES = "dev.mini.notes";
const AGENT = "dev.mini.agent";

const line = (id: string, o: Partial<TrustLine> = {}): TrustLine => ({
  id, ref: { store: "rule", id: id.split(":")[1] ?? id }, source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "other",
  action: "browser.navigate.v1", where: "northwind.example", whereLabel: "northwind.example", scope: { kind: "everywhere", label: "Everywhere" }, risk: "low",
  givenAt: NOW, expiresAt: NOW + 7 * DAY, endsWith: "time", revocable: "now", status: "active", ...o,
} as TrustLine);

const req = (o: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id: "req_a", kind: "action", actor: { kind: "agent", runId: "run_1", appId: AGENT }, summary: "Open northwind.example",
  risk: "low", status: "pending", limits: {}, createdAt: NOW, expiresAt: NOW + 600_000, routedTo: "user",
  action: "browser.navigate.v1", task: "t1", detail: { where: "northwind.example", whereKind: "site" }, ...o,
});

const pane = (id: string, appId: string): ViewItem => ({ id, appId, viewId: "main", slot: "pane" }) as unknown as ViewItem;
const notesApp = {
  id: NOTES, enabled: true, manifest: { id: NOTES, name: "Notes", version: "1.0.0", entry: { ui: "ui/index.html" }, views: [{ id: "main", slots: ["pane"] }],
    actions: [{ id: "notes.create.v1", title: "Create note", sideEffect: "local" }] },
} as unknown as InstalledApp;
const agentApp = { id: AGENT, enabled: true, manifest: { id: AGENT, name: "Agent", version: "1.0.0", entry: { ui: "ui/index.html" }, views: [{ id: "main", slots: ["pane"] }], actions: [{ id: "agent.run.v1", title: "Run", sideEffect: "local" }] } } as unknown as InstalledApp;

let root: HTMLElement;
let decide: ReturnType<typeof vi.fn>;
let trust: ReturnType<typeof vi.fn>;
let revoke: ReturnType<typeof vi.fn>;
let restore: ReturnType<typeof vi.fn>;
let saved: { apps: typeof apps.value; layout: typeof layout.value; w: number; focus: string | null };

beforeEach(() => {
  resetLabsForTest();
  toasts.value = [];
  saved = { apps: apps.peek(), layout: layout.peek(), w: winW.peek(), focus: focusedId.peek() };
  layout.value = { mode: 1, items: [] };
  decide = vi.fn(async () => ({}) as never);
  vi.spyOn(api, "decide").mockImplementation(decide as never);
  vi.spyOn(api, "requests").mockImplementation(async () => pendingRequests.value);
  trust = vi.fn(async () => ({ lines: [line("rule:r9", { createdFrom: { requestId: "req_a", via: "main" } })] }));
  vi.spyOn(api, "trust").mockImplementation(trust as never);
  revoke = vi.fn(); restore = vi.fn();
  vi.spyOn(api, "revokeTrust").mockImplementation(revoke as never);
  vi.spyOn(api, "restoreTrust").mockImplementation(restore as never);
  wireLedgerLinks();
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => { render(null, root); }); root.remove();
  pendingRequests.value = []; reviewRequestId.value = null; toasts.value = [];
  paneTrustFor.value = null; paneTrustLines.value = null;
  apps.value = saved.apps; layout.value = saved.layout; winW.value = saved.w; focusedId.value = saved.focus;
  setLedgerLinkOpener(() => false);
  vi.useRealTimers(); vi.restoreAllMocks(); resetLabsForTest();
});

const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const open = (r: ApprovalRequest) => { pendingRequests.value = [r]; reviewRequestId.value = r.id; act(() => { render(h(RequestReview, { id: r.id }), root); }); };
const button = (t: string | RegExp): HTMLButtonElement => {
  const b = [...document.querySelectorAll<HTMLButtonElement>("button")].find((x) => { const s = x.textContent?.trim() ?? ""; return typeof t === "string" ? s === t : t.test(s); });
  if (!b) throw new Error(`missing button ${t}`);
  return b;
};
const last = () => toasts.value[toasts.value.length - 1];
const settingsOpened = () => layout.value.items.find((i) => i.appId === CORE && i.viewId === "settings");
const nothingChanged = () => { expect(revoke).not.toHaveBeenCalled(); expect(restore).not.toHaveBeenCalled(); };
/** Wait the card's click guard with real timers (the guard is 500 ms), then press. */
const guard = () => new Promise((r) => setTimeout(r, 560));

describe("the line a yes made", () => {
  it("is the allow line whose request is the one decided, never a vouch record, a live one before a struck one", () => {
    const vouch = line("vouch:req_a", { source: "vouch", ref: { store: "vouch", id: "req_a" }, scope: { kind: "once", label: "This send only" }, createdFrom: { requestId: "req_a" } });
    const struck = line("rule:old", { status: "revoked", createdFrom: { requestId: "req_a" } });
    const live = line("rule:r9", { createdFrom: { requestId: "req_a" } });
    const other = line("rule:r2", { createdFrom: { requestId: "req_b" } });
    const deny = line("rule:d1", { decision: "deny", createdFrom: { requestId: "req_a" } });
    expect(lineMadeFrom([vouch, struck, other, deny, live], "req_a")?.id).toBe("rule:r9");
    expect(lineMadeFrom([vouch, struck, other], "req_a")?.id).toBe("rule:old");
    expect(lineMadeFrom([vouch, other, deny], "req_a")).toBeUndefined();
    expect(lineMadeFrom([line("rule:x")], "")).toBeUndefined();
    expect(lineMadeFrom([line("req:req_t", { source: "task", ref: { store: "request", id: "req_t" }, createdFrom: { requestId: "req_t" } })], "req_t")?.id).toBe("req:req_t");
  });

  it("finds the grant line an app's Always made, in the host's own shape (round 259)", () => {
    // `trust::line_from_grant` (crates/mini-host/src/trust.rs): an app's capability Always is a grant, not a rule. Its line
    // names the request only since round 259 (kv `core:trust-from`); before, `createdFrom` was absent and the toast opened the
    // whole ledger. Mini's main window decides with no `via`, so the host leaves it out.
    const grant = line("grant:g_1", { ref: { store: "grant", id: "g_1" }, source: "app", who: { kind: "app", name: "Notes", id: NOTES }, kind: "other",
      action: "cap:host.fs", where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" }, risk: "medium",
      endsWith: "time", revocable: "now", createdFrom: { requestId: "req_cap" } });
    expect(lineMadeFrom([line("rule:r2", { createdFrom: { requestId: "req_b" } }), grant], "req_cap")?.id).toBe("grant:g_1");
    expect(decidedLedgerParams(lineMadeFrom([grant], "req_cap"))).toEqual({ section: "agent", row: "trust", line: "grant:g_1" });
  });

  it("opens that line, or the whole ledger when none was found", () => {
    expect(decidedLedgerParams(line("rule:r9"))).toEqual({ section: "agent", row: "trust", line: "rule:r9" });
    expect(decidedLedgerParams(undefined)).toEqual({ section: "agent", row: "trust" });
  });

  it("is offered only for a decision that leaves a line, and only with What it can touch on", () => {
    expect(["allow_task", "allow_task_site", "allow_task_where", "allow_always"].every((d) => leavesLine(d as never))).toBe(true);
    expect(leavesLine("allow_once")).toBe(false);
    expect(leavesLine("deny")).toBe(false);
    labTouch.value = false;
    expect(decidedLedgerAction("req_a", "allow_always")).toBeUndefined();
    labTouch.value = true;
    expect(decidedLedgerAction("req_a", "allow_once")).toBeUndefined();
    expect(decidedLedgerAction("req_a", "deny")).toBeUndefined();
    expect(decidedLedgerAction("req_a", "allow_always")?.action).toBe("See what you've allowed");
    expect(trust).not.toHaveBeenCalled();
  });

  it("a decided request made a line only when it was allowed with such a decision (round 265, the Requests page)", () => {
    expect(madeLine({ status: "allowed", decision: "allow_always" })).toBe(true);
    expect(madeLine({ status: "allowed", decision: "allow_task_site" })).toBe(true);
    expect(madeLine({ status: "allowed", decision: "allow_once" })).toBe(false);
    expect(madeLine({ status: "allowed" })).toBe(false);
    expect(madeLine({ status: "denied", decision: "deny" })).toBe(false);
    expect(madeLine({ status: "expired" })).toBe(false);
  });

  it("reads the ledger once on the press, and opens the whole ledger for an older host or a failed read", async () => {
    const opened: unknown[][] = [];
    const open = (p: Record<string, unknown>, l: readonly TrustLine[] | undefined) => { opened.push([p, l?.length]); };
    await openLineMadeFrom("req_a", { read: async () => ({ lines: [line("rule:r9", { createdFrom: { requestId: "req_a" } })] }), open });
    await openLineMadeFrom("req_a", { read: async () => null, open });
    await openLineMadeFrom("req_a", { read: async () => { throw new Error("offline"); }, open });
    await openLineMadeFrom("req_a", { read: async () => ({ lines: [line("rule:r2", { createdFrom: { requestId: "req_b" } })] }), open });
    expect(opened).toEqual([
      [{ section: "agent", row: "trust", line: "rule:r9" }, 1],
      [{ section: "agent", row: "trust" }, undefined],
      [{ section: "agent", row: "trust" }, undefined],
      [{ section: "agent", row: "trust" }, undefined],
    ]);
  });
});

describe("the toast after a yes on the review dialog", () => {
  it("Always allow…: the same words with Open the Trust ledger, read only on the press, opening Settings at the line", async () => {
    labTouch.value = true;
    open(req());
    await guard();
    act(() => { button("More ways to allow").click(); });
    await guard();
    act(() => { button("Allow for a while…").click(); });
    await act(async () => { button(/^Allow for \d+ days$/).click(); });
    await flush();
    expect(decide).toHaveBeenCalledWith("req_a", "allow_always", expect.anything());
    expect(last()).toMatchObject({ text: "Allowed for a while. You can take it back in Settings.", icon: "check", action: "See what you've allowed" });
    expect(trust).not.toHaveBeenCalled();
    await act(async () => { last().onAction?.(); });
    await flush();
    expect(trust).toHaveBeenCalledTimes(1);
    expect(settingsOpened()?.params).toMatchObject({ section: "agent", row: "trust", line: "rule:r9" });
    expect(decide).toHaveBeenCalledTimes(1);
    nothingChanged();
  });

  it("a yes for this task opens its own line", async () => {
    labTouch.value = true;
    trust.mockImplementation(async () => ({ lines: [line("req:req_a", { source: "task", ref: { store: "request", id: "req_a" }, scope: { kind: "task", id: "t1", label: "This task" }, createdFrom: { requestId: "req_a" } })] }));
    open(req());
    await guard();
    await act(async () => { button("Allow northwind.example for this task").click(); });
    await flush();
    expect(last()).toMatchObject({ text: "Allowed.", action: "See what you've allowed" });
    await act(async () => { last().onAction?.(); });
    await flush();
    expect(settingsOpened()?.params).toMatchObject({ section: "agent", row: "trust", line: "req:req_a" });
    nothingChanged();
  });

  it("an older host that cannot list the ledger: the whole ledger, never a line said to be gone", async () => {
    labTouch.value = true;
    trust.mockImplementation(async () => null);
    open(req());
    await guard();
    act(() => { button("More ways to allow").click(); });
    await guard();
    act(() => { button("Allow for a while…").click(); });
    await act(async () => { button(/^Allow for \d+ days$/).click(); });
    await flush();
    await act(async () => { last().onAction?.(); });
    await flush();
    const params = settingsOpened()?.params as Record<string, unknown> | undefined;
    expect(params).toMatchObject({ section: "agent", row: "trust" });
    expect(params && "line" in params).toBe(false);
  });

  it("Allow once and Don't allow offer nothing more", async () => {
    labTouch.value = true;
    open(req());
    await guard();
    await act(async () => { button("Allow once").click(); });
    await flush();
    expect(last()).toMatchObject({ text: "Allowed." });
    expect(last().action).toBeUndefined();
    toasts.value = [];
    open(req({ id: "req_b" }));
    await act(async () => { button("Don't allow").click(); });
    await flush();
    expect(last().text).toMatch(/^Not allowed\. .* was told no\.$/);
    expect(last().action).toBeUndefined();
    expect(trust).not.toHaveBeenCalled();
  });

  it("with What it can touch off the toast is as before and nothing is read", async () => {
    labTouch.value = false;
    open(req());
    await guard();
    act(() => { button("More ways to allow").click(); });
    await guard();
    act(() => { button("Allow for a while…").click(); });
    await act(async () => { button(/^Allow for \d+ days$/).click(); });
    await flush();
    expect(last()).toMatchObject({ text: "Allowed for a while. You can take it back in Settings." });
    expect(last().action).toBeUndefined();
    expect(trust).not.toHaveBeenCalled();
  });
});

describe("with a split pane open", () => {
  it("opens the line in the sheet over the pane whose app it reaches, from the lines read on the press", async () => {
    labTouch.value = true;
    apps.value = [notesApp, agentApp];
    winW.value = 1600;
    layout.value = { mode: 2, items: [pane("a", AGENT), pane("n", NOTES)] };
    focusedId.value = "a";
    // The headers have not read the new yes yet: the press's own read finds it.
    paneTrustLines.value = [];
    trust.mockImplementation(async () => ({ lines: [line("rule:n9", { action: "notes.create.v1", where: "*", whereLabel: "Anywhere", createdFrom: { requestId: "req_n" } })] }));
    await openLineMadeFrom("req_n");
    expect(paneTrustFor.value).toEqual({ appId: NOTES, line: "rule:n9" });
    expect(settingsOpened()).toBeUndefined();
    nothingChanged();
  });
});
