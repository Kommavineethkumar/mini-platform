// @vitest-environment happy-dom
// Lab "What it can touch", agents on an app's own page. The Library page of an app says which of its exported actions an
// agent may run without asking, from the standing yeses in the Trust ledger, and lists each yes with what it covers.
// Revoke strikes that one line with Undo for 10 seconds that puts back the very same line; a harness's or an organisation's
// yes opens the Trust ledger instead. Nothing here makes or widens a yes; with the lab off the page is as before.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { TrustLine as HostTrustLine } from "@mini/types";
import { hostLedgerLines } from "../settings/trustLogic";
import {
  agentsFor, appAgentSummary, appAgentYeses, appRestoredText, appRevokedText, namespacesOf, reachOf, reachText, revokeLabel, weightText,
} from "../library/appAgentYeses";
import { AppAgentTouch } from "../library/AppAgentTouch";
import { AppSettings } from "../library/AppSettings";
import { api } from "../../api/client";
import { labTouch, resetLabsForTest } from "../../state/labs";
import { TOUCH_UNDO_MS } from "../common/touchMap";

const DAY = 86_400_000;
const NOW = Date.now();

const ACTIONS = [
  { id: "notes.create.v1", title: "Create note", sideEffect: "local" },
  { id: "notes.list.v1", title: "List notes", sideEffect: "none" },
  { id: "notes.delete.v1", title: "Delete note", sideEffect: "destructive" },
  { id: "notes.share.v1", title: "Share note", sideEffect: "external" },
];

const line = (id: string, o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id, ref: { store: id.startsWith("harness:") ? "harness" : id.startsWith("grant:") ? "grant" : "rule", id: id.split(":").slice(1).join(":") },
  source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "delete", action: "notes.delete.v1",
  where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" }, risk: "high",
  givenAt: NOW - 3 * DAY, expiresAt: NOW + 20 * DAY, endsWith: "time", revocable: "now", status: "active", uses: 2, lastUsedAt: NOW - DAY,
  ...o,
}) as HostTrustLine;

const LINES: HostTrustLine[] = [
  line("rule:r1"),
  line("rule:r2", { source: "guest", kind: "guest", action: "notes.*", who: { kind: "external", name: "Claude Code", id: "ag1" }, via: "mcp", uses: 0 }),
  line("rule:r3", { source: "org", kind: "other", action: "notes.list.v1", locked: { orgId: "o1" }, revocable: "admin-only", expiresAt: null }),
  // Never on this page: another app's action, a capability, a harness's tool, a block, a struck line, an app's own grant.
  line("rule:r4", { action: "mail.send.v1", kind: "send" }),
  line("rule:r5", { action: "cap:vault.fill", kind: "credential" }),
  line("harness:h1:0", { source: "harness", kind: "edit", action: "Edit", who: { kind: "harness", name: "Codex", id: "h1" }, revocable: "end-session", endsWith: "session", expiresAt: null }),
  line("rule:r6", { decision: "deny", action: "notes.create.v1" }),
  line("rule:r7", { action: "notes.create.v1", status: "revoked", revokedAt: NOW - DAY }),
  line("grant:g1", { source: "app", action: "notes.share.v1", who: { kind: "app", name: "Mail", id: "dev.mini.mail" } }),
];

