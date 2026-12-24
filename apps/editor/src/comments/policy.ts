// Comments on a line (Labs, `labsComments`): which files may have comments at all. A comment quotes its lines to the whole team,
// so a file that holds keys or passwords never has any: not offered here, and one that arrives for such a file is not shown.
import { looksSecret } from "@mini/types/callLine";
import { relPath } from "../paths";

/** The folders Files keeps closed (apps/files/src/policy.ts). */
const CLOSED = new Set([".ssh", ".gnupg", ".aws", ".kube", "keychains", ".tokens", "tokens", "token", "credentials", ".credentials", ".password-store", ".docker", ".git"]);
const SECRET_NAME = /^(?:\.env.*|\.netrc|_netrc|\.npmrc|\.pgpass|\.git-credentials|id_(?:rsa|dsa|ecdsa|ed25519)|credentials(?:\.(?:json|csv|ya?ml|ini|txt))?|secrets?(?:\.(?:json|ya?ml|toml|ini|txt))?|.*\.(?:pem|key|p12|pfx|jks|keystore|ppk))$/;

/** The longest path kept with a comment. */
export const MAX_PATH = 1_000;

/** Whether the file is one that holds secrets, by its name or its folder. */
export function holdsSecrets(path: string): boolean {
  const parts = path.split("/").filter(Boolean).map((p) => p.toLowerCase()), leaf = parts.at(-1) ?? "";
  return SECRET_NAME.test(leaf) || parts.some((p, i) => CLOSED.has(p) || (p === ".config" && parts[i + 1] === "gcloud"));
}

/** Whether `path` is a clean path inside the workspace folder that may have comments. Also what a path from a teammate must be. */
export function mayHaveComments(path: unknown): path is string {
  if (typeof path !== "string" || !path || path.length > MAX_PATH || path.startsWith("draft:") || path.startsWith("~") || path !== path.trim()) return false;
  for (let i = 0; i < path.length; i++) if (path.charCodeAt(i) < 32 || path.charCodeAt(i) === 127) return false;
  try { if (relPath(path) !== path) return false; } catch { return false; }
  return !holdsSecrets(path);
}

/** The same file by a name two computers may spell differently (a Mac can write é as two characters). */
export const pathKey = (path: string): string => path.normalize("NFC");

const SECRET_LINE = /(?:pass(?:word|wd|phrase)?|secret|api[_-]?key|access[_-]?key|private[_-]?key|token|credential)s?["'\]]*\s*[:=]\s*["'`]?[^\s"'`,;)]{6,}|-----BEGIN [A-Z ]*PRIVATE KEY/i;
/** Whether a line looks as if it held a password or a key. Such a line is never sent as one around a comment, and quoting it is warned about. */
export const mayHoldSecret = (line: string): boolean => SECRET_LINE.test(line.slice(0, 2_000)) || line.slice(0, 2_000).split(/[\s"'`,;:=()[\]{}<>]+/).some((w) => looksSecret(w));
