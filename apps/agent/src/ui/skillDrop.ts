// The skill among the things a person dropped or picked: a Markdown file, a folder with a `SKILL.md` in it, or a package
// (`.skill`, `.zip`; core/skillPackage.ts). Finding it reads no file (names only), so a drop of anything else stays the composer's own business. `takeSkillDrop` must be called
// while the drop event is running: the browser empties the list of dropped things right after.
import { SKILL_PACKAGE_BYTES, SKILL_PACKAGE_WORDS, isSkillPackageName, readSkillPackage, type SkillPackageResult } from "../core/skillPackage";
import { SKILL_FILE_BYTES, SKILL_FILE_WORDS, isSkillFileName, readSkillText, type SkillFileResult } from "../core/skillFile";

/** For the file picker of "Add a skill". */
export const SKILL_ACCEPT = ".md,.markdown,.skill,.zip,text/markdown,application/zip";

/** A file and, when it came in a folder, the path it had there (`before-after/SKILL.md`). */
export interface FoundSkill {
  file: File;
  path: string;
  /** The folder it was in held other files or folders too: only the instructions are taken. */
  others?: boolean;
}

interface Entry {
  readonly isFile: boolean;
  readonly isDirectory: boolean;
  readonly name: string;
  file?(ok: (f: File) => void, fail: (e: unknown) => void): void;
  createReader?(): { readEntries(ok: (list: Entry[]) => void, fail: (e: unknown) => void): void };
}

type Dropped = { files?: ArrayLike<File> | null; items?: ArrayLike<DataTransferItem> | null } | null | undefined;

const isSkillMd = (name: string) => /^skill\.(?:md|markdown)$/i.test(name);

/** The first page of a folder's entries (browsers give up to 100): a skill's folder is small, and nothing below it is opened. */
const listing = (dir: Entry) => new Promise<Entry[]>((ok, fail) => {
  const reader = dir.createReader?.();
  if (reader) reader.readEntries(ok, fail);
  else ok([]);
});
const fileOf = (entry: Entry) => new Promise<File>((ok, fail) => {
  if (entry.file) entry.file(ok, fail);
  else fail(new Error("not a file"));
});

/**
 * What a drop holds that may be a skill: undefined when nothing does (so the caller treats the drop as before), else the
 * file once it is found. One skill at a time: each is read by a person before it is saved.
 */
export function takeSkillDrop(src: Dropped): Promise<FoundSkill | undefined> | undefined {
  if (!src) return undefined;
  const folders: Entry[] = [];
  for (const item of Array.from(src.items ?? [])) {
    if (item?.kind !== "file") continue;
    const entry = (item as { webkitGetAsEntry?(): Entry | null }).webkitGetAsEntry?.();
    if (entry?.isDirectory) folders.push(entry);
  }
  const files = Array.from(src.files ?? []).filter((f) => f);
  // A dropped folder is among the files too, under its own name, and has no bytes: `tools.zip` can be a folder's name.
  const plain = files.find((f) => isSkillFileName(f.name ?? "")) ?? files.find((f) => isSkillPackageName(f.name ?? "") && !folders.some((d) => d.name === f.name));
  if (plain) return Promise.resolve({ file: plain, path: plain.name });
  const folder = folders[0];
  if (!folder) return undefined;
  return (async () => {
    const inside = await listing(folder);
    const entry = inside.find((e) => e.isFile && isSkillMd(e.name));
    if (!entry) return undefined;
    return { file: await fileOf(entry), path: `${folder.name}/${entry.name}`, ...(inside.length > 1 ? { others: true } : {}) };
  })().catch(() => undefined);
}

/** Read the file as a skill. The size is checked before a byte is read. */
export async function readSkillFile(found: Pick<FoundSkill, "file" | "path">): Promise<SkillFileResult> {
  if (found.file.size > SKILL_FILE_BYTES) return { ok: false, message: SKILL_FILE_WORDS.tooBig };
  try {
    return readSkillText(found.path, await found.file.text());
  } catch {
    return { ok: false, message: "This file could not be read." };
  }
}

/** Read what was found: one skill, or every skill of a package. The size is checked before a byte is read. */
export async function readFoundSkill(found: FoundSkill): Promise<SkillPackageResult> {
  if (!isSkillPackageName(found.file.name)) {
    const read = await readSkillFile(found);
    return read.ok ? { ok: true, skills: [{ name: read.draft.name, read }], others: !!found.others } : read;
  }
  if (found.file.size > SKILL_PACKAGE_BYTES) return { ok: false, message: SKILL_PACKAGE_WORDS.tooBig };
  try {
    return await readSkillPackage(found.file.name, new Uint8Array(await found.file.arrayBuffer()));
  } catch {
    return { ok: false, message: "This package could not be read." };
  }
}