describe("which of an app's actions agents may run without asking, the data", () => {
  const yeses = () => appAgentYeses(hostLedgerLines(LINES, NOW), "dev.mini.notes", ACTIONS);

  it("reads a line's reach over the app's actions, by exact id, namespace or everything", () => {
    expect([...namespacesOf("dev.mini.notes", ACTIONS)]).toEqual(["notes"]);
    expect(reachOf("notes.delete", "dev.mini.notes", ACTIONS)?.actions.map((a) => a.id)).toEqual(["notes.delete.v1"]);
    expect(reachOf("notes.*", "dev.mini.notes", ACTIONS)).toMatchObject({ whole: true, everyApp: false });
    expect(reachOf("*", "dev.mini.notes", ACTIONS)).toMatchObject({ whole: true, everyApp: true });
    expect(reachOf("mail.send.v1", "dev.mini.notes", ACTIONS)).toBeUndefined();
    expect(reachOf("cap:notes.read", "dev.mini.notes", ACTIONS)).toBeUndefined();
    expect(reachOf("notesy.*", "dev.mini.notes", ACTIONS)).toBeUndefined();
    // An app with no actions is still reached by its own namespace.
    expect(reachOf("canvas.*", "dev.mini.canvas", [])).toEqual({ actions: [], whole: true, everyApp: false });
  });

  it("keeps only agent permissions that apply now and reach this app", () => {
    expect(yeses().map((y) => y.hold.line.id)).toEqual(["rule:r1", "rule:r3", "rule:r2"]);
    expect(agentsFor("notes.delete.v1", yeses())).toEqual(["Agent", "Claude Code"]);
    expect(agentsFor("notes.list", yeses())).toEqual(["Agent", "Claude Code"]);
    expect(agentsFor("notes.create.v1", yeses())).toEqual(["Claude Code"]);
  });

  it("says what each yes covers and how heavy it is, in plain words", () => {
    const [del, list, all] = yeses();
    expect(reachText(del, "Notes")).toBe("Covers Delete note.");
    expect(reachText(all, "Notes")).toBe("Covers all 4 actions in Notes.");
    expect(weightText(del)).toBe("Some of them delete or overwrite.");
    expect(weightText(all)).toBe("Some of them delete or overwrite, and some send data out.");
    expect(weightText(list)).toBe("");
    expect(appAgentSummary(yeses(), "Notes", 4)).toBe("Agent and Claude Code may run all of Notes' actions without asking you first, from 3 permissions you gave.");
    expect(appAgentSummary([del], "Notes", 4)).toBe("Agent may run 1 of Notes' 4 actions without asking you first, from a permission you gave.");
    expect(appAgentSummary([], "Notes", 4)).toBe("You haven’t let any agent use Notes without asking. The rule for each action is under Technical details.");
    expect(appRevokedText(del, "Notes")).toBe("Agent will ask before it runs Delete note again");
    expect(appRestoredText(all, "Notes")).toBe("Put back. Claude Code can use Notes without asking");
    expect(revokeLabel(del, "Notes")).toBe("Revoke Agent's permission for Delete note");
  });

  it("says plainly when a yes reaches past this app", () => {
    const [every] = appAgentYeses(hostLedgerLines([line("rule:r9", { action: "*", kind: "other" })], NOW), "dev.mini.notes", ACTIONS);
    expect(every.everyApp).toBe(true);
    expect(reachText(every, "Notes")).toBe("Covers every app's actions, Notes' included.");
    expect(revokeLabel(every, "Notes")).toBe("Revoke Agent's permission for every app's actions, not only Notes'");
    expect(appRevokedText(every, "Notes")).toBe("Agent will ask before it runs any app's actions again");
  });
});

// ---------------------------------------------------------------- the section

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root); resetLabsForTest();
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); vi.useRealTimers(); resetLabsForTest(); });

