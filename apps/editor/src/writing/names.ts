// The addresses and names the writing tools make: a link from one file to another, and what a pasted picture is called and
// which folder it goes in. Pure.
import { basename, dirname, extname } from "../paths";
import { localHref, resolveLink } from "../previewLinks";

/** An address as Markdown takes it between ( and ). */
const safe = (part: string): string => part.replace(/[%\s()<>#?[\]\\]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`);

/** `to` as `from` links to it, both from the workspace folder: "../plan.md". */
export function linkTo(from: string, to: string): string {
  const a = dirname(from).split("/").filter(Boolean), b = to.split("/").filter(Boolean);
  let same = 0;
  while (same < a.length && same < b.length - 1 && a[same] === b[same]) same++;
  return [...a.slice(same).map(() => ".."), ...b.slice(same).map(safe)].join("/");
}

const PICTURE = /\.(png|jpe?g|gif|webp|avif|svg)$/i;
export const isPicture = (path: string): boolean => PICTURE.test(path);
export const isPage = (path: string): boolean => /\.(md|markdown|mdx)$/i.test(path);

/** The words of a link to a file: its name, without what kind it is for a page or a picture. */
export const wordsFor = (path: string): string => { const name = basename(path); return (isPage(path) || isPicture(path) ? name.slice(0, -extname(name).length - 1) || name : name).replace(/([\\[\]])/g, "\\$1"); };

const KINDS: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/avif": "avif", "image/svg+xml": "svg" };
/** What a picture file ends in, or null for a kind that a page cannot show. */
export const pictureKind = (file: { type: string; name: string }): string | null => KINDS[file.type.toLowerCase()] ?? (file.type ? null : PICTURE.exec(file.name)?.[1]?.toLowerCase() ?? null);

/** Names a clipboard gives, which say nothing. */
const NOTHING = /^(?:image|img|unnamed|unknown|blob|clipboard|picture|pasted.*|)$/i;
const plain = (s: string): string => s.normalize("NFC").replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/-{2,}/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, 60);

/** A free name for a picture: its own, or the file's it goes in, counted on where that is taken. */
export function pictureName(file: string, kind: string, doc: string, taken: ReadonlySet<string>): string {
  const own = file.replace(/\.[^.]*$/, "").trim(), page = basename(doc).replace(/\.[^.]*$/, "");
  const named = !NOTHING.test(own), stem = (named ? plain(own) : plain(page)) || "picture";
  for (let n = named ? 0 : 1; ; n++) { const name = `${stem}${n ? `-${n}` : ""}.${kind}`; if (!taken.has(name.toLowerCase())) return name; }
}

/** Folders people keep pictures in, most usual first. */
const FOLDERS = ["images", "assets", "img", "pictures", "media", "attachments", "screenshots"];
/**
 * The folder, from the workspace's, that a new picture goes in: the one the text's last picture is in, else one that is there
 * for pictures beside the file, else a new "images" there.
 */
export function pictureFolder(doc: string, text: string, beside: readonly string[]): string {
  let last: string | null = null;
  for (const m of text.matchAll(/!\[[^\]\n]*\]\(\s*<?([^\s<>()]+)/g)) {
    const href = localHref(m[1] ?? ""), to = href ? resolveLink(doc, href) : null;
    if (to?.path && isPicture(to.path)) last = dirname(to.path);
  }
  if (last !== null) return last;
  const here = dirname(doc), had = FOLDERS.map((f) => beside.find((b) => b.toLowerCase() === f)).find(Boolean) ?? "images";
  return here ? `${here}/${had}` : had;
}
