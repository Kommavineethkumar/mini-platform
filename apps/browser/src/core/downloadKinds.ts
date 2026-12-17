// The Downloads list's search and kind filters: which kind a file is (from its extension), and which rows a search keeps.
import type { Download } from "./downloads";

export type DownloadKind = "documents" | "images" | "media" | "archives" | "other";
export type DownloadFilter = "all" | Exclude<DownloadKind, "other">;

const EXTENSIONS: Record<Exclude<DownloadKind, "other">, string[]> = {
  documents: ["pdf", "doc", "docx", "odt", "rtf", "txt", "md", "csv", "tsv", "xls", "xlsx", "ods", "ppt", "pptx", "odp", "pages", "numbers", "key", "epub", "json", "xml", "html", "htm"],
  images: ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "tif", "tiff", "heic", "heif", "avif", "ico"],
  media: ["mp3", "wav", "flac", "aac", "m4a", "ogg", "oga", "opus", "mp4", "m4v", "mov", "webm", "mkv", "avi", "wmv"],
  archives: ["zip", "rar", "7z", "tar", "gz", "tgz", "bz2", "xz", "zst", "dmg", "iso", "pkg"],
};

/** The chips, in the order they show. */
export const DOWNLOAD_FILTERS: { id: DownloadFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "documents", label: "Documents" },
  { id: "images", label: "Images" },
  { id: "media", label: "Media" },
  { id: "archives", label: "Archives" },
];

/** The kind of a file, by the extension of its name (`report.PDF` is a document). */
export function downloadKind(name: string): DownloadKind {
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || dot === name.length - 1) return "other";
  const ext = name.slice(dot + 1).toLowerCase();
  for (const kind of Object.keys(EXTENSIONS) as (keyof typeof EXTENSIONS)[]) {
    if (EXTENSIONS[kind].includes(ext)) return kind;
  }
  return "other";
}

const hostOf = (url: string) => {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; }
};

/** A search matches the file name or the site it came from, ignoring case; an empty search matches everything. */
export function matchesDownloadSearch(d: Pick<Download, "name" | "url">, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return d.name.toLowerCase().includes(q) || hostOf(d.url).toLowerCase().includes(q);
}

/** How many rows each chip would show for this search. */
export function downloadFilterCounts(list: Pick<Download, "name" | "url">[], query: string): Record<DownloadFilter, number> {
  const counts: Record<DownloadFilter, number> = { all: 0, documents: 0, images: 0, media: 0, archives: 0 };
  for (const d of list) {
    if (!matchesDownloadSearch(d, query)) continue;
    counts.all++;
    const kind = downloadKind(d.name);
    if (kind !== "other") counts[kind]++;
  }
  return counts;
}

export function filterDownloads<T extends Pick<Download, "name" | "url">>(list: T[], filter: DownloadFilter, query: string): T[] {
  if (filter === "all" && !query.trim()) return list;
  return list.filter(d => matchesDownloadSearch(d, query) && (filter === "all" || downloadKind(d.name) === filter));
}

/** The empty state for a filter that keeps nothing. */
export function emptyFilterTitle(filter: DownloadFilter, query: string): string {
  const label = DOWNLOAD_FILTERS.find(f => f.id === filter)?.label.toLowerCase() ?? "downloads";
  const q = query.trim();
  if (q) return filter === "all" ? `No downloads match “${q}”` : `No ${label} match “${q}”`;
  return `No ${label} in your downloads`;
}
