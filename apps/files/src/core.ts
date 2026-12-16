import { pathSafety } from "./policy";

export const MAX_PREVIEW_BYTES = 1_000_000;
const MAX_TABLE_PREVIEW_ROWS = 250;
export const MAX_FILE_BYTES = 2_000_000;
export const MAX_CHECKPOINT_TOTAL = 20_000_000;
export const MAX_CHECKPOINTS = 100;
export const CHECKPOINT_PREFIX = "files:checkpoint:";
export const SNAPSHOT_PREFIX = "files:snapshot:";
export const RECENT_KEY = "files:recent";
export const BOOKMARK_KEY = "files:bookmarks";

export type FileEntry = { path: string; name: string; kind: string; size: number; mtime: number | null; hidden: boolean; blocked: boolean; blockReason?: string };
export type Checkpoint = { id: string; path: string; hash: string; contentKey: string; size: number; createdAt: number; label: string };
export type Preview = { kind: "text" | "markdown" | "code" | "json" | "csv" | "html" | "image" | "pdf" | "binary" | "oversize"; /** For an agent reading the preview: where the content can be read. */ hint?: string; content?: string; outline?: string[]; rows?: string[][]; tree?: unknown; summary?: string; size: number; language?: string; /** The file's raw text when `content` is a rendering of it (JSON is pretty-printed, HTML is stripped). The editor works on this. */ source?: string };

const imageExt = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp"]);
const codeExt = new Set(["js", "jsx", "ts", "tsx", "rs", "py", "go", "c", "h", "cpp", "java", "css", "sh", "toml", "yaml", "yml"]);
const ext = (path: string) => {
  const name = path.split("/").at(-1) ?? "";
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
};
export const isPdf = (path: string) => ext(path) === "pdf";
export const isImage = (path: string) => imageExt.has(ext(path));

export function previewOf(path: string, text: string, size = new TextEncoder().encode(text).byteLength, max = MAX_PREVIEW_BYTES): Preview {
  const extension = ext(path);
  const safety = pathSafety(path);
  if (safety.blocked) return { kind: "binary", size, summary: safety.reason };
  if (imageExt.has(extension)) return { kind: "image", size, summary: `${extension.toUpperCase()} image · ${formatBytes(size)}` };
  // A PDF is not text: never decode it here (no 1 MB limit, no "binary" dead end). The Reader app reads it.
  if (extension === "pdf") return { kind: "pdf", size, summary: `PDF document · ${formatBytes(size)}`, hint: "Read it with the Reader app: reader.text.v1 or reader.outline.v1 with this path." };
  if (size > max) return { kind: "oversize", size, summary: `Preview limited to ${formatBytes(max)}.` };
  // The host rejects malformed UTF-8; a literal U+FFFD is valid text, not a decode failure.
  if (text.includes("\0")) return { kind: "binary", size, summary: `Binary file · ${formatBytes(size)}` };
  if (["csv", "tsv"].includes(extension)) {
    const rows = parseDelimited(text, extension === "tsv" ? "\t" : ",");
    const limited = rows.length > MAX_TABLE_PREVIEW_ROWS;
    return {
      kind: "csv", size, rows: rows.slice(0, MAX_TABLE_PREVIEW_ROWS),
      ...(limited ? { summary: `Showing the first ${MAX_TABLE_PREVIEW_ROWS} rows. More rows are in the file.` } : {}),
    };
  }
  if (["md", "markdown"].includes(extension)) return { kind: "markdown", size, content: text, outline: text.split("\n").filter((line) => /^#{1,6}\s/.test(line)).map((line) => line.replace(/^#{1,6}\s*/, "")).slice(0, 80) };
  if (extension === "json" || extension === "jsonc") {
    try { const tree = JSON.parse(text); return { kind: "json", size, tree, content: JSON.stringify(tree, null, 2), source: text }; }
    catch { return { kind: "code", size, content: text, language: "JSON" }; }
  }
  // "&amp;" is decoded last, so an escaped entity ("&amp;lt;") is decoded once and reads "&lt;".
  if (["html", "htm"].includes(extension)) return { kind: "html", size, source: text, content: text.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ").replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/gi, " ").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/\s+/g, " ").trim().replace(/&amp;/gi, "&") };
  return { kind: codeExt.has(extension) ? "code" : "text", size, content: text, ...(codeExt.has(extension) ? { language: extension.toUpperCase() } : {}) };
}

export function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false, rowStart = 0;
  for (let i = 0; i < text.length && rows.length <= MAX_TABLE_PREVIEW_ROWS; i++) {
    const c = text[i]!;
    if (quoted && c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
    else if (c === '"') quoted = !quoted;
    else if (c === delimiter && !quoted) { row.push(cell); cell = ""; }
    else if ((c === "\n" || c === "\r") && !quoted) {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = ""; rowStart = i + 1;
    } else cell += c;
  }
  // A final quoted empty cell still occupies a record even though its decoded text is empty.
  if (rowStart < text.length && rows.length <= MAX_TABLE_PREVIEW_ROWS) { row.push(cell); rows.push(row); }
  return rows;
}

export type RestoreReview = { path: string; currentHash: string | null };

export function contentHash(text: string): string {
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x85ebca6b); }
  return `${(a >>> 0).toString(16).padStart(8, "0")}${(b >>> 0).toString(16).padStart(8, "0")}`;
}

/** Bounded line diff for checkpoint review. It emits a unified-style, context-light patch. */
export function unifiedDiff(before: string, after: string, maxLines = 600): string {
  if (before.length + after.length > 200_000) return "Diff too large to display safely.";
  const a = before.split("\n", maxLines + 1), b = after.split("\n", maxLines + 1);
  if (a.length > maxLines || b.length > maxLines || a.length * b.length >= 360_000) return "Diff too large to display safely.";
  const table = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) table[i]![j] = a[i] === b[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
  const out = ["--- checkpoint", "+++ current"];
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { out.push(` ${a[i]}`); i++; j++; }
    else if (j < b.length && (i === a.length || table[i]![j + 1]! >= table[i + 1]![j]!)) out.push(`+${b[j++]}`);
    else out.push(`-${a[i++]}`);
    if (out.length > 1200) return `${out.slice(0, 1200).join("\n")}\n… diff truncated`;
  }
  return out.join("\n");
}

