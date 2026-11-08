// Presentation levels of widgets (AK9): the TypeScript side of crates/mini-contract/src/redaction.rs.
// The cases are shared: crates/mini-contract runs the same sdk/js/contract/widget-redaction.cases.json.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { audiencePolicyFromOrg, audiencePolicyOf, glanceOf, redactWidgetOutput, widgetLevel, type AudienceContext } from "@mini/types/redaction";

type Case = { name: string; privacy?: string; ctx: AudienceContext; data: unknown; expect: unknown };
const doc = JSON.parse(readFileSync(new URL("../contract/widget-redaction.cases.json", import.meta.url), "utf8")) as { cases: Case[] };

describe("widget redaction: the cases the Rust side is checked against too", () => {
  it("has the whole table", () => expect(doc.cases.length).toBeGreaterThanOrEqual(60));
  for (const c of doc.cases) {
    it(c.name, () => {
      expect(redactWidgetOutput(c.data, c.privacy, c.ctx)).toEqual(c.expect);
    });
  }
});

describe("widget redaction: properties", () => {
  const list = { kind: "list", items: [{ title: "Pay rent", private: true }, { title: "Lunch", private: false }] };

  it("never lets the input through when it is below full, and never mutates it", () => {
    const before = JSON.stringify(list);
    const out = redactWidgetOutput(list, "private", { presenting: true });
    expect(JSON.stringify(out)).not.toContain("Pay rent");
    expect(JSON.stringify(list)).toBe(before);
  });

  it("only goes down: no policy raises a level, whatever it says", () => {
    for (const p of ["public", "private", "secret"] as const) {
      for (const level of ["hidden", "glance", "redacted", "full"] as const) {
        const without = widgetLevel(p, { locked: true });
        const withPolicy = widgetLevel(p, { locked: true, policy: { locked: level } });
        const rank = { hidden: 0, glance: 1, redacted: 2, full: 3 };
        expect(rank[withPolicy.level]).toBeLessThanOrEqual(rank[without.level]);
      }
    }
  });

  it("is never interactive while locked, even at full", () => {
    expect(widgetLevel("public", { locked: true }).interactive).toBe(false);
    expect(widgetLevel("private", { locked: true, widgetsWhenLocked: "show" }).interactive).toBe(false);
    expect(widgetLevel("private", {}).interactive).toBe(true);
  });

  it("reads the org's audience object defensively", () => {
    expect(audiencePolicyOf({ locked: "glance", team: "bogus", person: 3, presenting: "hidden" })).toEqual({ locked: "glance", presenting: "hidden" });
    expect(audiencePolicyOf(null)).toEqual({});
  });

  it("reads the org's dashboard area, flat or nested, like the host", () => {
    expect(audiencePolicyFromOrg({ startPage: "dashboard", "audience.locked": "glance", "audience.team": "hidden" })).toEqual({ locked: "glance", team: "hidden" });
    expect(audiencePolicyFromOrg({ audience: { presenting: "redacted", locked: "sometimes" } })).toEqual({ presenting: "redacted" });
    expect(audiencePolicyFromOrg(undefined)).toEqual({});
  });

  it("does not guess a glance", () => {
    expect(glanceOf({ kind: "metric", value: 1 })).toEqual({});
  });
});

// ---- the view's side: `mini.audience` and `mini.redactWidget` (bridge message `audience`)
import { readyMini, tick } from "./harness";

describe("mini.audience", () => {
  it("starts as the person at an unlocked Mini and follows the shell's message", async () => {
    const { mini, shell } = await readyMini();
    const seen: unknown[] = [];
    mini.on("audience", (a) => seen.push(a));
    expect(mini.audience).toEqual({});
    const w = { kind: "list", items: [{ title: "Pay rent", private: true }, { title: "Lunch", private: false }] };
    expect(mini.redactWidget(w, "private").level).toBe("full");
    shell.send({ type: "audience", audience: { locked: false, presenting: true, widgetsWhenLocked: "bogus", policy: { team: "hidden", locked: "nonsense" } } });
    shell.send({ type: "audience", audience: "nope" }); // not an object: ignored
    await tick();
    expect(mini.audience).toEqual({ locked: false, presenting: true, widgetsWhenLocked: "redact", policy: { team: "hidden" } });
    expect(seen).toHaveLength(1);
    const out = mini.redactWidget(w, "private");
    expect(out).toMatchObject({ level: "redacted", interactive: false, limitedBy: "presenting" });
    expect(JSON.stringify(out)).not.toContain("Pay rent");
    expect(mini.redactWidget(w, "private", "topbar").level).toBe("glance");
  });
});
