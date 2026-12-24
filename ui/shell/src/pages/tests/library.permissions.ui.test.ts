// @vitest-environment happy-dom
// Consolidated Library UI suite (app agents, app ask first, blocked, capability summary, dont allow agents, dont allow all, dont allow tick again, granted revoke, libblocked) using libraryHarness.
import { api, normalizeReview } from "../../api/client";
import { labLibBlocked, labTouch, resetLabsForTest } from "../../state/labs";
import { apps } from "../../state/store";
import { ASK_FIRST_UNDO_MS } from "../common/touchAgents";
import { REVOKED_RESTORABLE, TOUCH_UNDO_MS, revokeOneGrant } from "../common/touchMap";
import { putBack, putBacks, putBacksFor, resetPutBacksForTest } from "../common/touchPutBack";
import { CatalogGrid, LibraryPage } from "../library";
import { AppAgentTouch } from "../library/AppAgentTouch";
import { AppDetail } from "../library/AppDetail";
import { AppSettings } from "../library/AppSettings";
import { DontAllowAll, areaRevokes, useDontAllow } from "../library/DontAllowAll";
import { agentsFor, appAgentSummary, appAgentYeses, appRestoredText, appRevokedText, namespacesOf, reachOf, reachText, revokeLabel, weightText } from "../library/appAgentYeses";
import { appAskFirstPlan, appAskFirstRestoredText, appAskFirstStayText, appAskFirstStruckText, appUnusedPlan, appUnusedText, yesName } from "../library/appAskFirst";
import type { BlockEntry } from "../library/blockLine";
import { DONT_ALLOW_UNDO_MS, dontAllowAgentStayText, dontAllowAgents, dontAllowLabel, dontAllowPlan, dontAllowRestoredText, dontAllowStayText, dontAllowStruckText, dontAllowText, dontAllowUndoText } from "../library/dontAllowPlan";
import { askedCapabilities, canSummary, homepageOf, type RichEntry } from "../library/logic";
import { installedCells } from "../library/reviewCells";
import { hostLedgerLines } from "../settings/trustLogic";
import type { CapabilityRequest, Grant, InstalledApp, TrustLine as HostTrustLine } from "@mini/types";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLibraryEnv, must, flush } from "./library.fixture";

