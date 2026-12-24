// A skill handed over as a package: a `.skill` file, or any `.zip`, with a `SKILL.md` somewhere in it. It can come from anyone,
// so it is read as a hostile file (@mini/filetext/zip): only its `SKILL.md` entries are unpacked, in memory, each held to the size a
// skill may have whatever its header claims. Nothing in it is ever written to disk, listed or run; the text goes through the
// same reading (core/skillFile.ts) and the same review as a dropped `SKILL.md`.
import { SKILL_FILE_BYTES, SKILL_FILE_WORDS, nameFromPath, readSkillText, type SkillFileResult } from "./skillFile";
import { skillName } from "./skillDraft";
import { ZipError, crc32, unzipEntry, zipIndex, type ZipCap, type ZipEntry, type ZipFault } from "@mini/filetext/zip";

export const SKILL_PACKAGE_BYTES = 10 * 1024 * 1024;
const MAX_ENTRIES = 2000;
/** More than this is a collection, not something to pick from in a sheet. */
export const SKILL_PACKAGE_SKILLS = 40;
/** Folders above a `SKILL.md`: a downloaded project keeps its skills four or five deep. */
const MAX_FOLDERS = 8;
const MAX_PATH = 512;

const UNPACK = "Unpack it on this computer, then drop the skill's folder here.";
export const SKILL_PACKAGE_WORDS = {
  empty: "This package is empty.",
  tooBig: `This package is larger than 10 MB. ${UNPACK}`,
  names: "This package has unsafe file names in it, so Mini won't open it.",
  noSkill: "No skill was found in this package. A skill has a file called SKILL.md.",
  tooManySkills: `This package has more than ${SKILL_PACKAGE_SKILLS} skills. ${UNPACK}`,
  none: "None of the skills in this package can be added.",
} as const;

const FAULTS: Record<ZipFault, string> = {
  damaged: "This package is damaged. Get a new copy, then try again.",
  packing: `This package is packed in a way Mini can't read. ${UNPACK}`,
  password: "This package is protected with a password, so it can't be read.",
  tooMany: `This package has too many files to open. ${UNPACK}`,
  unpackedBig: SKILL_FILE_WORDS.tooBig,
  window: `This window can't unpack this package. ${UNPACK}`,
};
/** The words for each reason a zip is not read; also what the tests expect. */
export const skillPackageFault = (fault: ZipFault): string => FAULTS[fault];

/** One skill of a package. `name` is what to call it in a list, also when it cannot be read. */
export interface PackedSkill {
  name: string;
  read: SkillFileResult;
}

export type SkillPackageResult =
  /** At least one of `skills` can be read. `others` says the package held more files than the one skill's text. */
  | { ok: true; skills: PackedSkill[]; others: boolean }
  | { ok: false; message: string };

export const isSkillPackageName = (name: string): boolean => /\.(?:skill|zip)$/i.test(name);

/**
 * An entry's path as its parts, or undefined for one a sound package never has: absolute, with a drive, a backslash or a control
 * character, too long, or with a step up. Nothing is written, so such a name could do nothing here; it says who made the file.
 */
function pathParts(name: string): string[] | undefined {
  if (!name || name.length > MAX_PATH || name.startsWith("/") || /^[A-Za-z]:/.test(name) || name.includes("\\")) return undefined;
  for (const ch of name) if ((ch.codePointAt(0) ?? 0) < 0x20) return undefined;
  const parts = name.split("/").filter((p) => p && p !== ".");
  return parts.includes("..") ? undefined : parts;
}

/** What a computer adds by itself (`__MACOSX`, `.DS_Store`), and anything hidden: never looked at, and not worth a word. */
const hidden = (parts: readonly string[]) => parts.some((p) => p.startsWith(".") || p === "__MACOSX");

async function readEntry(bytes: Uint8Array, path: string, e: ZipEntry, cap: ZipCap): Promise<SkillFileResult> {
  // What the header claims can only refuse it early. Packed text is never much larger than the text, so that is a limit too.
  if (e.unpacked > SKILL_FILE_BYTES || e.size > SKILL_FILE_BYTES + 1024) return { ok: false, message: SKILL_FILE_WORDS.tooBig };
  try {
    const text = await unzipEntry(bytes, e, cap);
    if (text.length !== e.unpacked || crc32(text) !== e.crc) throw new ZipError("damaged");
    return readSkillText(path, new TextDecoder().decode(text));
  } catch (err) {
    // What this window cannot do is true of the whole package, not of one skill in it.
    if (!(err instanceof ZipError) || err.fault === "window") throw err;
    return { ok: false, message: skillPackageFault(err.fault) };
  }
}

/** Every skill in a package. `name` is the package's own file name: it names a skill that sits at the top with no folder. */
export async function readSkillPackage(name: string, bytes: Uint8Array): Promise<SkillPackageResult> {
  const refuse = (message: string): SkillPackageResult => ({ ok: false, message });
  if (!bytes.length) return refuse(SKILL_PACKAGE_WORDS.empty);
  if (bytes.length > SKILL_PACKAGE_BYTES) return refuse(SKILL_PACKAGE_WORDS.tooBig);
  try {
    const found = new Map<string, { path: string; entry: ZipEntry }>();
    let files = 0;
    for (const [entryName, entry] of zipIndex(bytes, MAX_ENTRIES)) {
      const parts = pathParts(entryName);
      if (!parts) return refuse(SKILL_PACKAGE_WORDS.names);
      if (hidden(parts) || entryName.endsWith("/")) continue;
      files++;
      // A link's content is a path to somewhere else, not a skill.
      if (entry.link || parts.length > MAX_FOLDERS + 1 || !/^skill\.(?:md|markdown)$/i.test(parts[parts.length - 1] ?? "")) continue;
      const folder = parts.slice(0, -1).join("/");
      const path = `${folder || name.replace(/\.[a-z0-9]+$/i, "")}/SKILL.md`;
      if (!found.has(folder)) found.set(folder, { path, entry });
    }
    if (!found.size) return refuse(SKILL_PACKAGE_WORDS.noSkill);
    if (found.size > SKILL_PACKAGE_SKILLS) return refuse(SKILL_PACKAGE_WORDS.tooManySkills);
    const cap: ZipCap = { entry: SKILL_FILE_BYTES, total: SKILL_FILE_BYTES * SKILL_PACKAGE_SKILLS, used: { n: 0 } };
    const skills: PackedSkill[] = [];
    for (const { path, entry } of found.values()) {
      const read = await readEntry(bytes, path, entry, cap);
      skills.push({ name: read.ok ? read.draft.name : skillName(nameFromPath(path), []), read });
    }
    const [first] = skills;
    if (skills.length === 1 && first && !first.read.ok) return refuse(first.read.message);
    if (!skills.some((k) => k.read.ok)) return refuse(SKILL_PACKAGE_WORDS.none);
    return { ok: true, skills: skills.sort((a, b) => a.name.localeCompare(b.name)), others: files > 1 };
  } catch (e) {
    return refuse(skillPackageFault(e instanceof ZipError ? e.fault : "damaged"));
  }
}
