// Search this workspace (SRC-20) and the Agent's skills as rows (SRC-21): the palette's pure helpers.
import { keyWord } from "@mini/kit";
import { describe, expect, it } from "vitest";
import { enterWord } from "@mini/kit";
import type { PaletteItem } from "../../state/rank";
import { OWN_GROUP_KEY, type PaletteGroup } from "./bar";
import { BROWSE_ROW_ID, SKILLS_GROUP_KEY, browseRow, isSkillRow, parseSkills, pickAgentFrame, placeSkills, skillRows, skillSub, type PaneSkill, type SkillRowData } from "./agentSkills";
import { groupByApp, isScopeGroup, scopeGroupLabel, scopedEmpty, scopedLabel } from "./scope";

const hit = (id: string, kind: PaletteItem["kind"], appId: string): PaletteItem => ({ id, kind, title: id, data: { id, kind, title: id, appId } });
const NAMES: Record<string, string> = { "dev.mini.browser": "Browser", "dev.mini.agent": "Agent", "dev.mini.editor": "Editor" };

describe("groupByApp", () => {
  it("groups results under the app that found them, apps in the order of their first row, rows in the palette's order", () => {
    const items = [hit("chat-1", "chat", "dev.mini.agent"), hit("tab-1", "tab", "dev.mini.browser"), hit("bot-1", "bot", "dev.mini.agent"), hit("hist-1", "history", "dev.mini.browser"), hit("tab-2", "tab", "dev.mini.browser"), hit("file-1", "recent", "dev.mini.editor")];
    const gs = groupByApp(items, (id) => NAMES[id]);
    // By kind first (tabs, history, open files, chats, bots), so the Browser leads; within it the tabs come before history.
    expect(gs.map((g) => [g.title, g.count, g.items.map((i) => i.id)])).toEqual([
      ["Browser", 3, ["tab-1", "tab-2", "hist-1"]],
      ["Editor", 1, ["file-1"]],
      ["Agent", 2, ["chat-1", "bot-1"]],
    ]);
    expect(gs.every(isScopeGroup)).toBe(true);
    expect(gs[0]?.appId).toBe("dev.mini.browser");
  });

  it("names an app it does not know by its id, and leaves out a row without an app", () => {
    const gs = groupByApp([hit("n", "note", "dev.mini.notes"), { id: "x", kind: "note", title: "x" }], () => undefined);
    expect(gs.map((g) => g.title)).toEqual(["dev.mini.notes"]);
  });

  it("says the scope, the heading and the empty line in words", () => {
    expect(scopedLabel("Design")).toBe("Scoped to Design");
    expect(scopedLabel(undefined)).toBe("Scoped to this workspace");
    expect(scopeGroupLabel({ title: "Browser", count: 1 })).toBe("Browser, 1 result");
    expect(scopeGroupLabel({ title: "Browser", count: 3 })).toBe("Browser, 3 results");
    expect(scopedEmpty("", 2, "Design")).toBe("Type to search the open tabs, Editor files, Agent chats and more in Design.");
    expect(scopedEmpty("zzz", 2, undefined)).toBe('Nothing in this workspace matches "zzz".');
  });
});

describe("the Agent's skills as rows", () => {
  const SK = parseSkills({ skills: [
    { name: "triage", description: "Sort the inbox", source: "your skills folder" },
    { name: "summarize", description: "Summarize   a\nnote", source: "the app dev.mini.notes" },
    { name: "two words", description: "never typed after /" },
    { name: "triage", description: "a duplicate" },
    "junk", null,
    { name: "review" },
  ] });

  it("reads the pane's answer tolerantly: names without spaces, once each, one line each", () => {
    expect(SK).toEqual([
      { name: "triage", description: "Sort the inbox", source: "your skills folder" },
      { name: "summarize", description: "Summarize a note", source: "the app dev.mini.notes" },
      { name: "review", description: "", source: "" },
    ]);
    expect(parseSkills(null)).toEqual([]);
    expect(parseSkills({ skills: "x" })).toEqual([]);
  });

  it("shows the name, the description and the source; typing finds by name or description, a name match first", () => {
    expect(skillSub(SK[0] as PaneSkill)).toBe("Sort the inbox · from your skills folder");
    expect(skillSub(SK[2] as PaneSkill)).toBe("Skill");
    const rows = skillRows(SK, "", "pane-1");
    expect(rows.map((r) => r.title)).toEqual(["/triage", "/summarize", "/review"]);
    expect(isSkillRow(rows[0])).toBe(true);
    expect(rows[0]?.data).toMatchObject({ itemId: "pane-1", skill: { name: "triage" } });
    expect(skillRows(SK, "note", "p").map((r) => r.title)).toEqual(["/summarize"]);
    expect(skillRows(SK, "/rev", "p").map((r) => r.title)).toEqual(["/review"]);
    expect(skillRows(SK, "s", "p").map((r) => r.title)).toEqual(["/summarize", "/triage"]);
    expect(isSkillRow({ id: "agent:ask", kind: "agent", title: "Ask" })).toBe(false);
  });

  it("leads with nothing typed or a name match (after the pane's own commands), and waits near the end otherwise", () => {
    const g = (kind: PaletteGroup["kind"], key?: string): PaletteGroup => ({ kind, title: key ?? kind, items: [], ...(key ? { key } : {}) });
    const skills: PaletteGroup = { kind: "agent", key: SKILLS_GROUP_KEY, title: "Skills in Agent", items: skillRows(SK, "", "p") };
    const keys = (gs: PaletteGroup[]) => gs.map((x) => x.key ?? x.kind);
    expect(keys(placeSkills([g("calc"), g("action"), g("app")], skills, ""))).toEqual(["calc", SKILLS_GROUP_KEY, "action", "app"]);
    expect(keys(placeSkills([g("action", OWN_GROUP_KEY), g("app")], skills, "tri"))).toEqual([OWN_GROUP_KEY, SKILLS_GROUP_KEY, "app"]);
    expect(keys(placeSkills([g("action"), g("chat"), g("verb"), g("agent")], skills, "inbox"))).toEqual(["action", "chat", SKILLS_GROUP_KEY, "verb", "agent"]);
    expect(keys(placeSkills([g("action")], skills, "inbox"))).toEqual(["action", SKILLS_GROUP_KEY]);
    // Looking for the skills themselves: the group leads when it holds Browse skills, not buried at the end.
    const withBrowse = { ...skills, items: [...skills.items, browseRow("skills", true) as PaletteItem] };
    for (const q of ["ski", "skill", "skills", "brows", "browse"]) expect(keys(placeSkills([g("action"), g("chat"), g("verb")], withBrowse, q))).toEqual([SKILLS_GROUP_KEY, "action", "chat", "verb"]);
    // "bro" and "edit" also find Browse skills, but must not outrank the Browser app or an Edit command.
    for (const q of ["bro", "edit", "reset"]) expect(keys(placeSkills([g("action"), g("verb")], withBrowse, q))).toEqual(["action", SKILLS_GROUP_KEY, "verb"]);
  });
});

