// Code help (Labs, `labsCode`): between workspace-relative paths and the `file:` addresses a language program speaks in. Pure.
import { fileUrlPath } from "../paths";

export interface Folder { /** Absolute, with "/" between its parts and none at the end. */ abs: string; uri: string; /** Windows does not tell capitals apart. */ anyCase: boolean }

/** Only Windows writes "\" between folders; elsewhere it is a letter of a name. */
const slashes = (path: string): string => (/^(?:[a-zA-Z]:|\\\\)/.test(path) ? path.replace(/\\/g, "/") : path);
export function uriOf(abs: string): string {
  const p = slashes(abs);
  if (p.startsWith("//")) return `file:${p.split("/").map(encodeURIComponent).join("/")}`; // \\server\share
  return `file://${p.startsWith("/") ? "" : "/"}${p.split("/").map((part, i) => (i === 0 && /^[a-zA-Z]:$/.test(part) ? part : encodeURIComponent(part))).join("/")}`;
}
export function folderOf(root: string): Folder {
  const abs = slashes(root).replace(/(?<=.)\/+$/, "");
  return { abs, uri: uriOf(abs), anyCase: /^[a-zA-Z]:/.test(abs) || abs.startsWith("//") };
}
export const absOf = (folder: Folder, path: string): string => (path ? `${folder.abs === "/" ? "" : folder.abs}/${path}` : folder.abs);

/** The absolute path of an address, or the address itself when it is not a file's (a library inside an archive, say). */
export const absOfUri = (uri: string): string => {
  const share = /^file:\/\/([^/]+)(\/.*)$/.exec(uri);
  if (share && share[1]?.toLowerCase() !== "localhost") { try { return `//${share[1]}${decodeURIComponent(share[2] ?? "")}`; } catch { return uri; } }
  return fileUrlPath(uri) ?? uri;
};
/** The path inside the workspace folder, or null. */
export function pathOfUri(folder: Folder, uri: string): string | null {
  const abs = absOfUri(uri), base = folder.abs === "/" ? "/" : `${folder.abs}/`;
  const inside = folder.anyCase ? abs.toLowerCase().startsWith(base.toLowerCase()) : abs.startsWith(base);
  const rel = inside ? abs.slice(base.length) : "";
  return rel && !rel.split("/").some((part) => part === ".." || part === "." || part === "") ? rel : null;
}
