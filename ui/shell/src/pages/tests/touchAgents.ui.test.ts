// @vitest-environment happy-dom
// Lab "What it can touch", round twenty-seven: the agents on the map. Settings, Privacy and data shows, beside every app,
// what the Agent, a guest or a harness may reach without asking, from the yeses in the Trust ledger. It only shows and
// revokes on the person's press: nothing is granted, Undo puts back only the very line the press struck, a harness's or an
// organisation's yes opens the ledger instead, and an app's own grant line is never counted twice.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { CapabilityRequest, Grant, InstalledApp, TrustLine as HostTrustLine } from "@mini/types";
import { agentHolds, agentSummary, holdNotes, holdWhat, isAgentYes, tileOfLine, withAgentLines } from "../common/touchAgents";
import { touchAreas } from "../common/touchMap";
import { hostLedgerLines } from "../settings/trustLogic";
import { TouchAcross } from "../settings/PrivacyTouch";
import { resetLabsForTest } from "../../state/labs";

const DAY = 86_400_000;
const NOW = Date.now();

const line = (id: string, o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id, ref: { store: id.startsWith("req:") ? "request" : id.startsWith("harness:") ? "harness" : id.startsWith("grant:") ? "grant" : "rule", id: id.split(":").slice(1).join(":") },
  source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "credential", action: "cap:vault.fill",
  where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" }, risk: "medium",
  givenAt: NOW - 3 * DAY, expiresAt: NOW + 20 * DAY, endsWith: "time", revocable: "now", status: "active", uses: 3, lastUsedAt: NOW - DAY,
  ...o,
}) as HostTrustLine;

const LINES: HostTrustLine[] = [
  line("rule:r1"),
  // A guest's pane scope: an app's actions, by its own name.
  line("rule:r2", { source: "guest", kind: "guest", action: "notes.*", who: { kind: "external", name: "Claude Code", id: "ag1" }, via: "mcp", uses: 0 }),
  // A harness's "Allow for this conversation": striking it ends the agent, so it opens the ledger.
  line("harness:h1:0", { source: "harness", kind: "run", action: "Bash(ls:*)", who: { kind: "harness", name: "Codex", id: "h1" }, revocable: "end-session", endsWith: "session", expiresAt: null }),
  // An organisation's: not the person's to strike.
  line("rule:r3", { source: "org", action: "cap:net.fetch.get", locked: { orgId: "o1" }, revocable: "admin-only", expiresAt: null }),
  // Not counted: an app's own grant line, a block, a struck line, a guest's connection, a vouch record.
  line("grant:g1", { source: "app", action: "cap:device.microphone", who: { kind: "app", name: "Voice", id: "dev.mini.voice" } }),
  line("rule:r4", { decision: "deny", action: "cap:host.pty.open" }),
  line("rule:r5", { action: "cap:host.git.commit", status: "revoked", revokedAt: NOW - DAY }),
  line("agent:ag1", { ref: { store: "agent", id: "ag1" }, source: "guest", kind: "connect", action: "connect", who: { kind: "external", name: "Claude Code", id: "ag1" }, endsWith: "disconnect" }),
  line("vouch:v1", { ref: { store: "vouch", id: "v1" }, source: "vouch", action: "mail.send.v1" }),
];

const lines = () => hostLedgerLines(LINES, NOW);

