// @vitest-environment happy-dom
// Lab "What it can touch", round thirty-seven: "Ask me first for all of it" (portal.html#touch, Installed: "Don't allow any
// of it ... Undo for 10 minutes"). On Settings, Privacy and data, one press strikes every agent yes the map can revoke with
// Undo, says what it leaves and why, and one Undo puts back exactly the lines that press struck. It never grants: no line
// is made or widened, an app's own grant is never touched, and a harness's or an organisation's yes is left for the ledger.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { CapabilityRequest, Grant, InstalledApp, TrustLine as HostTrustLine } from "@mini/types";
import { ASK_FIRST_UNDO_MS, agentHolds, askFirstLabel, askFirstPlan, askFirstRestoredText, askFirstStayText, askFirstStruckText } from "../common/touchAgents";
import { hostLedgerLines } from "../settings/trustLogic";
import { TouchAcross, TouchSection } from "../settings/PrivacyTouch";
import { labTouch, resetLabsForTest } from "../../state/labs";

const DAY = 86_400_000;
const NOW = Date.now();

const line = (id: string, o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id, ref: { store: id.startsWith("harness:") ? "harness" : id.startsWith("grant:") ? "grant" : "rule", id: id.split(":").slice(1).join(":") },
  source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "credential", action: "cap:vault.fill",
  where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" }, risk: "medium",
  givenAt: NOW - 3 * DAY, expiresAt: NOW + 20 * DAY, endsWith: "time", revocable: "now", status: "active", uses: 3, lastUsedAt: NOW - DAY,
  ...o,
}) as HostTrustLine;

const LINES: HostTrustLine[] = [
  line("rule:r1"),
  line("rule:r2", { source: "guest", kind: "guest", action: "notes.*", who: { kind: "external", name: "Claude Code", id: "ag1" }, via: "mcp", uses: 0 }),
  line("harness:h1:0", { source: "harness", kind: "run", action: "Bash(ls:*)", who: { kind: "harness", name: "Codex", id: "h1" }, revocable: "end-session", endsWith: "session", expiresAt: null }),
  line("rule:r3", { source: "org", action: "cap:net.fetch.get", locked: { orgId: "o1" }, revocable: "admin-only", expiresAt: null }),
  // Never struck by the press: an app's own grant, a block, a line already struck.
  line("grant:g1", { source: "app", action: "cap:device.microphone", who: { kind: "app", name: "Voice", id: "dev.mini.voice" } }),
  line("rule:r4", { decision: "deny", action: "cap:host.pty.open" }),
  line("rule:r5", { action: "cap:host.git.commit", status: "revoked", revokedAt: NOW - DAY }),
];

describe("ask me first for all of it, the data", () => {
  const holds = () => agentHolds(hostLedgerLines(LINES, NOW));

  it("strikes only permissions whose very line comes back, and leaves the rest with why", () => {
    const plan = askFirstPlan(holds());
    expect(plan.strike.map((x) => x.line.id)).toEqual(["rule:r1", "rule:r2"]);
    expect(plan.stay.map((x) => x.line.id)).toEqual(["harness:h1:0", "rule:r3"]);
    expect(askFirstStayText(plan.stay)).toBe("This leaves 2 permissions: Codex on Run programs (removing it ends the agent, so do it in What you've allowed) and Agent on Network (set by your organisation).");
    expect(askFirstStayText([])).toBe("");
    expect(askFirstLabel(plan)).toBe("Revoke 2 permissions so agents ask before they use Vault and Other apps' actions. You can undo it for 10 minutes.");
    expect(askFirstPlan({})).toEqual({ strike: [], stay: [] });
  });

  it("says what a press did and what its Undo put back, in plain words", () => {
    const { strike } = askFirstPlan(holds());
    expect(askFirstStruckText(strike)).toBe("Agents will ask before they use Vault and Other apps' actions. 2 permissions revoked.");
    expect(askFirstStruckText(strike.slice(0, 1))).toBe("Agent will ask before it uses Vault. 1 permission revoked.");
    expect(askFirstRestoredText(strike, 2)).toBe("Put back 2 permissions. Agents can use Vault and Other apps' actions without asking again.");
    expect(askFirstRestoredText(strike.slice(0, 1), 2, "Gone.")).toBe("Put back 1 of 2 permissions. Agent can use Vault without asking again. Gone.");
    expect(askFirstRestoredText([], 2, "Gone.")).toBe("Nothing was put back. Gone.");
    expect(ASK_FIRST_UNDO_MS).toBe(600_000);
  });
});

