// What an app has in it while it is tested (core/testData.ts), and how what shows only then is said (core/testRun.ts).
import { describe, expect, it } from "vitest";
import { RECORD_LIMITS, recordTools, tablesOf } from "../src/core/app/records";
import { fillKv, madeRecords } from "../src/core/testData";
import { askFor } from "../src/core/testFix";
import { findingsOf, type PassSeen, type Seen } from "../src/core/testRun";

const page = (tables: unknown) => `<script type="application/json" data-mini-tables>${JSON.stringify(tables)}</script>`;
const APP = page({
  jobs: { one: "job", title: "what", fields: { what: "text!", code: "text! unique", client: "link!: clients", helper: "link: clients", stage: "choice: New | Booked | Done", price: "number", nr: "number! unique", due: "date", at: "datetime! unique", mail: "email! unique", site: "url", tags: "list", notes: "long", done: "yesno" } },
  clients: { one: "client", title: "name", fields: { name: "text! unique", city: "text" } },
});

describe("made-up records", () => {
  const tables = tablesOf(APP), tools = recordTools(RECORD_LIMITS);
  it.each([["lot", 300], ["awkward", 16]] as const)("fills every table by the app's own rules: %s", (how, n) => {
    expect(tables).toHaveLength(2);
    const made = madeRecords(tables, how, Date.UTC(2026, 11, 26));
    for (const t of tables) {
      const rows = made.get(t.name) ?? [];
      expect(rows).toHaveLength(n);
      const at = new Map([...made].map(([name, all]) => [name, new Map(all.map((r) => [r.id, r]))]));
      const kept = new Map<string, (typeof rows)[number]>(), held = tools.holder(t, () => kept);
      for (const r of rows) {
        const given = Object.fromEntries(t.fields.map((f) => [f.name, f.type === "link" && String(r[f.name]).startsWith("gone") ? undefined : r[f.name]]));
        expect(() => tools.make(tables, t, given, null, (name) => tools.over(at.get(name) ?? new Map()), true, held.find)).not.toThrow();
        kept.set(r.id, r);
        held.note(r);
      }
    }
  });

  it("has the hard ones: every choice, zero and below, far dates, gaps, and broken links only where one may be missing", () => {
    const jobs = madeRecords(tables, "awkward").get("jobs") ?? [];
    expect(new Set(jobs.map((j) => j.stage))).toEqual(new Set(["New", "Booked", "Done"]));
    const prices = jobs.map((j) => j.price);
    for (const p of [0, null, 9_876_543_210]) expect(prices).toContain(p);
    expect(prices.some((p) => typeof p === "number" && p < 0)).toBe(true);
    expect(jobs.some((j) => String(j.due) > "2090")).toBe(true);
    expect(jobs.some((j) => String(j.what).split(" ").some((w) => w.length > 60))).toBe(true);
    expect(jobs.some((j) => String(j.helper).startsWith("gone"))).toBe(true);
    expect(jobs.some((j) => String(j.client).startsWith("gone"))).toBe(false);
  });

  it("puts them in place of the records there were, keeps the rest, and makes none for an app with no tables", () => {
    const kv = fillKv(APP, "awkward", { "tb:jobs:old": "{}", "ls:mode": "week" }) ?? {};
    expect(kv["tb:jobs:old"]).toBeUndefined();
    expect(kv["ls:mode"]).toBe("week");
    expect(Object.keys(kv).filter((k) => k.startsWith("tb:clients:"))).toHaveLength(16);
    expect(fillKv("<p>Hi</p>", "lot")).toBeNull();
  });
});

describe("what shows only with them", () => {
  const seen: Seen = { kind: "side", screen: "", theme: "light", what: "part", words: "", sel: ".client", reach: 1, path: "a", tag: "<div>", px: 90 };
  const pass = (fill?: PassSeen["fill"], errors: PassSeen["errors"] = [], list = [seen]): PassSeen => ({ size: "phone", px: 390, errors, report: { screens: [], seen: list, parts: 1, forms: 0 }, ...(fill ? { fill } : {}) });
  it("says with which records, and asks for that; the same problem seen without them is said once, as it was", () => {
    const [only] = findingsOf([pass(undefined, [], []), pass("awkward")]);
    expect(only).toMatchObject({ fills: ["awkward"], where: "With long names" });
    expect(only && askFor(only)).toContain("very long names");
    expect(findingsOf([pass("awkward", [], [{ ...seen, words: "$29,631,616,877.70" }])])[0]?.where).toContain("ith very large numbers");
    const both = findingsOf([pass(), pass("awkward")]);
    expect(both).toHaveLength(1);
    expect(both[0]).toMatchObject({ where: "" });
    expect(both[0]?.fills).toBeUndefined();
  });
  it("says it of an error too", () => {
    const e = { message: "TypeError: x", line: 3 };
    expect(findingsOf([pass(undefined, [], []), pass("lot", [e], [])])[0]).toMatchObject({ kind: "error", where: "With a lot in it" });
    expect(findingsOf([pass(undefined, [e], []), pass("lot", [e], [])])[0]?.where).toBe("");
  });
});