const env = useLibraryEnv();
describe("Library · app agents", () => {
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

  beforeEach(() => {
    resetLabsForTest();
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
  });

  function must<T>(v: T | null | undefined): T { if (v == null) throw new Error("missing"); return v; }
  const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const byLabel = (label: string) => must([...env.root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label") === label));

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
    act(() => render(h(AppAgentTouch, { appId: "dev.mini.notes", appName: "Notes", actions: ACTIONS, api: client as never, notify, onOpenLine, onYeses, ...extra }), env.root));
    await flush();
    return { notify, onOpenLine, onYeses };
  }

  describe("Agents in this app", () => {
    it("lists each yes with what it covers, Revoke where Undo works and Open where it does not", async () => {
      const client = fakeApi();
      const { onOpenLine, onYeses } = await mount(client);
      expect(env.root.querySelector('[data-testid="app-agents-summary"]')?.textContent).toBe("Agent and Claude Code may run all of Notes' actions without asking you first, from 3 permissions you gave.");
      const rows = [...env.root.querySelectorAll('[data-testid="app-agent"]')];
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
      const gone = must(env.root.querySelector('[data-testid="app-agent-revoked"]'));
      expect(gone.textContent).toContain("Revoked. Agent will ask before it runs Delete note again.");
      await act(async () => { byLabel("Undo: put back Agent's permission").click(); });
      await flush();
      // The toast's Undo after the inline one does nothing more.
      const onAction = notify.mock.calls[0][1].onAction as () => void;
      await act(async () => { onAction(); });
      await flush();
      expect(client.calls).toEqual(["strike rule:r1", "restore rule:r1"]);
      expect(notify).toHaveBeenLastCalledWith("Put back. Agent can run Delete note without asking");
      expect(env.root.querySelector('[data-testid="app-agent-revoked"]')).toBeNull();
      expect(client.createTrustLine).not.toHaveBeenCalled();
      expect(client.createRule).not.toHaveBeenCalled();
    });

    it("drops the Undo after 10 seconds, and says a refused restore in plain words", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const client = fakeApi({ restoreFails: true });
      await mount(client);
      await act(async () => { byLabel("Revoke Claude Code's permission for Notes").click(); });
      await flush();
      expect(env.root.querySelector('[data-testid="app-agent-revoked"]')).not.toBeNull();
      await act(async () => { byLabel("Undo: put back Claude Code's permission").click(); });
      await flush();
      expect(env.root.textContent).toContain("reached its end after you removed it");
      await act(async () => { byLabel("Revoke Agent's permission for Delete note").click(); });
      await flush();
      await act(async () => { vi.advanceTimersByTime(TOUCH_UNDO_MS + 10); });
      await flush();
      expect(env.root.querySelector('[data-testid="app-agent-revoked"]')).toBeNull();
    });

    it("says so when nothing lets an agent skip asking, and when the ledger can't be read", async () => {
      await mount(fakeApi({ lines: [line("rule:r4", { action: "mail.send.v1" })] }));
      expect(env.root.querySelector('[data-testid="app-agents-summary"]')?.textContent).toBe("You haven’t let any agent use Notes without asking. The rule for each action is under Technical details.");
      expect(env.root.querySelector('[data-testid="app-agent"]')).toBeNull();
      act(() => render(null, env.root));
      await mount(fakeApi({ failRead: true }));
      expect(env.root.querySelector('[data-testid="app-agents-unread"]')).not.toBeNull();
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
      act(() => render(h(AppSettings, { appId: app.id, tree: undefined, onBack: () => {}, openApp: () => {}, toast: () => {}, onGone: () => {}, openLedgerLine }), env.root));
      await flush(); await flush();
    };

    it("with the lab off: no ledger read and no marks on the actions", async () => {
      const trust = vi.spyOn(api, "trust").mockResolvedValue({ lines: LINES });
      await mountPage();
      expect(trust).not.toHaveBeenCalled();
      expect(env.root.querySelector('[data-testid="app-agents"]')).toBeNull();
      expect(env.root.querySelector('[data-testid="action-agent-free"]')).toBeNull();
    });

    it("with the lab on: each covered action says who runs it without asking, and the section lists the permissions", async () => {
      labTouch.value = true;
      vi.spyOn(api, "trust").mockResolvedValue({ lines: LINES });
      const openLedgerLine = vi.fn();
      await mountPage(openLedgerLine);
      const marks = [...env.root.querySelectorAll('[data-testid="action-agent-free"]')].map((m) => m.textContent);
      expect(marks).toEqual([
        "Claude Code runs it without asking, from your yes.",
        "Agent and Claude Code run it without asking, from your yes.",
        "Agent and Claude Code run it without asking, from your yes.",
        "Claude Code runs it without asking, from your yes.",
      ]);
      expect(env.root.querySelectorAll('[data-testid="app-agent"]').length).toBe(3);
      await act(async () => { byLabel("Open Agent's permission in What you've allowed").click(); });
      expect(openLedgerLine).toHaveBeenCalledWith("rule:r3");
    });
  });
});

describe("Library · app ask first", () => {
  const DAY = 86_400_000;
  const NOW = Date.now();

  const ACTIONS = [
    { id: "notes.create.v1", title: "Create note", sideEffect: "local" },
    { id: "notes.list.v1", title: "List notes", sideEffect: "none" },
    { id: "notes.delete.v1", title: "Delete note", sideEffect: "destructive" },
  ];

  const line = (id: string, o: Partial<HostTrustLine> = {}): HostTrustLine => ({
    id, ref: { store: "rule", id: id.split(":").slice(1).join(":") },
    source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "delete", action: "notes.delete.v1",
    where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" }, risk: "high",
    givenAt: NOW - 3 * DAY, expiresAt: NOW + 60 * DAY, endsWith: "time", revocable: "now", status: "active", uses: 2, lastUsedAt: NOW - DAY,
    ...o,
  }) as HostTrustLine;

  const LINES: HostTrustLine[] = [
    // In use, given 3 days ago.
    line("rule:r1"),
    // Claude Code's yes for all of Notes, given 40 days ago and never used.
    line("rule:r2", { source: "guest", kind: "guest", action: "notes.*", who: { kind: "external", name: "Claude Code", id: "ag1" }, via: "mcp", uses: 0, givenAt: NOW - 40 * DAY }),
    // Stays: an organisation's, and a yes for every app's actions.
    line("rule:r3", { source: "org", kind: "other", action: "notes.list.v1", locked: { orgId: "o1" }, revocable: "admin-only", expiresAt: null }),
    line("rule:r4", { kind: "other", action: "*" }),
    // Never on this page: another app's action.
    line("rule:r5", { action: "mail.send.v1", kind: "send" }),
  ];

  const yeses = (ls = LINES) => appAgentYeses(hostLedgerLines(ls, NOW), "dev.mini.notes", ACTIONS);

  describe("Ask me first in an app, the plan", () => {
    it("strikes only permissions that reach this app alone and come back with Undo; the rest stay, with why", () => {
      const plan = appAskFirstPlan(yeses());
      expect(plan.strike.map((y) => y.hold.line.id)).toEqual(["rule:r1", "rule:r2"]);
      expect(plan.stay.map((s) => [s.yes.hold.line.id, s.why])).toEqual([["rule:r3", "locked"], ["rule:r4", "every-app"]]);
      expect(appAskFirstStayText("Notes", plan.stay)).toBe(
        "This leaves 2 permissions: Agent's permission for List notes (set by your organisation) and Agent's permission for every app's actions (it reaches past Notes, so revoke it on its own line).",
      );
      expect(appAskFirstStayText("Notes", [])).toBe("");
    });

    it("calls a yes unused only when it is old enough and the host counted no use", () => {
      const unused = appUnusedPlan(yeses(), NOW);
      expect(unused.map((y) => y.hold.line.id)).toEqual(["rule:r2"]);
      expect(appUnusedText("Notes", unused, NOW)).toBe("1 permission here was not used by any agent in the last 30 days: Claude Code's permission for Notes (not used).");
      // A yes for every app is never offered, even when unused.
      const every = yeses([line("rule:r9", { action: "*", uses: 0, givenAt: NOW - 90 * DAY })]);
      expect(appUnusedPlan(every, NOW)).toEqual([]);
    });

    it("says what was struck and what came back in plain words", () => {
      const [del, all] = appAskFirstPlan(yeses()).strike;
      expect(yesName(del, "Notes")).toBe("Agent's permission for Delete note");
      expect(appAskFirstStruckText("Notes", [del, all])).toBe("Agents will ask before they use Notes. 2 permissions revoked.");
      expect(appAskFirstStruckText("Notes", [all])).toBe("Claude Code will ask before it uses Notes. 1 permission revoked.");
      expect(appAskFirstRestoredText("Notes", [del, all], 2)).toBe("Put back 2 permissions. Agents can use Notes without asking again.");
      expect(appAskFirstRestoredText("Notes", [del], 2, "Gone.")).toBe("Put back 1 of 2 permissions. Agent can use Notes without asking again. Gone.");
      expect(appAskFirstRestoredText("Notes", [], 2, "Gone.")).toBe("Nothing was put back. Gone.");
    });
  });

  // ---------------------------------------------------------------- the section

  function must<T>(v: T | null | undefined): T { if (v == null) throw new Error("missing"); return v; }
  const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const byText = (text: string) => must([...env.root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === text));
  const testid = (id: string) => env.root.querySelector(`[data-testid="${id}"]`);

  function fakeApi(opts: { lines?: HostTrustLine[]; failOn?: string; restoreFailsOn?: string } = {}) {
    let live = [...(opts.lines ?? LINES)];
    const calls: string[] = [];
    const set = (id: string, o: Partial<HostTrustLine>) => { live = live.map((l) => (l.id === id ? { ...l, ...o } : l)); };
    return {
      calls,
      trust: vi.fn(async () => ({ lines: live })),
      revokeTrust: vi.fn(async (id: string) => {
        if (id === opts.failOn) throw new Error("The host said no.");
        calls.push(`strike ${id}`); set(id, { status: "revoked", revokedAt: Date.now() }); return {};
      }),
      restoreTrust: vi.fn(async (id: string) => {
        calls.push(`restore ${id}`);
        if (id === opts.restoreFailsOn) throw Object.assign(new Error("conflict"), { status: 409, detail: { reason: "expired_while_struck" } });
        set(id, { status: "active", revokedAt: undefined });
        return {};
      }),
      createTrustLine: vi.fn(async () => { throw new Error("never"); }),
      createRule: vi.fn(async () => { throw new Error("never"); }),
    };
  }

  async function mount(client: ReturnType<typeof fakeApi>) {
    const notify = vi.fn();
    act(() => render(h(AppAgentTouch, { appId: "dev.mini.notes", appName: "Notes", actions: ACTIONS, api: client as never, notify }), env.root));
    await flush();
    return { notify };
  }

  describe("Ask me first in Notes, on the Library page", () => {
    it("offers both presses and names what stays, and nothing is struck before a press", async () => {
      const client = await (async () => { const c = fakeApi(); await mount(c); return c; })();
      expect(byText("Ask me first in Notes").getAttribute("title")).toBe("Revoke 2 permissions so agents ask before they use Notes. Permissions for every app stay. You can undo it for 10 minutes.");
      expect(testid("app-ask-first-text")?.textContent).toBe("Agents keep working, and ask you before they use Notes.");
      expect(byText("Ask me first for what went unused")).toBeTruthy();
      expect(testid("app-unused-text")?.textContent).toContain("Claude Code's permission for Notes (not used). What agents do use stays allowed.");
      expect(testid("app-ask-first-stay")?.textContent).toContain("Agent's permission for every app's actions (it reaches past Notes");
      // The unused yes says so on its own row too.
      const row = must([...env.root.querySelectorAll('[data-testid="app-agent"]')].find((r) => r.getAttribute("data-line") === "rule:r2"));
      expect(row.textContent).toContain("Given 40 days ago.");
      expect(client.revokeTrust).not.toHaveBeenCalled();
    });

    it("strikes every yes for this app only, and one Undo puts back exactly those, once", async () => {
      const client = fakeApi();
      const { notify } = await mount(client);
      await act(async () => { byText("Ask me first in Notes").click(); });
      await flush();
      expect(client.calls).toEqual(["strike rule:r1", "strike rule:r2"]);
      expect(notify).toHaveBeenCalledWith("Agents will ask before they use Notes. 2 permissions revoked.", expect.objectContaining({ action: "Undo", ttl: TOUCH_UNDO_MS }));
      expect(testid("app-ask-first-done")?.textContent).toContain("You can undo this for 10 minutes");
      // The organisation's and the every-app yes are still listed; the struck ones are gone.
      expect([...env.root.querySelectorAll('[data-testid="app-agent"]')].map((r) => r.getAttribute("data-line"))).toEqual(["rule:r3", "rule:r4"]);
      // Nothing left to strike here, so the press is gone and only the Undo stays.
      expect([...env.root.querySelectorAll("button")].some((b) => b.textContent === "Ask me first in Notes")).toBe(false);
      await act(async () => { byText("Undo").click(); });
      await flush();
      const onAction = notify.mock.calls[0][1].onAction as () => void;
      await act(async () => { onAction(); });
      await flush();
      expect(client.calls).toEqual(["strike rule:r1", "strike rule:r2", "restore rule:r1", "restore rule:r2"]);
      expect(notify).toHaveBeenLastCalledWith("Put back 2 permissions. Agents can use Notes without asking again.");
      expect(testid("app-ask-first-done")).toBeNull();
      expect(client.createTrustLine).not.toHaveBeenCalled();
      expect(client.createRule).not.toHaveBeenCalled();
    });

    it("the narrower press strikes only what went unused and leaves the yes in use", async () => {
      const client = fakeApi();
      await mount(client);
      await act(async () => { byText("Ask me first for what went unused").click(); });
      await flush();
      expect(client.calls).toEqual(["strike rule:r2"]);
      expect(testid("app-ask-first-done")?.textContent).toContain("Claude Code will ask before it uses Notes. 1 permission revoked.");
      // A second press within the window joins the first; one Undo puts back both.
      await act(async () => { byText("Ask me first in Notes").click(); });
      await flush();
      expect(client.calls).toEqual(["strike rule:r2", "strike rule:r1"]);
      expect(testid("app-ask-first-done")?.textContent).toContain("2 permissions revoked.");
      await act(async () => { byText("Undo").click(); });
      await flush();
      expect(client.calls.slice(2).sort()).toEqual(["restore rule:r1", "restore rule:r2"]);
    });

    it("keeps what a failed press struck with its Undo, and says a refused restore", async () => {
      const client = fakeApi({ failOn: "rule:r2", restoreFailsOn: "rule:r1" });
      const { notify } = await mount(client);
      await act(async () => { byText("Ask me first in Notes").click(); });
      await flush();
      expect(client.calls).toEqual(["strike rule:r1"]);
      expect(env.root.textContent).toContain("The host said no.");
      expect(testid("app-ask-first-done")?.textContent).toContain("Agent will ask before it uses Notes. 1 permission revoked.");
      await act(async () => { byText("Undo").click(); });
      await flush();
      expect(notify).toHaveBeenLastCalledWith(expect.stringContaining("Nothing was put back. This permission reached its end after you removed it"));
    });

    it("drops the Undo after 10 minutes, and shows nothing when no yes here can be struck", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const client = fakeApi();
      await mount(client);
      await act(async () => { byText("Ask me first in Notes").click(); });
      await flush();
      await act(async () => { vi.advanceTimersByTime(ASK_FIRST_UNDO_MS + 10); });
      await flush();
      expect(testid("app-ask-first-done")).toBeNull();
      expect(testid("app-ask-first")).toBeNull();
      vi.useRealTimers();
      act(() => render(null, env.root));
      await mount(fakeApi({ lines: [LINES[2], LINES[3]] }));
      expect(testid("app-agents")).not.toBeNull();
      expect(testid("app-ask-first")).toBeNull();
    });
  });
});

