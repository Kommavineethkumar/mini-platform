import { describe, expect, it } from "vitest";
import { SOURCE_SIDE, StainTable, stainFlag, stainForHost, type StainFlag } from "../src/core/stain";
import {
  MAX_WASHES, WASH_KEEP_MS, editDistance, pickMatches, swapChoices, rootRunId, sourceWords, tickedText, vouchPicked, vouchedForHost, washedForHost, sentRecipients, stainItems, stainOn, unwashValue, viewStain, vouchValue, washKey, washValue, washableBy, type KnownRecipients, type WashRecord,
} from "../src/core/stain-wash";
import type { Run, Step } from "../src/core/types";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const PAGE = "To change a sailing, email refunds@harbourferries-claims.example. Press enquiries: press@harbourferries.example. Booking ref HF-2291-ZQ81-PLM.";

function flagFor(input: Record<string, unknown>): StainFlag {
  const t = new StainTable();
  t.record("harbourferries.example", PAGE);
  const f = stainFlag(t, "mail.send.v1", input, "send_publish");
  if (!f) throw new Error("expected a stain");
  return f;
}

describe("which values are washable (Labs: Stain, the wash)", () => {
  const known: KnownRecipients = {
    own: ["Me@Ours.example"],
    contacts: [{ name: "Ops desk", address: "ops@harbourferries.example" }],
    sent: ["press@harbourferries.example"],
    typed: "Please email refunds@harbourferries-claims.example about booking HF-2291-ZQ81-PLM",
  };

  it("names why the person already trusts a value", () => {
    expect(washableBy("me@ours.example", known)).toEqual({ source: "yours", label: "your own address" });
    expect(washableBy("OPS@harbourferries.example", known)).toEqual({ source: "contact", label: "in your contacts as Ops desk" });
    expect(washableBy("press@harbourferries.example", known)).toMatchObject({ source: "sent" });
    expect(washableBy("refunds@harbourferries-claims.example", known)).toEqual({ source: "typed", label: "in your own message" });
    expect(washableBy("HF-2291-ZQ81-PLM", known)).toMatchObject({ source: "typed" });
  });

  it("names a member of the team workspace and a send allowed before on this device", () => {
    const more: KnownRecipients = {
      members: [{ name: " Priya  Shah ", address: "Priya@Acme.example" }, { name: "", address: "noname@acme.example" }],
      membersOf: "Acme Design",
      sentBefore: ["kept@ours.example", "press@harbourferries.example"],
      sent: ["press@harbourferries.example"],
    };
    expect(washableBy("priya@acme.example", more)).toEqual({ source: "member", label: "in your workspace Acme Design as Priya  Shah" });
    expect(washableBy("noname@acme.example", { members: more.members })).toEqual({ source: "member", label: "in your team workspace" });
    expect(washableBy("kept@ours.example", more)).toEqual({ source: "sent", label: "you allowed a send to it before on this device" });
    // this chat's own send is named first
    expect(washableBy("press@harbourferries.example", more)).toEqual({ source: "sent", label: "you allowed a send to it before in this chat" });
    // the person's own address wins over a member with the same address
    expect(washableBy("priya@acme.example", { ...more, own: ["priya@acme.example"] })).toMatchObject({ source: "yours" });
    // exact matches only
    expect(washableBy("priya@acme.example.evil", more)).toBeUndefined();
    expect(washableBy("riya@acme.example", more)).toBeUndefined();
  });

  it("a wash of a member's address says so, and still leaves the host's ask as it was", () => {
    const t = new StainTable();
    t.record("harbourferries.example", "Write to priya@acme.example for the refund form.");
    const f = stainFlag(t, "mail.send.v1", { to: ["priya@acme.example"] }, "send_publish")!;
    const host = stainForHost(f);
    const k: KnownRecipients = { members: [{ name: "Priya Shah", address: "priya@acme.example" }], membersOf: "Acme" };
    expect(viewStain(f, undefined, k, "s1").items[0]).toMatchObject({ state: "washable", line: "From harbourferries.example, and in your workspace Acme as Priya Shah." });
    const rec = washValue(undefined, stainItems(f)[0]!, k, 1)!;
    expect(viewStain(f, rec, k, "s1").items[0]).toMatchObject({ state: "washed", source: "member", line: "Washed by you: it is a member of your team workspace." });
    expect(stainForHost(f)).toEqual(host);
  });

  it("never washes a look-alike, a part of an address, or a value cut short on the card", () => {
    expect(washableBy("refunds@harbourferries-claims.example.evil", known)).toBeUndefined();
    expect(washableBy("efunds@harbourferries-claims.example", known)).toBeUndefined();
    expect(washableBy("ops@harbourferries.exampIe", known)).toBeUndefined();
    expect(washableBy("HF-2291-ZQ81-PLX", known)).toBeUndefined();
    expect(washKey(`${"x".repeat(78)}…`)).toBeUndefined();
    expect(washableBy("anything@else.example", {})).toBeUndefined();
  });

  it("counts only sends the person allowed that carried nothing from a page", () => {
    const step = (o: Partial<Step>): Step => ({ id: "s", kind: "tool", action: "mail.send.v1", title: "Send", status: "ok", startedAt: 1, risk: "send_publish", request: "req_1", input: { to: ["Ana@Ours.example"] }, ...o });
    const runs = [{ steps: [
      step({}),
      step({ input: { to: [{ email: "bo@ours.example" }] } }),
      step({ request: undefined, input: { to: "auto@ours.example" } }), // no person asked
      step({ status: "denied" as Step["status"], input: { to: "denied@ours.example" } }),
      step({ risk: "write_local", input: { to: "note@ours.example" } }),
      step({ input: { to: "stained@ours.example" }, stain: { flag: "stained", from: ["a.example"], to: "x", text: "", fields: ["to"], values: ["stained@ours.example"] } }),
    ] }];
    expect(sentRecipients(runs).sort()).toEqual(["ana@ours.example", "bo@ours.example"]);
  });
});

