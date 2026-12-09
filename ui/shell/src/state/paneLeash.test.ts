// The leash glyph in a pane header (TRUST-SPEC.md 6.12, row 9c): only a line the earned leash touched shows, and it is read
// off the `/trust` line's `leash` meta, never worked out by the shell.
import { describe, expect, it } from "vitest";
import type { LeashMeta, TrustLine } from "@mini/types";
import { lineNamesApp, paneLeashFor, paneLeashParams, touchedLevel } from "./paneLeash";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 9, 12);
const meta = (o: Partial<LeashMeta> = {}): LeashMeta => ({ level: 1, since: NOW - 20 * DAY, endsAt: null, uses: 0, rewinds: 0, forgiven: 0, cleanStreak: 0, max: 3, ...o });
const line = (o: Partial<TrustLine> = {}): TrustLine => ({
  id: "rule:r1", ref: { store: "rule", id: "r1" }, source: "you", decision: "ask", who: { kind: "agent", name: "the agent" }, kind: "edit",
  action: "notes.create.v1", where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" },
  risk: "low", givenAt: NOW - 20 * DAY, expiresAt: null, revocable: "now", status: "active", leash: meta(), ...o,
});
const NOTES = ["notes.create.v1", "notes.delete.v1"];
const fmt = (ms: number) => new Date(ms).toISOString().slice(0, 10);

describe("lines an app owns", () => {
  it("matches an exact action id or a pattern over the app's actions, never a capability", () => {
    expect(lineNamesApp("notes.create.v1", NOTES)).toBe(true);
    expect(lineNamesApp("notes.*", NOTES)).toBe(true);
    expect(lineNamesApp("notes.cre?te.v1", NOTES)).toBe(true);
    expect(lineNamesApp("mail.send.v1", NOTES)).toBe(false);
    expect(lineNamesApp("notesx.*", NOTES)).toBe(false);
    expect(lineNamesApp("cap:vault.fill", ["cap:vault.fill"])).toBe(false);
    expect(lineNamesApp("*", [])).toBe(false);
  });
});

describe("a line the leash touched", () => {
  it("is a level 2 ask line inside its end", () => {
    const l = line({ expiresAt: NOW + 10 * DAY, leash: meta({ level: 2, since: NOW - DAY, endsAt: NOW + 10 * DAY }) });
    expect(touchedLevel(l, NOW)).toEqual({ level: 2, endsAt: NOW + 10 * DAY });
  });
  it("is a level 3 allow line the leash widened (its level holds since after it was given)", () => {
    const widened = line({ decision: "allow", expiresAt: NOW + 5 * DAY, leash: meta({ level: 3, since: NOW - DAY, endsAt: NOW + 5 * DAY }) });
    expect(touchedLevel(widened, NOW)).toEqual({ level: 3, endsAt: NOW + 5 * DAY });
    const plain = line({ decision: "allow", expiresAt: NOW + 60 * DAY, leash: meta({ level: 3, since: NOW - 20 * DAY, endsAt: NOW + 60 * DAY }) });
    expect(touchedLevel(plain, NOW)).toBeUndefined();
  });
  it("is not a line that asks every time, has ended, or is struck, locked or without a leash", () => {
    expect(touchedLevel(line(), NOW)).toBeUndefined();
    const w = { expiresAt: NOW + 5 * DAY, leash: meta({ level: 2 as const, since: NOW - DAY, endsAt: NOW + 5 * DAY }) };
    expect(touchedLevel(line({ ...w, leash: meta({ level: 2, since: NOW - DAY, endsAt: NOW - 1 }) }), NOW)).toBeUndefined();
    expect(touchedLevel(line({ ...w, status: "revoked" }), NOW)).toBeUndefined();
    expect(touchedLevel(line({ ...w, status: "ended" }), NOW)).toBeUndefined();
    expect(touchedLevel(line({ ...w, locked: { orgId: "o1" } }), NOW)).toBeUndefined();
    expect(touchedLevel(line({ ...w, leash: undefined }), NOW)).toBeUndefined();
    expect(touchedLevel(line({ ...w, decision: "allow" }), NOW)).toBeUndefined();
  });
});

describe("the pane's glyph", () => {
  const two = line({ id: "rule:two", expiresAt: NOW + 20 * DAY, leash: meta({ level: 2, since: NOW - DAY, endsAt: NOW + 20 * DAY }) });
  const twoSooner = line({ id: "rule:soon", action: "notes.*", expiresAt: NOW + 3 * DAY, leash: meta({ level: 2, since: NOW - DAY, endsAt: NOW + 3 * DAY }) });
  const three = line({ id: "rule:three", decision: "allow", action: "notes.delete.v1", expiresAt: NOW + 25 * DAY, leash: meta({ level: 3, since: NOW - DAY, endsAt: NOW + 25 * DAY }) });
  const other = line({ id: "rule:mail", action: "mail.send.v1", decision: "allow", expiresAt: NOW + 2 * DAY, leash: meta({ level: 3, since: NOW - DAY, endsAt: NOW + 2 * DAY }) });

  it("shows nothing when no line of the app was touched", () => {
    expect(paneLeashFor([line(), other], NOTES, NOW)).toBeUndefined();
    expect(paneLeashFor([two], [], NOW)).toBeUndefined();
  });
  it("shows the widest level, and of those the soonest end, with its words", () => {
    expect(paneLeashFor([two, twoSooner], NOTES, NOW, fmt)).toEqual({ line: "rule:soon", level: 2, endsAt: NOW + 3 * DAY, label: "Asks once per task", ends: `Ends ${fmt(NOW + 3 * DAY)}` });
    expect(paneLeashFor([two, three, other], NOTES, NOW, fmt)).toMatchObject({ line: "rule:three", level: 3, label: "Runs without asking" });
  });
  it("opens the line in the ledger the way the Agent's mark does", () => {
    expect(paneLeashParams({ line: "rule:two" })).toEqual({ section: "agent", row: "trust", line: "rule:two" });
  });
});
