// How a path, a file name and a line ending read on the computer Mini runs on. Pure and import-free, so an app's worker can bundle it
// (`@mini/kit/src/nativePath`). A path says by itself which kind it is (a drive letter or `\\server` is Windows), so the
// path helpers need no platform; the file-name rules differ by platform and take it as an argument.
//
// Hosts on Windows report canonical paths, which carry the `\\?\` prefix, and shells such as Git Bash report `/C:/Users/…`.
// Both are right for a program and wrong for a person.

/** A drive (`C:\`, `C:/`, `C:`), a share (`\\server\share`) or the long form of either (`\\?\C:\`, `\\?\UNC\server\share`). */
export const isWindowsPath = (p: string): boolean => /^[A-Za-z]:(?:[\\/]|$)/.test(p) || /^\\\\[^\\]/.test(p) || /^\/[A-Za-z]:(?:\/|$)/.test(p);

/**
 * The path as Explorer writes it: no `\\?\` prefix, no `/` before the drive, one kind of slash, none doubled. Any other path
 * (`/Users/pat`, `src/app.ts`, `~/code`) is returned as it is.
 */
export function tidyPath(p: string): string {
  if (!isWindowsPath(p)) return p;
  let s = p.replace(/^\\\\[?.]\\UNC\\/i, "\\\\").replace(/^\\\\[?.]\\/, "");
  if (/^\/[A-Za-z]:/.test(s)) s = s.slice(1);
  const share = /^[\\/]{2}/.test(s);
  s = s.replace(/[\\/]+/g, "\\");
  if (share) return `\\${s}`;
  s = s.charAt(0).toUpperCase() + s.slice(1);
  return s.length === 2 ? `${s}\\` : s;
}

/** The last name in a path (`C:\Users\pat\mini` and `/home/pat/mini` both give `mini`); a root gives itself (`C:\`, `/`). */
export function pathName(p: string): string {
  const s = tidyPath(p);
  const parts = isWindowsPath(s) ? s.split(/[\\/]+/) : s.split("/");
  const last = parts.filter(Boolean).pop() ?? s;
  return /^[A-Za-z]:$/.test(last) ? `${last}\\` : last;
}

/** The path with the home folder written `~`, as each system's shells take it (`~\code`, `~/code`). */
export function tildePath(p: string, home?: string | null): string {
  const s = tidyPath(p);
  if (!home) return s;
  const h = tidyPath(home).replace(/[\\/]+$/, "");
  if (!h) return s;
  const win = isWindowsPath(s);
  const same = win ? s.slice(0, h.length).toLowerCase() === h.toLowerCase() : s.startsWith(h);
  if (!same) return s;
  const rest = s.slice(h.length);
  return rest === "" || rest.startsWith(win ? "\\" : "/") ? `~${rest}` : s;
}

/** An example path in a field, written for this platform: `~/projects/mini` reads `C:\Users\you\projects\mini` on Windows. */
export const examplePath = (unix: string, platform: string): string =>
  platform === "windows" ? unix.replace(/^(?:~|\/Users\/(?:you|me))(?=\/|$)/, "C:\\Users\\you").replace(/\//g, "\\") : unix;

/** What "Copy as path" in Explorer puts on the clipboard has quotes around it; a path field takes the path inside them. */
export const unquotePath = (p: string): string => {
  const m = /^\s*"([^"]+)"\s*$/.exec(p);
  return m?.[1] && isWindowsPath(m[1]) ? m[1] : p;
};

// ---------------------------------------------------------------- file names

const DEVICE = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\..*)?$/i;
const REFUSED = /[<>:"/\\|?*\p{Cc}]/u;

/** Why this platform would refuse a file or folder name, in a sentence for a person, or null when it takes it. */
export function fileNameProblem(name: string, platform: string): string | null {
  if (platform !== "windows") return null;
  const bad = REFUSED.exec(name);
  if (bad) return /\p{Cc}/u.test(bad[0]) ? "Windows does not allow line breaks or hidden characters in a name." : `Windows does not allow ${bad[0]} in a name. Try a dash instead.`;
  if (/[. ]$/.test(name)) return "On Windows a name cannot end with a dot or a space.";
  if (DEVICE.test(name)) return `Windows keeps the name ${name.replace(/\..*$/, "").toUpperCase()} for itself. Pick another name.`;
  return null;
}

/** Files Explorer never shows (they carry the hidden and system marks there, which the host does not report): `desktop.ini` and the like. */
export const isSystemClutter = (name: string, platform: string): boolean =>
  platform === "windows" && /^(?:desktop\.ini|thumbs\.db|ntuser\.(?:dat|ini|pol).*|\$recycle\.bin|system volume information)$/i.test(name);

/**
 * CSV text as it should be saved here: Excel on Windows reads a CSV without a byte order mark in the old system code page, so
 * "Zoë" opens as "ZoÃ«". With the mark it reads UTF-8.
 */
export const csvForSaving = (csv: string, platform: string): string => (platform === "windows" && !csv.startsWith("\ufeff") ? `\ufeff${csv}` : csv);

// ---------------------------------------------------------------- line endings

/** Whether a file is written with Windows line endings (CRLF): most of its line ends are. */
export function usesCrlf(text: string): boolean {
  let crlf = 0, lf = 0;
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) if (i > 0 && text[i - 1] === "\r") crlf++; else lf++;
  return crlf > lf;
}

/**
 * Text from an editor (which holds `\n` only) as it goes back over `like`, what the file holds now: a file with Windows line
 * endings keeps them, so saving one word does not change every line of it. Everything else is written as given.
 */
export const keepLineEndings = (text: string, like: string, platform: string): string =>
  platform === "windows" && usesCrlf(like) ? text.replace(/\r\n?|\n/g, "\r\n") : text;
