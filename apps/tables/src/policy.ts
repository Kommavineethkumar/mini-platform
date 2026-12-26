// Workspace path rules: the ones Files and Reader enforce (apps/files/src/policy.ts), kept as a small copy because apps are separate
// packages. Tables only ever touches table files, and a temporary file of its own beside the one it saves (disk.ts).
export const WORKSPACE = "${workspace}";

const BLOCKED = new Set([".ssh", ".gnupg", ".aws", ".kube", "keychains", ".tokens", "tokens", "token", "credentials", ".credentials", ".password-store", ".docker"]);

/** A workspace-relative path; an absolute escape and any `..` are refused. */
export function normalizePath(input: unknown): string {
  if (typeof input !== "string" || !input) throw Object.assign(new Error("Choose a table file."), { code: "invalid_input" });
  if (/\p{Cc}/u.test(input)) throw Object.assign(new Error("This file's name has a character Mini cannot use."), { code: "invalid_input" });
  // A path is an exact name: trimming one could open another file.
  if (input !== input.trim()) throw Object.assign(new Error("This path starts or ends with a space. Choose the file from the list instead."), { code: "invalid_input" });
  let path = input.replace(/\\/g, "/");
  if (path.startsWith(`${WORKSPACE}/`)) path = path.slice(WORKSPACE.length + 1);
  else if (/^(\/|[a-z]:\/|~)/i.test(path)) throw Object.assign(new Error("This file is outside your workspace folder."), { code: "forbidden" });
  const parts = path.split("/").filter((p) => p && p !== ".");
  if (parts.includes("..")) throw Object.assign(new Error("This file is outside your workspace folder."), { code: "forbidden" });
  return parts.join("/");
}

/** Credentials, keys and environment files are never looked into, listed or written. */
export function isBlocked(path: string): boolean {
  const parts = path.split("/").filter(Boolean).map((p) => p.toLowerCase());
  const leaf = parts.at(-1) ?? "";
  if (leaf.startsWith(".env") || leaf.endsWith(".pem") || leaf.endsWith(".key")) return true;
  const after = (a: string, ...rest: string[]) => parts.some((p, i) => p === a && rest.every((r, n) => parts[i + 1 + n] === r));
  return parts.some((p) => BLOCKED.has(p)) || after(".config", "gcloud") || after("library", "keychains")
    || after("application support", "mini") || after("appdata", "roaming", "mini") || after(".local", "share", "mini");
}

export const isTablePath = (path: string): boolean => /\.(csv|tsv|xlsx)$/i.test(path);
export const basename = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
export const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf("/")));
export const joinPath = (folder: string, name: string): string => (folder ? `${folder}/${name}` : name);
export const hostPath = (path: string): string => (path ? `${WORKSPACE}/${path}` : WORKSPACE);

const OTHER_SHEETS = /\.(xls|xlsm|xlsb|ods|numbers)$/i;
/** Why a file with this name does not open, in words; "" when it may. */
export const wrongKind = (name: string): string => (isTablePath(name) ? "" : OTHER_SHEETS.test(name)
  ? `Tables opens Excel files that end in .xlsx, and CSV files. Save ${name} as one of those first.`
  : `${name} is not a table. Tables opens files that end in .xlsx, .csv or .tsv.`);

/** A table file of the workspace, or an error that says in plain words what is wrong. */
export function requireTable(input: unknown): string {
  const path = normalizePath(input);
  if (isBlocked(path)) throw Object.assign(new Error("Mini does not open files where passwords and keys are kept."), { code: "forbidden" });
  const wrong = wrongKind(basename(path));
  if (wrong) throw Object.assign(new Error(wrong), { code: "invalid_input" });
  return path;
}

/** As many letters from the front as fit in so many bytes: 80 Chinese ones are longer on disk than `copyName` lets a name be. */
export function inBytes(s: string, most: number): string {
  const letters = [...s], size = new TextEncoder();
  let n = 0;
  const end = letters.findIndex((c) => { n += size.encode(c).length; return n > most; });
  return end < 0 ? s : letters.slice(0, end).join("").trimEnd();
}
/** A name for a copy as the person typed it, with the ending of the file it is a copy of. */
export function copyName(typed: string, like: string): string {
  const name = typed.trim(), end = /\.[a-z]+$/i.exec(like)?.[0] ?? ".csv";
  if (!name) throw Object.assign(new Error("Give the copy a name."), { code: "invalid_input" });
  if (/[\\/]/.test(name)) throw Object.assign(new Error("A name cannot contain / or \\."), { code: "invalid_input" });
  if (/[\p{Cc}<>:"|?*]/u.test(name)) throw Object.assign(new Error('A name cannot contain < > : " | ? or *.'), { code: "invalid_input" });
  if (name.startsWith(".")) throw Object.assign(new Error("A name cannot start with a full stop."), { code: "invalid_input" });
  const full = name.toLowerCase().endsWith(end.toLowerCase()) ? name : `${name}${end}`;
  if (new TextEncoder().encode(full).length > 200) throw Object.assign(new Error("This name is too long."), { code: "invalid_input" });
  if (isBlocked(full)) throw Object.assign(new Error("Choose another name. Mini keeps this one for passwords and keys."), { code: "invalid_input" });
  return full;
}
/** "Orders.csv" → "Orders copy.csv". */
export const suggestCopy = (name: string): string => name.replace(/(\.[a-z]+)?$/i, (end) => ` copy${end}`);
