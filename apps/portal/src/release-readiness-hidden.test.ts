import { describe, expect, it } from "vitest";
import { ORG_ROLES, RELEASE_READINESS_ENABLED, canOpenSection, isSectionId, sectionsFor } from "./perms";

// Release readiness (P60, docs/release/EVIDENCE.md AH-54) is hidden for the beta: its UI has not been driven.
// Nothing a user can reach may lead to it: not the nav for any role, not a deep link (`openView` params),
// not the `portal.open.v1` intent. All three resolve a section through `isSectionId` and `canOpenSection`;
// an unknown section is refused (`portal.open.v1` replies `{ ok: false }`) and the shell falls back to Home.

const ROLES = [...ORG_ROLES, undefined, ""] as const;
const OPERATOR = [false, true] as const;

describe("Release readiness is hidden", () => {
  it("is switched off by one named constant", () => {
    expect(RELEASE_READINESS_ENABLED).toBe(false);
  });

  it("is not in the nav for any role, operator or not", () => {
    for (const role of ROLES) for (const op of OPERATOR) {
      const nav = sectionsFor(role, op);
      expect(nav.map((s) => s.id), `role ${String(role)} operator ${op}`).not.toContain("releases");
      expect(nav.filter((s) => /release readiness/i.test(s.label)), `role ${String(role)} operator ${op}`).toEqual([]);
    }
  });

  it("cannot be opened by its route: the id is not a known section, so a deep link or portal.open.v1 is refused", () => {
    expect(isSectionId("releases")).toBe(false);
    for (const role of ROLES) for (const op of OPERATOR) expect(canOpenSection("releases", role, op), `role ${String(role)} operator ${op}`).toBe(false);
  });
});
