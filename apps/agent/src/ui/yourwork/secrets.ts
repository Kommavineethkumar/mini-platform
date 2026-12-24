// Files that may hold passwords or keys, by their path: named among what changed, never read or offered from here. The same rule as
// the Files app's own (apps/files/src/policy.ts `pathSafety`), which a test holds this one to.

const FOLDERS = new Set([
  ".ssh", ".gnupg", ".aws", ".kube", "keychains", ".tokens", "tokens", "token",
  "credentials", ".credentials", ".password-store", ".docker",
]);
/** A folder in another one. */
const PLACES: readonly (readonly string[])[] = [
  [".config", "gcloud"], ["library", "keychains"], ["application support", "mini"],
  ["appdata", "roaming", "mini"], [".local", "share", "mini"],
];

export function maySecret(path: string): boolean {
  const parts = path.split("/").filter(Boolean).map((p) => p.toLowerCase()), leaf = parts[parts.length - 1] ?? "";
  return leaf.startsWith(".env") || leaf.endsWith(".pem") || leaf.endsWith(".key")
    || parts.some((p, i) => FOLDERS.has(p) || PLACES.some((place) => place.every((name, k) => parts[i + k] === name)));
}