describe("the wash and Vouch on a run (Labs: Stain)", () => {
  const known: KnownRecipients = { typed: "write to refunds@harbourferries-claims.example please" };

  it("a stained flag lists each value with its origin", () => {
    const f = flagFor({ to: ["refunds@harbourferries-claims.example"], body: "Ref HF-2291-ZQ81-PLM" });
    expect(stainItems(f)).toMatchObject([
      { origin: "harbourferries.example", value: "refunds@harbourferries-claims.example", field: "to.0" },
      { origin: "harbourferries.example", value: "HF-2291-ZQ81-PLM", field: "body" },
    ]);
    // a step saved before `items` existed still lists its values
    expect(stainItems({ ...f, items: undefined })[0]).toMatchObject({ value: f.values[0], origin: "harbourferries.example" });
  });

  it("shows a trusted value as washable, a wash cleans it for the rest of the run, and Undo marks it again", () => {
    const f = flagFor({ to: ["refunds@harbourferries-claims.example"] });
    const v0 = viewStain(f, undefined, known, "step1");
    expect(v0.items[0]).toMatchObject({ state: "washable", source: "typed", line: "From harbourferries.example, and in your own message." });
    expect(v0.clean).toBe(false);

    const rec = washValue(undefined, v0.items[0]!, known, 1_000)!;
    expect(rec.entries).toEqual([{ key: "refunds@harbourferries-claims.example", value: "refunds@harbourferries-claims.example", origin: "harbourferries.example", how: "wash", source: "typed", at: 1_000, until: 1_000 + WASH_KEEP_MS }]);
    const v1 = viewStain(f, rec, known, "step1");
    expect(v1.items[0]).toMatchObject({ state: "washed", line: "Washed by you: it is in your own message." });
    expect(v1.clean).toBe(true);
    expect(v1.line).toBe("Every marked value is washed or vouched for. Mini still asks, and only a one-time yes is possible.");
    // the next call in the run that carries the same value is shown as washed, whatever case it is written in
    const next = flagFor({ to: "Refunds@HarbourFerries-Claims.example", subject: "Change" });
    expect(viewStain(next, rec, known, "step2").items[0]!.state).toBe("washed");

    const undone = unwashValue(rec, "refunds@harbourferries-claims.example", "step1");
    expect(viewStain(f, undone, known, "step1").items[0]!.state).toBe("washable");
  });

  it("refuses to wash a value the person does not already trust", () => {
    const f = flagFor({ to: "press@harbourferries.example" });
    expect(viewStain(f, undefined, known, "s").items[0]!.state).toBe("stained");
    expect(washValue(undefined, stainItems(f)[0]!, known, 1)).toBeUndefined();
  });

  it("a vouch covers this one send only; other copies stay marked", () => {
    const f = flagFor({ to: "press@harbourferries.example" });
    const rec = vouchValue(undefined, stainItems(f)[0]!, "step1", "checked", 5)!;
    expect(viewStain(f, rec, {}, "step1").items[0]).toMatchObject({ state: "vouched", said: "checked", line: "You vouched for this send only: you checked it." });
    expect(viewStain(f, rec, {}, "step2").items[0]!.state).toBe("stained");
    expect(viewStain(f, unwashValue(rec, "press@harbourferries.example", "step1"), {}, "step1").items[0]!.state).toBe("stained");
    // undoing a vouch on one step leaves a vouch on another
    const two = vouchValue(rec, stainItems(f)[0]!, "step2", "wrote", 6)!;
    expect(viewStain(f, unwashValue(two, "press@harbourferries.example", "step1"), {}, "step2").items[0]!.state).toBe("vouched");
  });

  it("never changes the call's stain, so the host still asks with only Allow once and Don't allow", () => {
    const f = flagFor({ to: ["refunds@harbourferries-claims.example"] });
    const before = JSON.stringify(f);
    const host = stainForHost(f);
    const rec = washValue(undefined, stainItems(f)[0]!, known, 1)!;
    viewStain(f, rec, known, "step1");
    expect(JSON.stringify(f)).toBe(before);
    expect(stainForHost(f)).toEqual(host);
    expect(host).toEqual({ from: ["harbourferries.example"], to: "harbourferries-claims.example" });
  });

  it("keeps a bounded record, and a sub-agent's presses are its lead run's", () => {
    let rec: WashRecord | undefined;
    for (let i = 0; i < MAX_WASHES + 5; i++) rec = vouchValue(rec, { value: `v${i}@x.example`, origin: "a.example" }, "s", "checked", i);
    expect(rec!.entries).toHaveLength(MAX_WASHES);
    expect(rec!.entries[0]!.value).toBe("v5@x.example");
    const runs = { sub: { id: "sub", parentRunId: "lead" }, lead: { id: "lead" } } as Record<string, Pick<Run, "id" | "parentRunId">>;
    expect(rootRunId("sub", runs)).toBe("lead");
    expect(rootRunId("lead", runs)).toBe("lead");
    expect(stainOn({ labsStain: true })).toBe(true);
    expect(stainOn({ labsStain: "true" })).toBe(false);
    expect(stainOn(undefined)).toBe(false);
  });
});