export const formatBytes = (bytes: number) => bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
export const fileIcon = (entry: Pick<FileEntry, "kind" | "name">) => entry.kind === "dir" ? "folder" : imageExt.has(ext(entry.name)) ? "image" : "file";

const toneCodeExt = new Set(["ts", "tsx", "js", "jsx", "mjs", "cjs", "rs", "py", "go", "rb", "java", "kt", "swift", "c", "h", "cpp", "cs", "sh", "css", "scss", "html", "vue", "svelte", "sql"]);
const dataExt = new Set(["json", "jsonc", "csv", "tsv", "yaml", "yml", "toml", "xml", "ini", "env", "lock"]);
const docExt = new Set(["md", "mdx", "txt", "rtf", "pdf", "doc", "docx", "org", "rst"]);
/** The colour family a row's badge is tinted with: folders, code, data, documents, images, everything else. */
export type FileTone = "folder" | "code" | "data" | "doc" | "image" | "file";
export const fileTone = (entry: Pick<FileEntry, "kind" | "name">): FileTone => {
  if (entry.kind === "dir") return "folder";
  const e = ext(entry.name);
  return imageExt.has(e) ? "image" : toneCodeExt.has(e) ? "code" : dataExt.has(e) ? "data" : docExt.has(e) ? "doc" : "file";
};

/** The outcome of `mini.intents.send` that matters here (the SDK's `IntentResult`, narrowed). */
export interface SendResult { ok: boolean; handler: string | null; status?: string }

type PdfHandoffOutcome = "opened" | "cancelled" | "pending" | "denied" | "unavailable" | "unconfirmed";

function handledIntent(result: SendResult | null): PdfHandoffOutcome {
  if (result?.ok === true) return "opened";
  const status = result?.status;
  if (status === "cancelled" || status === "pending" || status === "denied") return status;
  return result?.ok === false && result.handler === null && status === "none" ? "unavailable" : "unconfirmed";
}

/**
 * Try the older `open.pdf` only when the shell confirms that nobody handles `open.file`. A failed or lost reply does not
 * tell us whether a dispatch already happened.
 */
export async function handOffPdf(send: (req: { intent: string; data: Record<string, unknown> }) => Promise<SendResult | null>, hostPath: string): Promise<PdfHandoffOutcome> {
  try {
    const first = handledIntent(await send({ intent: "open.file", data: { path: hostPath, mime: "application/pdf" } }));
    return first === "unavailable" ? handledIntent(await send({ intent: "open.pdf", data: { path: hostPath } })) : first;
  } catch { return "unconfirmed"; }
}
