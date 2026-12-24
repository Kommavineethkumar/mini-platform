// Look inside a zip (Labs): the zip and the folders around it, through Mini's file access. A zip of any size can be looked into,
// because only the parts that are needed are read, 10 MB at most in one go, and what comes out is written the same way.
import { mini } from "@mini/sdk";
import { platformKind } from "@mini/kit";
import { toBase64 } from "../add/addFiles";
import { explain } from "../api";
import { tellOwn, wrote } from "../newhere/own";
import { joinPath, parentPath, pathSafety, WORKSPACE } from "../policy";
import { crc32, readZip, ZipProblem, type Source, type Zip } from "./format";
import { KEPT_DIR } from "../keepfolder/keep";
import type { HereSteps, Listed } from "./here";
import { layOut, stemOf, type Item, type Layout } from "./paths";
import type { PackSteps } from "./make";
import type { Goal } from "./unpack";

const at = (path: string) => path ? `${WORKSPACE}/${path}` : WORKSPACE;
const bytesOf = (base64: string) => { const bin = atob(base64), out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };
const base64 = (bytes: Uint8Array) => toBase64(bytes.slice().buffer);
async function read(path: string, offset: number, length: number): Promise<Uint8Array> { return bytesOf((await mini.fs.read(at(path), { encoding: "base64", offset, length: Math.min(length, 8 * 1024 * 1024) })).data); }
const list = async (folder: string): Promise<(Listed & { mtime?: number })[]> => (await mini.fs.list(at(folder))).map(({ name, kind, size, mtime }) => ({ name, kind, size, mtime }));

export interface OpenZip { path: string; source: Source; zip: Zip; layout: Layout }
export async function openZip(path: string): Promise<OpenZip> {
  const { blocked, reason } = pathSafety(path);
  if (blocked) throw new ZipProblem(reason);
  const now = await mini.fs.stat(at(path));
  if (now.exists === false || now.kind !== "file") throw new ZipProblem("It is no longer in this folder.");
  const source: Source = { size: now.size, read: (offset, length) => read(path, offset, length) };
  const zip = await readZip(source);
  return { path, source, zip, layout: layOut(zip.entries, platformKind()) };
}

export const packSteps: PackSteps = {
  list, read,
  names: async (folder) => (await mini.fs.list(at(folder))).map((entry) => entry.name),
  folder: async (path) => {
    const made = (await mini.cap<{ created?: boolean }>("host.fs", "mkdir", { path: at(path), recursive: false }))?.created === true;
    if (made) wrote(path);
    return made;
  },
  create: async (path, bytes) => { await mini.cap("host.fs", "create", { path: at(path), content: base64(bytes), encoding: "base64" }); wrote(path); },
  append: async (path, bytes) => { await mini.cap("host.fs", "write", { path: at(path), content: base64(bytes), encoding: "base64", append: true }); wrote(path); },
  rename: async (from, to) => { await mini.cap("host.fs", "rename", { from: at(from), to: at(to) }); tellOwn({ did: "moved", from, to }); },
  drop: async (path) => { await mini.cap("host.fs", "remove", { path: at(path) }); tellOwn({ did: "gone", path }); },
  words: explain,
};

export const hereSteps = (go: () => boolean): HereSteps => ({
  list, go,
  async crc(path, size) {
    let crc = 0;
    for (let offset = 0; offset < size;) {
      if (!go()) throw new Error("stopped");
      const piece = await read(path, offset, Math.min(4 * 1024 * 1024, size - offset));
      if (!piece.length) throw new Error("It changed while it was being read.");
      crc = crc32(piece, crc);
      offset += piece.length;
    }
    return crc;
  },
});

/** Where these go: one file beside the zip, more into a folder that has the name of the one inside, or of the zip. */
export function goalOf(path: string, layout: Layout, items: readonly Item[], whole: boolean): Goal {
  const beside = parentPath(path), stem = stemOf(path);
  if (items.length === 1 && !(whole && layout.empty.length)) return { kind: "file", beside };
  const fits = (name: string | undefined): name is string => !!name && !pathSafety(joinPath(beside, name)).blocked && ![".mini-trash", KEPT_DIR].includes(name.toLowerCase());
  return { kind: "folder", beside, name: [layout.top, stem, `${stem} unpacked`].find(fits) ?? "Unpacked" };
}
