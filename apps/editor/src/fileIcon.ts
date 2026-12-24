// The icon beside a file's name, so a list can be scanned by kind: code, writing, pictures, and a plain sheet for the rest.
import type { IconName } from "@mini/kit";
import { extname } from "./paths";

const KINDS: [IconName, Set<string>][] = [
  ["doc", new Set(["md", "mdx", "markdown", "txt", "text", "rst", "adoc", "log", "csv", "tsv", "pdf"])],
  ["image", new Set(["png", "jpg", "jpeg", "gif", "webp", "avif", "svg", "ico", "bmp", "tif", "tiff", "heic"])],
  ["code", new Set(["js", "mjs", "cjs", "jsx", "ts", "mts", "cts", "tsx", "rs", "py", "rb", "go", "java", "kt", "swift", "c", "h", "cc", "cpp", "hpp", "cs", "php", "lua", "sh", "bash", "zsh", "fish", "ps1", "sql", "css", "scss", "less", "html", "htm", "xml", "vue", "svelte", "json", "jsonc", "yaml", "yml", "toml"])],
];

export function fileIcon(name: string): IconName {
  const ext = extname(name);
  return KINDS.find(([, exts]) => exts.has(ext))?.[0] ?? "file";
}
