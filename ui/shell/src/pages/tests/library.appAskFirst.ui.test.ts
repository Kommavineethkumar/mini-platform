// @vitest-environment happy-dom
// Lab "What it can touch", round fifty-one: "Ask me first in <app>" on an app's Library page. One press strikes every agent
// yes that reaches only this app, one line at a time, and a narrower press strikes only the ones no agent used in 30 days.
// One Undo for 10 minutes puts back exactly those lines, once. A yes for every app's actions, an organisation's and a
// harness's stay and are named. Nothing here makes or widens a yes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { TrustLine as HostTrustLine } from "@mini/types";
import { hostLedgerLines } from "../settings/trustLogic";
import { appAgentYeses } from "../library/appAgentYeses";
import {
  appAskFirstPlan, appAskFirstRestoredText, appAskFirstStayText, appAskFirstStruckText, appUnusedPlan, appUnusedText, yesName,
} from "../library/appAskFirst";
import { AppAgentTouch } from "../library/AppAgentTouch";
import { ASK_FIRST_UNDO_MS } from "../common/touchAgents";
import { resetAskedForTest } from "../library/askFirstPutBack";
import { TOUCH_UNDO_MS } from "../common/touchMap";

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

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); vi.useRealTimers(); resetAskedForTest(); });

function must<T>(v: T | null | undefined): T { if (v == null) throw new Error("missing"); return v; }
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const byText = (text: string) => must([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === text));
const testid = (id: string) => root.querySelector(`[data-testid="${id}"]`);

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
  act(() => render(h(AppAgentTouch, { appId: "dev.mini.notes", appName: "Notes", actions: ACTIONS, api: client as never, notify }), root));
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
    const row = must([...root.querySelectorAll('[data-testid="app-agent"]')].find((r) => r.getAttribute("data-line") === "rule:r2"));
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
    expect([...root.querySelectorAll('[data-testid="app-agent"]')].map((r) => r.getAttribute("data-line"))).toEqual(["rule:r3", "rule:r4"]);
    // Nothing left to strike here, so the press is gone and only the Undo stays.
    expect([...root.querySelectorAll("button")].some((b) => b.textContent === "Ask me first in Notes")).toBe(false);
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
    expect(root.textContent).toContain("The host said no.");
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
    act(() => render(null, root));
    await mount(fakeApi({ lines: [LINES[2], LINES[3]] }));
    expect(testid("app-agents")).not.toBeNull();
    expect(testid("app-ask-first")).toBeNull();
  });
});
