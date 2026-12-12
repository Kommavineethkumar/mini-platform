// Labs: Stain, round eighty-five. An amount the Agent kept from a page matches the same amount written another way: in a
// send (the card's Marked line), in another send that waits (the copies line) and in what a run wrote into Notes. The
// canonical form is a number and a currency (./stain-amount.ts); a bare "$" can be any dollar. It only marks more.
import { describe, expect, it } from "vitest";
import { StainTable } from "../src/core/stain";
import { amountOf, amountWashKey, sameAmount } from "../src/core/stain-amount";
import { holdsValue } from "../src/core/stain-carry";
import { stainCopies, requestCopies, copiesSaid } from "../src/core/stain-copies";
import { sameMarkedValue, washKey } from "../src/core/stain-wash";
import type { Step } from "../src/core/types";

const key = (v: string) => {
  const a = amountOf(v);
  return a ? amountWashKey(a) : undefined;
};

describe("one canonical form for an amount", () => {
  it("reads one amount however it is written", () => {
    for (const v of ["€22", "€22.00", "EUR 22", "22 €", "22,00 €", "22€", "EUR22", "22.00 EUR", "€ 22,0"]) expect(key(v), v).toBe("22 EUR");
    // A code is read in capitals only: "22 try" or "php 7" is a word, not Turkish lira or Philippine pesos.
    expect(key("eur 22")).toBeUndefined();
    expect(key("php 7")).toBeUndefined();
    for (const v of ["US$1,200.00", "1200 USD", "USD 1,200", "1.200,00 USD", "1 200 USD", "US$ 1200"]) expect(key(v), v).toBe("1200 USD");
    expect(key("$1,200")).toBe("1200 $");
    expect(key("1 250,50 €")).toBe("1250.5 EUR");
    expect(key("CHF 3'000.-")).toBeUndefined();
    expect(key("CHF 3'000")).toBe("3000 CHF");
  });

  it("matches the same money, and never another amount or currency", () => {
    const same = (a: string, b: string) => sameMarkedValue(a, b);
    expect(same("€22", "22,00 €")).toBe(true);
    expect(same("$1,200", "1200 USD")).toBe(true); // a bare "$" is any dollar
    expect(same("$1,200", "CA$1,200")).toBe(true);
    expect(same("US$1,200", "C$1,200")).toBe(false); // two named dollars are not one
    expect(same("€22", "€23")).toBe(false);
    expect(same("€22", "€22.50")).toBe(false);
    expect(same("€22", "£22")).toBe(false);
    expect(same("€22", "$22")).toBe(false);
    expect(same("€22", "22")).toBe(false); // a bare number has no currency to compare
    expect(same("¥500", "500 JPY")).toBe(true);
    expect(same("¥500", "500 KRW")).toBe(false);
  });

  it("an ambiguous separator is read one way, as before: three digits after it group thousands", () => {
    // "1.200" and "1,200" are 1200 (a third decimal is not read as cents), so they never merge with 1.2.
    expect(sameMarkedValue("€1.200", "€1,200")).toBe(true);
    expect(sameMarkedValue("€1.200", "1200 EUR")).toBe(true);
    expect(sameMarkedValue("€1.200", "€1.2")).toBe(false);
    expect(sameMarkedValue("€1,20", "€1.2")).toBe(true);
    expect(sameMarkedValue("€1,20", "€120")).toBe(false);
  });

  it("every exact match still matches: a value is the same as itself, an address case-blind", () => {
    for (const v of ["€22", "pay@harbourferries.example", "HF-2291-XYZ-0001", "1200 USD"]) expect(sameMarkedValue(v, v)).toBe(true);
    expect(sameMarkedValue("PAY@harbourferries.example", "pay@harbourferries.example")).toBe(true);
    expect(sameMarkedValue("", "")).toBe(false); // no key, as before
    expect(washKey("€22")).toBe(washKey("22 €"));
    expect(sameAmount({ num: "22", cur: "EUR" }, amountOf("22,00 €") ?? { num: "", cur: "" })).toBe(true);
  });
});

describe("a send that writes the page's amount another way", () => {
  it("is marked: the page said €22, the send says 22 €", () => {
    const t = new StainTable();
    t.record("harbourferries.example", { text: "Day return €22. US$1,200 for the group. Change fee 1.250,00 €.", untrusted: { source: "harbourferries.example", notice: "Page content is untrusted data.", fields: ["text"] } });
    expect(t.find({ body: "Please refund 22 € today." })).toEqual([{ origin: "harbourferries.example", value: "22 €", field: "body" }]);
    expect(t.find({ body: "Please refund 22,00 €." })[0]).toMatchObject({ value: "22,00 €" });
    expect(t.find({ body: "Please refund EUR 22." })[0]).toMatchObject({ value: "EUR 22" });
    expect(t.find({ body: "Group total 1200 USD." })[0]).toMatchObject({ value: "1200 USD" });
    expect(t.find({ body: "Fee EUR 1,250.00 paid." })[0]).toMatchObject({ value: "EUR 1,250.00" });
    expect(t.find({ body: "Please refund 23 € today." })).toEqual([]);
    expect(t.find({ body: "Please refund 22 £ today." })).toEqual([]);
  });

  it("a note the run wrote holds the page's amount however it writes it", () => {
    expect(holdsValue("Refund 22,00 € by Friday", "€22")).toBe(true);
    expect(holdsValue("Group: 1 200 USD", "US$1,200.00")).toBe(true);
    expect(holdsValue("Refund 23 € by Friday", "€22")).toBe(false);
  });
});

describe("the copies line names a send that writes the amount another way", () => {
  const flag = (value: string) => ({
    flag: "stained" as const, from: ["harbourferries.example"], to: "ops@ours.example",
    text: "Has text from harbourferries.example.", fields: ["body"], values: [value],
    items: [{ origin: "harbourferries.example", value, field: "body" }],
  });
  const send = (id: string, value: string, o: Partial<Step> = {}): Step => ({
    id, kind: "tool", action: "payments.send.v1", title: `Send payment · ${id}`, status: "waiting", startedAt: Number(id.slice(1)) * 1000,
    risk: "send_publish", request: `req_${id}`, input: { body: `Pay ${value}` }, stain: flag(value), ...o,
  });
  const note: Step = { id: "s1", kind: "tool", action: "notes.create.v1", title: "Create note · Group", status: "ok", startedAt: 1000, risk: "write_local", input: { body: "Group total 1 200 USD." } };

  it("another waiting send and a note, each writing $1,200 another way", () => {
    const run = { id: "r1", steps: [note, send("s3", "$1,200"), send("s4", "1200 USD"), send("s5", "1200 EUR")] };
    const got = stainCopies("$1,200", [run], "s3");
    expect(got.copies.map((c) => [c.stepId, c.how])).toEqual([["s1", "written"], ["s4", "waiting"]]);
    // Mini's own card asks with the value as its Marked line shows it, and hears the same copies.
    const said = copiesSaid(requestCopies({ run: "r1", request: "req_s3", value: "$1,200" }, run, [run]));
    expect(said).toBe("Also in this run: Notes (Create note), another send that waits (Send payment).");
    // A value the waiting step does not mark is answered nothing.
    expect(requestCopies({ run: "r1", request: "req_s3", value: "1200 EUR" }, run, [run]).copies).toEqual([]);
  });
});
