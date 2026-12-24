// @vitest-environment happy-dom
// Lab "What it can touch", round forty-seven: "Ask me first for what went unused". On Settings, Privacy and data, beside
// "Ask me first for all of it", a narrower press strikes only the agent yeses no agent used in the last 30 days (each
// ledger line counts its own uses), and one Undo for 10 minutes puts back exactly those. Yeses in use, yeses given less than
// 30 days ago and yeses whose use the host did not count are never called unused. It never grants and never touches an
// app's own grant.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { CapabilityRequest, Grant, InstalledApp, TrustLine as HostTrustLine } from "@mini/types";
import { agentHolds, askFirstPlan, isUnusedHold, unusedLabel, unusedNote, unusedPlan, unusedText } from "../common/touchAgents";
import { agentUse } from "../common/touchMap";
import { hostLedgerLines } from "../settings/trustLogic";
import { TouchAcross } from "../settings/PrivacyTouch";
import { resetLabsForTest } from "../../state/labs";

const DAY = 86_400_000;
const NOW = Date.now();

const line = (id: string, o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id, ref: { store: id.startsWith("harness:") ? "harness" : "rule", id: id.split(":").slice(1).join(":") },
  source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "credential", action: "cap:vault.fill",
  where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" }, risk: "medium",
  givenAt: NOW - 60 * DAY, expiresAt: NOW + 20 * DAY, endsWith: "time", revocable: "now", status: "active", uses: 3, lastUsedAt: NOW - DAY,
  ...o,
}) as HostTrustLine;

const LINES: HostTrustLine[] = [
  // In use: stays.
  line("rule:used"),
  // Never used, given 60 days ago.
  line("rule:never", { kind: "site", action: "cap:net.fetch.get", uses: 0, lastUsedAt: undefined }),
  // Used, but last 45 days ago.
  line("rule:stale", { source: "guest", kind: "guest", action: "notes.*", who: { kind: "external", name: "Claude Code", id: "ag1" }, via: "mcp", uses: 2, lastUsedAt: NOW - 45 * DAY }),
  // Never used but given 10 days ago: too new to call unused.
  line("rule:new", { kind: "edit", action: "cap:host.fs.write", givenAt: NOW - 10 * DAY, uses: 0, lastUsedAt: undefined }),
  // The host did not count its use: never called unused.
  line("rule:uncounted", { kind: "run", action: "cap:host.pty.open", uses: undefined, lastUsedAt: undefined }),
  // Unused, but not the person's to strike here.
  line("rule:org", { source: "org", action: "cap:host.git.commit", locked: { orgId: "o1" }, revocable: "admin-only", expiresAt: null, uses: 0 }),
  line("harness:h1:0", { source: "harness", kind: "run", action: "Bash(ls:*)", who: { kind: "harness", name: "Codex", id: "h1" }, revocable: "end-session", endsWith: "session", expiresAt: null, uses: 0 }),
  // An app's own grant is never an agent's yes.
  line("grant:g1", { source: "app", action: "cap:device.microphone", who: { kind: "app", name: "Voice", id: "dev.mini.voice" }, uses: 0 }),
];

const holds = (lines = LINES) => agentHolds(hostLedgerLines(lines, NOW));
const ids = (hs: readonly { line: { id: string } }[]) => hs.map((x) => x.line.id).sort();

