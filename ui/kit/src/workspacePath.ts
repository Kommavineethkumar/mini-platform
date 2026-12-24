// Where a file named by its full path sits inside the workspace folder. An app never learns where that folder is on this
// computer: it only sees `${workspace}`. Other apps, a shell's output and an agent name files by their full path, though
// (`/Users/pat/mini/src/a.ts`, `C:\Users\pat\mini\src\a.ts`), and the same file has to be found from that. Pure: the one
// question it asks the host (`host.fs/stat`) is passed in, so a view and a headless worker use the same rule.
import { isWindowsPath, tidyPath } from "./nativePath";

/** The host puts the active workspace folder here. */
// biome-ignore lint/suspicious/noTemplateCurlyInString: the host's literal placeholder, not a template
export const WORKSPACE = "${workspace}";
/** A folder as a person writes it, the way the host takes one: `shop` is in the workspace folder; a full path, `~/…` and `${workspace}/…` stay. */
export const hostFolder = (cwd: string): string => (/^(?:\$\{|~(?:[\\/]|$))/.test(cwd) || isFullPath(cwd) ? cwd : `${WORKSPACE}/${cwd}`);
/** A folder name repeated more often than this in one path is not looked at further. */
const MAX_LOOKS = 8;

/** What `host.fs/stat` answers, as far as this needs it. */
export type FolderStat = (path: string) => Promise<{ exists?: boolean; kind?: string; name?: string | null } | null | undefined>;

/** A path from the top of this computer, not `${workspace}/…` and not a relative one. */
export const isFullPath = (p: string): boolean => p.startsWith("/") || isWindowsPath(p);

const same = (a: string, b: string): boolean => a.normalize("NFC").toLowerCase() === b.normalize("NFC").toLowerCase();

/**
 * The path inside the workspace folder of `full`, or null when it is not in there (or that can't be told). `""` is the folder itself.
 *
 * The host answers `stat` for the workspace folder and what is in it, and refuses everything else. So of the folders on the
 * way to the file that carry the workspace folder's name, the outermost one the host answers for is the workspace folder:
 * nothing above it is answered. A name in other letters is tried too, because it is the host that decides. The file itself need
 * not exist. A path with `..` in it is never followed.
 */
export async function insideWorkspace(full: string, stat: FolderStat): Promise<string | null> {
  if (!isFullPath(full) || full.includes("\0")) return null;
  const windows = isWindowsPath(full), tidy = windows ? tidyPath(full) : full;
  const share = windows && tidy.startsWith("\\\\");
  const parts = tidy.split(windows ? /[\\/]+/ : "/").filter((s) => s && s !== ".");
  if (parts.includes("..")) return null;
  // Refused, not there, or no answer at all: not a folder this app may look in.
  const ask = async (p: string) => { try { return await stat(p); } catch { return null; } };
  const root = await ask(WORKSPACE);
  if (!root?.name) return null;
  let looks = 0;
  for (const [i, part] of parts.entries()) {
    if (!same(part, root.name)) continue;
    if (++looks > MAX_LOOKS) return null;
    const folder = windows ? `${share ? "\\\\" : ""}${parts.slice(0, i + 1).join("\\")}` : `/${parts.slice(0, i + 1).join("/")}`;
    const st = await ask(folder);
    if (st?.kind === "dir" && st.exists !== false) return parts.slice(i + 1).join("/");
  }
  return null;
}
