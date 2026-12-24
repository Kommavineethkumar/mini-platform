// The pictures of an export while it is read ("Pictures in notes" on): where each one stands in a note's text, and which file it
// is. A place is a short mark in the text that no file can guess, so everything else that reads the text sees the words an
// import without pictures would leave there. Nothing is kept here: keepPictures.ts does that on the person's press.
import { newPictureName, pictureTypeOf } from "../pictures/model";

/** The most Files keeps of one picture (pictures/host.ts asks for it again). */
export const PICTURE_BYTES = 10 * 1024 * 1024;
/** The most text of pictures written inside pages that is held until they are kept. Others are read from their file when it is their turn. */
const HELD = 200 * 1024 * 1024;

/** Why a picture stays behind. `full`: more of them inside pages than are held at once. */
export type Stays = "kind" | "large" | "missing" | "full";
export interface FoundPicture {
  name: string;
  /** What it is, by its name or its first bytes: "png", "heic". */
  ext: string;
  size: number;
  stays?: Stays;
  bytes: () => Promise<Uint8Array>;
}
/** One place in a note: the words that stand there without the picture, and the picture. */
export interface Place { words: string; label: string; picture: FoundPicture }
export interface PictureFile { path: string; name: string; group: number; size: number; picture?: () => Promise<Uint8Array> }

const READY = /^(png|jpe?g|webp|gif)$/;
/** Kinds some windows can draw and so make a JPEG of: asked of this one before the preview (`settleKinds`). */
const DRAWN = /^(heic|heif|avif|bmp|tiff?|ico)$/;
const never = (): Promise<Uint8Array> => Promise.reject(new Error("not a picture that is kept"));
const extOf = (name: string): string => /\.([a-z0-9]{2,5})$/i.exec(name)?.[1]?.toLowerCase() ?? "";
const nameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
const stem = (path: string): string => path.replace(/\.[^./]*$/, "");
/** One spelling for a name: a Mac writes an accent beside its letter in file names, and the text holds them as one. */
const fold = (path: string): string => path.normalize("NFC").toLowerCase();

/** Base64 as bytes, blank space in it passed over. */
export function fromBase64(b: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(Math.floor((b.length * 3) / 4) + 3);
  let bits = 0, have = 0, n = 0;
  for (const c of b) {
    const v = c >= 65 && c <= 90 ? c - 65 : c >= 97 && c <= 122 ? c - 71 : c >= 48 && c <= 57 ? c + 4 : c === 43 || c === 45 ? 62 : c === 47 || c === 95 ? 63 : -1;
    if (v < 0) continue;
    bits = ((bits << 6) | v) & 0xffffff;
    have += 6;
    if (have >= 8) { have -= 8; out[n++] = (bits >> have) & 255; }
  }
  return out.slice(0, n);
}

const staysOf = (ext: string, size: number): { stays?: Stays } => (!READY.test(ext) && !DRAWN.test(ext) ? { stays: "kind" } : size > PICTURE_BYTES ? { stays: "large" } : {});

/** A picture whose bytes are at hand: its first ones say what it is. `mime`: what the export calls it. */
export function pictureFrom(name: string, mime: string, bytes: Uint8Array, again: () => Promise<Uint8Array>): FoundPicture {
  const said = /^image\/([a-z]+)/i.exec(mime)?.[1]?.toLowerCase() ?? extOf(name);
  // One that is called a PNG and does not begin as one is no picture anyone can show.
  const ext = pictureTypeOf(bytes)?.slice(6) ?? (READY.test(said) ? "" : said);
  return { name, ext, size: bytes.length, bytes: again, ...staysOf(ext, bytes.length) };
}

export class Pictures {
  private readonly places: Place[] = [];
  private readonly files = new Map<string, FoundPicture | null>();
  private readonly byName = new Map<string, FoundPicture | null>();
  private readonly byStem = new Map<string, FoundPicture>();
  private readonly gone = new Map<string, FoundPicture>();
  private readonly all: FoundPicture[] = [];
  private readonly nonce = Math.random().toString(36).slice(2, 10);
  private readonly mark = new RegExp(`\ue000${this.nonce}\\.(\\d+)\ue001`, "g");
  private held = 0;

