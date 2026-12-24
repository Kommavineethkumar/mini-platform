// "It worked before": files that a project leaves out by itself (.gitignore) and what tools write beside the code are not changes a
// person made. The rules of a .gitignore as git reads them, for the forms people write. Pure.

interface Rule { not: boolean; dirOnly: boolean; test: RegExp }
/** The rules of one file, in `dir`. */
export interface Rules { dir: string; rules: readonly Rule[] }

function toRegExp(glob: string, anchored: boolean): RegExp | null {
  let out = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i] ?? "";
    if (c === "*") {
      if (glob[i + 1] !== "*") { out += "[^/]*"; continue; }
      const open = i === 0 || glob[i - 1] === "/", next = glob[i + 2];
      if (open && next === "/") { out += "(?:.*/)?"; i += 2; }
      else if (open && next === undefined) { out += ".+"; i++; }
      else { out += "[^/]*"; i++; }
    } else if (c === "?") out += "[^/]";
    else if (c === "[") {
      const end = glob.indexOf("]", i + 2);
      if (end < 0) { out += "\\["; continue; }
      const body = glob.slice(i + 1, end).replace(/\\/g, "\\\\");
      out += `[${body.startsWith("!") ? `^${body.slice(1)}` : body}]`;
      i = end;
    } else if (c === "\\" && i + 1 < glob.length) out += (glob[++i] ?? "").replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
    else out += c.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
  }
  try { return new RegExp(`^${anchored ? "" : "(?:.*/)?"}${out}$`); } catch { return null; }
}

export function readIgnore(text: string, dir: string): Rules {
  const rules = text.split(/\r?\n/).flatMap((raw): Rule[] => {
    let line = raw.replace(/(?<!\\)\s+$/, "");
    if (!line || line.startsWith("#")) return [];
    const not = line.startsWith("!");
    if (not) line = line.slice(1);
    const dirOnly = line.endsWith("/");
    if (dirOnly) line = line.slice(0, -1);
    const anchored = line.includes("/");
    const test = toRegExp(line.replace(/^\//, ""), anchored);
    return test && line ? [{ not, dirOnly, test }] : [];
  });
  return { dir, rules };
}

/** Whether these rules (the outermost folder's first) leave `path` out: the last one that speaks of it decides. */
export function isIgnored(all: readonly Rules[], path: string, isDir: boolean): boolean {
  for (let i = all.length - 1; i >= 0; i--) {
    const at = all[i];
    if (!at || (at.dir && !path.startsWith(`${at.dir}/`))) continue;
    const rel = at.dir ? path.slice(at.dir.length + 1) : path;
    for (let k = at.rules.length - 1; k >= 0; k--) { const r = at.rules[k]; if (r && (isDir || !r.dirOnly) && r.test.test(rel)) return !r.not; }
  }
  return false;
}

/** Folders that hold what was made or fetched, also where no .gitignore says so. Files that git knows count wherever they are. */
export const MADE_FOLDERS = new Set([".git", ".hg", ".svn", "node_modules", "target", "dist", ".next", ".nuxt", ".cache", ".turbo", "coverage", ".nyc_output", "__pycache__", ".venv", "venv", ".pytest_cache", ".mypy_cache", ".ruff_cache", ".tox", ".gradle", ".mini", ".mini-trash", ".mini-checkpoints"]);
/** What tools and editors leave beside a file. */
export const LEFT_BEHIND = /~$|^4913$|^\.DS_Store$|^\.eslintcache$|\.(?:log|tmp|temp|swp|swx|swo|tsbuildinfo|pyc|pyo|class|o)$/i;
