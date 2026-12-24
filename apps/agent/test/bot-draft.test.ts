// The create flow's draft: one form state that a template, the person's typing and a drafted description all write
// to, what it shows as a bot before it exists, and what it turns into when "Create" is chosen.
import { describe, expect, it } from "vitest";
import { BOT_ARCHETYPES } from "../src/core/bot-pack";
import { BOT_LIMITS } from "../src/core/bot-limits";
import { ALL_BLUEPRINTS } from "../src/ui/bot";
import type { Conversation } from "../src/core/types";
import { HUE_GAP, bringsWords, distinctSeed, takenHues } from "../src/ui/bots/draft";
import { botIconHue, botLook } from "@mini/kit";
import { BLANK_TEMPLATE, BOT_TEMPLATES, DRAFT_BOT_ID, archetypeSpec, draftBot, draftCreate, draftProblem, editDraft, editIdentity, fillDraft, freeTitle, identityProblem, newDraft, pickTemplate, profileBot, profileDraft, profileSave, sameIdentity, templateById, TEMPLATE_PAIRS, archetypeTemplate, choiceKey, templateChoices, templateKey, templateSeed } from "../src/ui/bots/draft";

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
    // In plain words in front (no "trigger", "test case" or "starter memory"), the exact parts behind for a tooltip.
    expect(t.brings).toBe("Works on a schedule");
    expect(t.bringsDetail).toBe("1 trigger, 1 test case and starter memory");
    expect(templateById("archetype:ci-build-watchdog").brings).toBe("Works when something happens");
    for (const x of BOT_TEMPLATES) if (x.brings) expect(x.brings).not.toMatch(/trigger|test case|starter memory|\d/);
    // Only triggers it starts with switched on count; being asked by name is what every bot does.
    expect(bringsWords({ triggers: [{ id: "a", kind: "mention", label: "Asked", enabled: true }, { id: "b", kind: "schedule", label: "Hourly", enabled: false }] })).toBeUndefined();
    expect(templateById("reviewer").brings).toBeUndefined();
  });

  it("falls back to blank for an id it does not know", () => {
    expect(templateById("nope").id).toBe(BLANK_TEMPLATE);
  });

  it("lists each name once to choose from: the first of a name keeps its place, unless the draft is on a later one", () => {
    const keys = templateChoices().map(templateKey);
    expect(new Set(keys).size).toBe(keys.length);
    expect(new Set(BOT_TEMPLATES.map(choiceKey))).toEqual(new Set(keys));
    // Morning briefing is a blueprint and an archetype: listed once, as the blueprint, where the blueprint is.
    const at = templateChoices().findIndex((t) => templateKey(t) === "morning briefing");
    expect(templateChoices()[at]?.id).toBe("morning");
    const on = templateChoices("archetype:morning-briefing");
    expect(on[at]?.id).toBe("archetype:morning-briefing");
    expect(on).toHaveLength(templateChoices().length);
    expect(templateById("archetype:morning-briefing").kind).toBe("archetype");
  });

  it("lists a blueprint and the archetype of the same job as one choice, the blueprint, unless the draft is on the archetype", () => {
    expect(TEMPLATE_PAIRS.map(([b, a]) => [b, a])).toEqual([
      ["triage", "archetype:board-inbox-triage"],
      ["watchdog", "archetype:ci-build-watchdog"],
      ["reviewer", "archetype:pr-diff-reviewer"],
      ["research", "archetype:research-scout"],
    ]);
    const ids = templateChoices().map((t) => t.id);
    for (const [blueprint, archetype] of TEMPLATE_PAIRS) {
      // Both ids are real templates, of their own kinds, and still resolve.
      expect(templateById(blueprint)).toMatchObject({ id: blueprint, kind: "blueprint" });
      expect(templateById(archetype)).toMatchObject({ id: archetype, kind: "archetype" });
      expect(ids).toContain(blueprint);
      expect(ids).not.toContain(archetype);
      // Opened on the archetype, the archetype takes the blueprint's slot and the blueprint is not listed beside it.
      const on = templateChoices(archetype).map((t) => t.id);
      expect(on.indexOf(archetype)).toBe(ids.indexOf(blueprint));
      expect(on).not.toContain(blueprint);
      expect(on).toHaveLength(ids.length);
    }
    // The near-duplicate names are gone from the list; archetypes of their own job still stand.
    const titles = templateChoices().map((t) => t.title);
    for (const gone of ["Board and inbox triage", "CI and build watchdog", "PR and diff reviewer", "Research scout"]) expect(titles).not.toContain(gone);
    for (const kept of ["Release notes drafter", "Incident responder", "Standup and check-in prep"]) expect(titles).toContain(kept);
    // Every archetype is still a template, reachable by id.
    expect(BOT_ARCHETYPES.every((a) => templateById(archetypeTemplate(a.slug)).kind === "archetype")).toBe(true);
  });

  it("names every template in sentence case, acronyms kept", () => {
    const titles = BOT_TEMPLATES.map((t) => t.title);
    expect(titles).toEqual(expect.arrayContaining(["Morning briefing", "Board triage", "Workspace health check", "Research digest", "Code reviewer", "Build and test watchdog", "Docs maintainer", "PR and diff reviewer", "CI and build watchdog"]));
    for (const t of titles) {
      expect(t).not.toContain("&");
      // After the first word, only acronyms (all capitals) keep a capital.
      for (const w of t.split(" ").slice(1)) expect(w === w.toLowerCase() || w === w.toUpperCase()).toBe(true);
    }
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
    expect(d.seed).toBe(templateSeed("reviewer"));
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
    const d = editDraft(pickTemplate(fresh(), "reviewer"), { name: "Code reviewer" });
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

describe("a draft's face", () => {
  it("is the template's own face, the one its row showed, until the person chooses one", () => {
    const d = pickTemplate(fresh(), "reviewer");
    expect(d.seed).toBe(templateSeed("reviewer"));
    expect(d.hue).toBeUndefined();
    expect(draftCreate(d).extras.identity?.look).toEqual({ seed: templateSeed("reviewer") });
    expect(draftBot(d).botIdentity?.look).toEqual({ seed: templateSeed("reviewer") });
    // another template follows; blank goes back to the draft's own random face
    expect(pickTemplate(d, "morning").seed).toBe(templateSeed("morning"));
    expect(pickTemplate(d, BLANK_TEMPLATE).seed).toBe("seed1");
    expect(fresh().seed).toBe("seed1");
  });

  it("follows an archetype template too", () => {
    const id = BOT_TEMPLATES.find((t) => t.kind === "archetype")?.id ?? "";
    const d = editDraft(pickTemplate(fresh(), id), { name: "Morning" });
    expect(archetypeSpec(d)?.identity?.look).toEqual({ seed: templateSeed(id) });
  });

  it("is the person's once they shuffle it, colour it, mark it or give it a picture, whatever template comes next", () => {
    const base = pickTemplate(fresh(), "reviewer");
    const shuffled = pickTemplate(editDraft(base, { seed: "mine", hue: undefined }), "morning");
    expect(shuffled.seed).toBe("mine");
    const hued = pickTemplate(editDraft(base, { hue: 12 }), "morning");
    expect(hued).toMatchObject({ seed: templateSeed("reviewer"), hue: 12 });
    expect(draftCreate(hued).extras.identity?.look).toEqual({ seed: templateSeed("reviewer"), hue: 12 });
    const marked = pickTemplate(pickTemplate(editDraft(base, { glyph: "H" }), "morning"), BLANK_TEMPLATE);
    expect(marked).toMatchObject({ seed: templateSeed("reviewer"), glyph: "H" });
    const pictured = pickTemplate(editDraft(base, { picture: true }), "morning");
    expect(pictured.seed).toBe(templateSeed("reviewer"));
    // setting the face to what it already is chooses nothing
    expect(pickTemplate(editDraft(base, { glyph: "" }), "morning").seed).toBe(templateSeed("morning"));
    // a blank draft the person shuffled keeps its face on a template too
    expect(pickTemplate(editDraft(fresh(), { seed: "mine" }), "reviewer").seed).toBe("mine");
  });

  it("keeps nothing but the look itself on the bot", () => {
    const x = draftCreate(editDraft(pickTemplate(fresh(), "reviewer"), { hue: 3 }));
    expect(Object.keys(x.extras.identity?.look ?? {}).sort()).toEqual(["hue", "seed"]);
    expect(JSON.stringify(x)).not.toMatch(/ownSeed|lookSet/);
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
    expect(out.extras.identity).toMatchObject({ greeting: "Hi.", look: { seed: templateSeed("reviewer") } });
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

describe("a draft's preview face", () => {
  it("wears its template's look while the name is typed, and the person's own once they choose one", () => {
    const d = pickTemplate(fresh(), "reviewer");
    expect(draftBot(editDraft(d, { name: "Hawk" }))).toMatchObject({ title: "Hawk", botIdentity: { look: { seed: templateSeed("reviewer") } } });
    expect(draftBot(editDraft(d, { name: "" })).botIdentity?.look?.seed).toBe(templateSeed("reviewer"));
    expect(draftBot(editDraft(d, { seed: "mine" })).botIdentity?.look?.seed).toBe("mine");
    expect(draftBot(editDraft(d, { name: "Hawk" }))).not.toHaveProperty("faceTitle");
  });
});

describe("archetypeSpec", () => {
  it("is the archetype with the draft laid over it, its triggers and tests kept", () => {
    const d = editDraft(pickTemplate(fresh(), "archetype:morning-briefing"), { name: "Dawn", tagline: "Up early" });
    const spec = archetypeSpec(d);
    const base = BOT_ARCHETYPES.find((a) => a.slug === "morning-briefing");
    expect(spec?.title).toBe("Dawn");
    expect(spec?.identity?.tagline).toBe("Up early");
    expect(spec?.identity?.look).toEqual({ seed: templateSeed("archetype:morning-briefing") });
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

describe("about", () => {
  it("is empty on a new draft, and no template writes one", () => {
    expect(fresh().about).toBe("");
    expect(pickTemplate(editDraft(fresh(), { about: "Reads the notes." }), "reviewer").about).toBe("Reads the notes.");
  });

  it("is part of the bot the draft shows and of the bot it makes, trimmed", () => {
    const d = editDraft(fresh(), { name: "Scout", about: "  Reads the release notes every morning.  " });
    expect(draftBot(d).botIdentity?.about).toBe("Reads the release notes every morning.");
    expect(draftCreate(d).extras.identity?.about).toBe("Reads the release notes every morning.");
    expect(draftCreate(editDraft(fresh(), { name: "Scout" })).extras.identity).not.toHaveProperty("about");
  });

  it("has a limit, said in words", () => {
    expect(draftProblem(editDraft(fresh(), { name: "Scout", about: "x".repeat(BOT_LIMITS.about + 1) }))).toMatch(/about/i);
    expect(draftProblem(editDraft(fresh(), { name: "Scout", about: "x".repeat(BOT_LIMITS.about) }))).toBeUndefined();
  });
});

describe("a bot's profile, edited", () => {
  const bot = (extra: Partial<Conversation> = {}): Conversation => ({ id: "b1", bot: true, title: "Scout", titleSet: true, createdAt: 1, updatedAt: 1, items: [], history: [], botRole: "Researcher", ...extra });
  const full = bot({ botIdentity: { tagline: "Finds things out", about: "Reads the notes.", greeting: "Hello.", starters: ["One", "Two"], look: { seed: "s9", hue: 200, glyph: "S", picture: true } } });

  it("starts as the bot is: its name, its lines, its first words and its face", () => {
    expect(profileDraft(full)).toEqual({ name: "Scout", tagline: "Finds things out", about: "Reads the notes.", greeting: "Hello.", starters: ["One", "Two"], seed: "s9", hue: 200, glyph: "S", icon: "", picture: true, drawn: false });
  });

  it("draws a bot that was given no look from its id, as its avatar does, with nothing else filled in", () => {
    expect(profileDraft(bot())).toEqual({ name: "Scout", tagline: "", about: "", greeting: "", starters: [], seed: "b1", glyph: "", icon: "", picture: false, drawn: false });
  });

  it("does not share its starters with the bot's record", () => {
    const d = profileDraft(full);
    d.starters.push("Three");
    expect(full.botIdentity?.starters).toEqual(["One", "Two"]);
  });

  it("is unchanged until something a person would see differs", () => {
    const d = profileDraft(full);
    expect(sameIdentity(d, profileDraft(full))).toBe(true);
    expect(sameIdentity(editIdentity(d, { tagline: "Finds things out  " }), d)).toBe(true);
    expect(sameIdentity(editIdentity(d, { starters: ["One", "Two", " "] }), d)).toBe(true);
    for (const patch of [{ name: "Hawk" }, { tagline: "Other" }, { about: "" }, { greeting: "Hi" }, { starters: ["One"] }, { seed: "s10" }, { hue: 10 }, { hue: undefined }, { glyph: "" }, { picture: false }]) {
      expect(sameIdentity(editIdentity(d, patch), d), JSON.stringify(patch)).toBe(false);
    }
  });

  it("drops the colour when it is set back to the seed's own", () => {
    expect(editIdentity(profileDraft(full), { hue: undefined })).not.toHaveProperty("hue");
    expect(editIdentity(profileDraft(full), { hue: 10 }).hue).toBe(10);
  });

  it("shows the bot as it would be, everything else about it kept", () => {
    const shown = profileBot(full, editIdentity(profileDraft(full), { name: " Hawk ", tagline: "Watches", glyph: "" }));
    expect(shown).toMatchObject({ id: "b1", bot: true, title: "Hawk", botRole: "Researcher" });
    expect(shown.botIdentity).toEqual({ tagline: "Watches", about: "Reads the notes.", greeting: "Hello.", starters: ["One", "Two"], look: { seed: "s9", hue: 200, picture: true } });
  });

  it("saves the name and the identity, and leaves whether there is a picture to the picture's own action", () => {
    const save = profileSave(editIdentity(profileDraft(full), { name: "  Hawk  ", about: " ", starters: ["One", "", " Two "], picture: false }));
    expect(save).toEqual({ name: "Hawk", identity: { tagline: "Finds things out", greeting: "Hello.", starters: ["One", "Two"], look: { seed: "s9", hue: 200, glyph: "S" } } });
  });

  it("has the create flow's limits, in the same words", () => {
    const d = profileDraft(full);
    expect(identityProblem(d)).toBeUndefined();
    expect(identityProblem(editIdentity(d, { name: " " }))).toBe("Give your bot a name.");
    expect(identityProblem(editIdentity(d, { tagline: "x".repeat(BOT_LIMITS.tagline + 1) }))).toBe(draftProblem(editDraft(fresh(), { name: "Scout", tagline: "x".repeat(BOT_LIMITS.tagline + 1) })));
    expect(identityProblem(editIdentity(d, { glyph: "ab" }))).toMatch(/one character/);
    expect(identityProblem(editIdentity(d, { starters: ["a", "b", "c", "d", "e", "f", "g"].slice(0, BOT_LIMITS.starters + 1) }))).toMatch(/starters/);
  });
});

describe("a new bot's face, kept apart from the bots that exist", () => {
  const apart = (a: number, b: number) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };
  const hue = (seed: string) => botLook(seed).hue;
  // A seed and a bot whose orb wears nearly its hue: the two would read as one orb.
  const near = (seed: string) => [((hue(seed) + 7) % 360)];

  it("keeps a seed already clear of every bot, and with no bots at all", () => {
    expect(distinctSeed("seed1", [])).toBe("seed1");
    expect(distinctSeed("seed1", [(hue("seed1") + 180) % 360])).toBe("seed1");
  });

  it("moves a seed that lands near a bot's hue on to its first clear variant, the same one every time", () => {
    const taken = near("seed1");
    const picked = distinctSeed("seed1", taken);
    expect(picked).not.toBe("seed1");
    expect(picked).toMatch(/^seed1~\d+$/);
    expect(apart(hue(picked), taken[0] as number)).toBeGreaterThanOrEqual(HUE_GAP);
    expect(distinctSeed("seed1", taken)).toBe(picked);
    // A variant already picked is clear, so it is kept as it is.
    expect(distinctSeed(picked, taken)).toBe(picked);
  });

  it("takes the farthest variant when no variant is clear of a crowded fleet", () => {
    const crowded = Array.from({ length: 36 }, (_, i) => i * 10);
    const picked = distinctSeed("seed1", crowded);
    expect(Math.min(...crowded.map((h) => apart(hue(picked), h)))).toBeGreaterThanOrEqual(Math.min(...crowded.map((h) => apart(hue("seed1"), h))));
  });

  it("reads each bot's hue from its chosen colour, its seed, or its id", () => {
    expect(takenHues([{ id: "bot_a" }, { id: "bot_b", botIdentity: { look: { seed: "s2" } } }, { id: "bot_c", botIdentity: { look: { seed: "s3", hue: 42 } } }])).toEqual([hue("bot_a"), hue("s2"), 42]);
  });

  it("applies to a new draft's own face, a template's face and a shuffle, and leaves the face the person set", () => {
    const taken = near("seed1");
    const d = newDraft("seed1", taken);
    expect(d.ownSeed).toBe(distinctSeed("seed1", taken));
    expect(d.seed).toBe(d.ownSeed);
    const tpl = templateSeed("reviewer");
    // A template wears its icon's own hue; one that a bot already has moves it on to a variant with a hue of its own.
    const worn = [botIconHue("reviewer")];
    const onTemplate = pickTemplate(d, "reviewer", worn);
    expect(onTemplate.seed).toBe(distinctSeed(tpl, worn));
    expect(onTemplate.seed).not.toBe(tpl);
    // Without bots near it, a template's face is the one its row shows.
    expect(pickTemplate(d, "reviewer").seed).toBe(tpl);
    const shuffled = editDraft(d, { seed: "shuffle1", hue: undefined }, near("shuffle1"));
    expect(shuffled.seed).toBe(distinctSeed("shuffle1", near("shuffle1")));
    expect(shuffled.lookSet).toBe(true);
    // Shuffle sends the colour with the seed (an icon may have a colour of its own); both move on together.
    const moved = editDraft(d, { seed: "shuffle1", hue: hue("shuffle1") }, near("shuffle1"));
    expect([moved.seed, moved.hue]).toEqual([shuffled.seed, hue(shuffled.seed)]);
    // A colour the person chose is theirs: it is not moved.
    expect(editDraft(d, { hue: (taken[0] as number) }, taken).hue).toBe(taken[0]);
    // What is created wears the draft's face.
    expect(draftCreate(onTemplate).extras.identity?.look?.seed).toBe(onTemplate.seed);
  });
});