describe("Library · blocked", () => {
  const entry = (o: Partial<RichEntry> = {}): RichEntry => ({
    packageId: "dev.acme.notes", version: "1.2.0", name: "Notes", publisher: "Acme", description: "Notes for the team", category: "productivity",
    scopeKind: "org", availability: "available", installed: false, updateAvailable: false, source: "portal:prt_1", ...o,
  } as RichEntry);

  beforeEach(() => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
    });

  async function open(e: RichEntry, versions: unknown) {
    const calls: string[] = [];
    vi.spyOn(api, "portal").mockImplementation((async (portal: string, method: string, path: string) => { calls.push(`${portal} ${method} ${path}`); return versions; }) as typeof api.portal);
    await act(async () => {
      render(h(AppDetail, { entry: e, tree: undefined, onClose: () => {}, onGet: () => {}, onUpdate: () => {}, onSettings: () => {} }), env.root);
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    return calls;
  }
  const buttons = () => [...document.body.querySelectorAll("button")].map((b) => b.textContent?.trim());

  describe("a blocked version in the Library detail", () => {
    it("shows the notice and hides Install when the listed version is blocked", async () => {
      const calls = await open(entry(), [{ version: "1.2.0", createdAt: 1, blockedAt: Date.UTC(2026, 11, 1) }, { version: "1.1.0", createdAt: 0 }]);
      expect(calls).toEqual(["prt_1 GET /packages/dev.acme.notes/versions"]);
      const notice = document.body.querySelector("[role=status]");
      expect(notice?.textContent).toContain("Version 1.2.0 was blocked by the portal operator");
      expect(notice?.textContent).toContain("It can’t be installed.");
      expect(buttons()).not.toContain("Install");
    });

    it("keeps Install when only an older version is blocked", async () => {
      await open(entry(), { versions: [{ version: "1.2.0", createdAt: 1 }, { version: "1.1.0", createdAt: 0, blockedAt: 5 }] });
      expect(document.body.querySelector("[role=status]")).toBeNull();
      expect(buttons()).toContain("Install");
    });

    it("tells someone with the app installed that their copy keeps working", async () => {
      // An installed entry names its own version; a saved listing's version is not the installed one.
      await open(entry({ installed: true, installedVersion: "1.2.0" }), [{ version: "1.2.0", blockedAt: 5 }]);
      expect(document.body.querySelector("[role=status]")?.textContent).toContain("Your copy keeps working");
    });

    it("names the installed version, and its block, after the catalog falls back to an older listed version", async () => {
      // Seen on screen: 0.2.0 installed, operator blocks 0.2.0, the portal now lists 0.1.0 as the entry's version.
      await open(entry({ installed: true, version: "0.1.0", installedVersion: "0.2.0" }), [{ version: "0.2.0", blockedAt: 5 }, { version: "0.1.0" }]);
      expect(document.body.textContent).toContain("Version 0.2.0");
      expect(document.body.textContent).not.toContain("Version 0.1.0");
      expect(document.body.querySelector("[role=status]")?.textContent).toContain("Version 0.2.0 was blocked by the portal operator");
      expect(document.body.querySelector("[role=status]")?.textContent).toContain("Your copy keeps working");
    });

    it("shows no notice when the versions cannot be loaded", async () => {
      vi.spyOn(api, "portal").mockRejectedValue(new Error("offline"));
      await act(async () => { render(h(AppDetail, { entry: entry(), tree: undefined, onClose: () => {}, onGet: () => {}, onUpdate: () => {}, onSettings: () => {} }), env.root); });
      await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
      expect(document.body.querySelector("[role=status]")).toBeNull();
      expect(buttons()).toContain("Install");
    });
  });

  it("refreshes version history when the open listing is refreshed to a new version", async () => {
    const portal = vi.spyOn(api, "portal")
      .mockResolvedValueOnce([{ version: "1.2.0" }])
      .mockResolvedValueOnce([{ version: "1.3.0", blockedAt: 5 }, { version: "1.2.0" }]);
    const show = (version: string) => act(() => render(h(AppDetail, { entry: entry({ version }), tree: undefined,
      onClose: () => {}, onGet: () => {}, onUpdate: () => {}, onSettings: () => {} }), env.root));
    await show("1.2.0");
    await vi.waitFor(() => expect(portal).toHaveBeenCalledTimes(1));
    expect(buttons()).toContain("Install");
    await show("1.3.0");
    await vi.waitFor(() => expect(portal).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(document.body.querySelector("[role=status]")?.textContent).toContain("Version 1.3.0 was blocked"));
    expect(buttons()).not.toContain("Install");
    expect(portal.mock.calls).toEqual([
      ["prt_1", "GET", "/packages/dev.acme.notes/versions"],
      ["prt_1", "GET", "/packages/dev.acme.notes/versions"],
    ]);
  });
});

describe("Library · capability summary", () => {
  const CAPS = [{ id: "storage.kv" }, { id: "notify" }, { id: "host.pty", reason: "Run your build" }, { id: "net.fetch" }, { id: "vault" }] as CapabilityRequest[];

  const entry = (o: Partial<RichEntry> = {}): RichEntry => ({
    packageId: "dev.test.term", version: "1.3.0", name: "Terminal Buddy", publisher: "Lantern Tools", description: "A terminal helper", category: "developer",
    scopeKind: "public", availability: "available", installed: false, updateAvailable: false, source: "local", ...o,
  } as RichEntry);

  beforeEach(() => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
    vi.spyOn(api, "portal").mockImplementation((async () => []) as typeof api.portal);
    });

  const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  const q = (s: string) => document.body.querySelector<HTMLElement>(s);

  describe("canSummary", () => {
    it("names the first three things it asks for, the ones that reach beyond the app first", () => {
      expect(canSummary({ capabilities: CAPS })).toBe("Access: terminal, network, vault and\u00a02\u00a0more");
    });
    it("lists everything when three or fewer, without a count", () => {
      expect(canSummary({ capabilities: [{ id: "storage.kv" }, { id: "host.pty" }] })).toBe("Access: terminal and its own storage");
    });
    it("reads the host's catalogue shape, where the asks sit inside the manifest", () => {
      expect(canSummary({ manifest: { capabilities: [{ id: "host.pty" }, { id: 7 }, null] } })).toBe("Access: terminal");
      expect(askedCapabilities({ manifest: { capabilities: "nope" } })).toBeUndefined();
    });
    it("keeps names' capitals and cuts a title at its comma, so the list and its count stay readable", () => {
      expect(canSummary({ capabilities: [{ id: "storage.person" }, { id: "portal.api" }, { id: "model" }] })).toBe("Access: your own data, Portal and AI models");
    });
    it("says nothing when the entry lists no permissions, rather than claiming there are none", () => {
      expect(canSummary({})).toBeUndefined();
      expect(canSummary({ capabilities: [] })).toBeUndefined();
    });
  });

  describe("the catalogue card", () => {
    it("shows the line under the summary only for an entry that lists permissions", () => {
      act(() => render(h(CatalogGrid, { entries: [entry({ capabilities: CAPS }), entry({ packageId: "dev.test.bare", name: "Bare" })], tree: undefined, onOpen() {}, onGet() {}, onUpdate() {} }), env.root));
      const lines = [...document.body.querySelectorAll('[data-testid="lib-can"]')];
      expect(lines.map((l) => l.textContent)).toEqual(["Access: terminal, network, vault and\u00a02\u00a0more"]);
    });
  });

  describe("the detail sheet", () => {
    it("puts the summary above the permission list, from a manifest's asks too", async () => {
      act(() => render(h(AppDetail, { entry: entry({ manifest: { capabilities: [{ id: "storage.kv" }, { id: "host.pty" }] } } as never), tree: undefined, onClose() {}, onGet() {}, onUpdate() {}, onSettings() {} }), env.root));
      await tick();
      expect(q('[data-testid="capability-summary"]')?.textContent).toBe("Asks to use its own storage, terminal.");
    });
  });

  describe("where the app comes from", () => {
    it("is said in words on the detail sheet, for a bundled and a portal listing", async () => {
      for (const [source, text] of [["local", "Mini's built-in catalogue"], ["portal:acct_1", "your organisation's portal"]] as const) {
        act(() => render(h(AppDetail, { entry: entry({ source }), tree: undefined, onClose() {}, onGet() {}, onUpdate() {}, onSettings() {} }), env.root));
        await tick();
        expect(document.body.textContent).toContain(`From${text}`);
      }
    });
  });

  describe("the settings page", () => {
    it("summarises what the app declares", async () => {
      const app = {
        id: "dev.fixture.term", version: "1.0.0", scope: { kind: "user" }, source: "local", sha256: "x", installedAt: 1, enabled: true, required: false, settings: {}, grants: [],
        manifest: { id: "dev.fixture.term", name: "Fixture", version: "1.0.0", publisher: { name: "Fixture" }, actions: [], views: [], capabilities: [{ id: "storage.kv" }, { id: "notify" }] },
      } as unknown as Awaited<ReturnType<typeof api.app>>;
      vi.spyOn(api, "app").mockResolvedValue(app);
      await act(async () => { render(h(AppSettings, { appId: app.id, tree: undefined, onBack() {}, openApp() {}, toast() {}, onGone() {} }), env.root); });
      await vi.waitFor(() => expect(q('[data-testid="capability-summary"]')).not.toBeNull());
      expect(q('[data-testid="capability-summary"]')?.textContent).toBe("Asks to use its own storage, notifications. It does not ask for network access, a terminal or programs.");
      expect(document.body.textContent).toContain("Comes from" + "Mini's built-in catalogue");
    });
  });

  describe("the settings page's order", () => {
    it("starts with what a person can change and what the app can reach; its widgets and what it is made of come last", async () => {
      const app = {
        id: "dev.fixture.order", version: "1.0.0", scope: { kind: "user" }, source: "local", sha256: "x", installedAt: 1, enabled: true, required: false, settings: {}, grants: [],
        manifest: { id: "dev.fixture.order", name: "Fixture", version: "1.0.0", publisher: { name: "Fixture" }, actions: [], views: [{ id: "main", title: "Main", slots: ["main"] }], capabilities: [{ id: "notify" }],
          widgets: [{ id: "recent", title: "Recent" }], settings: [{ key: "sort", title: "Sort", type: "boolean", default: false }] },
      } as unknown as Awaited<ReturnType<typeof api.app>>;
      vi.spyOn(api, "app").mockResolvedValue(app);
      await act(async () => { render(h(AppSettings, { appId: app.id, tree: undefined, onBack() {}, openApp() {}, toast() {}, onGone() {} }), env.root); });
      await vi.waitFor(() => expect(q('[data-app-section="settings"]')).not.toBeNull());
      const order = [...document.body.querySelectorAll('[data-app-section], [data-testid="inside-app"], [data-more="actions"]')].map((e) => e.getAttribute("data-app-section") ?? e.getAttribute("data-testid") ?? "technical");
      expect(order.filter((x) => x !== "surfaces")).toEqual(["settings", "granted", "updates", "widgets", "inside-app", "technical", "data"]);
    });
  });

  describe("normalizeReview", () => {
    it("keeps the host's package fingerprint, and drops anything that is not a SHA-256", () => {
      const sha = "AB".repeat(32);
      expect(normalizeReview({ id: "r1", appId: "a", sha256: sha }).sha256).toBe(sha.toLowerCase());
      expect(normalizeReview({ id: "r1", appId: "a", sha256: "short" }).sha256).toBeUndefined();
      expect(normalizeReview({ id: "r1", appId: "a" }).sha256).toBeUndefined();
    });
  });

  describe("the publisher's website", () => {
    it("is an ordinary web address or nothing", () => {
      expect(homepageOf({ listing: { homepage: "https://lantern.example/term" } })).toBe("https://lantern.example/term");
      expect(homepageOf({ listing: { homepage: "javascript:alert(1)" } })).toBeUndefined();
      expect(homepageOf({ listing: { homepage: "file:///etc/passwd" } })).toBeUndefined();
      expect(homepageOf({ listing: { homepage: "not a url" } })).toBeUndefined();
      expect(homepageOf({ listing: null })).toBeUndefined();
    });
    it("is a link on the detail sheet only when the listing has a safe one", async () => {
      const open = async (homepage: string) => {
        act(() => render(null, env.root));
        act(() => render(h(AppDetail, { entry: entry({ listing: { homepage } }), tree: undefined, onClose() {}, onGet() {}, onUpdate() {}, onSettings() {} }), env.root));
        await tick();
      };
      await open("https://lantern.example/term");
      const link = q('[data-testid="listing-homepage"]') as HTMLAnchorElement | null;
      expect(link?.getAttribute("href")).toBe("https://lantern.example/term");
      expect(link?.rel).toContain("noopener");
      expect(link?.textContent).toBe("lantern.example");
      await open("javascript:alert(1)");
      expect(q('[data-testid="listing-homepage"]')).toBeNull();
    });
  });
});

