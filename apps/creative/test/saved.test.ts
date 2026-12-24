// Session templates (Labs): templates people save from their own sessions (saved.ts).
import { describe, expect, it } from "vitest";
import type { MiniCollab } from "@mini/sdk";
import { newGuide } from "../src/guide";
import {
  cardsOfSession, cardWords, lineFor, madeBy, madeTemplates, momentOfKind, PLAIN_WARMUP, SAVED_CARD_TEXT, savedOf, savedProblem, saveTemplate,
  stepsFromGuide, stepsFromLanes, TEMPLATES_ROOM, validSaved, type SavedTemplate,
} from "../src/saved";
import { stepsOf, templateById, TEMPLATES } from "../src/templates";

/** The value, or a failed test when it is missing. */
const need = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };

const rico = { id: "me", name: "Rico" };
const good: SavedTemplate = {
  t: "template", name: "Our retro", line: "How we look back.", kind: "review", moment: "back", warmup: { name: "Hi", say: "Say hi.", minutes: 2 },
  cards: [{ lane: "good", text: "A win" }], steps: [{ name: "Wins", minutes: 5, lane: "good" }], by: rico, at: 5,
};

describe("a saved template is checked key by key", () => {
  it("keeps a whole one and refuses anything else riding along", () => {
    expect(savedProblem(good)).toBeNull();
    expect(validSaved("x", good)).toBeNull();
    expect(savedProblem({ ...good, extra: 1 })).not.toBeNull();
    expect(savedProblem({ ...good, warmup: { ...good.warmup, link: "x" } })).not.toBeNull();
    expect(savedProblem({ ...good, cards: [{ lane: "good", text: "A win", by: rico }] })).not.toBeNull();
    expect(savedProblem({ ...good, by: { ...rico, role: "admin" } })).not.toBeNull();
  });

  it("refuses a card or a step in a lane the kind of session does not have", () => {
    expect(savedProblem({ ...good, cards: [{ lane: "ideas", text: "x" }] })).toBe("The template's cards cannot be read.");
    expect(savedProblem({ ...good, steps: [{ name: "x", minutes: 5, lane: "ideas" }] })).toBe("The template's steps cannot be read.");
  });

  it("refuses a missing name, no steps, a warm-up among the steps, an unknown kind or moment, and too many cards", () => {
    expect(savedProblem({ ...good, name: " " })).toBe("The template needs a name.");
    expect(savedProblem({ ...good, steps: [] })).not.toBeNull();
    expect(savedProblem({ ...good, steps: [{ name: "x", minutes: 5, warm: true }] })).not.toBeNull();
    expect(savedProblem({ ...good, kind: "party" })).not.toBeNull();
    expect(savedProblem({ ...good, moment: "later" })).not.toBeNull();
    expect(savedProblem({ ...good, cards: Array.from({ length: 25 }, () => ({ lane: "good", text: "x" })) })).not.toBeNull();
    expect(savedProblem({ ...good, cards: [{ lane: "good", text: "x".repeat(SAVED_CARD_TEXT + 1) }] })).not.toBeNull();
  });
});

describe("from a session to a template", () => {
  it("lists the made ones newest first, as gallery templates with who made them", () => {
    const made = madeTemplates([{ id: "old", value: { ...good, at: 1 } }, { id: "new", value: good }, { id: "bad", value: { t: "template" } }]);
    expect(made.map((m) => m.id)).toEqual(["new", "old"]);
    expect(made[0]).toMatchObject({ name: "Our retro", by: rico });
    expect(madeBy(need(made[0]), "me")).toBe("by you");
    expect(madeBy(need(made[0]), "ana")).toBe("by Rico");
  });

  it("keeps a session's steps, its warm-up first, and drops a lane the kind has no room for", () => {
    const guide = newGuide("Retro", stepsOf(need(templateById("retro"))), rico, 1);
    const { warmup, steps } = stepsFromGuide("review", guide);
    expect(warmup).toMatchObject({ name: "Weather check", minutes: 3 });
    expect(steps.map((s) => s.name)).toEqual(["What went well", "What to change", "Talk it through", "Pick one change"]);
    expect(steps.every((s) => s.warm === undefined)).toBe(true);
    const noWarm = stepsFromGuide("review", { steps: [{ name: "Elsewhere", minutes: 4, lane: "ideas" }] });
    expect(noWarm).toEqual({ warmup: null, steps: [{ name: "Elsewhere", minutes: 4 }] });
  });

  it("gives one step per lane when a session ran without steps", () => {
    expect(stepsFromLanes("brainstorm").map((s) => [s.name, s.lane])).toEqual([["Ideas", "ideas"], ["Shortlist", "shortlist"], ["Decided", "decided"]]);
  });

  it("takes a session's cards in board order, once each, one line each and cut to the limit", () => {
    expect(cardsOfSession("review", [
      { lane: "change", text: "Fewer\nmeetings" }, { lane: "good", text: "A win" }, { lane: "good", text: "a WIN " }, { lane: "notes", text: "Not here" },
    ])).toEqual([{ lane: "good", text: "A win" }, { lane: "change", text: "Fewer meetings" }]);
    const long = cardWords("x".repeat(400));
    expect(long).toHaveLength(SAVED_CARD_TEXT);
    expect(long.endsWith("…")).toBe(true);
  });

  it("names what a kind of session is usually for", () => {
    expect(momentOfKind("review")).toBe("back");
    expect(momentOfKind("brainstorm")).toBe(need(TEMPLATES.find((t) => t.kind === "brainstorm")).moment);
  });

  it("builds the room entry, giving a line when none was written, and refuses one that cannot be kept", () => {
    const c = { name: " Sprint retro ", line: "", kind: "review" as const, moment: "back" as const, warmup: PLAIN_WARMUP, steps: stepsFromLanes("review"), cards: [{ lane: "good", text: "A win" }] };
    const { entry } = savedOf(c, rico, 9);
    expect(entry).toMatchObject({ name: "Sprint retro", line: lineFor("Sprint retro"), by: rico, at: 9 });
    expect(savedProblem(entry)).toBeNull();
    expect(savedOf({ ...c, name: "  " }, rico, 9)).toEqual({ entry: null, problem: "The template needs a name." });
  });
});

describe("saving into the workspace's templates room", () => {
  const collab = (readOnly: boolean, fail = false) => {
    const writes: [string, unknown][] = [];
    let closed = false, opened = "";
    const c = {
      room: async (name: string) => {
        opened = name;
        if (fail) throw new Error("offline");
        return { readOnly, update: async (id: string, v: unknown) => { writes.push([id, v]); }, close: () => { closed = true; } };
      },
    } as unknown as MiniCollab;
    return { c, writes, closed: () => closed, opened: () => opened };
  };

  it("writes the template under a new id and closes the room", async () => {
    const f = collab(false);
    expect(await saveTemplate(f.c, good, () => "t1")).toEqual({ ok: true, id: "t1" });
    expect(f.opened()).toBe(TEMPLATES_ROOM);
    expect(f.writes).toEqual([["t1", good]]);
    expect(f.closed()).toBe(true);
  });

  it("says why when the room can only be viewed or cannot be opened", async () => {
    const ro = collab(true);
    expect(await saveTemplate(ro.c, good, () => "t1")).toEqual({ ok: false, why: "read-only" });
    expect(ro.writes).toEqual([]);
    expect(await saveTemplate(collab(false, true).c, good, () => "t1")).toEqual({ ok: false, why: "failed" });
  });
});