describe("agents on the map, the data", () => {
  it("puts each line on the tile its action reaches, never guessing", () => {
    const at = (action: string, o: Partial<HostTrustLine> = {}) => tileOfLine(hostLedgerLines([line("rule:x", { action, ...o })], NOW)[0] as never);
    expect(at("cap:vault.fill")).toBe("vault");
    expect(at("cap:host.fs.read")).toBe("host.fs");
    expect(at("cap:host.fs.*")).toBe("host.fs");
    expect(at("cap:net.fetch")).toBe("net.fetch");
    expect(at("cap:made.up.op")).toBe("made.up");
    expect(at("mail.send.v1")).toBe("actions.invoke");
    expect(at("*")).toBe("actions.invoke");
    expect(at("Bash(ls:*)", { source: "harness", kind: "run", who: { kind: "harness", name: "Codex" } })).toBe("host.process");
    expect(at("Edit", { source: "harness", kind: "edit", who: { kind: "harness", name: "Codex" } })).toBe("host.fs");
    expect(at("Task", { source: "harness", kind: "other", who: { kind: "harness", name: "Codex" } })).toBeUndefined();
  });

  it("counts only permissions that apply now and are given to an agent, a guest, a harness or anyone", () => {
    expect(lines().filter(isAgentYes).map((l) => l.id)).toEqual(["rule:r1", "rule:r2", "harness:h1:0", "rule:r3"]);
    const holds = agentHolds(lines());
    expect(Object.keys(holds).sort()).toEqual(["actions.invoke", "host.process", "net.fetch", "vault"]);
    expect(holds.vault?.map((x) => [x.name, x.revoke])).toEqual([["Agent", "undo"]]);
    expect(holds["actions.invoke"]?.map((x) => [x.name, x.revoke])).toEqual([["Claude Code", "undo"]]);
    expect(holds["host.process"]?.map((x) => [x.name, x.revoke])).toEqual([["Codex", "ledger"]]);
    expect(holds["net.fetch"]?.map((x) => [x.name, x.revoke])).toEqual([["Agent", "locked"]]);
    expect(holds["device.microphone"]).toBeUndefined();
  });

  it("lights an agent's tile without changing an app's own line, and says it in words", () => {
    const holds = agentHolds(lines());
    const merged = withAgentLines([{ id: "net.fetch", on: true, autoGranted: true }], holds);
    expect(merged[0]).toEqual({ id: "net.fetch", on: true, autoGranted: true });
    expect(merged.map((l) => l.id)).toEqual(["net.fetch", "actions.invoke", "host.process", "vault"]);
    const lit = touchAreas(merged).flatMap((a) => a.tiles).filter((t) => t.state === "lit").map((t) => t.id);
    expect(lit).toContain("vault");
    expect(agentSummary(holds)).toEqual(["Agents may use Run programs, Network, Vault and Other apps' actions without asking you first, because you allowed it. Press a lit area to see them."]);
    expect(agentSummary({ vault: holds.vault ?? [] })).toEqual(["Agent may use Vault without asking you first, because you allowed it. Press a lit area to see them."]);
    expect(agentSummary({})).toEqual([]);
    const vault = holds.vault?.[0];
    if (!vault) throw new Error("missing");
    expect(holdWhat(vault)).toBe("Can fill with Vault without asking.");
    expect(holdNotes(vault, NOW)).toMatch(/^Ends .+\. Used 3 times, last yesterday, .+\.$/);
    const guest = holds["actions.invoke"]?.[0];
    expect(guest && holdWhat(guest)).toBe("Let Claude Code edit in Notes without asking.");
    expect(guest && holdNotes(guest, NOW)).toContain("Not used yet.");
    const harness = holds["host.process"]?.[0];
    expect(harness && holdNotes(harness, NOW)).toContain("Ends with the conversation.");
    expect(harness && holdNotes(harness, NOW)).toContain("What you've allowed");
  });
});

// ---------------------------------------------------------------- the section

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); resetLabsForTest(); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); resetLabsForTest(); });