describe("run a skill by typing its name (skills in the command bar)", () => {
  const SK: PaneSkill[] = [
    { name: "triage", description: "Sort the inbox", source: "" },
    { name: "triage-later", description: "Sort it tomorrow", source: "" },
  ];
  const run = (q: string) => skillRows(SK, q, "p").map((r) => [r.title, (r.data as SkillRowData).run]);

  it("marks a row to run only when what was typed is exactly the skill's name, with or without a leading slash, in any case", () => {
    expect(run("triage")).toEqual([["/triage", true], ["/triage-later", false]]);
    expect(run("/triage")).toEqual([["/triage", true], ["/triage-later", false]]);
    expect(run("  TRIAGE ")).toEqual([["/triage", true], ["/triage-later", false]]);
  });

  it("fills the box instead for a partial name, a name followed by words, or nothing typed", () => {
    expect(run("tria").every(([, r]) => r === false)).toBe(true);
    expect(run("triage the inbox").every(([, r]) => r === false)).toBe(true);
    expect(run("").every(([, r]) => r === false)).toBe(true);
    expect(run("//triage").every(([, r]) => r === false)).toBe(true);
  });

  it(`says Press ${enterWord()} to run it on a run row only`, () => {
    expect(skillSub(SK[0] as PaneSkill, true)).toBe(`Press ${enterWord()} to run it · Sort the inbox`);
    expect(skillSub({ name: "x", description: "", source: "" }, true)).toBe(`Press ${enterWord()} to run it`);
    expect(skillSub(SK[0] as PaneSkill, false)).toBe("Sort the inbox");
    const rows = skillRows(SK, "triage", "p");
    expect(rows[0]?.sub).toBe(`Press ${enterWord()} to run it · Sort the inbox`);
    expect(rows[1]?.sub).toBe("Sort it tomorrow");
  });
});

describe("the Agent view the bar asks for skills", () => {
  const f = (itemId: string, ready = true) => ({ itemId, ready });

  it("takes the focused Agent view first, else the first ready Agent view, else none", () => {
    expect(pickAgentFrame([f("a"), f("b")], "b")).toBe("b");
    expect(pickAgentFrame([f("a"), f("b")], "zzz")).toBe("a");
    expect(pickAgentFrame([f("a", false), f("b")], null)).toBe("b");
    expect(pickAgentFrame([f("a"), f("b", false)], "b")).toBe("a");
    expect(pickAgentFrame([f("a", false)], "a")).toBeNull();
    expect(pickAgentFrame([], "a")).toBeNull();
  });
});

describe("the Browse skills row", () => {
  it("is found by typing skills, skill, browse or try, and only when an Agent can open", () => {
    for (const q of ["skills", "Skill", "browse", "try", "bro", "browse skills"]) expect(browseRow(q, true)?.id).toBe(BROWSE_ROW_ID);
    expect(browseRow("skills", false)).toBeNull();
  });

  it("is also found by the words for changing a skill: edit, change, customise, customize and reset", () => {
    for (const q of ["edit", "Change", "customise", "customize", "cust", "reset", "edit skills", "reset skill"]) expect(browseRow(q, true)?.id).toBe(BROWSE_ROW_ID);
    expect(browseRow("edit", false)).toBeNull();
    for (const q of ["ed", "edit my notes today", "changelog entry"]) expect(browseRow(q, true)).toBeNull();
  });

  it("stays out of the way of anything else", () => {
    for (const q of ["", "  ", "triage", "tr", "s", "skills of mine", "release notes"]) expect(browseRow(q, true)).toBeNull();
  });

  it("is plain words with the wand icon, and is not a skill row", () => {
    const row = browseRow("skills", true);
    expect(row).toMatchObject({ kind: "agent", title: "Browse skills", sub: "Try a skill on the page you're viewing", icon: "wand" });
    expect(isSkillRow(row ?? undefined)).toBe(false);
  });
});
