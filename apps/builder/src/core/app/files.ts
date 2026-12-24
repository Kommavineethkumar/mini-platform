// Pictures and files kept with a record: a receipt, a photo of the item, a signed form (docs/design/builder-app-records.md, "Files").
//
// A table's field of type `file` holds a short note of the file, `{ id, name, type, size }`. The file itself sits in a key of its
// own, so reading a table never reads the pictures in it. The page makes one with `await mini.keepFile(file)` and shows it with
// `await mini.fileUrl(kept)`. A file is written when a record that names it is saved, so a form that is cancelled leaves nothing
// behind, and it goes the next day the app opens once no record names it any more, so Undo still finds it.
//
// `fileKeeper` is serialised into the page with `toString()`: it may not reference anything outside its own body.
import type { AppRecord, TableSpec } from "./records";

/** kv prefix of a file's content, a data address in pieces: `fl:<id>:<0, 1, 2>`. */
export const FILE_PREFIX = "fl:";

export const FILE_LIMITS = {
  /** Bytes of a file that is kept as it is. */
  bytes: 2_000_000,
  /** A larger picture is drawn again, this many pixels on its longer side. */
  side: 1600,
  /** A picture smaller than this stays as it is. */
  small: 400_000,
  name: 120,
  /** Characters of one stored piece: Mini's storage takes values up to 1 MB (`crates/mini-caps/src/kv.rs`). */
  piece: 900_000,
  /** A file no record names is kept this long, for Undo. */
  spare: 24 * 60 * 60_000,
} as const;

export interface KeptFile {
  id: string;
  name: string;
  type: string;
  /** Bytes. */
  size: number;
}

export const hasFiles = (tables: readonly TableSpec[]): boolean => tables.some((t) => t.fields.some((f) => f.type === "file"));

type FileHost = { cap(capability: string, op: string, args: Record<string, unknown>): Promise<unknown> } | null;

