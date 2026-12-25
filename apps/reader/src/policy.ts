// Workspace path rules: the same ones the Files app enforces (apps/files/src/policy.ts), kept as a small copy because
// apps are separate packages with no shared code. The Reader only ever reads, and only PDFs.
export const WORKSPACE = "${workspace}";

const blockedParts = new Set([".ssh", ".gnupg", ".aws", ".kube", "keychains", ".tokens", "tokens", "token", "credentials", ".credentials", ".password-store", ".docker"]);

/** A workspace-relative path; absolute escapes and any `..` are rejected. */
export function normalizePath(input: unknown, workspace = WORKSPACE): string {
  if (typeof input !== "string") throw Object.assign(new Error('"path" must be a string'), { code: "invalid_input" });
  if (input.includes("\0")) throw Object.assign(new Error("This path contains an invalid NUL byte."), { code: "invalid_input" });
  // A supplied path can be an exact filename. Trimming must not silently open another document.
  if (input !== input.trim()) throw Object.assign(new Error("This PDF path starts or ends with whitespace. Choose the file with Open file… instead."), { code: "invalid_input" });
  let path = input.replace(/\\/g, "/");
  const root = workspace.replace(/\\/g, "/").replace(/\/$/, "");
  if (path === root) path = "";
  else if (path.startsWith(`${root}/`)) path = path.slice(root.length + 1);
  else if (/^(\/|[a-z]:\/)/i.test(path)) throw Object.assign(new Error("Choose a PDF inside the active workspace."), { code: "invalid_input" });
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") throw Object.assign(new Error("This path leaves the active workspace and is blocked."), { code: "forbidden" });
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
  if (parts.some((p, i) => p === "appdata" && parts[i + 1] === "roaming" && parts[i + 2] === "mini")) return "Mini's private application data is blocked.";
  return undefined;
}

export const isPdfPath = (path: string) => /\.pdf$/i.test(path);

/** A safe, openable workspace PDF path or an error that says what is wrong in plain words. */
export function requirePdfPath(input: unknown, workspace = WORKSPACE): string {
  const path = normalizePath(input, workspace);
  if (!path) throw Object.assign(new Error("Choose a PDF file, not the workspace folder."), { code: "invalid_input" });
  const blocked = isBlockedPath(path);
  if (blocked) throw Object.assign(new Error(`${path}: ${blocked}`), { code: "forbidden" });
  if (!isPdfPath(path)) throw Object.assign(new Error(`${path.split("/").at(-1)} is not a PDF. The Reader opens .pdf files.`), { code: "invalid_input" });
  return path;
}

const names = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
/** Paths by name, a number read as one: paper-2 stands before paper-10. */
export const byPath = (a: string, b: string): number => names.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);
/** Files newest first. Those of the same minute came together, as in a copied folder, and stand by name. */
export const newestFirst = (a: { mtime: number }, b: { mtime: number }): number => Math.floor(b.mtime / 60_000) - Math.floor(a.mtime / 60_000);
export const basename = (path: string) => path.slice(path.lastIndexOf("/") + 1) || path;
export const hostPath = (path: string) => `${WORKSPACE}/${path}`;

export const PDF_MIME = "application/pdf";

/**
 * What a hand-off asks the Reader to open. Accepts the three shapes that reach the view: view params (`{ path, page }`),
 * the standard `open.file` intent (`{ path, mime? }`) and its `open.pdf` alias (`{ path }`), each possibly wrapped as `{ intent, data }`.
 * It only reads the fields; `session.openPath` applies `requirePdfPath`, so a non-PDF that arrives through `open.file` (the host does not
 * filter by type yet) ends in a plain "is not a PDF" notice instead of a blank pane.
 */
export function openTarget(raw: unknown): { path: string; page?: number } {
  const o = (raw && typeof raw === "object" ? raw : {}) as { path?: unknown; page?: unknown; data?: unknown };
  const d = (o.data && typeof o.data === "object" ? o.data : {}) as { path?: unknown; page?: unknown };
  const { path, page } = typeof o.path === "string" ? o : d;
  if (typeof path !== "string") return { path: "" };
  // An invalid page is no destination: open normally, and never mix one document's path with another's page.
  return { path, ...(typeof page === "number" && Number.isSafeInteger(page) && page > 0 ? { page } : {}) };
}

/** How long the params of a view opened to go back to a place mean that. A view keeps its params: started again later, it opens where the person was. */
export const PLACE_FRESH_MS = 60_000;
/** The params of another Reader view that opens `path` at the spot kept in it, or at its more place `more`. */
export const placeParams = (path: string, more?: string, now = Date.now()) => ({ path, place: { at: now, ...(more ? { more } : {}) } });
/** The place such params go back to, or null for any other params and for old ones. */
export function placeTarget(raw: unknown, now = Date.now()): { path: string; more?: string } | null {
  const { path, place } = (raw && typeof raw === "object" ? raw : {}) as { path?: unknown; place?: unknown };
  if (typeof path !== "string" || !path || !place || typeof place !== "object") return null;
  const { at, more } = place as { at?: unknown; more?: unknown };
  if (typeof at !== "number" || Math.abs(now - at) > PLACE_FRESH_MS) return null;
  return { path, ...(typeof more === "string" && /^[a-z0-9]{1,40}$/i.test(more) ? { more } : {}) };
}
