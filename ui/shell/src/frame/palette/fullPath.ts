// A file or folder pasted by its full place on this computer ("/Users/pat/plans/a.md:12", "~/plans", "file:///…"), read as the
// same path inside the workspace. Pure. Only what lies inside the workspace's folder is read into anything: a path to anywhere
// else stays the words it is, so nothing outside is ever asked for or listed.

const LONGEST = 1000;
/** The place in a file that a compiler or an editor writes after its name: ":12", ":12:5", "#L12". */
const LINE = /(?::\d{1,7}(?::\d{1,7})?:?|#L\d{1,7}(?:-L?\d{1,7})?)$/;
const DRIVE = /^[a-z]:[\\/]/i;
/** The folders a home folder is in. */
const HOME = /^(?:[a-z]:)?\/(?:users|home)\/[^/]+(?=\/|$)|^\/root(?=\/|$)/i;

/** One way to write a folder's place: forward slashes and none at the end. Windows names count the same in any case. */
const tidy = (p: string): string => (DRIVE.test(p) || p.startsWith("~\\") ? p.replace(/\\/g, "/") : p).replace(/\/+/g, "/").replace(/\/$/, "");
const same = (a: string, b: string, anyCase: boolean): boolean => { const [x, y] = [a.normalize("NFC"), b.normalize("NFC")]; return x === y || (anyCase && x.toLowerCase() === y.toLowerCase()); };

/** The full path in what was pasted, or null when it is not one: quotes, "file://" and a shell's escaped spaces taken off. */
function fullPath(typed: string): string | null {
  let t = typed.trim();
  if (!t || t.length > LONGEST || /[\p{Cc}]/u.test(t)) return null;
  t = /^(["'`])(.+)\1$/.exec(t)?.[2] ?? t;
  const url = /^file:\/\/(?:localhost)?(\/.*)$/i.exec(t)?.[1];
  if (url) {
    try { t = decodeURIComponent(url).replace(/^\/(?=[a-z]:\/)/i, ""); } catch { return null; }
    if (/[\p{Cc}]/u.test(t)) return null;
  } else if (/^[/~]/.test(t) && !t.startsWith("~\\")) t = t.replace(/\\(?=[ ()'"&[\]])/g, "");
  return /^\//.test(t) || /^~[\\/]/.test(t) || DRIVE.test(t) ? tidy(t) : null;
}

/** `typed` as a path from the top of the workspace ("/src/a.ts", "/" for its own folder), or null when it is not a full path to something in `folder`. */
export function insideFolder(typed: string, folder: string | undefined): string | null {
  const root = folder ? tidy(folder.trim()) : "";
  let path = root.length > 1 ? fullPath(typed) : null;
  if (!path) return null;
  if (path.startsWith("~") !== root.startsWith("~")) {
    const home = HOME.exec(path.startsWith("~") ? root : path)?.[0];
    if (!home) return null;
    path = path.startsWith("~") ? home + path.slice(1) : `~${path.slice(home.length)}`;
  }
  const head = path.slice(0, root.length), rest = path.slice(root.length).replace(LINE, "");
  // On a Mac and on Windows a folder's name is the same in any letters.
  if (!same(head, root, /^(?:[a-z]:|\/Users\/|~)/i.test(root)) || (rest && !rest.startsWith("/"))) return null;
  return rest.split("/").some((s) => s === ".." || s === ".") ? null : rest || "/";
}
