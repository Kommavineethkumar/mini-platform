// Reads a spreadsheet the person chose or pasted: .xlsx, .csv and text copied from a spreadsheet, as rows of plain text
// (docs/design/builder-app-import.md). columns.ts then says what each column holds.
//
// `sheetReader` is one closed function: Builder calls it, and the page of a made app gets the same source with `toString()`
// (core/app/recordsPanel.ts), so it may not reference anything outside its own body.
//
// A file is a stranger's: its size is checked first, its parts are unpacked with a limit that is watched while they unpack,
// and its XML is read by a small scanner that knows no entities, no document type and no addresses.
// Pure: no DOM, no Preact.

export const SHEET_LIMITS = {
  /** Bytes of a file. */
  bytes: 10 * 1024 * 1024,
  /** Bytes one part of an .xlsx may unpack to. */
  part: 48 * 1024 * 1024,
  parts: 4000,
  /** Rows with something in them, the names of the columns not counted. */
  rows: 5000,
  columns: 60,
  /** Characters of one cell: what a `long` field holds. */
  cell: 20_000,
  sheets: 50,
} as const;
export type SheetLimits = { readonly [K in keyof typeof SHEET_LIMITS]: number };

export interface Sheet {
  name: string;
  /** Rows with something in them, first to last. Each is as long as its last filled cell. */
  rows: string[][];
  /** The number each of `rows` has in the spreadsheet. */
  at: number[];
  /** There are more rows than `limits.rows`, and these are the first ones. */
  more?: true;
  /** There are more columns than `limits.columns`, and these are the first ones. */
  wide?: true;
}

export interface Book {
  /** The sheets a person sees, in order. A text file has one, without a name. */
  names: string[];
  sheet(index: number): Promise<Sheet>;
}

