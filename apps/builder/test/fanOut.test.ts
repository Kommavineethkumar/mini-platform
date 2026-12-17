// Fan out: one thing per line, one app draft per line, made without a model. The lines are read the way a person types or
// pastes a list, a hand-off from another app is checked before anything is made from it, kept drafts never share an id, and
// Builder's note says what it made and asks one question with the answers that fit.
import { describe, expect, it } from "vitest";
import {
  FAN_OUT_INTENT, LABS_FAN_OUT, MAX_LINES, fanOut, fanOutOn, foldOf, foldSentence, handOffOf, keptDrafts, keptNote, linesOf, noteFor, textOf,
} from "../src/core/fanOut";
import { validateDraft } from "../src/core/validate";

const me = { publisherId: "acme", publisherName: "Acme" };
const SAMPLE = ["Track the books I lend to friends", "A countdown to the team offsite", "Log my runs and show the week"];

describe("the Fan out switch", () => {
  it("is on only when the setting is exactly true", () => {
    expect(LABS_FAN_OUT).toBe("labsFanOut");
    expect(FAN_OUT_INTENT).toBe("builder.fanout");
    expect(fanOutOn({ labsFanOut: true })).toBe(true);
    expect(fanOutOn({ labsFanOut: "true" })).toBe(false);
    expect(fanOutOn({})).toBe(false);
    expect(fanOutOn(null)).toBe(false);
  });
});

describe("reading the lines", () => {
  it("drops list markers, blank lines and repeats, and keeps the order", () => {
    const { lines, more } = linesOf("- Track the books\n\n2) A countdown\n[ ] track THE books\n•  Log my runs  ");
    expect(lines.map((l) => l.text)).toEqual(["Track the books", "A countdown", "Log my runs"]);
    expect(more).toBe(0);
  });

  it("says how many lines it left out past the most it makes", () => {
    const text = Array.from({ length: MAX_LINES + 2 }, (_, i) => `App number ${i + 1}`).join("\n");
    const { lines, more } = linesOf(text);
    expect(lines).toHaveLength(MAX_LINES);
    expect(more).toBe(2);
  });
});

describe("a hand-off from another app", () => {
  it("takes lines with who wrote them and where they came from", () => {
    const got = handOffOf({ lines: [{ text: "Track the books", by: "Ana" }, "A countdown", { text: 4 }, { text: "track the books" }], from: "Sprint ideas" });
    expect(got?.lines).toEqual([{ text: "Track the books", by: "Ana" }, { text: "A countdown" }]);
    expect(got?.from).toEqual({ title: "Sprint ideas" });
  });

  it("is nothing when it carries no lines", () => {
    expect(handOffOf(null)).toBeNull();
    expect(handOffOf([])).toBeNull();
    expect(handOffOf({ lines: "Track the books" })).toBeNull();
    expect(handOffOf({ lines: [{ by: "Ana" }, "  "] })).toBeNull();
  });
});

describe("one app per line", () => {
  const tiles = fanOut(SAMPLE.map((text) => ({ text })), me);

  it("makes a working draft for each line, each its own", () => {
    expect(tiles).toHaveLength(3);
    expect(new Set(tiles.map((t) => t.key)).size).toBe(3);
    for (const t of tiles) {
      expect(t.draft.publisherId).toBe("acme");
      expect(validateDraft(t.draft).filter((p) => p.severity === "error")).toEqual([]);
      expect(t.made.length).toBeGreaterThan(0);
    }
  });

  it("is the same every time for the same lines", () => {
    expect(fanOut(SAMPLE.map((text) => ({ text })), me).map((t) => t.draft.files)).toEqual(tiles.map((t) => t.draft.files));
  });

  it("keeps drafts as projects that never share an app id or a name", () => {
    const twice = fanOut([{ text: "A habit tracker" }, { text: "A habit tracker for my team" }], me);
    const kept = keptDrafts([...twice, ...twice.slice(0, 1)], ["p1", "p2", "p3"]);
    expect(kept.map((d) => d.projectId)).toEqual(["p1", "p2", "p3"]);
    expect(new Set(kept.map((d) => d.id)).size).toBe(3);
    expect(new Set(kept.map((d) => d.name)).size).toBe(3);
  });

  it("makes one app of all the lines, from one sentence", () => {
    expect(foldSentence([{ text: "Track books." }, { text: "A countdown" }, { text: "Log runs!" }])).toBe("Track books, A countdown and Log runs");
    expect(foldSentence([{ text: "Only one." }])).toBe("Only one");
    expect(validateDraft(foldOf(SAMPLE.map((text) => ({ text })), me)).filter((p) => p.severity === "error")).toEqual([]);
  });
});

describe("Builder's note", () => {
  const tiles = fanOut(SAMPLE.map((text, i) => ({ text, by: i === 1 ? "Ben" : "Ana" })), me);

  it("says what it made and asks which to keep", () => {
    const note = noteFor(tiles, new Set(), null);
    expect(note.said).toContain("I made 3 apps, one for each line");
    expect(note.ask).toBe("Which should I keep?");
    expect(note.answers.map((a) => a.id)).toEqual(["keep-all", "fold", "not-now"]);
  });

  it("offers the starred ones once some, not all, are starred", () => {
    expect(noteFor(tiles, new Set([tiles[0]?.key ?? ""]), null).answers.map((a) => a.label)).toContain("Keep the starred one");
    expect(noteFor(tiles, new Set([tiles[0]?.key ?? "", tiles[2]?.key ?? ""]), null).answers.map((a) => a.label)).toContain("Keep the 2 starred ones");
    expect(noteFor(tiles, new Set(tiles.map((t) => t.key)), null).answers.map((a) => a.id)).not.toContain("keep-starred");
  });

  it("names the session and the people the lines came from", () => {
    expect(noteFor(tiles, new Set(), { title: "Sprint ideas" }).said).toMatch(/^Sprint ideas sent 3 cards, from Ana and Ben\. /);
  });

  it("asks about one app plainly, with nothing to fold", () => {
    const one = noteFor(tiles.slice(0, 1), new Set(), null);
    expect(one.ask).toBe("Should I keep it?");
    expect(one.answers.map((a) => a.label)).toEqual(["Keep it as a project", "Not now"]);
  });

  it("says what was kept and where to find it", () => {
    expect(keptNote([{ name: "Lent books" }])).toBe("Kept Lent books as a project. Open one here now, or later from the Project list on the Visual page.");
    expect(keptNote([])).toBe("Nothing was kept.");
    expect(textOf([{ text: "a" }, { text: "b" }])).toBe("a\nb");
  });
});
