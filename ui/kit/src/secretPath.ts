// Files that may hold passwords or keys, by their path. One rule for the apps that list, share or hand on files (Editor, Agent). Pure.

/** Names that hold passwords or keys in any folder (lower case). */
const SECRET_NAME = /^(?:\.env.*|\.netrc|_netrc|\.npmrc|\.pgpass|\.git-credentials|id_(?:rsa|dsa|ecdsa|ed25519)|credentials(?:\.(?:json|csv|ya?ml|ini|txt))?|secrets?(?:\.(?:json|ya?ml|toml|ini|txt))?|.*\.(?:pem|key|p12|pfx|jks|keystore|ppk))$/;
/** The widest rule by name alone: for what goes to other people, and for what is about to be committed. */
export const secretName = (path: string): boolean => SECRET_NAME.test(path.slice(path.lastIndexOf("/") + 1).toLowerCase());

const FOLDERS = new Set([
  ".ssh", ".gnupg", ".aws", ".kube", "keychains", ".tokens", "tokens", "token",
  "credentials", ".credentials", ".password-store", ".docker",
]);
/** A folder in another one. */
const PLACES: readonly (readonly string[])[] = [
  [".config", "gcloud"], ["library", "keychains"], ["application support", "mini"],
  ["appdata", "roaming", "mini"], [".local", "share", "mini"],
];

/** The same rule as the Files app's own (apps/files/src/policy.ts `pathSafety`), which the apps' tests hold this one to. */
export function maySecret(path: string): boolean {
  const parts = path.split("/").filter(Boolean).map((p) => p.toLowerCase()), leaf = parts[parts.length - 1] ?? "";
  return leaf.startsWith(".env") || leaf.endsWith(".pem") || leaf.endsWith(".key")
    || parts.some((p, i) => FOLDERS.has(p) || PLACES.some((place) => place.every((name, k) => parts[i + k] === name)));
}
