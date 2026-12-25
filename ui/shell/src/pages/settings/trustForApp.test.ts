// Round one hundred and ninety-nine: which Trust ledger lines reach one app, for the sheet a pane opens (TRUST-SPEC.md 6.11).
import { describe, expect, it } from "vitest";
import type { TrustLine as HostTrustLine } from "@mini/types";
import { hostLedgerLines } from "./trustLogic";
import { APP_EMPTY_SUB, PANE_TRUST_BUTTON, WHOLE_LEDGER_BUTTON, WHOLE_LEDGER_PARAMS, appEmptyTitle, appLedgerLines, paneTrustSub, paneTrustTitle, reachesApp, type LedgerApp } from "./trustForApp";

const DAY = 86_400_000;
const NOW = Date.now();
const NOTES: LedgerApp = { id: "dev.mini.notes", name: "Notes", actions: [{ id: "notes.create.v1" }, { id: "notes.delete.v1", sideEffect: "destructive" }] };

const line = (id: string, o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id, ref: { store: "rule", id }, source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "edit",
  action: "notes.create.v1", where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" },
  risk: "medium", givenAt: NOW - DAY, expiresAt: NOW + 20 * DAY, endsWith: "time", revocable: "now", status: "active", ...o,
});

const ids = (ls: HostTrustLine[]) => appLedgerLines(hostLedgerLines(ls, NOW), NOTES).map((l) => l.id);

describe("the Trust ledger lines that reach one app", () => {
  it("keeps the app's own grants and the lines that reach its actions, and nothing else", () => {
    expect(ids([
      line("rule:exact"),
      line("rule:versionless", { action: "notes.delete", kind: "delete" }),
      line("rule:whole", { action: "notes.*" }),
      line("rule:every", { action: "*", kind: "other" }),
      line("grant:own", { ref: { store: "grant", id: "own" }, source: "app", who: { kind: "app", name: "Notes", id: "dev.mini.notes" }, action: "cap:net.fetch", kind: "site" }),
      line("grant:other", { ref: { store: "grant", id: "other" }, source: "app", who: { kind: "app", name: "Mail", id: "dev.mini.mail" }, action: "cap:net.fetch", kind: "site" }),
      line("rule:mail", { action: "mail.send.v1", kind: "send" }),
      line("rule:vault", { action: "cap:vault.fill", kind: "credential" }),
      line("harness:a:1", { ref: { store: "harness", id: "a:1" }, source: "harness", who: { kind: "harness", name: "Claude Code", harness: "claude" }, action: "Bash", kind: "run", expiresAt: null, revocable: "end-session" }),
      line("agent:g", { ref: { store: "agent", id: "g" }, source: "guest", who: { kind: "external", name: "Claude Code", id: "g" }, action: "connect", kind: "connect", expiresAt: null }),
    ])).toEqual(["rule:exact", "rule:versionless", "rule:whole", "rule:every", "grant:own"]);
  });

  it("keeps blocks, a guest's pane scope, and struck or ended lines for the app", () => {
    expect(ids([
      line("rule:deny", { decision: "deny", action: "notes.delete.v1", kind: "delete" }),
      line("rule:pane", { source: "guest", who: { kind: "external", name: "Claude Code", id: "g" }, via: "mcp", kind: "guest", action: "notes.*" }),
      line("rule:struck", { status: "revoked", revokedAt: NOW - DAY }),
      line("rule:ended", { status: "ended", expiresAt: NOW - DAY, endedAt: NOW - DAY }),
    ])).toEqual(["rule:deny", "rule:pane", "rule:struck", "rule:ended"]);
  });

  it("reads an app with no actions by its id's last part", () => {
    const bare: LedgerApp = { id: "dev.mini.notes", name: "Notes", actions: [] };
    expect(reachesApp({ who: { kind: "agent", name: "the agent" }, action: "notes.*" }, bare)).toBe(true);
    expect(reachesApp({ who: { kind: "agent", name: "the agent" }, action: "notes.create.v1" }, bare)).toBe(false);
  });

  it("says what the sheet shows in plain words", () => {
    expect(paneTrustTitle("Notes")).toBe("What you've allowed in Notes");
    expect(paneTrustSub("Notes")).toBe("What you said may happen in Notes without asking. Remove one and Mini asks again next time.");
    expect(appEmptyTitle("Notes")).toBe("Nothing yet for Notes");
    expect(APP_EMPTY_SUB).toBe("When you allow something here for longer than once, it shows in this list.");
    expect(PANE_TRUST_BUTTON).toBe("See what you've allowed");
    expect(WHOLE_LEDGER_BUTTON).toBe("See everything you've allowed");
    expect(WHOLE_LEDGER_PARAMS).toEqual({ section: "agent", row: "trust" });
  });
});