function must<T>(v: T | null | undefined): T { if (v == null) throw new Error("missing"); return v; }
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const q = <T extends Element = HTMLElement>(s: string) => root.querySelector<T>(s);
const tile = (id: string) => must(q<HTMLElement>(`.cmap-tile[data-cap="${id}"]`));
const byLabel = (label: string) => must([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label") === label));

const app = (id: string, name: string, caps: string[]): InstalledApp =>
  ({ id, version: "1.0.0", manifest: { name, capabilities: caps.map((c) => ({ id: c }) as CapabilityRequest) }, scope: { kind: "user" }, enabled: true, required: false, source: "local", sha256: "", installedAt: 0, dir: "" }) as unknown as InstalledApp;
const APPS = [app("dev.mini.voice", "Voice", ["device.microphone", "net.fetch"])];
const GRANTS = [
  { id: "g1", appId: "dev.mini.voice", capability: "device.microphone", constraints: {}, scope: { kind: "user" }, decision: "allow", grantedBy: "request", createdAt: NOW - 40 * DAY },
  { id: "g2", appId: "dev.mini.voice", capability: "net.fetch", constraints: {}, scope: { kind: "user" }, decision: "allow", grantedBy: "user", createdAt: NOW - 40 * DAY },
] as unknown as Grant[];

function fakeApi(opts: { trust?: "ok" | "fail" | "none" | "old"; restoreFails?: unknown } = {}) {
  let live = [...LINES];
  const calls: string[] = [];
  const api = {
    apps: vi.fn(async () => APPS),
    grants: vi.fn(async () => GRANTS),
    revokeGrant: vi.fn(async (id: string) => { calls.push(`delete ${id}`); }),
    revokeTrust: vi.fn(async (id: string) => { calls.push(`strike ${id}`); live = live.map((l) => (l.id === id ? { ...l, status: "revoked", revokedAt: Date.now() } : l)); return { line: live[0] }; }),
    restoreTrust: vi.fn(async (id: string) => {
      calls.push(`restore ${id}`);
      if (opts.restoreFails) throw opts.restoreFails;
      live = live.map((l) => (l.id === id ? { ...l, status: "active", revokedAt: undefined } : l));
      return { line: live[0] };
    }),
    ...(opts.trust === "none" ? {} : {
      trust: vi.fn(async () => {
        if (opts.trust === "fail") throw new Error("offline");
        return opts.trust === "old" ? null : { lines: live };
      }),
    }),
  };
  return { api, calls };
}

async function mount(api: ReturnType<typeof fakeApi>["api"], notify = vi.fn(), navigate = vi.fn()) {
  act(() => render(h(TouchAcross, { api: api as never, notify, navigate }), root));
  await flush();
  return { notify, navigate };
}

describe("What your apps can touch, with the agents", () => {
  it("lights a tile only an agent may use, names it on the tile and says so under the apps", async () => {
    const { api, calls } = fakeApi();
    await mount(api);
    expect(tile("vault").getAttribute("data-state")).toBe("lit");
    expect(tile("vault").querySelector('[data-testid="cmap-who"]')?.textContent).toBe("Agent");
    expect(tile("net.fetch").querySelector('[data-testid="cmap-who"]')?.textContent).toBe("Voice and Agent");
    // The microphone's app grant line is in the ledger too, but it is Voice's, never an agent's.
    expect(tile("device.microphone").querySelector('[data-testid="cmap-who"]')?.textContent).toBe("Voice");
    expect(tile("host.git").getAttribute("data-state")).toBe("dim");
    const summary = must(q('[data-testid="touch-across-summary"]')).textContent ?? "";
    expect(summary).toMatch(/^Your app can reach 2 areas/);
    expect(summary).toContain("Agents may use Run programs, Network, Vault and Other apps' actions without asking you first");
    expect(calls).toEqual([]);
  });

  it("a picked tile lists its agents, and Revoke strikes only that line; Undo puts back exactly it", async () => {
    const { api, calls } = fakeApi();
    const { notify } = await mount(api);
    act(() => { tile("vault").click(); });
    const panel = must(q('[data-testid="touch-picked"]'));
    expect(panel.textContent).toContain("No app can reach Vault now");
    const row = must(q('[data-testid="touch-agent"]'));
    expect(row.getAttribute("data-line")).toBe("rule:r1");
    expect(row.textContent).toContain("Can fill with Vault without asking.");
    act(() => { byLabel("Revoke Agent's permission for Vault").click(); });
    await flush();
    expect(calls).toEqual(["strike rule:r1"]);
    expect(notify).toHaveBeenCalledWith("Agent will ask before it uses Vault again", expect.objectContaining({ action: "Undo" }));
    expect(q('[data-testid="touch-agent"]')).toBeNull();
    expect(q('[data-testid="touch-agent-revoked"]')?.textContent).toContain("Revoked. It will ask before it uses Vault again.");
    act(() => { byLabel("Undo: put back Agent's permission for Vault").click(); });
    await flush();
    expect(calls).toEqual(["strike rule:r1", "restore rule:r1"]);
    expect(notify).toHaveBeenLastCalledWith("Put back. Agent can use Vault without asking");
    expect(q('[data-testid="touch-agent"]')?.getAttribute("data-line")).toBe("rule:r1");
    // The toast's Undo for the same press does nothing more.
    const onAction = must(notify.mock.calls[0])[1].onAction as () => void;
    await act(async () => { onAction(); });
    expect(calls).toEqual(["strike rule:r1", "restore rule:r1"]);
    expect(api.revokeGrant).not.toHaveBeenCalled();
  });

  it("a harness's yes and an organisation's have no Revoke here; Open goes to that line in the Trust ledger", async () => {
    const { api, calls } = fakeApi();
    const { navigate } = await mount(api);
    act(() => { tile("host.process").click(); });
    const row = must(q('[data-testid="touch-agent"]'));
    expect(row.textContent).toContain("Codex");
    expect(row.textContent).toContain("Ends with the conversation.");
    expect(row.querySelector('button[aria-label^="Revoke"]')).toBeNull();
    act(() => { byLabel("Open Codex's permission for Run programs in What you've allowed").click(); });
    expect(navigate).toHaveBeenCalledWith("settings", { section: "agent", row: "trust", line: "harness:h1:0" });
    act(() => { tile("net.fetch").click(); });
    const org = must(q('[data-testid="touch-agent"]'));
    expect(org.textContent).toContain("Set by your organisation.");
    expect(org.querySelector('button[aria-label^="Revoke"]')).toBeNull();
    expect(calls).toEqual([]);
  });

  it("a refused Undo says why in plain words and changes nothing else", async () => {
    const { api, calls } = fakeApi({ restoreFails: Object.assign(new Error("conflict"), { status: 409, detail: { reason: "expired_while_struck" } }) });
    await mount(api);
    act(() => { tile("vault").click(); });
    act(() => { byLabel("Revoke Agent's permission for Vault").click(); });
    await flush();
    act(() => { byLabel("Undo: put back Agent's permission for Vault").click(); });
    await flush();
    expect(calls).toEqual(["strike rule:r1", "restore rule:r1"]);
    expect(root.textContent).toContain("reached its end after you removed it");
  });

  it("without the ledger (an older host or no read), the map is the apps' map; a failed read says so", async () => {
    for (const trust of ["none", "old"] as const) {
      const { api } = fakeApi({ trust });
      await mount(api);
      expect(tile("vault").getAttribute("data-state")).toBe("dim");
      expect(q('[data-testid="touch-agents-unread"]')).toBeNull();
      act(() => render(null, root));
    }
    const { api } = fakeApi({ trust: "fail" });
    await mount(api);
    expect(tile("vault").getAttribute("data-state")).toBe("dim");
    expect(tile("device.microphone").getAttribute("data-state")).toBe("lit");
    expect(q('[data-testid="touch-agents-unread"]')?.textContent).toBe("Mini couldn't read what you allowed agents to do, so this map shows apps only.");
  });
});
