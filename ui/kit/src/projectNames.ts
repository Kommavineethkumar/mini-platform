// The small parts of projectScripts.ts that apps need before anything is read: the names of the files worth reading, a word for the
// shell, and the folders above a place. Apart from the readers, so that an app that only quotes a word does not carry those.

/** One word for the shell, or null when it can't be written safely there. */
export type Quote = (word: string) => string | null;

export const MAKEFILES = ["GNUmakefile", "makefile", "Makefile"]; // the order make looks in: it reads the first one only
export const JUSTFILES = ["justfile", "Justfile", ".justfile"];
export const PROJECT_FILES: readonly string[] = [
  "package.json", "deno.json", "deno.jsonc", ...MAKEFILES, ...JUSTFILES, "Cargo.toml", ".cargo/config.toml", "pyproject.toml", "tox.ini", "noxfile.py",
  "composer.json", "go.mod", "Rakefile",
];
/** Files longer than this are not a project's list of scripts. */
export const PROJECT_FILE_MAX = 512 * 1024;

/** Control characters, and those that make a line read as something else: direction overrides, zero-width and tag characters. */
export const ODD = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cs}]/u;

/** For sh, bash, zsh and ksh: in single quotes nothing is special, and a ' is closed, escaped and opened again. */
export const quoteWord: Quote = (word) => (!word || ODD.test(word) ? null : /^[A-Za-z0-9_@%+=:,./-]+$/.test(word) && !word.startsWith("=") ? word : `'${word.replace(/'/g, `'\\''`)}'`);

/** `rel` and the folders above it, up to the workspace folder (""): "a/b" gives "a/b", "a", "". */
export function foldersUp(rel: string): string[] {
  const parts = rel.split("/").filter(Boolean);
  return parts.map((_, n) => parts.slice(0, parts.length - n).join("/")).concat("");
}
