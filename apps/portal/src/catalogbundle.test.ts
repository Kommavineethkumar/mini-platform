import { describe, expect, it } from "vitest";
import { importSummary, originLine, type BundleStatus } from "./catalogbundle";

describe("catalog bundle wording", () => {
  it("says nothing when no bundle was ever imported", () => {
    expect(importSummary(null)).toBeNull();
  });
  it("shows an accepted import as ok with the portal's own sentence", () => {
    expect(importSummary({ outcome: "valid", reason: "imported 2 package(s) from acme export", checkedAt: 1, packages: [] })).toEqual({ ok: true, text: "imported 2 package(s) from acme export" });
  });
  it("explains every refusal and never calls one ok", () => {
    for (const o of ["broken_signature", "unsupported_host", "missing_package", "package_digest_mismatch", "malformed", "expired", "superseded", "version_conflict", "something_new"]) {
      const r = importSummary({ outcome: o, reason: "", checkedAt: 1, packages: [] })!;
      expect(r.ok).toBe(false);
      expect(r.text.length).toBeGreaterThan(10);
    }
  });
  it("names the origin only for imported versions", () => {
    const st: BundleStatus = { origins: { "com.acme.notes@1.0.0": { source: "acme export", signer: "abcdef0123456789", bundleVersion: 5, bundleSha256: "x" } }, lastImport: null, highestBundleVersion: 5 };
    expect(originLine(st, "com.acme.notes", "1.0.0")).toBe("Imported from acme export · signed by abcdef012345…");
    expect(originLine(st, "com.acme.notes", "1.1.0")).toBeNull();
    expect(originLine(undefined, "com.acme.notes", "1.0.0")).toBeNull();
  });
});
