// The name of what is kept for one PDF: by workspace and path. The host takes names of at most 512 bytes, and escaping writes one letter
// of a Hindi, Chinese or Russian file name as six or nine: a folder and a file with such names were already too long, and nothing could be kept
// for them. Those are written as they are, after a "/", which no escaped path holds; and one too long even so goes by a fingerprint, after a "#".
export const MOST_KEY = 512;
const size = (s: string): number => new TextEncoder().encode(s).length;
/** Two 32-bit hashes and the length: it tells paths apart. */
function short(path: string): string {
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (let i = 0; i < path.length; i++) { const c = path.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x85ebca6b); }
  return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0") + path.length.toString(16);
}
/** `path` as part of a name that has `room` bytes for it. */
export function pathPart(path: string, room: number): string {
  const plain = encodeURIComponent(path);
  return plain.length <= room ? plain : size(path) < room ? `/${path}` : `#${short(path)}`;
}
/** What every name of this workspace starts with. */
export const keysOf = (prefix: string, workspace: string): string => `${prefix}${encodeURIComponent(workspace)}:`;
export const pathKey = (prefix: string, workspace: string, path: string): string => { const mine = keysOf(prefix, workspace); return mine + pathPart(path, MOST_KEY - size(mine)); };
/** The path a name is for; null when it is another workspace's, or only a fingerprint. */
export function pathIn(prefix: string, workspace: string, key: string): string | null {
  const mine = keysOf(prefix, workspace), part = key.startsWith(mine) ? key.slice(mine.length) : "";
  if (!part || part.startsWith("#")) return null;
  try { return part.startsWith("/") ? part.slice(1) : decodeURIComponent(part); } catch { return null; }
}
