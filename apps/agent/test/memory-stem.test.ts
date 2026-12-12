// The light stemmer behind every memory match (apps/agent/src/core/memory/text.ts): recall, the Customs stop rule, aliases and
// duplicates. A question and a note that use one word in two forms must match; two different words must not be made one.
import { describe, expect, it } from "vitest";
import { relate } from "../src/core/memory/slots";
import { contentSet, matchStem, words } from "../src/core/memory/text";

/** Each group is one word in its forms: every form must stem to the same key. */
const SAME: string[][] = [
  ["renewal", "renewals", "renew", "renews", "renewed", "renewing"],
  ["payment", "payments", "pay", "pays", "paid", "paying"],
  ["meeting", "meetings", "meet", "meets", "met"],
  ["negotiation", "negotiations", "negotiate", "negotiates", "negotiated", "negotiating"],
  ["deployment", "deployments", "deploy", "deploys", "deployed", "deploying"],
  ["approval", "approvals", "approve", "approves", "approved", "approving"],
  ["agreement", "agree", "agrees", "agreed", "agreeing"],
  ["reply", "replies", "replied", "replying"],
  ["invoice", "invoices", "invoiced", "invoicing"],
  ["confirm", "confirms", "confirmation", "confirmed", "confirming"],
  ["create", "creates", "creation", "created", "creating"],
  ["update", "updates", "updated", "updating"],
  ["complete", "completion", "completed", "completing"],
  ["move", "moves", "moved", "moving"],
  ["date", "dates", "dated"],
  ["hope", "hoped", "hoping"],
  ["stop", "stops", "stopped", "stopping"],
  ["plan", "plans", "planned", "planning"],
  ["refer", "referral", "referred", "referring"],
  ["propose", "proposal", "proposed"],
  ["state", "states", "statement", "statements"],
  ["manage", "management", "managed", "managing"],
  ["discuss", "discussion", "discussed"],
  ["use", "uses", "used", "using"],
  ["repeat", "repeats", "repeated"],
  ["treat", "treated", "treating"],
  ["eat", "eating"],
  ["add", "added"],
  ["need", "needs", "needed"],
  ["city", "cities"],
  ["tax", "taxes"],
  ["family", "families"],
  ["send", "sends", "sent"],
  ["month", "monthly"],
];

/** Pairs that look alike but are different words: each must keep its own key. */
const APART: [string, string][] = [
  ["station", "state"],
  ["comment", "com"],
  ["general", "generate"],
  ["evening", "even"],
  ["question", "quest"],
  ["foundation", "found"],
  ["basement", "base"],
  ["department", "depart"],
  ["apartment", "apart"],
  ["portal", "port"],
  ["signal", "sign"],
  ["rental", "rent"],
  ["string", "str"],
  ["repeat", "repe"],
  ["eating", "eate"],
];

describe("the memory stemmer", () => {
  for (const group of SAME) {
    it(`gives one key to ${group.join(", ")}`, () => {
      expect(new Set(group.map((w) => matchStem(w))), group.map((w) => `${w}: ${matchStem(w)}`).join(", ")).toHaveProperty("size", 1);
    });
  }

  for (const [a, b] of APART) {
    it(`keeps ${a} and ${b} apart`, () => {
      expect(matchStem(a)).not.toBe(matchStem(b));
    });
  }

  it("leaves short words, words with a digit and words with no vowel left alone", () => {
    for (const w of ["bed", "red", "ring", "sing", "king", "thing", "bring", "us", "is"]) expect(matchStem(w)).toBe(w);
    for (const w of ["250s", "q4s", "9am", "x86ed"]) expect(matchStem(w)).toBe(w);
    for (const w of ["string", "spring", "shred"]) expect(matchStem(w)).toBe(w);
    expect(matchStem("status")).toBe("status");
    expect(matchStem("analysis")).toBe("analysis");
  });

  it("keeps a real double letter and a real -eed", () => {
    expect(matchStem("billed")).toBe("bill");
    expect(matchStem("passed")).toBe("pass");
    expect(matchStem("speed")).toBe("speed");
    expect(matchStem("succeeded")).toBe(matchStem("succeed"));
  });

  it("never reads an object's own property names as a word list", () => {
    for (const w of ["constructor", "toString", "hasOwnProperty", "__proto__", "valueOf"]) expect(typeof matchStem(w)).toBe("string");
    expect(matchStem("constructor")).toBe("constructor");
  });

  it("handles letters outside English", () => {
    expect(matchStem("cafés")).toBe(matchStem("café"));
    expect(matchStem("niños")).toBe(matchStem("niño"));
  });

  it("is what Customs matches on: words, possessives and stop words included", () => {
    expect(words("Birch's renewal is next month", "match")).toEqual(["birch", "renew", "next", "month"]);
    expect(contentSet("When does Birch renew?", "match")).toEqual(contentSet("birch renewals", "match"));
  });

  it("leaves everyday memory search on the plain stem", () => {
    expect(contentSet("When does Birch renew?")).not.toEqual(contentSet("birch renewals"));
  });

  it("takes off only grammatical endings when asked, for the contradiction check", () => {
    expect(matchStem("payments", false)).toBe("payment");
    expect(matchStem("payments")).toBe("pay");
    expect(matchStem("renewed", false)).toBe("renew");
    expect(matchStem("renewal", false)).toBe("renewal");
  });
});

describe("the contradiction check is not widened by the stemmer", () => {
  it("does not read two notes that share a name and a word root as one topic", () => {
    // With "payments" as "pay", these share half their words and an accepted note would replace the other.
    expect(relate("Checks Atlas for late payments", "Pays invoices through Atlas each month").relation).toBe("none");
    expect(relate("Pays invoices through Atlas each month", "Checks Atlas for late payments").relation).toBe("none");
  });
});
