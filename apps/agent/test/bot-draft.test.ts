// The create flow's draft: one form state that a template, the person's typing and a drafted description all write
// to, what it shows as a bot before it exists, and what it turns into when "Create" is chosen.
import { describe, expect, it } from "vitest";
import { BOT_ARCHETYPES } from "../src/core/bot-pack";
import { BOT_LIMITS } from "../src/core/bot-limits";
import { ALL_BLUEPRINTS } from "../src/ui/bot";
import { BLANK_TEMPLATE, BOT_TEMPLATES, DRAFT_BOT_ID, archetypeSpec, draftBot, draftCreate, draftProblem, editDraft, fillDraft, freeTitle, newDraft, pickTemplate, templateById } from "../src/ui/bots/draft";

const fresh = () => newDraft("seed1");

describe("templates", () => {
  it("lists blank first, then every blueprint, then every archetype, each once", () => {
    expect(BOT_TEMPLATES[0]?.id).toBe(BLANK_TEMPLATE);
    expect(BOT_TEMPLATES[0]?.kind).toBe("blank");
    const ids = BOT_TEMPLATES.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const b of ALL_BLUEPRINTS) expect(ids).toContain(b.id);
    for (const a of BOT_ARCHETYPES) expect(ids).toContain(`archetype:${a.slug}`);
    expect(ids).toHaveLength(ALL_BLUEPRINTS.length + BOT_ARCHETYPES.length);
  });

  it("gives every template a title and a line to show under it", () => {
    for (const t of BOT_TEMPLATES) {
      expect(t.title.trim()).not.toBe("");
      expect(t.tagline.trim()).not.toBe("");
      expect(t.tagline.length).toBeLessThanOrEqual(BOT_LIMITS.tagline);
    }
  });

  it("says what a ready-to-run template brings besides its settings", () => {
    const t = templateById("archetype:morning-briefing");
    expect(t.kind).toBe("archetype");
    expect(t.brings).toMatch(/trigger|test|memory/);
    expect(templateById("reviewer").brings).toBeUndefined();
  });

  it("falls back to blank for an id it does not know", () => {
    expect(templateById("nope").id).toBe(BLANK_TEMPLATE);
  });
});

describe("a draft", () => {
  it("starts blank: no name, an assistant that asks before acting, nothing edited", () => {
    const d = fresh();
    expect(d).toMatchObject({ template: BLANK_TEMPLATE, name: "", seed: "seed1", role: "Assistant", mode: "ask", instructions: "", tagline: "", greeting: "", starters: [], scopes: [], edited: [] });
  });

  it("takes a template's name, settings and first words", () => {
    const d = pickTemplate(fresh(), "reviewer");
    const b = ALL_BLUEPRINTS.find((x) => x.id === "reviewer");
    expect(d).toMatchObject({ template: "reviewer", name: b?.name, role: b?.role, instructions: b?.instructions, mode: b?.mode, scopes: b?.scopes, persona: "skeptical" });
    expect(d.tagline).toBe(b?.identity?.tagline ?? "");
    expect(d.starters).toEqual(b?.identity?.starters ?? []);
    expect(d.seed).toBe("seed1");
  });

  it("keeps what the person typed when the template changes, and lets the rest follow", () => {
    let d = pickTemplate(fresh(), "reviewer");
    d = editDraft(d, { name: "Hawk", instructions: "Only look at tests." });
    d = pickTemplate(d, "morning");
    expect(d.name).toBe("Hawk");
    expect(d.instructions).toBe("Only look at tests.");
    expect(d.role).toBe(ALL_BLUEPRINTS.find((x) => x.id === "morning")?.role);
    expect(d.edited).toEqual(["name", "instructions"]);
  });

  it("goes back to blank values for what was not typed", () => {
    const d = pickTemplate(editDraft(pickTemplate(fresh(), "reviewer"), { name: "Hawk" }), BLANK_TEMPLATE);
    expect(d).toMatchObject({ name: "Hawk", role: "Assistant", instructions: "", mode: "ask", scopes: [], starters: [], persona: "" });
  });

  it("does not call a field edited when it is set to what it already was", () => {
    const d = editDraft(pickTemplate(fresh(), "reviewer"), { name: "Code Reviewer" });
    expect(d.edited).toEqual([]);
  });

  it("fills only what the person has not typed, and says what it left alone", () => {
    const d = editDraft(fresh(), { name: "Hawk" });
    const out = fillDraft(d, { name: "Scout", tagline: "Finds things", role: "Researcher", starters: ["Find the release notes"] });
    expect(out.draft).toMatchObject({ name: "Hawk", tagline: "Finds things", role: "Researcher", starters: ["Find the release notes"] });
    expect(out.kept).toEqual(["name"]);
    // a filled field is not the person's own, so a second fill may replace it
    expect(fillDraft(out.draft, { tagline: "Looks things up" }).draft.tagline).toBe("Looks things up");
  });

  it("can be told to fill over what was typed", () => {
    const out = fillDraft(editDraft(fresh(), { name: "Hawk" }), { name: "Scout" }, true);
    expect(out.draft.name).toBe("Scout");
    expect(out.kept).toEqual([]);
    expect(out.draft.edited).toEqual([]);
  });
});

