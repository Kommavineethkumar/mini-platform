// The parts of a Word, Excel or PowerPoint file. It is a zip of XML and is treated as hostile: caps on how many parts and how much
// comes out, no document types or entities, and links between parts are followed only to a part of the same file. Only the parts
// that are asked for are read, so a deck full of pictures costs no more than its words.
import { closedWhy, PROBLEMS, readZip, wholeOf, ZipProblem, type Entry, type Source } from "../zip/format";

/** Reads `length` bytes from `offset`; fewer only at the end of the file. */
export type ReadRange = (offset: number, length: number) => Promise<Uint8Array>;

const MAX_PARTS = 5000;
const MB = 1024 * 1024;
/** Unpacked, in all, over everything read while the file is open. */
export const LIMITS = { part: 40 * MB, all: 90 * MB };
export type Limits = typeof LIMITS;

export const PACK_WORDS = {
  damaged: "This file is damaged, or is not what its name says.",
  tooMany: "This file has too many parts to open here.",
  tooBig: "This file is too big to open here once unpacked.",
  password: "This file is protected with a password, so Files can't read it.",
} as const;
export type PackProblem = keyof typeof PACK_WORDS | "macro";
export class PackError extends Error {
  constructor(readonly problem: PackProblem) { super(problem === "macro" ? "This file can run macros." : PACK_WORDS[problem]); this.name = "PackError"; }
}

// ---- XML, by names without their prefix

export const kids = (el: Element | undefined | null, name?: string): Element[] => {
  const out: Element[] = [];
  for (let c = el?.firstElementChild; c; c = c.nextElementSibling) if (!name || c.localName === name) out.push(c);
  return out;
};
export const first = (el: Element | undefined | null, ...path: string[]): Element | undefined => {
  let cur = el ?? undefined;
  for (const name of path) { let c = cur?.firstElementChild ?? undefined; while (c && c.localName !== name) c = c.nextElementSibling ?? undefined; cur = c; }
  return cur;
};
/** An attribute by its name without a prefix (`w:val` is "val"). */
export const attr = (el: Element | undefined, name: string): string | undefined => {
  if (!el) return undefined;
  for (const a of Array.from(el.attributes)) if (a.name === name || a.name.endsWith(`:${name}`)) return a.value;
  return undefined;
};
/** Only a prefixed id (`r:id`), so a plain `id` beside it is never taken for one. */
export const relId = (el: Element): string | undefined => Array.from(el.attributes).find((a) => a.name.endsWith(":id"))?.value;
/** `<w:b/>` is on, `<w:b w:val="0"/>` is off, and nothing at all says nothing. */
export const flag = (el: Element | undefined): boolean | undefined => el ? !/^(0|false|off|none)$/i.test(attr(el, "val") ?? "1") : undefined;

/** Letters nobody can see that make words read as other words: controls, direction overrides, tags, marks of no width. The joiners that scripts and emoji need stay. */
export const clean = (s: string): string => s.replace(/[\p{Cc}\p{Cf}]/gu, (letter) => {
  const c = letter.codePointAt(0) ?? 0;
  if (c < 0xa0) return c === 9 || c === 10 ? letter : "";
  return c === 0x200b || (c >= 0x202a && c <= 0x202e) || (c >= 0x2060 && c <= 0x2069) || c === 0xfeff || c >= 0xe0000 ? "" : letter;
});

/** Strict XML in, its root out. A document type or an entity is a trick here: refused before anything reads it. */
export function parseXml(text: string): Element {
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new PackError("damaged");
  const doc = new DOMParser().parseFromString(text, "application/xml"), root = doc.documentElement;
  if (!root || root.localName === "parsererror" || doc.getElementsByTagName("parsererror").length) throw new PackError("damaged");
  return root;
}