export function sheetReader(limits: SheetLimits) {
  const REFUSE = {
    kind: "This is not a spreadsheet Mini can read. Choose an .xlsx or .csv file.",
    old: "This is an old Excel file (.xls). Open it in your spreadsheet app, save it as .xlsx or .csv, and choose that one.",
    password: "This spreadsheet has a password. Open it, take the password off, save it, and choose it again.",
    other: "Mini reads .xlsx and .csv files. Open this one in your spreadsheet app, save it as .xlsx, and choose that one.",
    page: "This file is a web page with the name of a spreadsheet. Open it in your spreadsheet app, save it as .xlsx, and choose that one.",
    damaged: "This spreadsheet is damaged and could not be opened. Open it in your spreadsheet app, save it again, and choose it again.",
    big: `This file is over ${Math.round(limits.bytes / 1048576)} MB. Keep only the rows you need in a smaller file.`,
    unpacked: "This spreadsheet is too large to open here. Keep only the rows you need in a smaller file.",
    empty: "This file is empty.",
  };
  const no = (why: keyof typeof REFUSE) => new Error(REFUSE[why]);

  /** Takes rows in, one at a time, and keeps those with something in them. False when there is no room for more. */
  const collect = () => {
    const out: Sheet = { name: "", rows: [], at: [] };
    return {
      out,
      add: (cells: string[], at: number): boolean => {
        const row: string[] = [];
        for (let i = 0; i < cells.length; i++) {
          // A cell never read (a gap in the sheet) is a hole here.
          const text = (cells[i] ?? "").replace(/[\u0000-\u0008\u000b-\u001f\u007f\ufeff\u200b]/g, "").replace(/\u00a0/g, " ").trim();
          if (!text) continue;
          if (i >= limits.columns) {
            out.wide = true;
            break;
          }
          while (row.length < i) row.push("");
          row.push(text.slice(0, limits.cell));
        }
        if (row.length === 0) return true;
        // Ten more than the limit: a title and the names of the columns may stand above the rows.
        if (out.rows.length >= limits.rows + 10) {
          out.more = true;
          return false;
        }
        out.rows.push(row);
        out.at.push(at);
        return true;
      },
    };
  };

  // ---- text ---------------------------------------------------------------------------------------

  /** The rows of separated text, or null when `quotes` count and one never closes. */
  const split = (text: string, by: string, quotes: boolean): Sheet | null => {
    const { out, add } = collect();
    const end = text.length;
    const code = by.charCodeAt(0);
    let row: string[] = [];
    let line = 1;
    for (let i = 0; ; ) {
      let from = i;
      let field = "";
      if (quotes && text[i] === '"') {
        let close = -1;
        let inside = "";
        for (let at = i + 1; ; ) {
          const q = text.indexOf('"', at);
          if (q < 0) return null;
          inside += text.slice(at, q);
          if (text[q + 1] !== '"') {
            close = q;
            break;
          }
          inside += '"';
          at = q + 2;
        }
        let after = close + 1;
        while (text[after] === " ") after++;
        // `"Big" Bob` is a name with quotes in it, not a quoted cell.
        if (after >= end || text[after] === by || text[after] === "\n" || text[after] === "\r") {
          field = inside;
          from = after;
        }
      }
      let stop = from;
      for (; stop < end; stop++) {
        const c = text.charCodeAt(stop);
        if (c === code || c === 10 || c === 13) break;
      }
      field += text.slice(from, stop);
      if (row.length < limits.columns) row.push(field);
      else if (field.trim()) row[limits.columns] = field;
      if (stop < end && text.charCodeAt(stop) === code) {
        i = stop + 1;
        continue;
      }
      if (!add(row, line++) || stop >= end) return out;
      row = [];
      i = stop + (text[stop] === "\r" && text[stop + 1] === "\n" ? 2 : 1);
      if (i >= end) return out;
    }
  };

  /** What stands between the cells: the mark that cuts the first lines into the same number of cells most often. */
  const separator = (text: string): string => {
    let head = text.slice(0, 60_000);
    if (head.length < text.length) head = head.slice(0, Math.max(head.lastIndexOf("\n"), 1));
    // None: one column, whatever its cells hold.
    let best = "";
    let top = 0;
    for (const by of ["\t", ";", ",", "|"]) {
      const rows = (split(head, by, true) ?? split(head, by, false))?.rows.slice(0, 50) ?? [];
      const counts = new Map<number, number>();
      for (const r of rows) counts.set(r.length, (counts.get(r.length) ?? 0) + 1);
      let usual = 1;
      for (const [n, times] of counts) if (n > 1 && times * n > (counts.get(usual) ?? 0) * (usual > 1 ? usual : 0)) usual = n;
      const first = rows[0]?.length ?? 1;
      // "Smith, John" under "Name" is one column of names, not two.
      if (usual === 1 || (first === 1 && usual === 2)) continue;
      const score = ((counts.get(usual) ?? 0) / rows.length) * Math.min(usual, 12) * (first < usual ? 0.7 : 1) * (by === "\t" ? 2 : 1);
      if (score > top) {
        top = score;
        best = by;
      }
    }
    return best;
  };

  /** Text as it was pasted, or read from a .csv file. */
  const text = (given: string): Sheet => {
    let body = given.replace(/^\ufeff/, "");
    if (body.includes("\u0000")) throw no("kind");
    if (/^\s*<(?:!doctype|html|table|\?xml|meta|head)\b/i.test(body.slice(0, 200))) throw no("page");
    if (!body.trim()) throw no("empty");
    // Excel's own first line, "sep=;".
    const said = /^"?sep=(.)"?\r?\n/i.exec(body);
    if (said) body = body.slice(said[0].length);
    const by = said?.[1] ?? separator(body);
    const sheet = split(body, by, true) ?? (split(body, by, false) as Sheet);
    if (said) sheet.at = sheet.at.map((n) => n + 1);
    return sheet;
  };

  const decode = (bytes: Uint8Array): string => {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      // What Excel on Windows writes when it is not asked for UTF-8.
      return new TextDecoder("windows-1252").decode(bytes);
    }
  };

  // ---- the zip of an .xlsx --------------------------------------------------------------------------

  type Part = { packed: boolean; at: number; size: number };

  /** Where each part is, read without unpacking anything. */
  const index = (bytes: Uint8Array): Map<string, Part> => {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const u16 = (at: number) => view.getUint16(at, true);
    const u32 = (at: number) => view.getUint32(at, true);
    let end = bytes.length - 22;
    const last = Math.max(0, end - 0xffff);
    while (end >= last && u32(end) !== 0x06054b50) end--;
    if (end < last || end < 0) throw no("damaged");
    const count = u16(end + 10);
    if (count > limits.parts) throw no("unpacked");
    const parts = new Map<string, Part>();
    let at = u32(end + 16);
    for (let i = 0; i < count; i++) {
      if (at + 46 > end || u32(at) !== 0x02014b50) throw no("damaged");
      if (u16(at + 8) & 1) throw no("password");
      const named = u16(at + 28);
      const local = u32(at + 42);
      const size = u32(at + 20);
      const method = u16(at + 10);
      if (local + 30 > bytes.length || u32(local) !== 0x04034b50 || (method !== 0 && method !== 8)) throw no("damaged");
      const from = local + 30 + u16(local + 26) + u16(local + 28);
      if (from + size > bytes.length) throw no("damaged");
      const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + named)).replace(/\\/g, "/").replace(/^\//, "").toLowerCase();
      if (!parts.has(name)) parts.set(name, { packed: method === 8, at: from, size });
      at += 46 + named + u16(at + 30) + u16(at + 32);
    }
    return parts;
  };

  /** One part as text. It stops as soon as the part turns out larger than it may be, whatever it said about its size. */
  const unpack = async (bytes: Uint8Array, part: Part): Promise<string> => {
    const packed = bytes.slice(part.at, part.at + part.size);
    if (!part.packed) return new TextDecoder().decode(packed);
    if (typeof DecompressionStream !== "function") throw no("other");
    // Written by hand, not through a Blob: this file is also in Builder's worker, which has none.
    const inflate = new DecompressionStream("deflate-raw");
    const writer = inflate.writable.getWriter();
    // A damaged part is said by the reader below; the same refusal arrives here too.
    writer.write(packed).then(() => writer.close()).catch(() => {});
    const reader = inflate.readable.getReader();
    const words = new TextDecoder();
    let out = "";
    let size = 0;
    for (;;) {
      const next = await reader.read().catch(() => {
        throw no("damaged");
      });
      if (next.done) return out + words.decode();
      size += next.value.length;
      if (size > limits.part) {
        void reader.cancel().catch(() => undefined);
        throw no("unpacked");
      }
      out += words.decode(next.value, { stream: true });
    }
  };

  // ---- its XML ----------------------------------------------------------------------------------------

  const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
  const char = (n: number) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "");
  const plain = (s: string): string =>
    !s.includes("&") && !s.includes("_x")
      ? s
      : s
          .replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(\w{2,4}));/gi, (all, hex?: string, dec?: string, name?: string) => (hex ? char(parseInt(hex, 16)) : dec ? char(Number(dec)) : (NAMED[name ?? ""] ?? all)))
          .replace(/_x([0-9A-F]{4})_/g, (_all, hex: string) => char(parseInt(hex, 16)));

  /** Calls `on` for every tag, in order: its name without a prefix ("/" in front when it closes), its attributes, and the text up to the next tag. `on` answers false to stop. */
  const scan = (xml: string, on: (tag: string, attrs: string, text: string) => unknown) => {
    for (let i = xml.indexOf("<"); i >= 0; ) {
      if (xml.startsWith("<!--", i)) {
        i = xml.indexOf("<", xml.indexOf("-->", i) + 1 || xml.length);
        continue;
      }
      if (xml.startsWith("<![CDATA[", i)) {
        const close = xml.indexOf("]]>", i);
        if (close < 0) return;
        on("#", "", xml.slice(i + 9, close).replace(/&/g, "&amp;"));
        i = xml.indexOf("<", close);
        continue;
      }
      // Nothing a spreadsheet app writes has one.
      if (xml.startsWith("<!", i)) throw no("damaged");
      const close = xml.indexOf(">", i);
      if (close < 0) return;
      const next = xml.indexOf("<", close);
      const single = xml.charCodeAt(close - 1) === 47;
      const body = xml.slice(i + 1, single ? close - 1 : close);
      let cut = 0;
      while (cut < body.length && body.charCodeAt(cut) > 32) cut++;
      let tag = body.slice(0, cut);
      const colon = tag.indexOf(":");
      if (colon > 0) tag = (tag.charCodeAt(0) === 47 ? "/" : "") + tag.slice(colon + 1);
      if (on(tag, body.slice(cut), single ? "" : xml.slice(close + 1, next < 0 ? xml.length : next)) === false) return;
      if (single && on(`/${tag}`, "", "") === false) return;
      i = next;
    }
  };
  const seen = new Map<string, RegExp>();
  const attr = (attrs: string, name: string): string => {
    let re = seen.get(name);
    if (!re) { re = new RegExp(`\\s(?:\\w+:)?${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`); seen.set(name, re); }
    const m = re.exec(attrs);
    return m ? plain(m[1] ?? m[2] ?? "") : "";
  };

  // ---- the workbook -----------------------------------------------------------------------------------

  /** How a number is shown: as a day, a day with its time, a time, a percentage, or with zeros in front (`"000"`: three figures). */
  const shownAs = (id: number, code: string | undefined): string => {
    if (code === undefined) return id === 9 || id === 10 ? "%" : id === 22 ? "dt" : (id >= 18 && id <= 21) || (id >= 45 && id <= 47) ? "t" : (id >= 14 && id <= 17) || (id >= 27 && id <= 36) || (id >= 50 && id <= 58) ? "d" : "";
    const bare = (code.split(";")[0] ?? "").replace(/"[^"]*"|\\.|[_*]./g, "").replace(/\[(?!h+\]|m+\]|s+\])[^\]]*\]/gi, "").toLowerCase();
    if (/^0{2,}$/.test(bare)) return bare;
    if (bare.includes("%")) return "%";
    const time = /[hs]/.test(bare);
    return /[dy]/.test(bare) || (/m/.test(bare) && !time) ? (time ? "dt" : "d") : time ? "t" : "";
  };
  const two = (n: number) => String(n).padStart(2, "0");
  const shown = (raw: string, as: string, from1904: boolean): string => {
    const n = Number(raw);
    if (!raw || !Number.isFinite(n)) return raw;
    if (as === "%") return `${Number((n * 100).toPrecision(12))}%`;
    if (as[0] === "0") return n >= 0 && Number.isInteger(n) ? String(n).padStart(as.length, "0") : String(n);
    if (as && n >= 0 && n < 2_958_466) {
      const day = Math.floor(n);
      const time = Math.round((n - day) * 1440);
      const clock = `${two(Math.floor(time / 60) % 24)}:${two(time % 60)}`;
      if (as === "t") return day > 0 ? `${day * 24 + Math.floor(time / 60)}:${two(time % 60)}` : clock;
      // Excel believes 1900 was a leap year, so its first two months are one day off.
      const d = new Date(Date.UTC(1899, 11, 30) + (day + (from1904 ? 1462 : day < 60 ? 1 : 0) + (time === 1440 ? 1 : 0)) * 86_400_000);
      const date = `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())}`;
      return as === "dt" && time % 1440 ? `${date}T${clock}` : date;
    }
    // 0.1 + 0.2 as the person sees it.
    return String(Number(n.toPrecision(15)));
  };

  const workbook = async (bytes: Uint8Array): Promise<Book> => {
    const parts = index(bytes);
    const read = async (name: string) => {
      const part = parts.get(name);
      return part ? unpack(bytes, part) : "";
    };
    const main = [...parts.keys()].find((n) => /^xl\/workbook\w*\.xml$/.test(n));
    if (!main) throw no([...parts.keys()].some((n) => n === "content.xml" || n.endsWith(".iwa") || n.endsWith("workbook.bin")) ? "other" : "kind");
    const targets = new Map<string, string>();
    scan(await read(`${main.replace("xl/", "xl/_rels/")}.rels`), (tag, attrs) => {
      const to = attr(attrs, "Target").toLowerCase();
      if (tag === "Relationship") targets.set(attr(attrs, "Id"), to.startsWith("/") ? to.slice(1) : `xl/${to.replace(/^\.\//, "")}`);
    });
    let from1904 = false;
    const all: { name: string; part: string; hidden: boolean }[] = [];
    scan(await read(main), (tag, attrs) => {
      if (tag === "workbookPr") from1904 = /^(1|true)$/.test(attr(attrs, "date1904"));
      const part = tag === "sheet" ? targets.get(attr(attrs, "id")) : undefined;
      if (part && parts.has(part) && part.includes("worksheets/")) all.push({ name: attr(attrs, "name").slice(0, 60), part, hidden: /hidden/i.test(attr(attrs, "state")) });
    });
    const open = all.filter((s) => !s.hidden);
    const sheets = (open.length > 0 ? open : all).slice(0, limits.sheets);
    if (sheets.length === 0) throw no("empty");

    /** The texts and formats every sheet draws on, read once. */
    let common: Promise<{ words: string[]; looks: string[] }> | null = null;
    const shared = async () => {
      const words: string[] = [];
      let word: string | null = null;
      // `rPh`: how a Japanese word is read, written beside it.
      let aside = false;
      const near = (name: string) => [...targets.values()].find((p) => p.endsWith(name)) ?? `xl/${name}`;
      let inText = false;
      scan(await read(near("sharedstrings.xml")), (tag, _attrs, text) => {
        if (tag === "si") word = "";
        else if (tag === "/si") {
          words.push(plain(word ?? "").slice(0, limits.cell));
          word = null;
        } else if (tag === "rPh") aside = true;
        else if (tag === "/rPh") aside = false;
        if (tag === "t") inText = true;
        if (tag === "/t") inText = false;
        if ((tag === "t" || (tag === "#" && inText)) && word !== null && !aside && word.length < limits.cell) word += text;
      });
      const codes = new Map<number, string>();
      const looks: string[] = [];
      let cells = false;
      scan(await read(near("styles.xml")), (tag, attrs) => {
        if (tag === "numFmt") codes.set(Number(attr(attrs, "numFmtId")), attr(attrs, "formatCode"));
        else if (tag === "cellXfs") cells = true;
        else if (tag === "/cellXfs") cells = false;
        else if (tag === "xf" && cells) {
          const id = Number(attr(attrs, "numFmtId"));
          looks.push(shownAs(id, codes.get(id)));
        }
      });
      return { words, looks };
    };

    return {
      names: sheets.map((s) => s.name),
      sheet: async (which) => {
        const s = sheets[which];
        if (!s) throw no("empty");
        const { words, looks } = await (common ??= shared());
        const { out, add } = collect();
        out.name = s.name;
        let cells: string[] = [];
        let at = 0;
        let column = -1;
        let kind = "";
        let look = "";
        let raw = "";
        let within = "";
        scan(await read(s.part), (tag, attrs, text) => {
          if (tag === "row") {
            at = Number(attr(attrs, "r")) || at + 1;
            cells = [];
            column = -1;
          } else if (tag === "/row") return add(cells, at);
          else if (tag === "c") {
            const letters = /^[A-Z]{1,3}/.exec(attr(attrs, "r"))?.[0];
            column = letters ? [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1 : column + 1;
            kind = attr(attrs, "t");
            look = looks[Number(attr(attrs, "s") || 0)] ?? "";
            raw = "";
          } else if (tag === "v" || tag === "t") {
            within = tag;
            if (raw.length < limits.cell) raw += text;
          } else if (tag === "/v" || tag === "/t" || tag === "f") within = "";
          else if (tag === "#" && within) raw += text;
          else if (tag === "/c" && raw) {
            const value = kind === "s" ? (words[Number(raw)] ?? "") : kind === "str" || kind === "inlineStr" ? plain(raw) : kind === "b" ? (raw.trim() === "1" ? "TRUE" : "FALSE") : kind === "e" ? "" : kind === "d" ? raw.trim() : shown(raw.trim(), look, from1904);
            // Far to the right is only noted: `add` says the sheet is wide.
            if (value) cells[Math.min(column, limits.columns)] = value;
          } else if (tag === "/sheetData") return false;
          return true;
        });
        return out;
      },
    };
  };

  /** A file the person chose, whatever its name says it is. */
  const open = async (bytes: Uint8Array): Promise<Book> => {
    if (bytes.length === 0) throw no("empty");
    if (bytes.length > limits.bytes) throw no("big");
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) return workbook(bytes);
    if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
      // Excel locks a new file by putting it whole inside a file of the old kind.
      const head = new TextDecoder("latin1").decode(bytes.length > 400_000 ? bytes.subarray(-400_000) : bytes) + new TextDecoder("latin1").decode(bytes.subarray(0, 100_000));
      throw no(head.includes("E\0n\0c\0r\0y\0p\0t\0e\0d\0P\0a\0c\0k\0a\0g\0e") ? "password" : "old");
    }
    const sheet = text(decode(bytes));
    return { names: [""], sheet: async () => sheet };
  };

  return { open, text };
}