describe("draftProblem", () => {
  it("asks for a name and nothing else", () => {
    expect(draftProblem(fresh())).toBe("Give your bot a name.");
    expect(draftProblem(editDraft(fresh(), { name: "  " }))).toBe("Give your bot a name.");
    expect(draftProblem(editDraft(fresh(), { name: "Scout" }))).toBeUndefined();
  });

  it("names the field that is too long", () => {
    expect(draftProblem(editDraft(fresh(), { name: "x".repeat(81) }))).toMatch(/name/i);
    expect(draftProblem(editDraft(fresh(), { name: "Scout", role: "x".repeat(BOT_LIMITS.role + 1) }))).toMatch(/role/i);
    expect(draftProblem(editDraft(fresh(), { name: "Scout", instructions: "x".repeat(BOT_LIMITS.instructions + 1) }))).toMatch(/instructions/i);
    expect(draftProblem(editDraft(fresh(), { name: "Scout", tagline: "x".repeat(BOT_LIMITS.tagline + 1) }))).toMatch(/tagline/i);
    expect(draftProblem(editDraft(fresh(), { name: "Scout", greeting: "x".repeat(BOT_LIMITS.greeting + 1) }))).toMatch(/greeting/i);
    expect(draftProblem(editDraft(fresh(), { name: "Scout", starters: ["x".repeat(BOT_LIMITS.starter + 1)] }))).toMatch(/starter/i);
    expect(draftProblem(editDraft(fresh(), { name: "Scout", starters: ["a", "b", "c", "d", "e"] }))).toMatch(/starter/i);
    expect(draftProblem(editDraft(fresh(), { name: "Scout", glyph: "ab" }))).toMatch(/one character/i);
  });
});

describe("draftBot", () => {
  it("is the bot as its chat will show it, before it exists", () => {
    const d = editDraft(fresh(), { name: " Scout ", tagline: "Finds things", greeting: "Hello.", starters: ["One", " ", "Two"], hue: 200, glyph: "S" });
    const bot = draftBot(d);
    expect(bot).toMatchObject({ id: DRAFT_BOT_ID, bot: true, title: "Scout", botRole: "Assistant", items: [], history: [] });
    expect(bot.botIdentity).toEqual({ tagline: "Finds things", greeting: "Hello.", starters: ["One", "Two"], look: { seed: "seed1", hue: 200, glyph: "S" } });
  });

  it("is still somebody with nothing typed", () => {
    const bot = draftBot(fresh());
    expect(bot.title).toBe("");
    expect(bot.botIdentity).toEqual({ look: { seed: "seed1" } });
  });

  it("marks a picture the person chose", () => {
    expect(draftBot(editDraft(fresh(), { picture: true })).botIdentity?.look?.picture).toBe(true);
  });
});

describe("draftCreate", () => {
  it("is the name, role, instructions and extras a new bot is made from", () => {
    const d = editDraft(pickTemplate(fresh(), "reviewer"), { name: "Hawk", model: "m1", fallbackModel: "m2", greeting: "Hi." });
    const out = draftCreate(d);
    expect(out.name).toBe("Hawk");
    expect(out.role).toBe("Code reviewer");
    expect(out.extras).toMatchObject({ mode: "read", model: "m1", fallbackModel: "m2", scopes: ["files.*", "editor.*"], persona: "skeptical" });
    expect(out.extras.identity).toMatchObject({ greeting: "Hi.", look: { seed: "seed1" } });
    // the picture is written after the bot exists, never claimed before
    expect(out.extras.identity?.look?.picture).toBeUndefined();
  });

  it("suggests the template's check-in, and none for blank", () => {
    expect(draftCreate(editDraft(pickTemplate(fresh(), "morning"), {})).extras.suggest).toEqual(ALL_BLUEPRINTS.find((x) => x.id === "morning")?.checkIn);
    expect(draftCreate(editDraft(fresh(), { name: "Scout" })).extras.suggest).toBeUndefined();
  });

  it("falls back to Assistant when the role is cleared", () => {
    expect(draftCreate(editDraft(fresh(), { name: "Scout", role: " " })).role).toBe("Assistant");
  });
});

describe("archetypeSpec", () => {
  it("is the archetype with the draft laid over it, its triggers and tests kept", () => {
    const d = editDraft(pickTemplate(fresh(), "archetype:morning-briefing"), { name: "Dawn", tagline: "Up early" });
    const spec = archetypeSpec(d);
    const base = BOT_ARCHETYPES.find((a) => a.slug === "morning-briefing");
    expect(spec?.title).toBe("Dawn");
    expect(spec?.identity?.tagline).toBe("Up early");
    expect(spec?.identity?.look).toEqual({ seed: "seed1" });
    expect(spec?.triggers).toEqual(base?.triggers);
    expect(spec?.testCases).toEqual(base?.testCases);
    expect(spec?.instructions).toBe(base?.instructions);
  });

  it("is nothing for a draft that is not from an archetype", () => {
    expect(archetypeSpec(pickTemplate(fresh(), "reviewer"))).toBeUndefined();
  });
});

describe("freeTitle", () => {
  it("counts up from 2 until the name is free, whatever the case", () => {
    expect(freeTitle("Scout", [])).toBe("Scout");
    expect(freeTitle("Scout", ["scout"])).toBe("Scout 2");
    expect(freeTitle("Scout", ["Scout", "Scout 2"])).toBe("Scout 3");
  });

  it("keeps within the name limit", () => {
    const long = "x".repeat(80);
    const out = freeTitle(long, [long]);
    expect(out.length).toBeLessThanOrEqual(80);
    expect(out.endsWith(" 2")).toBe(true);
  });
});
