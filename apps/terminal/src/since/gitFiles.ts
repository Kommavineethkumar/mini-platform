// "It worked before": what git keeps about a project, read from its own files, because Terminal has no git of its own: the list of
// the files it knows (`.git/index`: each with its id, size and time), so that a file that is as git has it costs no reading at all.
// Nothing is written there. What can't be read makes a file count as changed since the commit, never as unchanged. Pure.

export interface Known { blob: string; size: number; /** Unix ms, of the last time git saw it. `whole`: git kept only the second. */ mtime: number; whole: boolean }

/** The files of an index of version 2, 3 or 4 by their path; null when it is something else. */
export function parseIndex(bytes: Uint8Array): Map<string, Known> | null {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), text = new TextDecoder();
  if (bytes.length < 32 || v.getUint32(0) !== 0x44495243) return null;
  const version = v.getUint32(4), count = v.getUint32(8), out = new Map<string, Known>();
  if (version < 2 || version > 4) return null;
  let at = 12, before = "";
  for (let i = 0; i < count; i++) {
    const start = at;
    if (at + 62 > bytes.length) return null;
    const sec = v.getUint32(at + 8), nsec = v.getUint32(at + 12), mode = v.getUint32(at + 24), size = v.getUint32(at + 36), flags = v.getUint16(at + 60);
    let blob = "";
    for (let k = at + 40; k < at + 60; k++) blob += (bytes[k] ?? 0).toString(16).padStart(2, "0");
    at += 62;
    if (flags & 0x4000) at += 2;
    let path: string;
    if (version === 4) {
      let b = bytes[at++] ?? 0, cut = b & 0x7f;
      while (b & 0x80 && at < bytes.length) { b = bytes[at++] ?? 0; cut = ((cut + 1) << 7) + (b & 0x7f); }
      const end = bytes.indexOf(0, at);
      if (end < 0) return null;
      // Counted in bytes, and a name may hold other letters.
      const had = new TextEncoder().encode(before), keep = had.length - cut;
      if (keep < 0) return null;
      const joined = new Uint8Array(keep + end - at);
      joined.set(had.subarray(0, keep)); joined.set(bytes.subarray(at, end), keep);
      path = text.decode(joined);
      at = end + 1;
    } else {
      const end = bytes.indexOf(0, at);
      if (end < 0) return null;
      path = text.decode(bytes.subarray(at, end));
      at = start + ((end - start + 8) & ~7);
    }
    before = path;
    // Ordinary files only, and none that is in conflict (it has several).
    if ((mode & 0xf000) === 0x8000 && !(flags & 0x3000)) out.set(path, { blob, size, mtime: sec * 1000 + Math.floor(nsec / 1e6), whole: nsec === 0 });
  }
  return out;
}

/** Whether the file is as git last saw it. `seen`: when the list itself was written; a file as young as that may have changed in the same moment. */
export const asGitHas = (k: Known | undefined, size: number, mtime: number, seen: number): k is Known =>
  !!k && k.size === size && (k.whole ? Math.floor(k.mtime / 1000) === Math.floor(mtime / 1000) : k.mtime === Math.floor(mtime)) && k.mtime < seen;

/** git's own id of these bytes as a file. */
export async function blobId(bytes: Uint8Array): Promise<string> {
  const head = new TextEncoder().encode(`blob ${bytes.length}\0`), all = new Uint8Array(head.length + bytes.length);
  all.set(head); all.set(bytes, head.length);
  return [...new Uint8Array(await crypto.subtle.digest("SHA-1", all))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export interface GitIo { read(path: string): Promise<string>; stat(path: string): Promise<{ exists?: boolean; kind?: string; mtime?: number }> }
export interface GitDirs { /** With `HEAD` and `index` in it. */ own: string; /** With the branches: another one in a second working folder. */ common: string }

const joined = (dir: string, to: string): string => {
  if (/^(?:\/|[A-Za-z]:[\\/])/.test(to)) return to;
  const parts = dir.split("/");
  for (const p of to.split("/")) if (p === "..") parts.pop(); else if (p && p !== ".") parts.push(p);
  return parts.join("/");
};
/** Where git keeps what it knows of the project at `top`; null when that is not in reach. */
export async function gitDirs(io: GitIo, top: string): Promise<GitDirs | null> {
  const dot = `${top}/.git`;
  try {
    const s = await io.stat(dot);
    if (s.exists === false) return null;
    if (s.kind === "dir") return { own: dot, common: dot };
    const to = /^gitdir: (.+)$/m.exec(await io.read(dot))?.[1];
    if (!to) return null;
    const own = joined(top, to.trim()), common = await io.read(`${own}/commondir`).then((t) => joined(own, t.trim()), () => own);
    return { own, common };
  } catch { return null; }
}

const ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
/** The commit the project is on; null before the first one, or when it can't be told. */
export async function headCommit(io: GitIo, at: GitDirs): Promise<string | null> {
  const read = (p: string) => io.read(p).then((t) => t.trim(), () => "");
  const head = await read(`${at.own}/HEAD`);
  if (ID.test(head)) return head;
  const ref = /^ref: (refs\/[^\s]+)$/.exec(head)?.[1];
  if (!ref || ref.includes("..")) return null;
  const loose = await read(`${at.common}/${ref}`);
  if (ID.test(loose)) return loose;
  const packed = (await read(`${at.common}/packed-refs`)).split("\n").find((l) => l.endsWith(` ${ref}`))?.split(" ")[0] ?? "";
  return ID.test(packed) ? packed : null;
}