/** Where a link between parts leads: a part that is in the file, or nothing. */
export function resolvePart(folder: string, target: string, has: (name: string) => boolean): string | undefined {
  if (!target || target.includes("\\") || /^[a-z][a-z0-9+.-]*:/i.test(target)) return undefined;
  const path = target.startsWith("/") ? [] : folder.split("/").filter(Boolean);
  for (const step of target.replace(/^\//, "").split("/")) {
    if (step === "") return undefined;
    if (step === ".") continue;
    if (step === "..") { if (!path.length) return undefined; path.pop(); } else path.push(step);
  }
  const name = path.join("/");
  return has(name) ? name : undefined;
}

/** `read` once for each `key`, and again only after it failed. */
export const keeping = <K, T>(kept: Map<K, Promise<T>>, read: (key: K) => Promise<T>) => (key: K): Promise<T> => {
  const had = kept.get(key);
  if (had) return had;
  const got = read(key);
  kept.set(key, got);
  got.catch(() => { if (kept.get(key) === got) kept.delete(key); });
  return got;
};
/** A part that only adds to the page: a damaged one is left out, and one that could not be read now is no reason to say it is not there. */
export const optional = <T>(run: Promise<T>): Promise<T | undefined> => run.catch((e: unknown) => { if (e instanceof PackError) return undefined; throw e; });

export interface Rel { type: string; /** A part of this file. */ part?: string; /** An address outside it: shown, never followed. */ outside?: string }
export interface Pack {
  has: (part: string) => boolean;
  /** Its bytes, unpacked. */
  size: (part: string) => number;
  /** The part's text, or nothing when it is not there. */
  text: (part: string) => Promise<string | undefined>;
  xml: (part: string) => Promise<Element | undefined>;
  rels: (part: string) => Promise<ReadonlyMap<string, Rel>>;
  /** `folder/stemN.xml` in number order: 2 before 10. */
  numbered: (folder: string, stem: string) => string[];
}

const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
/** An older container: what Office wraps a file in when it has a password. Its first folder names what is inside. */
async function lockedInside(head: Uint8Array, read: ReadRange): Promise<boolean> {
  const v = new DataView(head.buffer, head.byteOffset, head.byteLength), sector = 1 << Math.min(12, v.getUint16(30, true));
  const list = await read((v.getUint32(48, true) + 1) * sector, 4096);
  return new TextDecoder("utf-16le").decode(list.subarray(0, list.length & ~1)).includes("EncryptedPackage");
}

export async function openPack(size: number, read: ReadRange, limits: Limits = LIMITS): Promise<Pack> {
  const head = size >= 512 ? await read(0, 512) : new Uint8Array();
  if (OLE.every((b, i) => head[i] === b)) throw new PackError(await lockedInside(head, read) ? "password" : "damaged");
  // A read that failed says so itself: the file is not damaged because Mini could not get at it just then.
  let lost: { why: unknown } | undefined;
  const inWords = <T,>(run: Promise<T>): Promise<T> => run.catch((e: unknown) => {
    const read = lost;
    lost = undefined;
    if (read) throw read.why;
    if (!(e instanceof ZipProblem)) throw e;
    throw new PackError(e.message === PROBLEMS.locked ? "password" : e.message === PROBLEMS.many ? "tooMany" : e.message === PROBLEMS.swells ? "tooBig" : "damaged");
  });
  const src: Source = { size, read: (offset, length) => read(offset, length).catch((why) => { lost = { why }; throw why; }) }, zip = await inWords(readZip(src)), list = zip.entries;
  if (list.length > MAX_PARTS) throw new PackError("tooMany");
  const entries = new Map<string, Entry>();
  for (const entry of list) {
    if (entry.locked) throw new PackError("password");
    // Two parts of one name: what is read here might not be what Office shows.
    if (entries.has(entry.raw)) throw new PackError("damaged");
    entries.set(entry.raw, entry);
  }
  const has = (part: string) => entries.has(part), kept = new Map<string, Promise<string | undefined>>();
  let used = 0;
  const load = async (part: string): Promise<string | undefined> => {
    const entry = entries.get(part);
    if (!entry) return undefined;
    if (used + entry.size > limits.all) throw new PackError("tooBig");
    if (entry.size > limits.part && closedWhy(entry) !== PROBLEMS.locked) throw new PackError("tooBig");
    used += entry.size;
    const bytes = await inWords(wholeOf(src, zip, entry, limits.part)).catch((e) => { used -= entry.size; throw e; });
    return new TextDecoder(bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "utf-8").decode(bytes);
  };
  const text = keeping(kept, load);
  const xml = async (part: string) => { const got = await text(part); return got === undefined ? undefined : parseXml(got); };
  const types = await text("[Content_Types].xml");
  if (types && /macroEnabled/i.test(types)) throw new PackError("macro");
  return {
    has, text, xml, size: (part) => entries.get(part)?.size ?? 0,
    rels: async (part) => {
      const at = part.lastIndexOf("/"), folder = part.slice(0, Math.max(0, at)), found = new Map<string, Rel>();
      for (const r of kids(await xml(`${folder ? `${folder}/` : ""}_rels/${part.slice(at + 1)}.rels`), "Relationship")) {
        const id = attr(r, "Id"), target = attr(r, "Target"), type = (attr(r, "Type") ?? "").split("/").pop() ?? "";
        if (!id || !target) continue;
        if (/^external$/i.test(attr(r, "TargetMode") ?? "")) found.set(id, { type, outside: target });
        else { const inside = resolvePart(folder, target, has); if (inside) found.set(id, { type, part: inside }); }
      }
      return found;
    },
    numbered: (folder, stem) => [...entries.keys()].flatMap((name) => {
      const n = name.startsWith(`${folder}/${stem}`) && name.endsWith(".xml") ? name.slice(folder.length + stem.length + 1, -4) : "";
      return /^\d+$/.test(n) ? [{ name, n: Number(n) }] : [];
    }).sort((a, b) => a.n - b.n).map((one) => one.name),
  };
}
