// What the models are told of the records other apps keep (src/core/app/recordsPrompt.ts).
import { describe, expect, it } from "vitest";
import { readRecordSets, recordsPlanText, recordsText } from "../src/core/app/recordsPrompt";
import { sharedDataPromptText } from "../src/core/app/sharedData";

const set = (app: string, appName: string, kind: string, fields = ["name"]) => ({ app, appName, set: `${kind}s`, title: kind, description: "", fields: fields.map((id) => ({ id, name: id, kind: "text" as const })), record: { kind, one: kind, name: "name" } });
const SETS = [set("local.crm", "Clients", "customer", ["name", "city"]), set("local.shop", "Shop", "customer"), set("local.bills", "Bills", "bill")];

describe("what other apps keep, as the models hear it", () => {
  it("reads only sets with a kind of record, and never the app that is being changed", () => {
    expect(readRecordSets({ sets: [...SETS, { app: "x", set: "y" }, null, { ...SETS[0], record: null }] }, "local.shop").map((s) => s.app)).toEqual(["local.crm", "local.bills"]);
    expect([readRecordSets(null), readRecordSets("no")]).toEqual([[], []]);
  });

  it("tells a new app's planner which kinds are here, the ones it asks about first, and says when not to keep a second list", () => {
    const text = recordsPlanText("Plan visits to a client", SETS);
    const lines = text.split("\n").filter((l) => l.startsWith("- mini.records("));
    expect(lines).toEqual(['- mini.records("customer"): customers, kept by Clients (name, city) and Shop (name)', '- mini.records("bill"): bills, kept by Bills (name)']);
    expect(text).toContain("do not plan a second list");
    expect(text.length).toBeLessThan(1800);
    expect(recordsPlanText("Plan visits", [])).toBe("");
  });

  it("tells a change only of what its words name or the app uses", () => {
    const plain = "<script>mini.table('visits')</script>";
    expect(recordsPlanText("Make it green", SETS, plain)).toBe("");
    expect(recordsPlanText("Pick the bill it belongs to", SETS, plain)).toContain('mini.records("bill")');
    expect(recordsPlanText("Make it green", SETS, '<script>mini.records("customer").watch(f)</script>')).toContain("Clients (name, city)");
  });

  it("tells the writer how the call works only when the plan names it", () => {
    expect(recordsText("APP: Visits\nDATA: visits", SETS)).toBe("");
    const text = recordsText('DATA: customers from mini.records("clients"), kept as customerRef', SETS);
    expect(text).toContain("customers.choose()");
    expect(text).toContain('- mini.records("customer"): customers, kept by Clients');
  });

  it("says how a table is kept from other apps when the person speaks of them", () => {
    expect(sharedDataPromptText("Keep the salaries table away from my other apps")).toContain('"shareData": false');
    expect(sharedDataPromptText("Plan visits", SETS)).toBe("");
  });
});