describe("what went unused, the data", () => {
  it("picks only strikable permissions given 30 days ago or more that no agent used in 30 days", () => {
    const hs = holds();
    expect(ids(askFirstPlan(hs).strike)).toEqual(["rule:never", "rule:new", "rule:stale", "rule:uncounted", "rule:used"]);
    expect(ids(unusedPlan(hs, NOW))).toEqual(["rule:never", "rule:stale"]);
    expect(unusedPlan({}, NOW)).toEqual([]);
  });

  it("the edges: exactly 30 days counts, a use without a time is not called unused", () => {
    const one = (o: Partial<HostTrustLine>) => {
      const all = Object.values(holds([line("rule:x", o)])).flat();
      const first = all[0];
      if (!first) throw new Error("no hold");
      return isUnusedHold(first, NOW);
    };
    expect(one({ uses: 0, givenAt: NOW - 30 * DAY })).toBe(true);
    expect(one({ uses: 0, givenAt: NOW - 30 * DAY + 1000 })).toBe(false);
    expect(one({ uses: 4, lastUsedAt: NOW - 30 * DAY })).toBe(true);
    expect(one({ uses: 4, lastUsedAt: undefined })).toBe(false);
  });

  it("a host line over an app's action with no count was not used; a capability yes needs the activity log to tell", () => {
    const quiet = line("rule:quiet", { kind: "send", action: "mail.send.v1", uses: undefined, lastUsedAt: undefined });
    const local = { ...hostLedgerLines([quiet], NOW)[0], fromHost: false } as never;
    const hs = holds([quiet, LINES[4] as HostTrustLine]);
    const quietHold = must(hs["actions.invoke"]?.[0]);
    const ptyHold = must(hs["host.pty"]?.[0]);
    expect(isUnusedHold(quietHold, NOW)).toBe(true);
    expect(isUnusedHold({ ...quietHold, line: local }, NOW)).toBe(false);
    // The host keeps no count for a capability yes: unknown without the log, unused only when the log shows no agent call.
    expect(isUnusedHold(ptyHold, NOW)).toBe(false);
    const call = (action: string, at: number) => ({ kind: "capability.call", action, at, result: "ok" });
    expect(isUnusedHold(ptyHold, NOW, agentUse([call("cap:vault.fill", NOW - DAY)], NOW))).toBe(true);
    expect(isUnusedHold(ptyHold, NOW, agentUse([call("cap:host.pty.open", NOW - DAY)], NOW))).toBe(false);
    expect(isUnusedHold(ptyHold, NOW, agentUse([call("cap:host.pty.open", NOW - 40 * DAY)], NOW))).toBe(true);
    // A read that hit its limit may have cut calls off, so it tells nothing.
    expect(isUnusedHold(ptyHold, NOW, agentUse([call("cap:vault.fill", NOW)], NOW, 1))).toBe(false);
  });

  it("says it in plain words", () => {
    const unused = unusedPlan(holds(), NOW);
    expect(unusedText(unused, NOW)).toBe("2 permissions were not used by any agent in the last 30 days: Agent on Network (not used) and Claude Code on Other apps' actions (last used 45 days ago).");
    expect(unusedText(unused.slice(0, 1), NOW)).toBe("1 permission was not used by any agent in the last 30 days: Agent on Network (not used).");
    expect(unusedText([], NOW)).toBe("");
    expect(unusedLabel(unused)).toBe("Revoke the 2 permissions no agent used in 30 days, so agents ask before they use Network and Other apps' actions. Permissions in use stay. You can undo it for 10 minutes.");
    const [never, stale] = unused;
    expect(never && unusedNote(never, NOW)).toBe("Given 60 days ago.");
    expect(stale && unusedNote(stale, NOW)).toBe("Not used in the last 30 days.");
    const used = Object.values(holds()).flat().find((x) => x.line.id === "rule:used");
    expect(used && unusedNote(used, NOW)).toBe("");
  });
});

// ---------------------------------------------------------------- the section

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); resetLabsForTest(); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); resetLabsForTest(); });

function must<T>(v: T | null | undefined): T { if (v == null) throw new Error("missing"); return v; }
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const q = <T extends Element = HTMLElement>(s: string) => root.querySelector<T>(s);
const buttons = () => [...root.querySelectorAll<HTMLButtonElement>("button")];
const byText = (text: string) => must(buttons().find((b) => b.textContent?.trim() === text));
const byLabel = (label: string) => must(buttons().find((b) => b.getAttribute("aria-label") === label));

const app = (id: string, name: string, caps: string[]): InstalledApp =>
  ({ id, version: "1.0.0", manifest: { name, capabilities: caps.map((c) => ({ id: c }) as CapabilityRequest) }, scope: { kind: "user" }, enabled: true, required: false, source: "local", sha256: "", installedAt: 0, dir: "" }) as unknown as InstalledApp;
const APPS = [app("dev.mini.voice", "Voice", ["device.microphone"])];
const GRANTS = [
  { id: "g1", appId: "dev.mini.voice", capability: "device.microphone", constraints: {}, scope: { kind: "user" }, decision: "allow", grantedBy: "request", createdAt: NOW - 40 * DAY },
] as unknown as Grant[];

function fakeApi(lines: HostTrustLine[] = LINES, activity?: { kind: string; action: string; at: number; result: string }[]) {
  let live = [...lines];
  const calls: string[] = [];
  const set = (id: string, o: Partial<HostTrustLine>) => { live = live.map((l) => (l.id === id ? { ...l, ...o } : l)); };
  const api = {
    apps: vi.fn(async () => APPS),
    grants: vi.fn(async () => GRANTS),
    revokeGrant: vi.fn(async (id: string) => { calls.push(`delete ${id}`); }),
    createTrustLine: vi.fn(),
    revokeTrust: vi.fn(async (id: string) => { calls.push(`strike ${id}`); set(id, { status: "revoked", revokedAt: Date.now() }); return { line: live[0] }; }),
    restoreTrust: vi.fn(async (id: string) => { calls.push(`restore ${id}`); set(id, { status: "active", revokedAt: undefined }); return { line: live[0] }; }),
    trust: vi.fn(async () => ({ lines: live })),
    ...(activity ? { activity: vi.fn(async () => activity) } : {}),
  };
  return { api, calls };
}

