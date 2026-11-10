export const WORKSPACE = "${workspace}";

const blockedParts = new Set([
  ".ssh", ".gnupg", ".aws", ".kube", "keychains", ".tokens", "tokens", "token",
  "credentials", ".credentials", ".password-store", ".docker",
]);

/** Return a workspace-relative path, rejecting absolute escapes and all parent traversal. */
export function normalizePath(input: unknown, workspace = WORKSPACE): string {
  if (typeof input !== "string") throw new Error('"path" must be a string');
  if (input.includes("\0")) throw new Error("This path contains an invalid NUL byte.");
  let path = input.trim().replace(/\\/g, "/");
  const root = workspace.replace(/\\/g, "/").replace(/\/$/, "");
  if (path === root) path = "";
  else if (path.startsWith(`${root}/`)) path = path.slice(root.length + 1);
  else if (/^(\/|[a-z]:\/)/i.test(path)) throw new Error("Choose a path inside the active workspace.");
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") throw new Error("This path leaves the active workspace and is blocked.");
    parts.push(part);
  }
  return parts.join("/");
}

export type PathSafety = { blocked: boolean; secret: boolean; reason?: string };

/** Credentials, keys and environment files are never opened, searched, written or checkpointed. */
export function pathSafety(path: string): PathSafety {
  const parts = path.split("/").filter(Boolean).map((p) => p.toLowerCase());
  const leaf = parts.at(-1) ?? "";
  let reason: string | undefined;
  if (leaf.startsWith(".env") || leaf.endsWith(".pem") || leaf.endsWith(".key")) reason = "Secret or private-key files are blocked.";
  else if (parts.some((p) => blockedParts.has(p))) reason = "Credential and token folders are blocked.";
  else if (parts.some((p, i) => p === ".config" && parts[i + 1] === "gcloud")) reason = "Cloud credentials are blocked.";
  else if (parts.some((p, i) => p === "library" && parts[i + 1] === "keychains")) reason = "System keychains are blocked.";
  else if (parts.some((p, i) => p === "application support" && parts[i + 1] === "mini")) reason = "Mini's private application data is blocked.";
  else if (parts.some((p, i) => p === ".local" && parts[i + 1] === "share" && parts[i + 2] === "mini")) reason = "Mini's private application data is blocked.";
  return { blocked: !!reason, secret: !!reason, ...(reason ? { reason } : {}) };
}

export function requireSafePath(input: unknown, workspace = WORKSPACE): string {
  const path = normalizePath(input, workspace);
  const safety = pathSafety(path);
  if (safety.blocked) throw new Error(`${path || "This path"}: ${safety.reason}`);
  return path;
}
