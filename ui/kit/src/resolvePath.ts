// A path that a shell or a tool printed, as a full path on this computer: from the folder it ran in, on either system. Pure.
import { isWindowsPath, tidyPath } from "./nativePath";

/** Resolve a link's path against the session's folder and home. */
export function resolvePath(path: string, cwd: string, home = ""): string {
  if (isWindowsPath(path) || isWindowsPath(cwd)) return resolveWindows(path, tidyPath(cwd), home);
  if (path.startsWith("~/") && home) return home.replace(/\/+$/, "") + path.slice(1);
  if (path.startsWith("/")) return normalize(path);
  return normalize(`${cwd.replace(/\/+$/, "")}/${path}`);
}

/** The same for a session whose folder has a drive or a share: either slash in what was printed, backslashes in the answer. */
function resolveWindows(path: string, cwd: string, home: string): string {
  const full = isWindowsPath(path) ? path
    : /^~[\\/]/.test(path) && home ? `${home}\\${path.slice(2)}`
    : /^[\\/]/.test(path) ? `${/^(?:[A-Za-z]:|\\\\[^\\]+\\[^\\]+)/.exec(cwd)?.[0] ?? ""}\\${path.slice(1)}`
    : `${cwd}\\${path}`;
  const s = tidyPath(full);
  const root = /^(?:[A-Za-z]:\\|\\\\[^\\]+\\[^\\]+\\?)/.exec(s)?.[0] ?? "";
  const parts: string[] = [];
  for (const seg of s.slice(root.length).split("\\")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") parts.pop(); else parts.push(seg);
  }
  return `${root.replace(/\\?$/, "\\")}${parts.join("\\")}`;
}

function normalize(p: string): string {
  const parts: string[] = [];
  for (const s of p.split("/")) {
    if (!s || s === ".") continue;
    if (s === "..") parts.pop(); else parts.push(s);
  }
  return `/${parts.join("/")}`;
}