async function mount(api: ReturnType<typeof fakeApi>["api"], notify = vi.fn()) {
  act(() => render(h(TouchAcross, { api: api as never, notify, navigate: vi.fn() }), root));
  await flush();
  return { notify };
}

describe("Ask me first for what went unused", () => {
  it("offers the narrower press with what went unused, and changes nothing until it is pressed", async () => {
    const { api, calls } = fakeApi();
    await mount(api);
    const press = byText("Ask me first for what went unused");
    expect(press.title).toBe(unusedLabel(unusedPlan(holds(), Date.now())));
    expect(q('[data-testid="touch-unused-text"]')?.textContent).toContain("Agent on Network (not used) and Claude Code on Other apps' actions (last used 45 days ago). The permissions agents use stay.");
    expect(byText("Ask me first for all of it")).toBeTruthy();
    expect(calls).toEqual([]);
  });

  it("strikes only the unused permissions; one Undo puts back exactly those, once; nothing is granted", async () => {
    const { api, calls } = fakeApi();
    const { notify } = await mount(api);
    act(() => { byText("Ask me first for what went unused").click(); });
    await flush();
    expect(calls.sort()).toEqual(["strike rule:never", "strike rule:stale"]);
    expect(notify).toHaveBeenCalledWith("Agents will ask before they use Network and Other apps' actions. 2 permissions revoked.", expect.objectContaining({ action: "Undo" }));
    expect(q('[data-testid="touch-ask-first-done"]')?.textContent).toContain("You can undo this for 10 minutes");
    // Nothing unused is left, so the narrower press and its line go; the yes in use still lights Vault.
    expect(q('[data-testid="touch-unused"]')).toBeNull();
    expect(q('.cmap-tile[data-cap="vault"]')?.getAttribute("data-state")).toBe("lit");
    expect(byText("Ask me first for all of it")).toBeTruthy();
    calls.length = 0;
    act(() => { byLabel("Undo: put back the 2 permissions you just revoked").click(); });
    await flush();
    expect(calls.sort()).toEqual(["restore rule:never", "restore rule:stale"]);
    expect(notify).toHaveBeenLastCalledWith("Put back 2 permissions. Agents can use Network and Other apps' actions without asking again.");
    const onAction = must(notify.mock.calls[0])[1].onAction as () => void;
    await act(async () => { onAction(); });
    expect(calls).toHaveLength(2);
    expect(api.revokeGrant).not.toHaveBeenCalled();
    expect(api.createTrustLine).not.toHaveBeenCalled();
  });

  it("when every strikable yes went unused, only the line shows, beside the one press", async () => {
    const { api } = fakeApi(LINES.filter((l) => ["rule:never", "rule:stale", "rule:org"].includes(l.id)));
    await mount(api);
    expect(buttons().some((b) => b.textContent?.trim() === "Ask me first for what went unused")).toBe(false);
    expect(q('[data-testid="touch-unused-text"]')?.textContent).toBe(unusedText(unusedPlan(holds(), Date.now())));
    expect(byText("Ask me first for all of it")).toBeTruthy();
  });

  it("is not shown when every yes was used lately, and a picked tile's row says when its yes went unused", async () => {
    const { api } = fakeApi(LINES.filter((l) => l.id !== "rule:never" && l.id !== "rule:stale"));
    await mount(api);
    expect(q('[data-testid="touch-unused"]')).toBeNull();
    act(() => render(null, root));
    const all = fakeApi();
    await mount(all.api);
    act(() => { must(q<HTMLElement>('.cmap-tile[data-cap="net.fetch"]')).click(); });
    await flush();
    expect(q('[data-testid="touch-agent"][data-line="rule:never"]')?.textContent).toContain("Not used yet. Given 60 days ago.");
  });

  it("with the activity log read, a capability yes no agent called is offered too", async () => {
    const { api, calls } = fakeApi(LINES, [{ kind: "capability.call", action: "cap:vault.fill", at: Date.now() - DAY, result: "ok" }]);
    await mount(api);
    expect(api.activity).toHaveBeenCalledWith(expect.objectContaining({ q: "capability.call" }));
    expect(q('[data-testid="touch-unused-text"]')?.textContent).toContain("3 permissions were not used");
    expect(q('[data-testid="touch-unused-text"]')?.textContent).toContain("Agent on Terminal (not used)");
    act(() => { byText("Ask me first for what went unused").click(); });
    await flush();
    expect(calls.sort()).toEqual(["strike rule:never", "strike rule:stale", "strike rule:uncounted"]);
  });
});