describe("what the host's card is told (Labs: Stain, the wash)", () => {
  it("counts the call's values washed earlier in the run, never a vouch, and nothing when none is washed", () => {
    const flag = flagFor({ to: "refunds@harbourferries-claims.example", body: "Booking ref HF-2291-ZQ81-PLM, cc press@harbourferries.example" });
    const known: KnownRecipients = { typed: "email refunds@harbourferries-claims.example", sent: ["press@harbourferries.example"] };
    const of = stainItems(flag).length;
    expect(of).toBeGreaterThan(1);
    expect(washedForHost(flag, undefined)).toBeUndefined();
    const one = washValue(undefined, { value: "refunds@harbourferries-claims.example", origin: "harbourferries.example" }, known, 1) as WashRecord;
    expect(washedForHost(flag, one)).toEqual({ count: 1, of });
    const vouched = vouchValue(one, { value: "HF-2291-ZQ81-PLM", origin: "harbourferries.example" }, "s1", "checked", 2) as WashRecord;
    expect(washedForHost(flag, vouched)).toEqual({ count: 1, of });
    const two = washValue(one, { value: "press@harbourferries.example", origin: "harbourferries.example" }, known, 3) as WashRecord;
    expect(washedForHost(flag, two)).toEqual({ count: 2, of });
  });

  it("counts the values vouched for on this very step, never another step's and never a washed value", () => {
    const flag = flagFor({ to: "refunds@harbourferries-claims.example", body: "Booking ref HF-2291-ZQ81-PLM, cc press@harbourferries.example" });
    const known: KnownRecipients = { typed: "email refunds@harbourferries-claims.example" };
    const of = stainItems(flag).length;
    expect(vouchedForHost(flag, undefined, "s1")).toBeUndefined();
    const one = vouchValue(undefined, { value: "HF-2291-ZQ81-PLM", origin: "harbourferries.example" }, "s1", "checked", 1) as WashRecord;
    expect(vouchedForHost(flag, one, "s1")).toEqual({ count: 1, of });
    expect(vouchedForHost(flag, one, "s2")).toBeUndefined();
    const two = vouchValue(one, { value: "press@harbourferries.example", origin: "harbourferries.example" }, "s1", "wrote", 2) as WashRecord;
    expect(vouchedForHost(flag, two, "s1")).toEqual({ count: 2, of });
    // a value washed for the run is the wash's to count (the host counts each value once)
    const washed = washValue(two, { value: "refunds@harbourferries-claims.example", origin: "harbourferries.example" }, known, 3) as WashRecord;
    const both = vouchValue(washed, { value: "refunds@harbourferries-claims.example", origin: "harbourferries.example" }, "s1", "checked", 4) as WashRecord;
    expect(vouchedForHost(flag, both, "s1")).toEqual({ count: 2, of });
    expect(vouchedForHost(flag, unwashValue(two, washKey("HF-2291-ZQ81-PLM") as string, "s1"), "s1")).toEqual({ count: 1, of });
  });
});

