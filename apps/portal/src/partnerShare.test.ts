import { describe, expect, it } from "vitest";
import { deliveryLabel, findReference, normList, normOpened, normPreview, normRecord, openErrorText } from "./partnerShare";

describe("findReference", () => {
  it("finds the reference inside the message the origin sends", () => {
    const body = "Alice shared “Launch plan” with you for review (read-only).\n\nOpen it from Partner reviews on your portal: mini-share:a.test/psh_abc-1\n";
    expect(findReference(body)).toBe("mini-share:a.test/psh_abc-1");
    expect(findReference("mini-share:localhost:8443/psh_X_9")).toBe("mini-share:localhost:8443/psh_X_9");
  });
  it("returns null for anything that is not a reference", () => {
    for (const t of ["", "hello", "mini-share:a.test/", "mini-share:a.test/abc", "https://a.test/psh_1", "mini-share:/psh_1"]) expect(findReference(t)).toBeNull();
  });
});

describe("normalisers treat the answer as untrusted", () => {
  it("preview: keeps known fields, drops junk blockers", () => {
    const p = normPreview({
      recipient: { address: "user:u2@b.test", portal: "b.test" }, allowed: true,
      blockers: [{ code: "share_exists", message: "x" }, null, { code: 3 }],
      leavesNow: { to: "user:u2@b.test", body: "ref" },
      leavesOnEachOpen: { title: "T", kind: "report", content: "c", bytes: 1, sharedBy: "Alice", extra: "no" },
      staysHome: ["The project", 5], cannotRecall: "once copied…",
    });
    expect(p.blockers).toEqual([{ code: "share_exists", message: "x" }]);
    expect(p.staysHome).toEqual(["The project"]);
    expect(p.leavesOnEachOpen).toEqual({ title: "T", kind: "report", content: "c", bytes: 1, sharedBy: "Alice" });
    expect(normPreview(null).allowed).toBe(false);
  });
  it("record: unknown states fall back safely", () => {
    const r = normRecord({ id: "psh_1", state: "weird", delivery: { state: "teleported", attempts: "3" }, openCount: 2 });
    expect(r.state).toBe("live");
    expect(r.delivery).toEqual({ state: "unknown" });
    expect(r.openCount).toBe(2);
    expect(normRecord({ state: "revoked", revokedAt: 5, delivery: { state: "retrying", attempts: 2 } })).toMatchObject({ state: "revoked", revokedAt: 5, delivery: { state: "retrying", attempts: 2 } });
  });
  it("list and opened", () => {
    const l = normList({ pilot: { enabled: true, canEdit: "yes" }, shares: [{ id: "a" }] });
    expect(l.pilot.enabled).toBe(true);
    expect(l.pilot.canEdit).toBe(false);
    expect(l.shares.map((s) => s.id)).toEqual(["a"]);
    const o = normOpened({ share: { id: "psh_1", origin: "a.test", title: "T", content: "c", readOnly: false } });
    expect(o.readOnly).toBe(true);
    expect(o.kind).toBe("note");
  });
});

describe("words", () => {
  it("delivery and open errors read plainly", () => {
    expect(deliveryLabel({ state: "retrying", attempts: 3 }).label).toBe("Retrying (3 tries)");
    expect(deliveryLabel({ state: "failed" }).kind).toBe("danger");
    expect(openErrorText("share_revoked", "f")).toMatch(/stopped access/);
    expect(openErrorText("share_unavailable", "f")).toMatch(/not available/);
    expect(openErrorText("other", "fallback")).toBe("fallback");
  });
});
