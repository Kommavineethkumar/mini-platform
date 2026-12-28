// @vitest-environment happy-dom
// The one plain line each lab's row opens with.
import { describe, expect, it } from "vitest";
import { SETTINGS_NAV } from "../pages/settings/nav";
import { LABS } from "./labs";
import { labTold } from "./labsTold";
import { LAB_SHORT, firstSentence, labShort } from "./labShort";

describe("a lab's short line", () => {
  it("is for a lab that exists, is one line of 100 characters or fewer, and ends as a sentence", () => {
    const ids = new Set<string>(LABS.map((l) => l.id));
    for (const [id, line] of Object.entries(LAB_SHORT)) {
      expect(ids.has(id), `${id} is not a lab`).toBe(true);
      expect(line.length, id).toBeLessThanOrEqual(100);
      expect(line, id).toMatch(/^[A-Z][^\n]*\.$/);
    }
  });

  it("keeps out the names we use while building (docs/dev/SIMPLE_FIRST.md, Words to retire)", () => {
    const retired = /\b(kin|lasso|rail|tab zero|relay|mcp|harness|ensemble|worktree|packet|reflow|tokens?|sub-agents?|yanked|probation)\b/i;
    for (const [id, line] of Object.entries(LAB_SHORT)) expect(line, id).not.toMatch(retired);
  });

  it("says where with the names on the screen: the command bar, and Settings pages that exist", () => {
    const names = new Set(SETTINGS_NAV.flatMap((i) => [i.label, ...i.tabs.map((t) => t.label)]));
    for (const l of LABS) {
      expect(labTold(l).where, l.id).not.toMatch(/\bpalette\b|\btop band\b|\btoasts?\b/i);
      for (const [, name = ""] of labTold(l).where.matchAll(/Settings › ([^›,:()]+?)(?= ›|[,:()]| and |$)/g)) {
        expect([...names].some((n) => n === name || n.startsWith(`${name} and`) || name.startsWith(n)), `${l.id}: Settings › ${name}`).toBe(true);
      }
    }
  });

  it("falls back to the first sentence of the lab's own words", () => {
    expect(labShort({ id: "a-new-lab", sentence: "Does one thing. And says more here." })).toBe("Does one thing.");
    expect(firstSentence("Opens .mini/worktree.json for you, v1.2 too.")).toBe("Opens .mini/worktree.json for you, v1.2 too.");
    expect(firstSentence('Ask "why?" and see. "Go on" starts it.')).toBe('Ask "why?" and see.');
  });
});
