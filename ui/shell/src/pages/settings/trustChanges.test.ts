// Round two hundred and forty-one: what changed in the Trust ledger between two reads of its lines, made elsewhere while it was
// open (a yes on a card in another pane, a revoke on the Library's map, a task that ended, a strike in another window), and the
// status line's words for it. The person's own presses are left out (`ownChange`).
import { describe, expect, it } from "vitest";
import type { TrustLine as HostTrustLine } from "@mini/types";
import { CHANGES_NAMED_MAX, OWN_CHANGE_MS, changedElsewhereText, hostLedgerLines, ledgerChanges, ownChange } from "./trustLogic";

const DAY = 86_400_000;
const NOW = 100 * DAY;
const host = (id: string, o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id, ref: { store: "rule", id }, source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "edit",
  action: "notes.*", where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" },
  risk: "medium", givenAt: NOW - 2 * DAY, expiresAt: NOW + 20 * DAY, endsWith: "time", revocable: "now", status: "active", ...o,
});
const read = (...ls: HostTrustLine[]) => hostLedgerLines(ls, NOW);

describe("ledgerChanges", () => {
  it("finds a new yes, a strike, an end, a restore, a renew and a line that left", () => {
    const before = read(
      host("rule:a"), host("rule:b", { action: "mail.*" }), host("rule:c", { action: "files.*" }),
      host("rule:d", { action: "editor.*", status: "revoked", revokedAt: NOW - DAY }),
      host("rule:e", { action: "sheets.*", expiresAt: NOW - DAY, status: "ended" }),
      host("req:t", { action: "canvas.*", source: "task" }),
    );
    const after = read(
      host("rule:a"), host("rule:b", { action: "mail.*", status: "revoked", revokedAt: NOW }),
      host("rule:c", { action: "files.*", expiresAt: NOW - 1000, status: "ended" }),
      host("rule:d", { action: "editor.*" }), host("rule:e", { action: "sheets.*", expiresAt: NOW + 30 * DAY }),
      host("rule:n", { action: "photos.*" }),
    );
    expect(ledgerChanges(before, after).map((c) => [c.kind, c.line.id])).toEqual([
      ["struck", "rule:b"], ["ended", "rule:c"], ["restored", "rule:d"], ["renewed", "rule:e"], ["added", "rule:n"], ["removed", "req:t"],
    ]);
  });

  it("finds nothing when only the order, an end, the uses or the leash changed", () => {
    const before = read(host("rule:a", { uses: 1 }), host("rule:b", { action: "mail.*" }));
    const after = read(host("rule:b", { action: "mail.*", expiresAt: NOW + 2 * DAY }), host("rule:a", { uses: 4, lastUsedAt: NOW }));
    expect(ledgerChanges(before, after)).toEqual([]);
  });

  it("says nothing of a struck line that ages out, or of a new line that has already ended", () => {
    const before = read(host("rule:s", { status: "revoked", revokedAt: NOW - 29 * DAY }));
    const after = read(host("rule:x", { expiresAt: NOW - DAY, status: "ended" }));
    expect(ledgerChanges(before, after)).toEqual([]);
  });

  it("leaves out the lines the person's own presses changed", () => {
    const before = read(host("rule:a"), host("rule:b", { action: "mail.*" }));
    const after = read(host("rule:a", { status: "revoked", revokedAt: NOW }), host("rule:b", { action: "mail.*", status: "revoked", revokedAt: NOW }));
    expect(ledgerChanges(before, after, (l) => l.id === "rule:a").map((c) => c.line.id)).toEqual(["rule:b"]);
  });
});

describe("changedElsewhereText", () => {
  const before = read(host("rule:a"), host("rule:b", { action: "mail.*" }), host("rule:c", { action: "files.*" }));
  it("names one or two changes by their sentence", () => {
    const after = read(host("rule:a", { status: "revoked", revokedAt: NOW }), host("rule:b", { action: "mail.*" }), host("rule:c", { action: "files.*" }));
    expect(changedElsewhereText(ledgerChanges(before, after))).toBe("Removed elsewhere: Let the agent do anything in Notes.");
    const two = read(host("rule:a"), host("rule:b", { action: "mail.*", expiresAt: NOW - 1, status: "ended" }), host("rule:c", { action: "files.*" }), host("req:t", { action: "canvas.*", source: "task" }));
    expect(changedElsewhereText(ledgerChanges(before, two)))
      .toBe("Ended: Let the agent do anything in Mail. It asks again. Added elsewhere: Let the agent do anything in Canvas.");
    expect(changedElsewhereText(ledgerChanges(before, read(host("rule:a"), host("rule:b", { action: "mail.*" })))))
      .toBe("No longer in the list: Let the agent do anything in Files.");
  });

  it(`counts them by kind past ${CHANGES_NAMED_MAX}`, () => {
    const after = read(
      host("rule:a", { status: "revoked", revokedAt: NOW }), host("rule:c", { action: "files.*" }),
      host("rule:n", { action: "photos.*" }), host("rule:m", { action: "music.*" }),
    );
    expect(changedElsewhereText(ledgerChanges(before, after))).toBe("4 permissions changed while this list was open: 2 added, 1 removed, 1 gone from the list.");
  });

  it("says nothing for no change", () => {
    expect(changedElsewhereText([])).toBe("");
  });
});

describe("ownChange", () => {
  const [a] = read(host("rule:a", { who: { kind: "external", name: "Claude Code", id: "ag_1" } }));
  it("counts a line pressed on by its id, its sentence or its agent, for a while", () => {
    expect(ownChange(a, new Map([["id:rule:a", NOW]]), NOW + 1000)).toBe(true);
    expect(ownChange(a, new Map([[`s:${a.sentence}`, NOW]]), NOW + 1000)).toBe(true);
    expect(ownChange(a, new Map([["who:ag_1", NOW]]), NOW + 1000)).toBe(true);
    expect(ownChange(a, new Map([["id:rule:a", NOW]]), NOW + OWN_CHANGE_MS)).toBe(false);
    expect(ownChange(a, new Map([["id:rule:b", NOW], ["who:ag_2", NOW]]), NOW)).toBe(false);
  });
});