// ---------------------------------------------------------------- the section

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); resetLabsForTest(); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); vi.useRealTimers(); resetLabsForTest(); });

function must<T>(v: T | null | undefined): T { if (v == null) throw new Error("missing"); return v; }
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const q = <T extends Element = HTMLElement>(s: string) => root.querySelector<T>(s);
const byText = (text: string) => must([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text));
const byLabel = (label: string) => must([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label") === label));

const app = (id: string, name: string, caps: string[]): InstalledApp =>
  ({ id, version: "1.0.0", manifest: { name, capabilities: caps.map((c) => ({ id: c }) as CapabilityRequest) }, scope: { kind: "user" }, enabled: true, required: false, source: "local", sha256: "", installedAt: 0, dir: "" }) as unknown as InstalledApp;
const APPS = [app("dev.mini.voice", "Voice", ["device.microphone"])];
const GRANTS = [
  { id: "g1", appId: "dev.mini.voice", capability: "device.microphone", constraints: {}, scope: { kind: "user" }, decision: "allow", grantedBy: "request", createdAt: NOW - 40 * DAY },
] as unknown as Grant[];

function fakeApi(opts: { lines?: HostTrustLine[]; strikeFailsOn?: string; restoreFailsOn?: string } = {}) {
  let live = [...(opts.lines ?? LINES)];
  const calls: string[] = [];
  const set = (id: string, o: Partial<HostTrustLine>) => { live = live.map((l) => (l.id === id ? { ...l, ...o } : l)); };
  const api = {
    apps: vi.fn(async () => APPS),
    grants: vi.fn(async () => GRANTS),
    revokeGrant: vi.fn(async (id: string) => { calls.push(`delete ${id}`); }),
    createTrustLine: vi.fn(),
    revokeTrust: vi.fn(async (id: string) => {
      calls.push(`strike ${id}`);
      if (id === opts.strikeFailsOn) throw new Error("Mini couldn't reach the host.");
      set(id, { status: "revoked", revokedAt: Date.now() });
      return { line: live[0] };
    }),
    restoreTrust: vi.fn(async (id: string) => {
      calls.push(`restore ${id}`);
      if (id === opts.restoreFailsOn) throw Object.assign(new Error("conflict"), { status: 409, detail: { reason: "expired_while_struck" } });
      set(id, { status: "active", revokedAt: undefined });
      return { line: live[0] };
    }),
    trust: vi.fn(async () => ({ lines: live })),
  };
  return { api, calls };
}

async function mount(api: ReturnType<typeof fakeApi>["api"], notify = vi.fn(), navigate = vi.fn()) {
  act(() => render(h(TouchAcross, { api: api as never, notify, navigate }), root));
  await flush();
  return { notify, navigate };
}

describe("Ask me first for all of it", () => {
  it("offers the press with what it leaves; Open the Trust ledger goes there", async () => {
    const { api, calls } = fakeApi();
    const { navigate } = await mount(api);
    const press = byText("Ask me first for all of it");
    expect(press.title).toBe("Revoke 2 permissions so agents ask before they use Vault and Other apps' actions. You can undo it for 10 minutes.");
    expect(q('[data-testid="touch-ask-first-stay"]')?.textContent).toContain("Codex on Run programs");
    act(() => { byText("See what you've allowed").click(); });
    expect(navigate).toHaveBeenCalledWith("settings", { section: "agent", row: "trust" });
    // Nothing changes until the press.
    expect(calls).toEqual([]);
  });

  it("one press strikes exactly the undoable permissions; one Undo puts back exactly those, once", async () => {
    const { api, calls } = fakeApi();
    const { notify } = await mount(api);
    act(() => { byText("Ask me first for all of it").click(); });
    await flush();
    expect(calls).toEqual(["strike rule:r1", "strike rule:r2"]);
    expect(notify).toHaveBeenCalledWith("Agents will ask before they use Vault and Other apps' actions. 2 permissions revoked.", expect.objectContaining({ action: "Undo" }));
    expect(q('[data-testid="touch-ask-first-done"]')?.textContent).toContain("You can undo this for 10 minutes");
    // Nothing strikable is left, so the press goes; the harness's and the organisation's yes still stand on the map.
    expect([...root.querySelectorAll("button")].some((b) => b.textContent?.trim() === "Ask me first for all of it")).toBe(false);
    expect(q('.cmap-tile[data-cap="vault"]')?.getAttribute("data-state")).toBe("dim");
    expect(q('.cmap-tile[data-cap="host.process"]')?.getAttribute("data-state")).toBe("lit");
    act(() => { byLabel("Undo: put back the 2 permissions you just revoked").click(); });
    await flush();
    expect(calls).toEqual(["strike rule:r1", "strike rule:r2", "restore rule:r1", "restore rule:r2"]);
    expect(notify).toHaveBeenLastCalledWith("Put back 2 permissions. Agents can use Vault and Other apps' actions without asking again.");
    expect(q('[data-testid="touch-ask-first-done"]')).toBeNull();
    expect(q('.cmap-tile[data-cap="vault"]')?.getAttribute("data-state")).toBe("lit");
    // The toast's Undo for the same press does nothing more.
    const onAction = must(notify.mock.calls[0])[1].onAction as () => void;
    await act(async () => { onAction(); });
    expect(calls).toHaveLength(4);
    expect(api.revokeGrant).not.toHaveBeenCalled();
    expect(api.createTrustLine).not.toHaveBeenCalled();
  });

  it("an Undo the host partly refuses says how many came back and why", async () => {
    const { api, calls } = fakeApi({ restoreFailsOn: "rule:r1" });
    const { notify } = await mount(api);
    act(() => { byText("Ask me first for all of it").click(); });
    await flush();
    act(() => { byLabel("Undo: put back the 2 permissions you just revoked").click(); });
    await flush();
    expect(calls).toEqual(["strike rule:r1", "strike rule:r2", "restore rule:r1", "restore rule:r2"]);
    const said = notify.mock.lastCall?.[0] as string;
    expect(said).toMatch(/^Put back 1 of 2 permissions\. Claude Code can use Other apps' actions without asking again\. This permission reached its end after you removed it/);
    expect(root.textContent).toContain("reached its end after you removed it");
  });

  it("a strike that fails stops there, keeps what it struck with its Undo, and says so", async () => {
    const { api, calls } = fakeApi({ strikeFailsOn: "rule:r2" });
    const { notify } = await mount(api);
    act(() => { byText("Ask me first for all of it").click(); });
    await flush();
    expect(calls).toEqual(["strike rule:r1", "strike rule:r2"]);
    expect(root.textContent).toContain("Mini couldn't reach the host.");
    expect(notify).toHaveBeenCalledWith("Agent will ask before it uses Vault. 1 permission revoked.", expect.objectContaining({ action: "Undo" }));
    // r2 still stands, so the press is offered again for it alone.
    expect(byText("Ask me first for all of it").title).toBe("Revoke 1 permission so agents ask before they use Other apps' actions. You can undo it for 10 minutes.");
    act(() => { byLabel("Undo: put back the permission you just revoked").click(); });
    await flush();
    expect(calls).toEqual(["strike rule:r1", "strike rule:r2", "restore rule:r1"]);
  });

  it("the Undo goes after 10 minutes; each line can still be restored from the Trust ledger", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { api } = fakeApi();
    act(() => render(h(TouchAcross, { api: api as never, notify: vi.fn() }), root));
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    act(() => { byText("Ask me first for all of it").click(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(q('[data-testid="touch-ask-first-done"]')).not.toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(ASK_FIRST_UNDO_MS - 1000); });
    expect(q('[data-testid="touch-ask-first-done"]')).not.toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(q('[data-testid="touch-ask-first-done"]')).toBeNull();
  });

  it("is not offered when no yes can be revoked here, and not at all with the lab off", async () => {
    const { api } = fakeApi({ lines: LINES.filter((l) => l.id !== "rule:r1" && l.id !== "rule:r2") });
    await mount(api);
    expect(q('[data-testid="touch-ask-first"]')).toBeNull();
    act(() => render(null, root));
    labTouch.value = false;
    act(() => render(h(TouchSection, { navigate: vi.fn() }), root));
    expect(root.textContent).toBe("");
  });
});
