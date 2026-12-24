import { describe, expect, it } from "vitest";
import { checkApp } from "../src/core/app/check";
import { readTables, tableProblems } from "../src/core/app/records";
import { draftOf } from "../src/core/blueprints";
import { WORK_STARTERS } from "../src/core/examples";
import { installPackage } from "../src/core/package";
import { READY_MADE, readyMadeDraft, readyMadeHeader, readyMadeHtml } from "../src/core/readyMade";
import { validateDraft } from "../src/core/validate";

describe("ready-made apps", () => {
  it("there is one for every picture on Start, under the same name", () => {
    expect(WORK_STARTERS.map((s) => READY_MADE[s.picture].name)).toEqual(WORK_STARTERS.map((s) => s.label));
  });

  for (const s of WORK_STARTERS) {
    it(`${s.label} passes the checks an app made with a model passes, and can be added to Mini`, async () => {
      const r = READY_MADE[s.picture];
      const html = readyMadeHtml(r);
      expect(html).not.toMatch(/__[A-Z]+__/);
      expect(checkApp(html, readyMadeHeader(r)).filter((p) => p.severity === "error")).toEqual([]);
      const script = html.slice(html.lastIndexOf("<script>") + 8, html.lastIndexOf("</script>"));
      expect(tableProblems(html, script)).toEqual([]);
      expect(readTables(html).tables.map((t) => t.name)).toEqual([r.table]);
      // Every field named in the description of the app exists.
      const keys = r.fields.map((f) => f.key);
      for (const k of [r.status, ...(r.due ? [r.due] : []), ...r.show, ...r.examples.flatMap((x) => Object.keys(x.values))]) expect(keys).toContain(k);
      const draft = await readyMadeDraft(s.picture, { ...draftOf("focus"), projectId: "p1", id: "com.acme.projectp1" });
      expect([draft.name, draft.app?.turns.length, draft.app?.head]).toEqual([s.label, 1, 0]);
      expect(validateDraft(draft).filter((p) => p.severity === "error")).toEqual([]);
      expect(installPackage(draft).length).toBeGreaterThan(1000);
    });
  }
});
