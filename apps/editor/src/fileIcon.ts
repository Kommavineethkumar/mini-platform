// The icon beside a file's name, so a list can be scanned by kind: code, writing, pictures, archives, and a plain sheet for the rest.
import type { IconName } from "@mini/kit";
import { extname, langOf } from "./paths";

const KINDS: [IconName, Set<string>][] = [
  ["doc", new Set(["md", "mdx", "markdown", "txt", "text", "rst", "adoc", "log", "csv", "tsv", "pdf", "doc", "docx", "odt", "rtf", "xls", "xlsx", "ods", "ppt", "pptx", "odp", "epub"])],
  ["image", new Set(["png", "jpg", "jpeg", "gif", "webp", "avif", "svg", "ico", "bmp", "tif", "tiff", "heic"])],
  ["box", new Set(["zip", "tar", "gz", "tgz", "bz2", "xz", "7z", "rar"])],
];

export function fileIcon(name: string): IconName {
  const ext = extname(name);
  return KINDS.find(([, exts]) => exts.has(ext))?.[0] ?? (langOf(name) ? "code" : "file");
}