describe("Library · dont allow agents", () => {
  const DAY = 86_400_000;
  const NOW = Date.now();
  const APP = "dev.mini.notes";
  const ACTIONS = [
    { id: "notes.create.v1", title: "Create note", sideEffect: "local" },
    { id: "notes.delete.v1", title: "Delete note", sideEffect: "destructive" },
  ];

  const line = (id: string, o: Partial<HostTrustLine> = {}): HostTrustLine => ({
    id, ref: { store: "rule", id: id.split(":").slice(1).join(":") },
    source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "delete", action: "notes.delete.v1",
    where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" }, risk: "high",
    givenAt: NOW - 3 * DAY, expiresAt: NOW + 60 * DAY, endsWith: "time", revocable: "now", status: "active", uses: 2, lastUsedAt: NOW - DAY,
    ...o,
  }) as HostTrustLine;

  const LINES: HostTrustLine[] = [
    // Struck by the press: the Agent's yes for Delete note, and Claude Code's yes for all of Notes.
    line("rule:r1"),
    line("rule:r2", { source: "guest", kind: "guest", action: "notes.*", who: { kind: "external", name: "Claude Code", id: "ag1" }, via: "mcp" }),
    // Stay: an organisation's, and a yes for every app's actions.
    line("rule:r3", { source: "org", kind: "other", action: "notes.create.v1", locked: { orgId: "o1" }, revocable: "admin-only", expiresAt: null }),
    line("rule:r4", { kind: "other", action: "*" }),
    // Never here: another app's action.
    line("rule:r5", { action: "mail.send.v1", kind: "send" }),
  ];

  const yesesOf = (ls: readonly HostTrustLine[]) => appAgentYeses(hostLedgerLines([...ls], NOW), APP, ACTIONS);
  const grant = (id: string, capability: string, grantedBy: string, decision: Grant["decision"] = "allow"): Grant =>
    ({ id, appId: APP, capability, constraints: {}, scope: { kind: "user" }, decision, grantedBy, createdAt: 1, expiresAt: 9e15 }) as Grant;

  describe("the agent part of the press, in words", () => {
    it("plans the same lines as Ask me first in an app, and names what stays", () => {
      const p = dontAllowAgents(yesesOf(LINES));
      expect(p.strike.map((y) => y.hold.line.id)).toEqual(["rule:r1", "rule:r2"]);
      expect(p.stay.map((s) => s.yes.hold.line.id)).toEqual(["rule:r3", "rule:r4"]);
      expect(dontAllowAgentStayText("Notes", p.stay)).toBe(
        "Agents keep 2 permissions here: Agent's permission for Create note (set by your organisation) and Agent's permission for every app's actions (it reaches past Notes, so revoke it on its own line).",
      );
      expect(dontAllowAgentStayText("Notes", [])).toBe("");
    });

    it("says the old sentences unchanged with no agent yes, and adds the agents when there are some", () => {
      const strike = [grant("g1", "net.fetch", "request")];
      const [del, all] = dontAllowAgents(yesesOf(LINES)).strike;
      expect(dontAllowText("Notes", strike)).toBe("Takes back what you allowed when Notes asked: Network. It asks again next time, and you can undo this for 10 minutes.");
      expect(dontAllowText("Notes", strike, [del, all])).toBe(
        "Takes back what you allowed when Notes asked: Network, and Agent's permission for Delete note and Claude Code's permission for Notes, which let agents use Notes without asking. Notes and agents ask again next time, and you can undo this for 10 minutes.",
      );
      expect(dontAllowText("Notes", [], [all])).toBe(
        "Takes back Claude Code's permission for Notes, which lets an agent use Notes without asking. Agents ask you again next time, and you can undo this for 10 minutes.",
      );
      expect(dontAllowText("Notes", [], [del, all, del])).toContain("Takes back 3 permissions, which let agents");
      expect(dontAllowLabel("Notes", strike, [del, all])).toBe(
        "Don't allow any of it: revoke 1 permission and 2 agent permissions so Notes asks before it uses Network and agents ask before they use Notes. You can undo it for 10 minutes.",
      );
      expect(dontAllowLabel("Notes", [], [del])).toBe("Don't allow any of it: revoke 1 agent permission so agents ask before they use Notes. You can undo it for 10 minutes.");
      expect(dontAllowStruckText("Notes", strike, [del, all])).toBe("Notes can no longer reach Network, and agents will ask before they use Notes. Notes asks again next time.");
      expect(dontAllowStruckText("Notes", [], [all])).toBe("Claude Code will ask before it uses Notes. 1 permission revoked.");
      expect(dontAllowRestoredText("Notes", strike, 1, undefined, { back: [del, all], of: 2 })).toBe("Notes can reach Network again. Agents can use Notes without asking again.");
      expect(dontAllowRestoredText("Notes", strike, 1, "It ended.", { back: [all], of: 2 })).toBe(
        "Put back 2 of the 3 you revoked. Notes can reach Network again. Claude Code can use Notes without asking again. It ended.",
      );
      expect(dontAllowRestoredText("Notes", [], 1, "It ended.", { back: [], of: 2 })).toBe("Nothing was put back. It ended.");
    });
  });

  /**
   * A host that keeps grants and agent lines like crates/mini-host/src/trust.rs: striking keeps the line whole, restoring
   * re-inserts that very line. Every call is recorded; a delete throws, and nothing can make a new line.
   */
  function fakeHost(grants0: Grant[], lines0: HostTrustLine[], o: { failOn?: string } = {}) {
    let grants = [...grants0];
    let lines = [...lines0];
    const stones = new Map<string, Grant | HostTrustLine>();
    const calls: string[] = [];
    return {
      get grants() { return grants; },
      get lines() { return lines; },
      calls,
      revokeGrant: vi.fn(async () => { throw new Error("never deleted"); }),
      revokeTrust: vi.fn(async (id: string) => {
        calls.push(`strike ${id}`);
        if (id === o.failOn) throw new Error("Mini couldn't reach the host.");
        const g = grants.find((x) => `grant:${x.id}` === id && x.grantedBy === "request");
        if (g) { stones.set(id, g); grants = grants.filter((x) => x !== g); return; }
        const l = lines.find((x) => x.id === id);
        if (!l) throw Object.assign(new Error("No such line."), { status: 404 });
        stones.set(id, l); lines = lines.filter((x) => x !== l);
      }),
      restoreTrust: vi.fn(async (id: string) => {
        calls.push(`restore ${id}`);
        const s = stones.get(id);
        if (!s) throw Object.assign(new Error("There is no struck line to restore."), { status: 404 });
        stones.delete(id);
        if ("capability" in s) grants = [...grants, s]; else lines = [...lines, s];
      }),
    };
  }

  beforeEach(() => {
    resetLabsForTest();
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
  });

  const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const button = (text: string) => [...env.root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === text);
  const testid = (id: string) => env.root.querySelector(`[data-testid="${id}"]`);

  type Notify = (text: string, o?: { action?: string; onAction?: () => void; ttl?: number }) => void;

  function Harness({ host, notify, onReload, onAgents }: { host: ReturnType<typeof fakeHost>; notify: Notify; onReload: () => void; onAgents: () => void }) {
    const s = useDontAllow({ api: host, appName: "Notes", notify, reload: onReload, reloadAgents: onAgents });
    return h("div", null,
      h(DontAllowAll, { appName: "Notes", grants: host.grants, agents: yesesOf(host.lines), state: s }),
      s.error ? h("p", { role: "alert" }, s.error) : null);
  }

  function mountHarness(host: ReturnType<typeof fakeHost>) {
    const notify = vi.fn<Notify>();
    const onAgents = vi.fn();
    let rerender = () => {};
    const draw = () => act(() => render(h(Harness, { host, notify, onReload: () => rerender(), onAgents }), env.root));
    rerender = () => { void Promise.resolve().then(draw); };
    draw();
    return { notify, draw, onAgents };
  }

  describe("the press with agent permissions", () => {
    it("strikes the app's permissions, then the agent permissions here, and one Undo puts back exactly those lines", async () => {
      const host = fakeHost([grant("g1", "net.fetch", "request"), grant("g2", "host.fs", "user")], LINES);
      const { notify, draw, onAgents } = mountHarness(host);
      expect(testid("dont-allow-stay")?.textContent).toContain("Files was allowed when you installed it, so it stays.");
      expect(testid("dont-allow-stay")?.textContent).toContain("Agents keep 2 permissions here");
      await act(async () => { must(button("Don't allow any of it"), "press").click(); });
      await flush(); draw();
      expect(host.calls).toEqual(["strike grant:g1", "strike rule:r1", "strike rule:r2"]);
      expect(host.revokeGrant).not.toHaveBeenCalled();
      expect(host.lines.map((l) => l.id)).toEqual(["rule:r3", "rule:r4", "rule:r5"]);
      expect(onAgents).toHaveBeenCalled();
      expect(notify).toHaveBeenCalledWith("Notes can no longer reach Network, and agents will ask before they use Notes. Notes asks again next time.", expect.objectContaining({ action: "Undo" }));
      expect(testid("dont-allow-done")?.textContent).toContain("You can undo this for 10 minutes.");
      // What is left (an organisation's yes, a yes for every app) is not the press's to take, so the press goes.
      expect(button("Don't allow any of it")).toBeUndefined();
      await act(async () => { must(button("Undo"), "undo").click(); });
      await flush(); draw();
      expect(host.calls.slice(3)).toEqual(["restore grant:g1", "restore rule:r1", "restore rule:r2"]);
      expect(notify).toHaveBeenLastCalledWith("Notes can reach Network again. Agents can use Notes without asking again.");
      expect(testid("dont-allow-done")).toBeNull();
    });

    it("with only agent permissions here, the press still shows and takes back just those", async () => {
      const host = fakeHost([grant("g2", "host.fs", "user")], LINES);
      const { notify, draw } = mountHarness(host);
      expect(testid("dont-allow-text")?.textContent).toMatch(/^Takes back Agent's permission for Delete note and Claude Code's permission for Notes/);
      await act(async () => { must(button("Don't allow any of it")).click(); });
      await flush(); draw();
      expect(host.calls).toEqual(["strike rule:r1", "strike rule:r2"]);
      expect(host.grants.map((g) => g.id)).toEqual(["g2"]);
      expect(notify).toHaveBeenCalledWith("Agents will ask before they use Notes. 2 permissions revoked.", expect.objectContaining({ action: "Undo" }));
    });

    it("the toast's Undo and the line's are one undo: each line is restored once", async () => {
      const host = fakeHost([grant("g1", "net.fetch", "request")], LINES);
      const { notify, draw } = mountHarness(host);
      await act(async () => { must(button("Don't allow any of it")).click(); });
      await flush(); draw();
      const onAction = must(must(must(notify.mock.calls[0])[1]).onAction);
      await act(async () => { onAction(); button("Undo")?.click(); onAction(); });
      await flush(); draw();
      expect(host.restoreTrust).toHaveBeenCalledTimes(3);
    });

    it("a failure part-way through the agent lines keeps what was struck with its Undo", async () => {
      const host = fakeHost([grant("g1", "net.fetch", "request")], LINES, { failOn: "rule:r2" });
      const { draw } = mountHarness(host);
      await act(async () => { must(button("Don't allow any of it")).click(); });
      await flush(); draw();
      expect(env.root.querySelector('[role="alert"]')?.textContent).toContain("couldn't reach the host");
      expect(testid("dont-allow-done")?.textContent).toContain("Notes can no longer reach Network, and Agent will ask before it uses Notes.");
      await act(async () => { must(button("Undo")).click(); });
      await flush(); draw();
      expect(host.calls).toEqual(["strike grant:g1", "strike rule:r1", "strike rule:r2", "restore grant:g1", "restore rule:r1"]);
    });

    it("a yes for every app, an organisation's or a harness's alone: no press", () => {
      mountHarness(fakeHost([grant("g2", "host.fs", "user")], [LINES[2] as HostTrustLine, LINES[3] as HostTrustLine]));
      expect(testid("dont-allow-all")).toBeNull();
    });
  });

  describe("the Library page", () => {
    const app = (grants: Grant[]) => ({
      id: APP, version: "1.0.0", scope: { kind: "user" }, enabled: true, required: false, source: "local", sha256: "x", installedAt: 1, dir: "/x",
      manifest: { id: APP, name: "Notes", version: "1.0.0", publisher: { name: "Mini" }, views: [], actions: ACTIONS, capabilities: [{ id: "net.fetch" }], settings: [] },
      grants, settings: {},
    });

    it("with the lab on: one press takes the app's permission and the agents' permissions, Agents in this app reads again, and Undo puts both back", async () => {
      labTouch.value = true;
      const host = fakeHost([grant("g1", "net.fetch", "request")], LINES);
      vi.spyOn(api, "app").mockImplementation(async () => app(host.grants) as never);
      vi.spyOn(api, "activity").mockResolvedValue([]);
      const trust = vi.spyOn(api, "trust").mockImplementation(async () => ({ lines: host.lines }) as never);
      vi.spyOn(api, "revokeTrust").mockImplementation(host.revokeTrust as never);
      vi.spyOn(api, "restoreTrust").mockImplementation(host.restoreTrust as never);
      const revokeGrant = vi.spyOn(api, "revokeGrant");
      act(() => render(h(AppSettings, { appId: APP, tree: undefined, onBack: () => {}, openApp: () => {}, toast: () => {}, onGone: () => {} }), env.root));
      await flush();
      expect(testid("dont-allow-text")?.textContent).toContain("which let agents use Notes without asking");
      expect(env.root.querySelectorAll('[data-testid="app-agent"]').length).toBe(4);
      const reads = trust.mock.calls.length;
      await act(async () => { must(button("Don't allow any of it"), "press").click(); });
      await flush();
      expect(host.calls).toEqual(["strike grant:g1", "strike rule:r1", "strike rule:r2"]);
      expect(revokeGrant).not.toHaveBeenCalled();
      expect(trust.mock.calls.length).toBeGreaterThan(reads);
      expect([...env.root.querySelectorAll<HTMLElement>('[data-testid="app-agent"]')].map((e) => e.dataset.line)).toEqual(["rule:r3", "rule:r4"]);
      // The press's own Undo, under the map (the Network tile has its own put-back too, round fifty-nine).
      await act(async () => { must(env.root.querySelector<HTMLButtonElement>('[data-testid="dont-allow-done"] button'), "undo").click(); });
      await flush();
      expect(host.calls.slice(3)).toEqual(["restore grant:g1", "restore rule:r1", "restore rule:r2"]);
      expect(env.root.querySelectorAll('[data-testid="app-agent"]').length).toBe(4);
      expect(testid("dont-allow-done")).toBeNull();
    });

    it("with the lab off: no press and no read of the ledger", async () => {
      vi.spyOn(api, "app").mockResolvedValue(app([grant("g1", "net.fetch", "request")]) as never);
      const trust = vi.spyOn(api, "trust");
      act(() => render(h(AppSettings, { appId: APP, tree: undefined, onBack: () => {}, openApp: () => {}, toast: () => {}, onGone: () => {} }), env.root));
      await flush();
      expect(testid("dont-allow-all")).toBeNull();
      expect(trust).not.toHaveBeenCalled();
    });
  });
});

