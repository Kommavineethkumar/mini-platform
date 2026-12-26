// A skill someone hands over as a file: `SKILL.md`, or any Markdown file with a skill's header. This reads the text into the
// same draft the skill offer reviews (core/skillDraft.ts), so a file is never saved, listed or run before the person has seen
// it. Pure: the window reads the bytes (ui/skillDrop.ts) and the host writes the file (`skills.write`).
//
// The header is read the way the host reads it (crates/mini-host/src/skills.rs `parse_frontmatter`): `name:` and
// `description:`, plain, quoted or as a `>` / `|` block. Everything else in it (allowed tools, a model, a licence) is dropped
// and said: a skill is instructions in Mini and grants nothing.
import { looksUnsafe, plainDescription, skillName, type SkillDraft } from "./skillDraft";

/** The host takes a whole `SKILL.md` of at most 64 KB; this leaves room for its header (300 characters, up to 4 bytes each). */
export const SKILL_FILE_BYTES = 64 * 1024;
export const SKILL_FILE_BODY_BYTES = SKILL_FILE_BYTES - 1536;
/** The Agent reads at most this much of a skill (core/skills.ts `MAX_BODY`), so more would be saved and then never used. */
export const SKILL_FILE_BODY_CHARS = 60_000;

export interface SkillFile {
  draft: SkillDraft;
  /** Header lines Mini does not use, by name, in file order: shown so nothing is dropped silently. */
  ignored: string[];
}

export type SkillFileResult = ({ ok: true } & SkillFile) | { ok: false; message: string };

export const SKILL_FILE_WORDS = {
  empty: "This file is empty.",
  tooBig: "This skill is larger than 64 KB. Shorten it, then add it again.",
  notText: "This file isn't plain text, so it can't be a skill.",
  notSkill: "This file isn't a skill. A skill starts with a name and a description between two lines of ---.",
  noSteps: "This skill has a name but no instructions.",
  unsafe: "This skill looks like it holds a password or key, or an instruction Mini will not run. Take that part out, then add it again.",
} as const;

const unquote = (v: string): string => {
  const t = v.trim();
  for (const q of ['"', "'"]) if (t.length >= 2 && t.startsWith(q) && t.endsWith(q)) return t.slice(1, -1);
  return t;
};

/** The header's fields and the text after it. No header, or one that is never closed: no fields, and the whole text. */
export function parseSkillHeader(text: string): { fields: [name: string, value: string][]; body: string } {
  const all = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (!all.startsWith("---\n")) return { fields: [], body: all };
  const lines = all.split("\n");
  const fields: [string, string][] = [];
  let block = false;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (line === "---") return { fields, body: lines.slice(i + 1).join("\n") };
    const last = fields[fields.length - 1];
    if (block && last && (line === "" || /^[ \t]/.test(line))) {
      last[1] = `${last[1]} ${line.trim()}`.trim();
      continue;
    }
    block = false;
    const at = line.indexOf(":");
    if (at <= 0 || line.startsWith(" ")) continue;
    const value = line.slice(at + 1).trim();
    block = /^[>|][+-]?$/.test(value);
    fields.push([line.slice(0, at).trim().toLowerCase(), block ? "" : unquote(value)]);
  }
  return { fields: [], body: all };
}

/** `before-after/SKILL.md` → `before-after`; `Before after.md` → `Before after`. The name a file gives a skill that has none. */
export function nameFromPath(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  const file = parts[parts.length - 1] ?? "";
  if (/^skill\.(?:md|markdown)$/i.test(file)) return parts[parts.length - 2] ?? "";
  return file.replace(/\.[a-z0-9]+$/i, "");
}

/** Whether a file's name could be a skill's: what a drop or the picker looks at before it reads anything. */
export const isSkillFileName = (name: string): boolean => /\.(?:md|markdown)$/i.test(name);

/** The first line that says something: a heading's words, or the first sentence of the text. */
function firstWords(body: string): string {
  for (const line of body.split("\n")) {
    const words = line.replace(/^#{1,6}\s+/, "").replace(/[*_`]/g, "").trim();
    if (words) return words;
  }
  return "";
}

/**
 * Read one skill file. `path` is its name with the folder it was in, when that is known. A file called `SKILL.md`, or one
 * whose header has a name, is a skill; any other Markdown is somebody's document and is refused, not turned into one.
 * The name is only made valid here, not free: the person is told when they already have it (`Controller.saveSkillFile`).
 */
export function readSkillText(path: string, text: string): SkillFileResult {
  const refuse = (message: string): SkillFileResult => ({ ok: false, message });
  if (text.includes("\u0000") || text.includes("\uFFFD")) return refuse(SKILL_FILE_WORDS.notText);
  if (!text.trim()) return refuse(SKILL_FILE_WORDS.empty);
  const { fields, body: rest } = parseSkillHeader(text);
  const field = (name: string): string => fields.find(([k]) => k === name)?.[1].trim() ?? "";
  const named = field("name");
  const called = /(?:^|[\\/])skill\.(?:md|markdown)$/i.test(path);
  if (!named && !called) return refuse(SKILL_FILE_WORDS.notSkill);
  const body = rest.trim();
  if (!body) return refuse(SKILL_FILE_WORDS.noSteps);
  if (body.length > SKILL_FILE_BODY_CHARS || new TextEncoder().encode(body).length > SKILL_FILE_BODY_BYTES) return refuse(SKILL_FILE_WORDS.tooBig);
  const description = plainDescription(field("description")) || plainDescription(firstWords(body));
  if (looksUnsafe(body) || looksUnsafe(description)) return refuse(SKILL_FILE_WORDS.unsafe);
  const ignored = [...new Set(fields.map(([k]) => k).filter((k) => k !== "name" && k !== "description"))];
  return { ok: true, draft: { name: skillName(named || nameFromPath(path), []), description, body }, ignored };
}
