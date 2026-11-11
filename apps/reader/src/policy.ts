// Workspace path rules: the same ones the Files app enforces (apps/files/src/policy.ts), kept as a small copy because
// apps are separate packages with no shared code. The Reader only ever reads, and only PDFs.
export const WORKSPACE = "${workspace}";

const blockedParts = new Set([".ssh", ".gnupg", ".aws", ".kube", "keychains", ".tokens", "tokens", "token", "credentials", ".credentials", ".password-store", ".docker"]);

/** A workspace-relative path; absolute escapes and any `..` are rejected. */
export function normalizePath(input: unknown, workspace = WORKSPACE): string {
  if (typeof input !== "string") throw new Error('"path" must be a string');
  if (input.includes("\0")) throw new Error("This path contains an invalid NUL byte.");
  let path = input.trim().replace(/\\/g, "/");
  const root = workspace.replace(/\\/g, "/").replace(/\/$/, "");
  if (path === root) path = "";
  else if (path.startsWith(`${root}/`)) path = path.slice(root.length + 1);
  else if (/^(\/|[a-z]:\/)/i.test(path)) throw new Error("Choose a PDF inside the active workspace.");
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") throw new Error("This path leaves the active workspace and is blocked.");
    parts.push(part);
  }
  return parts.join("/");
}

export function isBlockedPath(path: string): string | undefined {
  const parts = path.split("/").filter(Boolean).map((p) => p.toLowerCase());
  const leaf = parts.at(-1) ?? "";
  if (leaf.startsWith(".env") || leaf.endsWith(".pem") || leaf.endsWith(".key")) return "Secret or private-key files are blocked.";
  if (parts.some((p) => blockedParts.has(p))) return "Credential and token folders are blocked.";
  if (parts.some((p, i) => p === "application support" && parts[i + 1] === "mini")) return "Mini's private application data is blocked.";
  return undefined;
}

export const isPdfPath = (path: string) => /\.pdf$/i.test(path);

/** A safe, openable workspace PDF path or an error that says what is wrong in plain words. */
export function requirePdfPath(input: unknown, workspace = WORKSPACE): string {
  const path = normalizePath(input, workspace);
  if (!path) throw new Error("Choose a PDF file, not the workspace folder.");
  const blocked = isBlockedPath(path);
  if (blocked) throw new Error(`${path}: ${blocked}`);
  if (!isPdfPath(path)) throw new Error(`${path.split("/").at(-1)} is not a PDF. The Reader opens .pdf files.`);
  return path;
}

export const basename = (path: string) => path.slice(path.lastIndexOf("/") + 1) || path;
export const hostPath = (path: string) => `${WORKSPACE}/${path}`;
