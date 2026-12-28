// Pictures and files kept with a record: a receipt, a photo of the item, a signed form (docs/design/builder-app-records.md, "Files").
//
// A table's field of type `file` holds a short note of the file, `{ id, name, type, size }`. The file itself sits in a key of its
// own, so reading a table never reads the pictures in it. The page makes one with `await mini.keepFile(file)` and shows it with
// `await mini.fileUrl(kept)`, or lets Mini show it large with `mini.viewFile(kept)` (fileView.ts). A file is written when a record that names it is saved, so a form that is cancelled leaves nothing
// behind, and it goes the next day the app opens once no record names it any more, so Undo still finds it. The files of records that
// are shared go to the workspace with them (sdk/js/src/teamFiles.ts), and a teammate's file comes from there.
//
// `fileKeeper` is serialised into the page with `toString()`: it may not reference anything outside its own body.
import type { AppRecord, TableSpec } from "./records";
import type { SaveQueue } from "./saving";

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
export function fileKeeper(host: FileHost, prefix: string, limits: typeof FILE_LIMITS, newId: () => string, queue: SaveQueue) {
  /** Read from the person's disk, and not yet named by a saved record. */
  const waiting = new Map<string, string>();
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

  /** On its way to storage, or waiting to be tried again: still answered from here. */
  const going = (id: string): string =>
    queue
      .held(`${prefix}${id}:`)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([, piece]) => String(piece))
      .join("");

  /** A file of this computer, or "". */
  const here = async (id: string): Promise<string> => {
    const now = waiting.get(id) || going(id);
    if (now) return now;
    const pieces = ((await call("getPrefix", { prefix: `${prefix}${id}:`, limit: 10 })) as { entries?: Array<{ key: string; value: unknown }> } | null)?.entries ?? [];
    const saved = pieces.sort((a, b) => (a.key < b.key ? -1 : 1)).map((p) => String(p.value)).join("");
    return saved.startsWith("data:") ? saved : "";
  };
  const write = (id: string, address: string) => {
    for (let i = 0; i * limits.piece < address.length; i++) queue.put(`${prefix}${id}:${i}`, address.slice(i * limits.piece, (i + 1) * limits.piece));
  };

  return {
    /** What is kept here, for the part that shares records: the files of those go along (`PageStore.ownFiles`). */
    own: {
      ids: async (): Promise<string[]> => {
        const keys = ((await call("list", { prefix })) as { keys?: string[] } | null)?.keys ?? [];
        return Array.from(new Set([...keys, ...queue.held(prefix).map(([k]) => k)].map((k) => k.slice(prefix.length).split(":")[0] ?? "")));
      },
      read: async (id: string): Promise<string | null> => (await here(id)) || null,
      write: async (id: string, address: string): Promise<void> => {
        write(id, address);
        await queue.flush();
        if (queue.held(`${prefix}${id}:`).length > 0) throw new Error("The file could not be saved on this computer.");
      },
    },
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
    url: async (kept: unknown, team?: (note: unknown) => Promise<string> | null): Promise<string> => {
      const id = kept && typeof kept === "object" ? (kept as { id?: unknown }).id : kept;
      if (typeof id !== "string" || !id) throw new Error("There is no file here.");
      const found = (await here(id)) || (await team?.(kept));
      if (!found) throw new Error("This file is not on this computer. It stays with the person who added it.");
      return found;
    },
    /** A file that came with a copy of the records: it is written when a record that names it is saved. */
    put: (id: string, address: string) => void waiting.set(id, address),
    /** A record is saved: its files go to storage, before it does. */
    saved: (t: TableSpec, r: AppRecord) => {
      for (const f of t.fields) {
        const v = f.type === "file" ? r[f.name] : null;
        for (const k of Array.isArray(v) ? v : [v]) {
          const id = (k as { id?: unknown } | null)?.id;
          const address = typeof id === "string" ? waiting.get(id) : undefined;
          if (typeof id !== "string" || address === undefined) continue;
          waiting.delete(id);
          write(id, address);
        }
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
        for (const r of rowsOf(t.name)) for (const v of Object.values(r)) for (const k of Array.isArray(v) ? v : [v]) if (k && typeof k === "object" && "id" in k) named.add(String(k.id));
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
export const FILES_PLAN_TEXT = `A file field keeps a picture or a document with its record (a receipt, a photo of the item, a signed form), a files field up to 12 of them (the photos of a visit, the papers of a claim): the person picks or drops it, the app shows a picture small and anything else as its name, and a click opens it large in Mini's own viewer, with Save. Up to 2 MB each, large photos are made smaller by themselves; when the records are shared, teammates see and open the files too.`;

/** How the builder writes them (records.ts `RECORDS_BUILD_TEXT`). */
export const FILES_BUILD_TEXT = `- Pictures and documents: a "file" field, null or { id, name, type, size }. const kept = await mini.keepFile(input.files[0]) from a file input or a drop, in try/catch (its message is for the person), then claims.add({ ..., receipt: kept }). const src = await mini.fileUrl(claim.receipt), in try/catch, is for img.src when type starts with "image/", else show its name. A press on either calls mini.viewFile(claim.receipt), Mini's own large view with Save; give the files beside it as a second argument, an array, and it steps through them. null takes it away. A "files" field is the same for several, up to 12: an array, [] when empty, saved as a new array with the kept file put at its end; take them with <input type="file" multiple>, show each, and let each be removed. Never require one or put its content anywhere else.`;

/** `mini.keepFile`, `mini.fileUrl` or `mini.viewFile` in a script. */
export const FILE_USE = /(?<![\w$.])mini\s*\.\s*(?:keepFile|fileUrl|viewFile)(?![\w$])/;