function must<T>(v: T | null | undefined): T { if (v == null) throw new Error("missing"); return v; }
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const byLabel = (label: string) => must([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label") === label));

function fakeApi(opts: { lines?: HostTrustLine[]; failRead?: boolean; restoreFails?: boolean } = {}) {
  let live = [...(opts.lines ?? LINES)];
  const calls: string[] = [];
  const set = (id: string, o: Partial<HostTrustLine>) => { live = live.map((l) => (l.id === id ? { ...l, ...o } : l)); };
  return {
    calls,
    trust: vi.fn(async () => { if (opts.failRead) throw new Error("down"); return { lines: live }; }),
    revokeTrust: vi.fn(async (id: string) => { calls.push(`strike ${id}`); set(id, { status: "revoked", revokedAt: Date.now() }); return {}; }),
    restoreTrust: vi.fn(async (id: string) => {
      calls.push(`restore ${id}`);
      if (opts.restoreFails) throw Object.assign(new Error("conflict"), { status: 409, detail: { reason: "expired_while_struck" } });
      set(id, { status: "active", revokedAt: undefined });
      return {};
    }),
    createTrustLine: vi.fn(async () => { throw new Error("never"); }),
    createRule: vi.fn(async () => { throw new Error("never"); }),
  };
}

async function mount(client: ReturnType<typeof fakeApi>, extra: Record<string, unknown> = {}) {
  const notify = vi.fn();
  const onOpenLine = vi.fn();
  const onYeses = vi.fn();
  act(() => render(h(AppAgentTouch, { appId: "dev.mini.notes", appName: "Notes", actions: ACTIONS, api: client as never, notify, onOpenLine, onYeses, ...extra }), root));
  await flush();
  return { notify, onOpenLine, onYeses };
}

describe("Agents in this app", () => {
  it("lists each yes with what it covers, Revoke where Undo works and Open where it does not", async () => {
    const client = fakeApi();
    const { onOpenLine, onYeses } = await mount(client);
    expect(root.querySelector('[data-testid="app-agents-summary"]')?.textContent).toBe("Agent and Claude Code may run all of Notes' actions without asking you first, from 3 permissions you gave.");
    const rows = [...root.querySelectorAll('[data-testid="app-agent"]')];
    expect(rows.map((r) => r.getAttribute("data-line"))).toEqual(["rule:r1", "rule:r3", "rule:r2"]);
    expect(rows[0].textContent).toContain("Covers Delete note. Some of them delete or overwrite.");
    expect(rows[1].textContent).toContain("Set by your organisation.");
    expect(rows[1].querySelector("button")?.textContent).toBe("Open");
    expect(onYeses).toHaveBeenLastCalledWith(expect.arrayContaining([expect.objectContaining({ whole: true })]));
    await act(async () => { must(rows[1].querySelector("button")).click(); });
    expect(onOpenLine).toHaveBeenCalledWith("rule:r3");
    expect(client.revokeTrust).not.toHaveBeenCalled();
  });

  it("revokes one line on a press, and Undo puts back that same line once", async () => {
    const client = fakeApi();
    const { notify } = await mount(client);
    await act(async () => { byLabel("Revoke Agent's permission for Delete note").click(); });
    await flush();
    expect(client.calls).toEqual(["strike rule:r1"]);
    expect(notify).toHaveBeenCalledWith("Agent will ask before it runs Delete note again", expect.objectContaining({ action: "Undo", ttl: TOUCH_UNDO_MS }));
    const gone = must(root.querySelector('[data-testid="app-agent-revoked"]'));
    expect(gone.textContent).toContain("Revoked. Agent will ask before it runs Delete note again.");
    await act(async () => { byLabel("Undo: put back Agent's permission").click(); });
    await flush();
    // The toast's Undo after the inline one does nothing more.
    const onAction = notify.mock.calls[0][1].onAction as () => void;
    await act(async () => { onAction(); });
    await flush();
    expect(client.calls).toEqual(["strike rule:r1", "restore rule:r1"]);
    expect(notify).toHaveBeenLastCalledWith("Put back. Agent can run Delete note without asking");
    expect(root.querySelector('[data-testid="app-agent-revoked"]')).toBeNull();
    expect(client.createTrustLine).not.toHaveBeenCalled();
    expect(client.createRule).not.toHaveBeenCalled();
  });

  it("drops the Undo after 10 seconds, and says a refused restore in plain words", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const client = fakeApi({ restoreFails: true });
    await mount(client);
    await act(async () => { byLabel("Revoke Claude Code's permission for Notes").click(); });
    await flush();
    expect(root.querySelector('[data-testid="app-agent-revoked"]')).not.toBeNull();
    await act(async () => { byLabel("Undo: put back Claude Code's permission").click(); });
    await flush();
    expect(root.textContent).toContain("reached its end after you removed it");
    await act(async () => { byLabel("Revoke Agent's permission for Delete note").click(); });
    await flush();
    await act(async () => { vi.advanceTimersByTime(TOUCH_UNDO_MS + 10); });
    await flush();
    expect(root.querySelector('[data-testid="app-agent-revoked"]')).toBeNull();
  });

  it("says so when nothing lets an agent skip asking, and when the ledger can't be read", async () => {
    await mount(fakeApi({ lines: [line("rule:r4", { action: "mail.send.v1" })] }));
    expect(root.querySelector('[data-testid="app-agents-summary"]')?.textContent).toBe("You haven’t let any agent use Notes without asking. The rule for each action is under Technical details.");
    expect(root.querySelector('[data-testid="app-agent"]')).toBeNull();
    act(() => render(null, root));
    await mount(fakeApi({ failRead: true }));
    expect(root.querySelector('[data-testid="app-agents-unread"]')).not.toBeNull();
  });
});

describe("the Library page", () => {
  const app = {
    id: "dev.mini.notes", version: "1.0.0", scope: { kind: "user" }, enabled: true, required: false, source: "local", sha256: "x", installedAt: 1, dir: "/x",
    manifest: { id: "dev.mini.notes", name: "Notes", version: "1.0.0", publisher: { name: "Mini" }, views: [], actions: ACTIONS, capabilities: [], settings: [] },
    grants: [], settings: {},
  };
  const mountPage = async (openLedgerLine = vi.fn()) => {
    vi.spyOn(api, "app").mockResolvedValue(app as never);
    vi.spyOn(api, "activity").mockResolvedValue([]);
    act(() => render(h(AppSettings, { appId: app.id, tree: undefined, onBack: () => {}, openApp: () => {}, toast: () => {}, onGone: () => {}, openLedgerLine }), root));
    await flush(); await flush();
  };

  it("with the lab off: no ledger read and no marks on the actions", async () => {
    const trust = vi.spyOn(api, "trust").mockResolvedValue({ lines: LINES });
    await mountPage();
    expect(trust).not.toHaveBeenCalled();
    expect(root.querySelector('[data-testid="app-agents"]')).toBeNull();
    expect(root.querySelector('[data-testid="action-agent-free"]')).toBeNull();
  });

  it("with the lab on: each covered action says who runs it without asking, and the section lists the permissions", async () => {
    labTouch.value = true;
    vi.spyOn(api, "trust").mockResolvedValue({ lines: LINES });
    const openLedgerLine = vi.fn();
    await mountPage(openLedgerLine);
    const marks = [...root.querySelectorAll('[data-testid="action-agent-free"]')].map((m) => m.textContent);
    expect(marks).toEqual([
      "Claude Code runs it without asking, from your yes.",
      "Agent and Claude Code run it without asking, from your yes.",
      "Agent and Claude Code run it without asking, from your yes.",
      "Claude Code runs it without asking, from your yes.",
    ]);
    expect(root.querySelectorAll('[data-testid="app-agent"]').length).toBe(3);
    await act(async () => { byLabel("Open Agent's permission in What you've allowed").click(); });
    expect(openLedgerLine).toHaveBeenCalledWith("rule:r3");
  });
});