describe("Library · dont allow all", () => {
  beforeEach(() => {
    resetLabsForTest();
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
  });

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
    const draw = () => act(() => render(h(Harness, { host, notify, onReload: () => rerender() }), env.root));
    rerender = () => { void Promise.resolve().then(draw); };
    draw();
    return { notify, draw };
  }
  const button = (text: string) => [...env.root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === text);

  describe("the press and its one Undo", () => {
    it("strikes every yes given on a request, leaves the install grant, and Undo puts back exactly those lines", async () => {
      const host = fakeHost([grant("g1", "host.pty", "request", "allow", { cwd: "~/src" }), grant("g2", "net.fetch", "request"), grant("g3", "host.fs", "user")]);
      const { notify, draw } = mountHarness(host);
      expect(env.root.querySelector('[data-testid="dont-allow-stay"]')?.textContent).toContain("Files was allowed when you installed it, so it stays.");
      await act(async () => { must(button("Don't allow any of it"), "press").click(); });
      await flush(); draw();
      expect(host.calls).toEqual(["strike grant:g1", "strike grant:g2"]);
      expect(host.revokeGrant).not.toHaveBeenCalled();
      expect(host.grants.map((g) => g.id)).toEqual(["g3"]);
      expect(notify).toHaveBeenCalledWith("Terminal Buddy can no longer reach Terminal and Network. It asks again next time.", expect.objectContaining({ action: "Undo" }));
      expect(env.root.querySelector('[data-testid="dont-allow-done"]')?.textContent).toContain("You can undo this for 10 minutes.");
      expect(button("Don't allow any of it")).toBeUndefined();
      expect(env.root.querySelector('[data-testid="held"]')?.textContent).toBe("host.pty,net.fetch");
      await act(async () => { must(button("Undo"), "undo").click(); });
      await flush(); draw();
      expect(host.calls).toEqual(["strike grant:g1", "strike grant:g2", "restore grant:g1", "restore grant:g2"]);
      expect(host.grants.find((g) => g.id === "g1")?.constraints).toEqual({ cwd: "~/src" });
      expect(notify).toHaveBeenLastCalledWith("Terminal Buddy can reach Terminal and Network again.");
      expect(env.root.querySelector('[data-testid="dont-allow-done"]')).toBeNull();
      expect(env.root.querySelector('[data-testid="held"]')?.textContent).toBe("");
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
      expect(env.root.querySelector('[role="alert"]')?.textContent).toContain("can't put these permissions back, so nothing more was revoked");
      expect(notify).not.toHaveBeenCalled();
    });

    it("a failure part-way keeps what it struck with its Undo, and says the error", async () => {
      const host = fakeHost([grant("g1", "host.pty", "request"), grant("g2", "net.fetch", "request")], { failOn: "grant:g2" });
      const { draw } = mountHarness(host);
      await act(async () => { must(button("Don't allow any of it")).click(); });
      await flush(); draw();
      expect(env.root.querySelector('[role="alert"]')?.textContent).toContain("couldn't reach the host");
      expect(env.root.querySelector('[data-testid="dont-allow-done"]')?.textContent).toContain("can no longer reach Terminal.");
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
      expect(env.root.querySelector('[data-testid="dont-allow-all"]')).toBeNull();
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
      act(() => render(h(AppSettings, { appId: "dev.test.term", tree: undefined, onBack: () => {}, openApp: () => {}, toast: () => {}, onGone: () => {} }), env.root));
      await flush(); await flush();
      return load;
    };
    const cell = (name: string) => env.root.querySelector<HTMLElement>(`[data-testid="installed-cells"] [data-cell="${name}"]`)?.textContent ?? "";

    it("with the lab off: no press", async () => {
      await mount([grant("g1", "host.pty", "request")]);
      expect(env.root.querySelector('[data-testid="dont-allow-all"]')).toBeNull();
    });

    it("with the lab on: the press sits in the map's card, strikes through the ledger, and the Undo cell follows it", async () => {
      labTouch.value = true;
      const revokeTrust = vi.spyOn(api, "revokeTrust").mockResolvedValue({ line: {} } as never);
      const revokeGrant = vi.spyOn(api, "revokeGrant");
      const restoreTrust = vi.spyOn(api, "restoreTrust").mockResolvedValue({ line: {} } as never);
      const load = await mount([grant("g1", "host.pty", "request"), grant("g2", "net.fetch", "user")]);
      const box = must(env.root.querySelector<HTMLElement>('[data-testid="dont-allow-all"]'), "press");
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
      await act(async () => { must(env.root.querySelector<HTMLButtonElement>('[data-testid="dont-allow-done"] button'), "undo").click(); });
      await flush(); await flush();
      expect(restoreTrust).toHaveBeenCalledWith("grant:g1");
      expect(env.root.querySelector('[data-testid="dont-allow-done"]')).toBeNull();
    });
  });
});

