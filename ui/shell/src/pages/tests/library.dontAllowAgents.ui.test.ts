// @vitest-environment happy-dom
// Lab "What it can touch", round fifty-seven: "Don't allow any of it" on an installed app's Library page also takes back the
// agent yeses that reach only this app (portal.html#touch, Installed: "Don't allow any of it ... Undo for 10 minutes"). One
// press strikes the app's permissions given on a request, then those agent lines, through the Trust ledger; one Undo for 10
// minutes puts back exactly those lines, once. A yes for every app's actions, an organisation's and a harness's stay and are
// named. Nothing is granted or widened.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Grant, TrustLine as HostTrustLine } from "@mini/types";
import { api } from "../../api/client";
import { hostLedgerLines } from "../settings/trustLogic";
import { appAgentYeses } from "../library/appAgentYeses";
import { AppSettings } from "../library/AppSettings";
import { DontAllowAll, useDontAllow } from "../library/DontAllowAll";
import {
  dontAllowAgentStayText, dontAllowAgents, dontAllowLabel, dontAllowRestoredText, dontAllowStruckText, dontAllowText,
} from "../library/dontAllowPlan";
import { labTouch, resetLabsForTest } from "../../state/labs";
import { resetPutBacksForTest } from "../common/touchPutBack";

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

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root); resetLabsForTest();
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); vi.useRealTimers(); resetLabsForTest(); resetPutBacksForTest(); });

const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === text);
const testid = (id: string) => root.querySelector(`[data-testid="${id}"]`);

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
  const draw = () => act(() => render(h(Harness, { host, notify, onReload: () => rerender(), onAgents }), root));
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
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("couldn't reach the host");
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
    act(() => render(h(AppSettings, { appId: APP, tree: undefined, onBack: () => {}, openApp: () => {}, toast: () => {}, onGone: () => {} }), root));
    await flush();
    expect(testid("dont-allow-text")?.textContent).toContain("which let agents use Notes without asking");
    expect(root.querySelectorAll('[data-testid="app-agent"]').length).toBe(4);
    const reads = trust.mock.calls.length;
    await act(async () => { must(button("Don't allow any of it"), "press").click(); });
    await flush();
    expect(host.calls).toEqual(["strike grant:g1", "strike rule:r1", "strike rule:r2"]);
    expect(revokeGrant).not.toHaveBeenCalled();
    expect(trust.mock.calls.length).toBeGreaterThan(reads);
    expect([...root.querySelectorAll<HTMLElement>('[data-testid="app-agent"]')].map((e) => e.dataset.line)).toEqual(["rule:r3", "rule:r4"]);
    // The press's own Undo, under the map (the Network tile has its own put-back too, round fifty-nine).
    await act(async () => { must(root.querySelector<HTMLButtonElement>('[data-testid="dont-allow-done"] button'), "undo").click(); });
    await flush();
    expect(host.calls.slice(3)).toEqual(["restore grant:g1", "restore rule:r1", "restore rule:r2"]);
    expect(root.querySelectorAll('[data-testid="app-agent"]').length).toBe(4);
    expect(testid("dont-allow-done")).toBeNull();
  });

  it("with the lab off: no press and no read of the ledger", async () => {
    vi.spyOn(api, "app").mockResolvedValue(app([grant("g1", "net.fetch", "request")]) as never);
    const trust = vi.spyOn(api, "trust");
    act(() => render(h(AppSettings, { appId: APP, tree: undefined, onBack: () => {}, openApp: () => {}, toast: () => {}, onGone: () => {} }), root));
    await flush();
    expect(testid("dont-allow-all")).toBeNull();
    expect(trust).not.toHaveBeenCalled();
  });
});