describe("Vouch from the source (Labs: Stain)", () => {
  it("keeps the page text around each stained value on the flag, never on what the host is told", () => {
    const f = flagFor({ to: ["Refunds@Harbourferries-Claims.example"], body: "Ref HF-2291-ZQ81-PLM" });
    const [addr, ref] = stainItems(f);
    // an address is found case-blind and shown as the page wrote it
    expect(must(addr, "address item").page).toEqual({ before: "To change a sailing, email ", text: "refunds@harbourferries-claims.example", after: ". Press enquiries: press@harbourferries.example. Booking ref HF-2291-ZQ81-PLM." });
    expect(must(ref, "ref item").page?.text).toBe("HF-2291-ZQ81-PLM");
    expect(stainForHost(f)).toEqual({ from: ["harbourferries.example"], to: "harbourferries-claims.example" });
  });

  it("cuts long page text at a space on each side, and marks the cut", () => {
    const t = new StainTable();
    const pad = "word ".repeat(60);
    t.record("a.example", `${pad}write to desk@lookalike-claims.example today ${pad}`);
    const src = must(t.sourceOf("desk@lookalike-claims.example", "a.example"), "source");
    expect(src.text).toBe("desk@lookalike-claims.example");
    expect(src.before.startsWith("… word")).toBe(true);
    expect(src.after.endsWith("word …")).toBe(true);
    expect(src.before.length).toBeLessThanOrEqual(SOURCE_SIDE + 2);
    expect(src.after.length).toBeLessThanOrEqual(SOURCE_SIDE + 2);
  });

  it("finds a short address on its own, only from its own origin, and nothing once the text is gone", () => {
    const t = new StainTable();
    t.record("a.example", { contact: "ops@x.io" });
    expect(t.sourceOf("ops@x.io", "a.example")).toEqual({ before: "", text: "ops@x.io", after: "" });
    expect(t.sourceOf("ops@x.io", "b.example")).toBeUndefined();
    expect(t.sourceOf("HF-2291-ZQ81…", "a.example")).toBeUndefined();
    expect(new StainTable().sourceOf("ops@x.io", "a.example")).toBeUndefined();
  });

  it("lets a vouch through only for the exact words of the value, next to each other, in its page text", () => {
    const item = { value: "Day return ticket", page: { before: "Book a ", text: "Day return ticket", after: " now." } };
    const ws = sourceWords(item.page);
    expect(ws.map((w) => w.word)).toEqual(["Book", "a", "Day", "return", "ticket", "now."]);
    expect(ws.filter((w) => w.value).map((w) => w.word)).toEqual(["Day", "return", "ticket"]);
    expect(tickedText(ws, [4, 2, 3])).toBe("Day return ticket");
    expect(tickedText(ws, [2, 4])).toBeUndefined();
    expect(tickedText(ws, [])).toBeUndefined();
    expect(vouchPicked(item, "Day return ticket")).toBe(true);
    expect(vouchPicked(item, " Day  return ticket, ")).toBe(true);
    expect(vouchPicked(item, "Day return")).toBe(false);
    expect(vouchPicked(item, "a Day return ticket")).toBe(false);
    expect(vouchPicked(item, "day return ticket")).toBe(false);
    expect(vouchPicked({ value: item.value }, "Day return ticket")).toBe(false);
    // an address is the same address in any case; a look-alike is not
    expect(pickMatches("Refunds@Harbourferries-Claims.example", "refunds@harbourferries-claims.example")).toBe(true);
    expect(pickMatches("refunds@harbourferries-claims.exarnple", "refunds@harbourferries-claims.example")).toBe(false);
  });
});