  constructor(files: readonly PictureFile[]) {
    for (const f of files) {
      const ext = extOf(f.name), found: FoundPicture = { name: f.name, ext, size: f.size, bytes: f.picture ?? never, ...staysOf(ext, f.size) };
      const path = `${f.group}\n${fold(f.path)}`, name = `${f.group}\n${fold(f.name)}`;
      this.all.push(found);
      if (!this.files.has(path)) this.files.set(path, found);
      if (!this.byStem.has(stem(path))) this.byStem.set(stem(path), found);
      // A name two files have says nothing about which of them is meant.
      this.byName.set(name, this.byName.has(name) ? null : found);
    }
  }

  private put(words: string, label: string, picture: FoundPicture): string {
    this.places.push({ words, label: label.replace(/(^|\|)\s*\d{1,5}(x\d{1,5})?\s*$/, "").replace(/\|/g, " ").trim(), picture });
    return `\ue000${this.nonce}.${this.places.length - 1}\ue001`;
  }
  private missing(key: string, name: string): FoundPicture {
    let one = this.gone.get(key);
    if (!one) { one = { name, ext: extOf(name), size: 0, stays: "missing", bytes: never }; this.gone.set(key, one); }
    return one;
  }

  /** The place for a picture a page or a Markdown file names, looked for from the folder that file is in. */
  readonly named = (group: number, from: readonly string[], src: string, label: string, words: string): string => {
    if (/^data:/i.test(src)) return this.put(words, label, this.inside(src, label));
    if (!src) return this.put(words, label, { name: "", ext: "svg", size: 0, stays: "kind", bytes: never });
    const up = [...from];
    for (const part of src.replaceAll("\\", "/").split("/")) {
      if (part === "..") up.pop();
      else if (part && part !== ".") up.push(part);
    }
    const plain = src.replace(/^[./\\]+/, "").replaceAll("\\", "/"), at = (path: string): string => `${group}\n${fold(path)}`;
    const found = /^[a-z][a-z0-9+.-]+:/i.test(src) ? null : this.files.get(at(up.join("/"))) ?? this.files.get(at(plain)) ?? this.byName.get(at(nameOf(plain)));
    return this.put(words, label, found ?? this.missing(at(up.join("/")), nameOf(plain)));
  };

  /** The place for an attachment of a Google Keep note. Takeout may write the ending of one another way than its file has. */
  attached(group: number, folder: readonly string[], file: string, words: string): string {
    const path = `${group}\n${fold([...folder, nameOf(file)].join("/"))}`;
    return this.put(words, "", this.files.get(path) ?? this.byStem.get(stem(path)) ?? this.missing(path, nameOf(file)));
  }

  /** The place for one of an Evernote note's own attachments, by the mark its page has for it. */
  resource(own: ReadonlyMap<string, FoundPicture>, large: FoundPicture | undefined, hash: string, label: string, words: string): string {
    return this.put(words, label, own.get(hash.trim().toLowerCase()) ?? large ?? this.missing(`\n${hash}`, ""));
  }

  private inside(src: string, label: string): FoundPicture {
    const [, mime = "", base64 = "", data = ""] = /^data:([^;,]*)[^,]*?(;base64)?,([\s\S]*)$/i.exec(src) ?? [];
    const size = Math.floor((data.length * 3) / 4), bytes = (from: string): Uint8Array => fromBase64(new TextEncoder().encode(from));
    if (!base64 || /svg/i.test(mime)) return { name: label, ext: "svg", size, stays: "kind", bytes: never };
    if (size > PICTURE_BYTES) return { name: label, ext: "", size, stays: "large", bytes: never };
    if (this.held + data.length > HELD) return { name: label, ext: "", size, stays: "full", bytes: never };
    this.held += data.length;
    return { ...pictureFrom(label, mime, bytes(data.slice(0, 64)), async () => bytes(data)), size };
  }