describe("Library · dont allow tick again", () => {
  const APP = "dev.test.term";
  beforeEach(() => {
    resetLabsForTest(); resetPutBacksForTest();
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
  });

  const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const grant = (id: string, capability: string, grantedBy = "request"): Grant =>
    ({ id, appId: APP, capability, constraints: {}, scope: { kind: "user" }, decision: "allow", grantedBy, createdAt: 1, expiresAt: 9e15 }) as Grant;

  /** A host that strikes and restores like the Trust ledger: a struck grant comes back whole, once. Records every call. */
  function fakeHost(initial: Grant[]) {
    let grants = [...initial];
    const stones = new Map<string, Grant>();
    const calls: string[] = [];
    return {
      get grants() { return grants; },
      set grants(gs: Grant[]) { grants = gs; },
      calls,
      revokeGrant: vi.fn(async () => { throw new Error("never deleted"); }),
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

  describe("each area is its own put-back, in words", () => {
    it("groups the struck grants by area, each with exactly its own lines", () => {
      expect(areaRevokes([grant("g1", "host.pty"), grant("g2", "net.fetch"), grant("g3", "net.fetch")])).toEqual([
        { capability: "host.pty", struck: ["grant:g1"], deleted: [], undoable: true },
        { capability: "net.fetch", struck: ["grant:g2", "grant:g3"], deleted: [], undoable: true },
      ]);
    });

    it("says a press on an area puts it back only where the map can", () => {
      expect(dontAllowUndoText(false, 2)).toBe("You can undo this for 10 minutes.");
      expect(dontAllowUndoText(true, 0)).toBe("You can undo this for 10 minutes.");
      expect(dontAllowUndoText(true, 1)).toBe("You can undo this for 10 minutes, or press the area on the map again to put it back.");
      expect(dontAllowUndoText(true, 2)).toBe("You can undo this for 10 minutes, or press an area on the map again to put just that one back.");
    });

    it("the Undo cell counts the press's agent permissions, alone or beside the tiles", () => {
      const base = { lines: [{ id: "host.pty", on: true }], grants: [grant("g1", "host.pty")], where: "Just me", scopeKind: "user" };
      expect(installedCells({ ...base, heldAgents: 1 }).undo).toEqual({ state: "undoable", text: "Undo for 10 minutes", sub: "1 agent permission can still come back, from Undo under the map" });
      expect(installedCells({ ...base, lines: [], grants: [], pending: ["net.fetch"], held: ["net.fetch"], heldAgents: 2 }).undo).toEqual({
        state: "undoable", text: "Undo for 10 minutes",
        sub: "Network can still come back: press its tile again. 2 agent permissions can still come back, from Undo under the map",
      });
      // Unchanged with no agent yes in the press.
      expect(installedCells({ ...base, lines: [], grants: [], pending: ["net.fetch"] }).undo.sub).toBe("Network can still come back: press its tile again");
    });
  });

  type Notify = (text: string, o?: { action?: string; onAction?: () => void; ttl?: number }) => void;

  function Harness({ host, notify, onReload }: { host: ReturnType<typeof fakeHost>; notify: Notify; onReload: () => void }) {
    const s = useDontAllow({ api: host, appId: APP, grants: host.grants, appName: "Terminal Buddy", notify, reload: onReload });
    return h("div", null,
      h(DontAllowAll, { appName: "Terminal Buddy", grants: host.grants, state: s }),
      h("p", { "data-testid": "held" }, s.held.join(",")));
  }

  function mountHarness(host: ReturnType<typeof fakeHost>) {
    const notify = vi.fn<Notify>();
    let rerender = () => {};
    const draw = () => act(() => render(h(Harness, { host, notify, onReload: () => rerender() }), env.root));
    rerender = () => { void Promise.resolve().then(draw); };
    draw();
    return { notify, draw };
  }
  const held = () => env.root.querySelector('[data-testid="held"]')?.textContent;
  const doneLine = () => env.root.querySelector('[data-testid="dont-allow-done"]');
  const undoButton = () => must(doneLine()?.querySelector<HTMLButtonElement>("button"), "undo");
  const press = async (draw: () => void) => {
    await act(async () => { must([...env.root.querySelectorAll("button")].find((b) => b.textContent === "Don't allow any of it"), "press").click(); });
    await flush(); draw();
  };
  /** Put one area back as its tile (or Settings' row) does: through the window's put-back. */
  const tick = async (host: ReturnType<typeof fakeHost>, cap: string) => {
    const p = must(putBacks.peek().find((x) => x.cap === cap), `put-back for ${cap}`);
    await act(async () => { await putBack(host, { appName: "Terminal Buddy", r: p.r }, host.grants); });
  };

  describe("tick an area again", () => {
    it("each area the press took waits on its own put-back, and a press on one brings back just that area", async () => {
      const host = fakeHost([grant("g1", "host.pty"), grant("g2", "net.fetch"), grant("g3", "net.fetch"), grant("g4", "host.fs", "user")]);
      const { draw } = mountHarness(host);
      await press(draw);
      expect(host.calls).toEqual(["strike grant:g1", "strike grant:g2", "strike grant:g3"]);
      expect(putBacksFor(APP, host.grants).map((p) => [p.cap, p.r.struck])).toEqual([["host.pty", ["grant:g1"]], ["net.fetch", ["grant:g2", "grant:g3"]]]);
      expect(doneLine()?.textContent).toContain("press an area on the map again to put just that one back");
      await tick(host, "host.pty");
      draw();
      expect(host.calls.slice(3)).toEqual(["restore grant:g1"]);
      expect(held()).toBe("net.fetch");
      expect(doneLine()?.textContent).toContain("Terminal Buddy can no longer reach Network.");
      expect(doneLine()?.textContent).toContain("press the area on the map again to put it back");
      // The one Undo puts back only what is still off: Terminal is never restored a second time.
      await act(async () => { undoButton().click(); });
      await flush(); draw();
      expect(host.calls.slice(3)).toEqual(["restore grant:g1", "restore grant:g2", "restore grant:g3"]);
      expect(putBacks.peek()).toEqual([]);
      expect(doneLine()).toBeNull();
      expect(host.grants.map((g) => g.id).sort()).toEqual(["g1", "g2", "g3", "g4"]);
    });

    it("after the one Undo no tile can put the same lines back again", async () => {
      const host = fakeHost([grant("g1", "host.pty")]);
      const { draw } = mountHarness(host);
      await press(draw);
      const r = must(putBacks.peek()[0], "put-back").r;
      await act(async () => { undoButton().click(); });
      await flush(); draw();
      expect(putBacks.peek()).toEqual([]);
      expect(await putBack(host, { appName: "Terminal Buddy", r }, host.grants)).toBeUndefined();
      expect(host.restoreTrust).toHaveBeenCalledTimes(1);
    });

    it("when every area came back from its tile, the press's line goes and its Undo does nothing", async () => {
      const host = fakeHost([grant("g1", "host.pty"), grant("g2", "net.fetch")]);
      const { draw } = mountHarness(host);
      await press(draw);
      await tick(host, "host.pty");
      await tick(host, "net.fetch");
      draw();
      expect(doneLine()).toBeNull();
      expect(held()).toBe("");
      expect(host.calls.filter((c) => c.startsWith("restore"))).toEqual(["restore grant:g1", "restore grant:g2"]);
    });

    it("an area a newer yes holds again is left alone by the Undo, so it never adds a second grant", async () => {
      const host = fakeHost([grant("g1", "host.pty"), grant("g2", "net.fetch")]);
      const { notify, draw } = mountHarness(host);
      await press(draw);
      // The app asked again and the person allowed Terminal anew: a grant the press did not take.
      host.grants = [...host.grants, grant("g9", "host.pty")];
      draw();
      await act(async () => { undoButton().click(); });
      await flush(); draw();
      expect(host.calls.filter((c) => c.startsWith("restore"))).toEqual(["restore grant:g2"]);
      expect(notify).toHaveBeenLastCalledWith("Terminal Buddy can reach Network again.");
      expect(putBacks.peek()).toEqual([]);
    });

    it("a newer yes on the only area: nothing is put back, and it says why", async () => {
      const host = fakeHost([grant("g1", "host.pty")]);
      const { notify, draw } = mountHarness(host);
      await press(draw);
      host.grants = [grant("g9", "host.pty")];
      draw();
      await act(async () => { undoButton().click(); });
      await flush(); draw();
      expect(host.restoreTrust).not.toHaveBeenCalled();
      expect(notify).toHaveBeenLastCalledWith("Terminal Buddy can already reach Terminal again, from a newer yes. Nothing was put back.");
    });
  });

  describe("on the Library page", () => {
    const app = (grants: Grant[]) => ({
      id: APP, version: "1.0.0", scope: { kind: "user" }, enabled: true, required: false, source: "local", sha256: "x", installedAt: 1, dir: "/x",
      manifest: { id: APP, name: "Terminal Buddy", version: "1.0.0", publisher: { name: "Lantern" }, views: [], actions: [], capabilities: [{ id: "host.pty" }, { id: "net.fetch" }], settings: [] },
      grants, settings: {},
    });

    it("the areas the press took become revoked tiles, and pressing one puts back only that area", async () => {
      labTouch.value = true;
      const host = fakeHost([grant("g1", "host.pty"), grant("g2", "net.fetch")]);
      vi.spyOn(api, "app").mockImplementation(async () => app(host.grants) as never);
      vi.spyOn(api, "activity").mockResolvedValue([]);
      vi.spyOn(api, "revokeTrust").mockImplementation(host.revokeTrust as never);
      vi.spyOn(api, "restoreTrust").mockImplementation(host.restoreTrust as never);
      const revokeGrant = vi.spyOn(api, "revokeGrant");
      act(() => render(h(AppSettings, { appId: APP, tree: undefined, onBack: () => {}, openApp: () => {}, toast: () => {}, onGone: () => {} }), env.root));
      await flush(); await flush();
      await act(async () => { must([...env.root.querySelectorAll("button")].find((b) => b.textContent === "Don't allow any of it"), "press").click(); });
      await flush(); await flush();
      expect(revokeGrant).not.toHaveBeenCalled();
      const tile = (cap: string) => env.root.querySelector<HTMLButtonElement>(`[data-testid="capability-map"] button[data-cap="${cap}"][data-revoked]`);
      expect(tile("host.pty")?.title).toContain("Revoked. Press to put it back, until");
      expect(tile("net.fetch")).not.toBeNull();
      expect(env.root.querySelector('[data-testid="installed-cells"] [data-cell="undo"]')?.textContent).toContain("Terminal and Network can still come back: press their tiles again");
      await act(async () => { must(tile("host.pty"), "Terminal tile").click(); });
      await flush(); await flush();
      expect(host.calls).toEqual(["strike grant:g1", "strike grant:g2", "restore grant:g1"]);
      expect(tile("host.pty")).toBeNull();
      expect(tile("net.fetch")).not.toBeNull();
      expect(doneLine()?.textContent).toContain("Terminal Buddy can no longer reach Network.");
      await act(async () => { undoButton().click(); });
      await flush(); await flush();
      expect(host.calls.slice(3)).toEqual(["restore grant:g2"]);
      expect(tile("net.fetch")).toBeNull();
      expect(doneLine()).toBeNull();
    });
  });
});

describe("Library · granted revoke", () => {
  beforeEach(() => {
    resetLabsForTest();
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
  });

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
    act(() => render(h(AppSettings, { appId: "dev.test.term", tree: undefined, onBack: () => {}, openApp: () => {}, toast, onGone: () => {} }), env.root));
    await flush(); await flush();
    return toast;
  };
  /** The table's own Revoke on the row for `cap` (the map's tiles and Don't allow any of it are other controls). */
  const tableRevoke = (cap: string) => {
    const row = must([...env.root.querySelectorAll("table tr")].find((r) => r.querySelector(`[title="${cap}"]`)));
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
      const row = must([...env.root.querySelectorAll("table tr")].find((r) => r.querySelector('[title="host.pty"]')));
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
      expect(env.root.querySelector('[role="alert"]')).not.toBeNull();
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
});

describe("Library · libblocked", () => {
  const AT = Date.UTC(2026, 11, 3, 12);
  const DAY = new Date(AT).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  const entry = (name: string, o: Partial<BlockEntry> = {}): BlockEntry => ({
    packageId: `dev.test.${name.toLowerCase().replace(/\W+/g, "")}`, version: "1.0.0", name, publisher: "Gradient Co", description: `${name} does one thing`,
    category: "productivity", scopeKind: "org", scopeId: "org_1", availability: "available", installed: false, updateAvailable: false, source: "portal:prt_1", ...o,
  } as BlockEntry);
  const installed = (id: string, name: string, version = "1.0.0", source = "portal:prt_1"): InstalledApp => ({ id, source, enabled: true, scope: { kind: "user" },
    version, sha256: "a".repeat(64), installedAt: 1, dir: "/fixture", required: false,
    manifest: { schema: "mini.app/v1", id, version, entry: { ui: "index.html" }, name, publisher: { id: "fixture", name: "Gradient Co" },
      views: [{ id: "main", title: name, slots: ["pane"] }], actions: [], capabilities: [] } } as unknown as InstalledApp);

  const OPERATOR = entry("Pie-O-Matic", { installed: true, installedVersion: "1.0.0", blocked: { version: "1.0.0", blockedAt: AT } });
  const OPERATOR_UPDATE = entry("Charts", { installed: true, installedVersion: "1.0.0", version: "1.1.0", updateAvailable: true, blocked: { version: "1.0.0", blockedAt: AT } });
  const LISTING = entry("Sketch", { listingBlock: { decidedBy: { id: "u9", name: "Priya Nair" }, decidedAt: AT, note: "security review SR-14" } });
  const YANKED = entry("Gauges", { installed: true, installedVersion: "1.0.0", withdrawn: { version: "1.0.0", status: "yanked", by: "Mini", at: AT } });
  const PLAIN = entry("Notes");

  let previous: typeof apps.value;
  const calls: string[] = [];
  beforeEach(() => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
    localStorage.clear(); calls.length = 0;
    previous = apps.peek();
    labLibBlocked.value = false;
  });
  afterEach(() => {
    apps.value = previous; labLibBlocked.value = false;
    vi.restoreAllMocks(); vi.unstubAllGlobals();
  });

  /** The value, or a failed test naming what was missing. */
  function must<T>(v: T | null | undefined, what = "element"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
  const card = (name: string) => must([...env.root.querySelectorAll<HTMLElement>(".lib-card")].find((c) => c.querySelector(".lib-open")?.textContent === name), name);
  const labels = (el: ParentNode) => [...el.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent?.trim());
  const mountGrid = (entries: BlockEntry[], installedApps?: InstalledApp[]) => act(() => render(h(CatalogGrid, {
    entries, tree: undefined, apps: installedApps as never,
    onOpen: (e) => calls.push(`open ${e.name}`), onGet: (e) => calls.push(`get ${e.name}`), onUpdate: (e) => calls.push(`update ${e.name}`),
  }), env.root));

  describe("the Library card with the lab off", () => {
    it("is unchanged: the operator's block is a pill with no words, and other fields are not read", () => {
      mountGrid([OPERATOR, LISTING, YANKED, PLAIN]);
      expect(env.root.querySelector("[data-block-line]")).toBeNull();
      expect(card("Pie-O-Matic").textContent).toContain("Blocked");
      expect(labels(card("Pie-O-Matic"))).not.toContain("Install Pie-O-Matic");
      // An org's listing block is not read without the lab: the card still offers Install, as today.
      expect(labels(card("Sketch"))).toContain("Install Sketch");
      expect(card("Gauges").textContent).not.toContain("Yanked");
    });
  });

  describe("the Library card with the lab on", () => {
    beforeEach(() => { labLibBlocked.value = true; });

    it("says who blocked it and when, and a plain line stands in place of Install", () => {
      mountGrid([OPERATOR, LISTING, PLAIN]);
      const op = card("Pie-O-Matic");
      expect(op.querySelector("[data-block-line]")?.textContent).toBe(`Blocked by your portal’s operator on ${DAY}. Your copy (1.0.0) keeps working, but it can’t be installed again. The portal doesn’t say why: ask your admin.`);
      expect(op.querySelector(".mini-pill, .pill")?.textContent ?? op.textContent).toContain("Blocked");
      expect(labels(op).filter((l) => l?.startsWith("Install ") || l?.startsWith("Update"))).toEqual([]);

      const listing = card("Sketch");
      expect(listing.querySelector("[data-block-line]")?.textContent).toBe(`Blocked by Priya Nair on ${DAY}. security review SR-14 It can’t be installed from here.`);
      expect(listing.querySelector("[data-block-line] q")?.textContent).toBe("security review SR-14");
      expect(labels(listing)).not.toContain("Install Sketch");

      // An app nobody blocked keeps Install and has no line.
      expect(labels(card("Notes"))).toContain("Install Notes");
      expect(card("Notes").querySelector("[data-block-line]")).toBeNull();
    });

    it("keeps Update when a newer version moves the copy off the blocked one, and says so", () => {
      mountGrid([OPERATOR_UPDATE]);
      const c = card("Charts");
      expect(c.querySelector("[data-block-line]")?.textContent).toContain("Update to 1.1.0 to move off it.");
      const update = must([...c.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Update Charts"), "Update");
      act(() => update.click());
      expect(calls).toEqual(["update Charts"]);
    });

    it("says Yanked with who and when for a yanked version", () => {
      mountGrid([YANKED]);
      const c = card("Gauges");
      expect(c.textContent).toContain("Yanked");
      expect(c.querySelector("[data-block-line]")?.getAttribute("data-kind")).toBe("yanked");
      expect(c.querySelector("[data-block-line]")?.textContent).toBe(`Yanked by Mini on ${DAY}. Your copy (1.0.0) keeps working. No newer version is offered yet.`);
    });

    it("reads the line to a screen reader with the card's name", () => {
      mountGrid([LISTING]);
      const open = must(card("Sketch").querySelector(".lib-open"), "name button");
      const ids = (open.getAttribute("aria-describedby") ?? "").split(" ");
      expect(ids).toHaveLength(3);
      expect(document.getElementById(ids[2])?.hasAttribute("data-block-line")).toBe(true);
    });

    it("says nothing about a development copy", () => {
      mountGrid([OPERATOR], [installed(OPERATOR.packageId, "Pie-O-Matic", "1.0.0", "dev")]);
      expect(env.root.querySelector("[data-block-line]")).toBeNull();
      expect(card("Pie-O-Matic").textContent).toContain("Dev");
    });
  });

  describe("the detail sheet with the lab on", () => {
    beforeEach(() => { labLibBlocked.value = true; });
    const open = async (e: BlockEntry) => {
      const portal = vi.spyOn(api, "portal").mockResolvedValue([{ version: e.version }] as never);
      await act(async () => { render(h(AppDetail, { entry: e, tree: undefined, onClose: () => {}, onGet: () => calls.push("get"), onUpdate: () => {}, onSettings: () => {} }), env.root); });
      await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
      return portal;
    };
    const buttons = () => [...document.body.querySelectorAll("button")].map((b) => b.textContent?.trim());

    it("says who blocked a listing and when, and offers no Install", async () => {
      await open(LISTING);
      const words = document.body.querySelector("[data-block-line]");
      expect(words?.getAttribute("role")).toBe("status");
      expect(words?.textContent).toContain(`Blocked by Priya Nair on ${DAY}.`);
      expect(buttons()).not.toContain("Install");
    });

    it("keeps Install for an app nobody blocked", async () => {
      await open(PLAIN);
      expect(document.body.querySelector("[data-block-line]")).toBeNull();
      expect(buttons()).toContain("Install");
    });

    it("does not say the operator's block twice once the versions list has said it", async () => {
      vi.spyOn(api, "portal").mockResolvedValue([{ version: "1.0.0", blockedAt: AT }] as never);
      await act(async () => { render(h(AppDetail, { entry: OPERATOR, tree: undefined, onClose: () => {}, onGet: () => {}, onUpdate: () => {}, onSettings: () => {} }), env.root); });
      await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
      expect(document.body.querySelector("[data-block-line]")).toBeNull();
      expect(document.body.textContent).toContain("Version 1.0.0 was blocked by the portal operator");
    });
  });

  describe("Library › Installed", () => {
    const show = async (on: boolean) => {
      labLibBlocked.value = on;
      vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: [YANKED], uncheckedUpdates: [] } as never);
      apps.value = [installed(YANKED.packageId, "Gauges")] as never;
      await act(async () => render(h(LibraryPage, { params: { tab: "installed" }, navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() }), env.root));
      await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    };

    it("says who yanked the copy and what it means, with the lab on", async () => {
      await show(true);
      expect(env.root.querySelector("[data-installed-note]")?.textContent).toBe(`Yanked by Mini on ${DAY}. Your copy (1.0.0) keeps working. No newer version is offered yet.`);
      expect(env.root.textContent).toContain("Yanked");
    });

    it("is unchanged with the lab off", async () => {
      await show(false);
      expect(env.root.querySelector("[data-installed-note]")).toBeNull();
      expect(env.root.textContent).not.toContain("Yanked");
    });
  });
});
