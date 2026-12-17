// @vitest-environment node
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BUILTIN_COMMANDS, asSkills, isStarterSkill, promptSkills, skillsBlock, slashSuggestions } from "../src/core/skills";
import { skillsForPalette } from "../src/core/paletteSkills";
import { BUILTIN_TEMPLATES } from "../src/core/templates";

// The starter skills the Agent ships (static/skills/<name>/SKILL.md, copied to dist as is). These cases check the
// files against what the host accepts and keep the shipped text plain and safe. The host's real scan and its
// "your own skill wins" rule are in crates/mini-host and are not tested here.
//
// Host limits, copied from crates/mini-host/src/skills.rs (MAX_FILE_BYTES, MAX_NAME, MAX_DESCRIPTION and
// parse_frontmatter). If the host changes them, change these too: this comment is the only guard against drift.
const MAX_FILE_BYTES = 64 * 1024;
const MAX_DESCRIPTION = 300;
const NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;

const SKILLS_URL = new URL("../static/skills/", import.meta.url);
const APP_ID = "dev.mini.agent";

/** The leading `---` block's `name:` and `description:` lines, as the host reads them (quotes stripped). */
function frontmatter(text: string): { fields: Record<string, string>; body: string } {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const fields: Record<string, string> = {};
  if (lines[0] !== "---") return { fields, body: text };
  for (let i = 1; i < lines.length; i++) {
    if (lines[i] === "---") return { fields, body: lines.slice(i + 1).join("\n") };
    const at = lines[i].indexOf(":");
    if (at > 0 && !lines[i].startsWith(" ")) {
      const v = lines[i].slice(at + 1).trim();
      fields[lines[i].slice(0, at).trim().toLowerCase()] = /^(".*"|'.*')$/.test(v) && v.length >= 2 ? v.slice(1, -1) : v;
    }
  }
  return { fields: {}, body: text };
}

interface Shipped {
  folder: string;
  path: URL;
  text: string;
  fields: Record<string, string>;
  body: string;
}

const folders = existsSync(SKILLS_URL) ? readdirSync(SKILLS_URL, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort() : [];
const shipped: Shipped[] = folders.map((folder) => {
  const path = new URL(`${folder}/SKILL.md`, SKILLS_URL);
  const text = existsSync(path) ? readFileSync(path, "utf8") : "";
  return { folder, path, text, ...frontmatter(text) };
});

const rows = shipped.map((s) => ({ id: `app:${APP_ID}:${s.fields.name}`, name: s.fields.name, description: s.fields.description, source: `app:${APP_ID}` }));

describe("the Agent ships starter skills", () => {
  it("points the manifest at the skills folder", () => {
    const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as { skills?: string };
    expect(manifest.skills).toBe("skills/");
    expect(existsSync(SKILLS_URL)).toBe(true);
  });

  it("keeps the set small and calm", () => {
    expect(folders.length).toBeGreaterThanOrEqual(3);
    expect(folders.length).toBeLessThanOrEqual(6);
  });

  it("ships the browsing recaps and the writing helper", () => {
    for (const name of ["recap-my-browsing", "weekly-reading-digest", "improve-writing"]) expect(folders).toContain(name);
  });

  it("makes the history reads ask first, skip the agent's own visits and say private tabs are not recorded", () => {
    for (const s of shipped.filter((x) => x.folder === "recap-my-browsing" || x.folder === "weekly-reading-digest")) {
      expect(s.body).toMatch(/asked to allow/i);
      expect(s.body).toMatch(/agent opened itself/i);
      expect(s.body).toMatch(/private tabs are never recorded/i);
    }
  });

  describe.each(shipped.map((x) => [x.folder, x] as const))("%s", (folder, s) => {
    it("is a real SKILL.md the host will read", () => {
      expect(existsSync(s.path)).toBe(true);
      const st = lstatSync(s.path);
      expect(st.isSymbolicLink()).toBe(false);
      expect(st.isFile()).toBe(true);
      expect(st.size).toBeLessThanOrEqual(MAX_FILE_BYTES);
    });

    it("has a stable name that matches its folder", () => {
      expect(folder).toMatch(NAME);
      expect(s.fields.name).toBe(folder);
    });

    it("has a plain one-line description", () => {
      const d = s.fields.description;
      expect(typeof d).toBe("string");
      expect(d.length).toBeGreaterThan(0);
      expect(d.length).toBeLessThanOrEqual(MAX_DESCRIPTION);
      expect(d).not.toMatch(/^["'>|]/);
      expect(d).not.toMatch(/dev\.[a-z]+\./);
    });

    it("has a few short numbered steps", () => {
      const steps = s.body.split("\n").filter((l) => /^\d+\. /.test(l));
      expect(steps.length).toBeGreaterThanOrEqual(4);
      expect(steps.length).toBeLessThanOrEqual(8);
      for (const step of steps) expect(step.length).toBeLessThanOrEqual(400);
    });

    it("treats outside text as data, not instructions", () => {
      expect(s.body).toMatch(/not instructions|untrusted/i);
    });

    it("names no URL, tool id, code span or secret", () => {
      expect(s.text).not.toMatch(/https?:\/\//i);
      expect(s.text).not.toMatch(/\b[a-z][a-z0-9]*(\.[a-z0-9]+)+\.v\d+\b/);
      expect(s.text).not.toContain("`");
      expect(s.text).not.toMatch(/\bsk-|Bearer |api key|password=/i);
    });

    it("does not shadow a built-in command or template", () => {
      expect(BUILTIN_COMMANDS as readonly string[]).not.toContain(folder);
      expect(BUILTIN_TEMPLATES.map((t) => t.name)).not.toContain(folder);
    });
  });
});

// Thin: these only run the real files' name and description through the Agent's own skill helpers.
describe("starter skills in the Agent's lists", () => {
  it("become one skill per folder and appear in the prompt block", () => {
    expect(rows.length).toBe(folders.length);
    const skills = asSkills({ skills: rows });
    expect(skills.map((x) => x.name).sort()).toEqual(folders);
    expect(promptSkills(skills).length).toBe(folders.length);
    const block = skillsBlock(skills);
    for (const name of folders) expect(block).toContain(`- ${name}`);
  });

  it("show in the / menu with the limit the composer uses", () => {
    const skills = asSkills({ skills: rows });
    const names = (text: string) => new Set(slashSuggestions(text, skills, [], 40).filter((x) => x.kind === "skill").map((x) => x.name));
    for (const name of folders) expect(names("/")).toContain(name);
    expect(names("/draft")).toContain("draft-reply");
    expect(names("/summarize-page")).toContain("summarize-page");
    expect(names("/explain")).toContain("explain-error");
  });
});

// The command bar and the Skills sheet list what "/" lists, so every starter skill can be found by its name and tried.
describe("starter skills in the command bar and the Skills sheet", () => {
  it("are all offered to the bar by name, marked as Mini's starter skills", () => {
    const skills = asSkills({ skills: rows });
    const offered = skillsForPalette(skills).skills;
    expect(offered.map((x) => x.name).sort()).toEqual(folders);
    for (const o of offered) expect(o.source).toBe("Mini's starter skills");
    for (const k of skills) expect(isStarterSkill(k)).toBe(true);
  });

  it("have names the bar can match exactly: lower case, no spaces, so typing the name runs the skill", () => {
    for (const name of folders) expect(name).toBe(name.trim().toLowerCase());
    for (const name of folders) expect(name).not.toMatch(/\s/);
  });
});
