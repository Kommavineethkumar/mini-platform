import { describe, expect, it } from "vitest";
import type { Note } from "../src/core";
import { firstChoice, offerFor, pageFor, partsOf } from "../src/forsomeone/model";

let at = 0;
const note = (id: string, text: string, more: Partial<Note> = {}): Note => ({ id, text, pinned: false, createdAt: 1, updatedAt: ++at, ...more });
const TRIP = note("trip", "Lisbon, May\n\n#lisbon #trip\nBack on Tuesday. See [[Where we eat]] and [[Our flat|the flat]].\n\n- [ ] Book the train\n- [x] Flights\n  - seat 12A");
const EAT = note("eat", "# Where we eat\n#lisbon\n- Taberna by the river\n\n# Later\nAsk #hanna");
const FLAT = note("flat", "Our flat\nRua das Flores 12\n- [[Lisbon, May]]");
const SEE = note("see", "What to see\n#lisbon\nTile museum");
const ALL = [TRIP, EAT, FLAT, SEE, note("other", "Shopping\n#home\nMilk")];

describe("a page for someone", () => {
  it("starts with the note and what it links to, and offers the rest of its rarest tag", () => {
    const offer = offerFor(TRIP, ALL);
    expect(offer.pieces.map((p) => [p.id, p.why])).toEqual([["trip", "open"], ["eat", "linked"], ["flat", "linked"], ["see", "tag"]]);
    expect(offer.tag).toBe("lisbon");
    expect([...firstChoice(offer).notes]).toEqual(["trip", "eat", "flat"]);
  });
  it("puts them under one title without tags, finished to-dos and link marks", () => {
    const offer = offerFor(TRIP, ALL);
    expect(pageFor(offer, firstChoice(offer))).toBe([
      "# Lisbon, May", "", "Back on Tuesday. See Where we eat and the flat.", "", "- [ ] Book the train", "",
      "## Where we eat", "", "- Taberna by the river", "", "### Later", "Ask hanna", "", "## Our flat", "", "Rua das Flores 12"].join("\n"));
  });
  it("brings finished to-dos with what stands under them when asked, and leaves open ones out when asked", () => {
    const offer = offerFor(TRIP, [TRIP]), one = pageFor(offer, { ...firstChoice(offer), ticked: true, open: false });
    expect(one).toContain("- [x] Flights\n  - seat 12A");
    expect(one).not.toContain("Book the train");
  });
  it("leaves out a part, and a heading with nothing left under it", () => {
    const plan = note("plan", "Plan\n\n## Why\nBecause\n\n## Money\n€900\n\n## Done\n- [x] All of it"), offer = offerFor(plan, [plan]);
    const parts = partsOf(plan);
    expect(parts.map((p) => p.title)).toEqual(["Why", "Money", "Done"]);
    expect(pageFor(offer, { ...firstChoice(offer), partsOff: new Set([parts[1]?.key ?? ""]) })).toBe("# Plan\n\n## Why\nBecause");
  });
  it("keeps code and addresses as they are written, and never says where a file is", () => {
    const n = note("code", "Setup\n\n```\n# not a heading #tag [[x]]\n```\nhttps://a.example/p#part and `#x`\n[quote.pdf](Work/quote.pdf)"), offer = offerFor(n, [n]);
    expect(pageFor(offer, firstChoice(offer))).toBe("# Setup\n\n```\n# not a heading #tag [[x]]\n```\nhttps://a.example/p#part and `#x`\nquote.pdf");
  });
  it("says which linked notes are not there, and never offers one in Trash", () => {
    const n = note("n", "Mine\nSee [[Gone]] and [[Never]]"), offer = offerFor(n, [n, note("gone", "Gone\nwords", { trashedAt: 5 })]);
    expect(offer.missing).toEqual(["Gone", "Never"]);
    expect(offer.pieces).toHaveLength(1);
  });
  it("has no page when nothing is chosen or nothing is left, and keeps the note's title when only others are on it", () => {
    const offer = offerFor(TRIP, ALL);
    expect(pageFor(offer, { ...firstChoice(offer), notes: new Set() })).toBe("");
    const bare = note("bare", "Only a title\n#x");
    expect(pageFor(offerFor(bare, [bare]), firstChoice(offerFor(bare, [bare])))).toBe("");
    expect(pageFor(offer, { ...firstChoice(offer), notes: new Set(["see"]) })).toBe("# Lisbon, May\n\n## What to see\n\nTile museum");
  });
});