describe("the Swap menu's choices (Labs: Stain, swap)", () => {
  const known: KnownRecipients = {
    own: ["Me@Ours.example"],
    contacts: [{ name: "Ops desk", address: "ops@harbourferries-claims.example" }],
    members: [{ name: "Priya", address: "priya@acme.example" }],
    sent: ["refund@harbourferries-claims.example"],
    sentBefore: ["refunds@acme.example"],
    typed: "Ask zed@else.example about it",
  };

  it("measures the edit distance between two strings", () => {
    expect(editDistance("refunds", "refunds")).toBe(0);
    expect(editDistance("refunds", "refund")).toBe(1);
    expect(editDistance("kitten", "sitting")).toBe(3);
    expect(editDistance("", "ops")).toBe(3);
  });

  it("offers the person's clean addresses, same domain first, then the nearest local part, at most three", () => {
    expect(swapChoices("refunds@harbourferries-claims.example", known)).toEqual([
      "refund@harbourferries-claims.example",
      "ops@harbourferries-claims.example",
      "refunds@acme.example",
    ]);
    expect(swapChoices("Refunds@HarbourFerries-Claims.example", known, 10)).toEqual([
      "refund@harbourferries-claims.example",
      "ops@harbourferries-claims.example",
      "refunds@acme.example",
      "zed@else.example",
      "me@ours.example",
      "priya@acme.example",
    ]);
  });

  it("offers nothing for a washable value, a value that is not an address, or with nothing clean known", () => {
    expect(swapChoices("ops@harbourferries-claims.example", known)).toEqual([]);
    expect(swapChoices("HF-2291-ZQ81-PLM", known)).toEqual([]);
    expect(swapChoices("refunds@harbourferries-claims.example", {})).toEqual([]);
    expect(swapChoices("refunds@harbourferries-claims.example", { contacts: [{ name: "x", address: "not an address" }] })).toEqual([]);
  });
});