  /** The text with each place as its words: what the note is without its pictures. */
  words(text: string): string { return text.replace(this.mark, (_, n: string) => this.places[Number(n)]?.words ?? ""); }
  /** The places a text holds, in order. */
  of(text: string): Place[] { return [...text.matchAll(this.mark)].flatMap((m) => this.places[Number(m[1])] ?? []); }

  /** The text as the note will hold it: `link` answers a picture's line, or null to leave its words. */
  write(text: string, link: (place: Place) => string | null): string {
    const links = new Map<string, string>(), take = (_: string, n: string): string => {
      const place = this.places[Number(n)], made = place ? link(place) : null;
      if (made === null) return place?.words ?? "";
      links.set(n, made);
      return _;
    };
    let out = text.replace(this.mark, take);
    // A picture inside a link cannot be read back: it goes before the link, which keeps its words, or the picture's name.
    const lift = (inner: string, rest: (words: string) => string): string | null => {
      const inside = [...inner.matchAll(this.mark)];
      if (!inside.length) return null;
      const said = inner.replace(this.mark, " ").replace(/\s+/g, " ").trim();
      return `${inside.map((m) => m[0]).join(" ")} ${rest(said || this.places[Number(inside[0]?.[1])]?.label || "Link")}`;
    };
    if (links.size) {
      out = out.replace(/\[([^[\]\n]*)\](\([^()\s]+\))/g, (all, inner: string, address: string) => lift(inner, (w) => `[${w.replace(/[[\]]/g, " ")}]${address}`) ?? all)
        .replace(/\[\[([^[\]|\n]+)\|([^[\]\n]*)\]\]/g, (all, title: string, inner: string) => lift(inner, () => `[[${title}]]`) ?? all);
    }
    return out.replace(this.mark, (_, n: string) => links.get(n) ?? "");
  }

  /** Files of the export that none of these texts names. */
  unused(texts: readonly string[]): number {
    const used = new Set(texts.flatMap((t) => this.of(t).map((p) => p.picture)));
    return this.all.filter((p) => !used.has(p)).length;
  }

  /** Asks this window once for each of the rarer kinds whether it can draw it, with the first one there is. */
  async settleKinds(draws: (picture: Blob) => Promise<boolean>): Promise<void> {
    const can = new Map<string, boolean>();
    for (const { picture: p } of this.places) {
      if (p.stays || READY.test(p.ext)) continue;
      if (!can.has(p.ext)) can.set(p.ext, await p.bytes().then((b) => draws(blobOf(p, b)), () => false));
      if (!can.get(p.ext)) p.stays = "kind";
    }
  }
}

export const blobOf = (p: FoundPicture, bytes: Uint8Array): Blob => new Blob([bytes as Uint8Array<ArrayBuffer>], { type: p.ext ? `image/${p.ext === "jpg" ? "jpeg" : p.ext}` : "" });

// ------------------------------------------------------------------ what comes along, for the preview

export interface Coming { come: number; bytes: number; stay: Record<Stays, number> }
/** The pictures of these texts, each once. */
export function comingIn(pictures: Pictures, texts: readonly (string | undefined)[]): Coming {
  const out: Coming = { come: 0, bytes: 0, stay: { kind: 0, large: 0, missing: 0, full: 0 } }, seen = new Set<FoundPicture>();
  for (const t of texts) for (const { picture: p } of t === undefined ? [] : pictures.of(t)) {
    if (seen.has(p)) continue;
    seen.add(p);
    if (p.stays) out.stay[p.stays]++;
    else { out.come++; out.bytes += p.size; }
  }
  return out;
}

/** What the kept file is called: the picture's own name, or the note's where it has none. */
export const nameFor = (p: FoundPicture, title: string): string => newPictureName(p.name, title);