/** What keeps the files of the page's records. */
export function fileKeeper(host: FileHost, prefix: string, limits: typeof FILE_LIMITS, newId: () => string, trouble: (message: string) => void) {
  /** Read from the person's disk, and not yet named by a saved record. */
  const waiting = new Map<string, string>();
  /** On their way to storage: still answered from here. */
  const going = new Map<string, string>();
  const call = async (op: string, args: Record<string, unknown>) => (host ? host.cap("storage.kv", op, args) : null);

  const read = (file: Blob) =>
    new Promise<string>((done, fail) => {
      const reader = new FileReader();
      reader.onload = () => done(String(reader.result));
      reader.onerror = () => fail(new Error("This file could not be read."));
      reader.readAsDataURL(file);
    });
  /** A photo from a phone is many megabytes: it is drawn again at a size that fits a screen. Null when it cannot be drawn. */
  const smaller = (address: string) =>
    new Promise<string | null>((done) => {
      const picture = new Image();
      picture.onerror = () => done(null);
      picture.onload = () => {
        const scale = Math.min(1, limits.side / Math.max(picture.naturalWidth, picture.naturalHeight, 1));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(picture.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(picture.naturalHeight * scale));
        const pen = canvas.getContext("2d");
        if (!pen) return done(null);
        // style-ok: the paper under a picture. A see-through picture would turn black as a JPEG.
        pen.fillStyle = "#fff";
        pen.fillRect(0, 0, canvas.width, canvas.height);
        pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
        const out = canvas.toDataURL("image/jpeg", 0.82);
        done(out.startsWith("data:image/jpeg") ? out : null);
      };
      picture.src = address;
    });
  const bytesOf = (address: string) => Math.floor(((address.length - address.indexOf(",") - 1) * 3) / 4);

  const save = (id: string, tries: number) => {
    const address = going.get(id);
    if (address === undefined) return;
    const pieces: Record<string, string> = {};
    for (let i = 0; i * limits.piece < address.length; i++) pieces[`${prefix}${id}:${i}`] = address.slice(i * limits.piece, (i + 1) * limits.piece);
    void call("setMany", { entries: pieces }).then(
      () => void going.delete(id),
      (err: unknown) => {
        if (tries === 0) trouble(`Could not save a file: ${err instanceof Error ? err.message : String(err)}`);
        if (tries < 5) setTimeout(() => save(id, tries + 1), 1000 * 2 ** tries);
      },
    );
  };

  return {
    /** `mini.keepFile`: the note of a file the person picked or dropped, for a record's `file` field. */
    keep: async (file: unknown): Promise<KeptFile> => {
      if (!(file instanceof Blob)) throw new Error("Choose a file first.");
      const named = (file as File).name;
      let name = (typeof named === "string" ? named : "").replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(-limits.name) || "File";
      let type = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(file.type) ? file.type.toLowerCase() : "application/octet-stream";
      if (file.size > 40_000_000) throw new Error("This file is too large to keep here.");
      let address = await read(file);
      if (/^image\/(?!svg|gif)/.test(type) && file.size > limits.small) {
        const drawn = await smaller(address);
        if (drawn && drawn.length < address.length) {
          address = drawn;
          type = "image/jpeg";
          name = `${name.replace(/\.[a-z0-9]{1,5}$/i, "")}.jpg`;
        }
      }
      const size = bytesOf(address);
      if (size > limits.bytes) throw new Error(`"${name}" is too large: a file can be up to ${Math.round(limits.bytes / 1_000_000)} MB.`);
      const id = newId();
      waiting.set(id, address);
      return { id, name, type, size };
    },
    /** `mini.fileUrl`: the file as an address for an <img> or a download link. */
    url: async (kept: unknown): Promise<string> => {
      const id = kept && typeof kept === "object" ? (kept as { id?: unknown }).id : kept;
      if (typeof id !== "string" || !id) throw new Error("There is no file here.");
      const here = waiting.get(id) ?? going.get(id);
      if (here) return here;
      const pieces = ((await call("getPrefix", { prefix: `${prefix}${id}:`, limit: 10 })) as { entries?: Array<{ key: string; value: unknown }> } | null)?.entries ?? [];
      const saved = pieces.sort((a, b) => (a.key < b.key ? -1 : 1)).map((p) => String(p.value)).join("");
      if (!saved.startsWith("data:")) throw new Error("This file is not on this computer. It stays with the person who added it.");
      return saved;
    },
    /** A file that came with a copy of the records: it is written when a record that names it is saved. */
    put: (id: string, address: string) => void waiting.set(id, address),
    /** A record was saved: its files go to storage. */
    saved: (t: TableSpec, r: AppRecord) => {
      for (const f of t.fields) {
        const id = f.type === "file" ? (r[f.name] as { id?: unknown } | null)?.id : undefined;
        const address = typeof id === "string" ? waiting.get(id) : undefined;
        if (typeof id !== "string" || address === undefined) continue;
        waiting.delete(id);
        going.set(id, address);
        save(id, 0);
      }
    },
    /** Takes away the files no record names. Never while the workspace shares the records, or ever did: some are not here to ask. */
    sweep: async (tables: readonly TableSpec[], rowsOf: (table: string) => Iterable<AppRecord>, now: number) => {
      const keys = ((await call("list", { prefix })) as { keys?: string[] } | null)?.keys ?? [];
      if (keys.length === 0 || (((await call("list", { prefix: "team/" })) as { keys?: string[] } | null)?.keys ?? []).length > 0) return;
      // A list or a field that this version of the app no longer has keeps its files: an earlier version, or a later one, may show them.
      const kept = ((await call("list", { prefix: "tb:" })) as { keys?: string[] } | null)?.keys ?? [];
      if (kept.some((k) => !tables.some((t) => k.startsWith(`tb:${t.name}:`)))) return;
      const named = new Set<string>();
      for (const t of tables)
        for (const r of rowsOf(t.name)) for (const v of Object.values(r)) if (v && typeof v === "object" && "id" in v) named.add(String(v.id));
      // An id starts with the moment it was made (records.ts `id`): eight letters and digits until the year 2059.
      const gone = keys.filter((k) => {
        const id = k.slice(prefix.length).split(":")[0] ?? "";
        const made = Number.parseInt(id.slice(0, 8), 36);
        return !named.has(id) && Number.isFinite(made) && now - made > limits.spare;
      });
      if (gone.length > 0) await call("deleteMany", { keys: gone.slice(0, 500) });
    },
  };
}

/** The planner's words (records.ts `RECORDS_PLAN_TEXT`). */
export const FILES_PLAN_TEXT = `A file field keeps a picture or a document with its record (a receipt, a photo of the item, a signed form): the person picks or drops it, the app shows a picture small and larger on a click, and anything else as its name with a Save button. Up to 2 MB each, large photos are made smaller by themselves; it stays on the computer of who added it, so in a shared app teammates see only its name.`;

/** How the builder writes them (records.ts `RECORDS_BUILD_TEXT`). */
export const FILES_BUILD_TEXT = `- Pictures and documents: a "file" field, null or { id, name, type, size }. const kept = await mini.keepFile(input.files[0]) from a file input or a drop, in try/catch (its message is for the person), then claims.add({ ..., receipt: kept }). const src = await mini.fileUrl(claim.receipt), in try/catch, is for img.src when type starts with "image/", else for a link with download = receipt.name. null takes it away. Never require one or put its content anywhere else.`;

/** `mini.keepFile` or `mini.fileUrl` in a script. */
export const FILE_USE = /(?<![\w$.])mini\s*\.\s*(?:keepFile|fileUrl)(?![\w$])/;
