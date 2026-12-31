// Records on their way out, without a screen (docs/design/builder-app-take-out.md): a real .xlsx with the dates as dates and the
// numbers as numbers, one sheet for each table, and what a value says in a file. The screen is takeOutPanel.ts.
//
// `sheetWriter` is one closed function, serialised with `toString()` into the file of the Records window: nothing outside its own
// body. What it writes, sheet/read.ts and bring.ts read back. Pure: no DOM, no Preact.
import type { AppRecord, recordTools, TableField, TableSpec } from "./records";

type Tools = ReturnType<typeof recordTools>;

/** Some records of one table, and the fields of them that go out, in order. */
export interface OutPart {
  t: TableSpec;
  fields: TableField[];
  records: AppRecord[];
}

export function sheetWriter(tools: Tools, tables: readonly TableSpec[], rowsOf: (table: string) => AppRecord[]) {
  const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

  /** What a value says in a file, as `cellReader.value` reads it again. Dates as they are kept. Not for numbers. */
  const wordsOf = () => {
    const names = new Map<string, Map<string, string>>();
    const nameOf = (table: string | undefined, id: unknown) => {
      const to = tables.find((x) => x.name === table);
      if (!to) return "";
      let known = names.get(to.name);
      if (!known) {
        known = new Map(rowsOf(to.name).map((r) => [r.id, tools.title(to, r)]));
        names.set(to.name, known);
      }
      return known.get(String(id)) ?? "";
    };
    return (f: TableField, v: unknown): string => {
      if (v === null || v === undefined || v === "") return "";
      if (f.type === "link") return nameOf(f.table, v);
      if (f.type === "file" && Array.isArray(v)) return v.map((k) => String((k as { name?: unknown } | null)?.name ?? "")).join("; ");
      if (Array.isArray(v)) {
        const comma = v.some((x) => /[,;]/.test(String(x)));
        // The mark at the end says that the comma in the only one does not part it. Quotation marks say so of a semicolon.
        return `${v.map((x) => (String(x).includes(";") ? `"${String(x).replace(/"/g, '""')}"` : x)).join(comma ? "; " : ", ")}${comma && v.length === 1 ? ";" : ""}`;
      }
      if (typeof v === "boolean") return v ? "Yes" : "No";
      if (typeof v === "object") return String((v as { name?: unknown }).name ?? "");
      return f.type === "datetime" ? String(v).replace("T", " ") : String(v);
    };
  };

  // ---- .csv

  /** The names of the columns and every record, a line each. `mark` parts the cells: a tab for the clipboard, which a sheet takes as cells. */
  const lined = (part: OutPart, mark: "," | "\t"): string[] => {
    const words = wordsOf();
    const cell = (given: string, number = false): string => {
      let s = given;
      // It would run as a formula. A phone number starts with a plus and is none.
      if (!number && /^'*[=+\-@\t\r]/.test(s) && !/^[+-]?[\d\s().,/-]*$/.test(s)) s = `'${s}`;
      return (mark === "\t" ? /["\n\r\t]/ : /[",;\n\r\t]|^\s|\s$/).test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [part.fields.map((f) => cell(capital(tools.say(f)))).join(mark)];
    for (const kept of part.records) {
      const r = tools.work(part.t, kept);
      lines.push(part.fields.map((f) => cell(f.type === "long" ? tools.plain(r[f.name], true) : words(f, r[f.name]), typeof r[f.name] === "number")).join(mark));
    }
    return lines;
  };
  const csv = (part: OutPart): string => `\ufeff${lined(part, ",").join("\r\n")}\r\n`;
  const tabbed = (part: OutPart): string => lined(part, "\t").join("\n");

  // ---- .xlsx

  const esc = (s: string) =>
    s
      .slice(0, 32_000) // What one cell takes is a little more.
      .replace(/\r\n?/g, "\n")
      // biome-ignore lint/suspicious/noControlCharactersInRegex: they are what is taken out, as XML does not allow them
      .replace(/[\u0000-\u0008\u000b-\u001f\ufffe\uffff]/g, "")
      // Half of a pair, as `slice` may leave one.
      .replace(/[\ud800-\udbff][\udc00-\udfff]|[\ud800-\udfff]/g, (m) => (m.length === 2 ? m : ""))
      .replace(/_x(?=[0-9A-Fa-f]{4}_)/g, "_x005F_x")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  const letters = (n: number): string => (n >= 26 ? letters(Math.floor(n / 26) - 1) : "") + String.fromCharCode(65 + (n % 26));
  /** The number a spreadsheet keeps for a day, with its time after the point. Null before March 1900, where Excel counts a day that never was. */
  const serial = (v: string): number | null => {
    const m = /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d)(?::(\d\d))?)?/.exec(v);
    if (!m) return null;
    const at = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0), Number(m[6] ?? 0));
    const n = (at - Date.UTC(1899, 11, 30)) / 86_400_000;
    return Number.isFinite(n) && n >= 61 ? n : null;
  };
  /** Places in `STYLES`. */
  const HEAD = 1, DAY = 2, MOMENT = 3, LONG = 4;
  const STYLES =
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts>' +
    '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF1F1F4"/><bgColor indexed="64"/></patternFill></fill></fills>' +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    `<cellXfs count="5">${[[0, 0, 0, ""], [0, 1, 2, ""], [14, 0, 0, ""], [22, 0, 0, ""], [0, 0, 0, ' wrapText="1"']].map(([format, font, fill, more]) => `<xf numFmtId="${format}" fontId="${font}" fillId="${fill}" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="top"${more}/></xf>`).join("")}</cellXfs>` +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

  /** A long text's headings (longText.ts) stand out in bold. The text is the one that was typed, so it comes back the same through the import. */
  const said = (s: string, long: boolean): string => {
    const t = (text: string) => `<t xml:space="preserve">${esc(text)}</t>`;
    const runs = long ? s.slice(0, 32_000).split(/^( {0,3}#{1,3}[ \t]+\S.*)$/m) : [];
    return runs.length < 2 ? t(s) : runs.map((run, i) => (run ? `<r><rPr>${i % 2 ? "<b/>" : ""}<sz val="11"/><rFont val="Calibri"/><family val="2"/></rPr>${t(run)}</r>` : "")).join("");
  };

  const sheet = (part: OutPart, words: ReturnType<typeof wordsOf>, first: boolean): string => {
    const text = (c: number, r: number, s: string, look: number) => `<c r="${letters(c)}${r}" t="inlineStr"${look ? ` s="${look}"` : ""}><is>${said(s, look === LONG)}</is></c>`;
    const heads = part.fields.map((f) => capital(tools.say(f)));
    const wide = heads.map((h) => h.length + 3);
    const rows = [`<row r="1">${heads.map((h, c) => text(c, 1, h, HEAD)).join("")}</row>`];
    part.records.forEach((kept, i) => {
      const r = tools.work(part.t, kept);
      const at = i + 2;
      let out = "";
      part.fields.forEach((f, c) => {
        const v = r[f.name];
        const n = typeof v === "number" ? (Number.isFinite(v) ? v : null) : (f.type === "date" || f.type === "datetime") && typeof v === "string" ? serial(v) : null;
        const s = n === null || typeof v !== "number" ? words(f, v) : String(n);
        if (!s) return;
        const row = s.indexOf("\n");
        wide[c] = Math.max(wide[c] ?? 0, Math.min(row < 0 ? s.length : row, 60) + 2);
        out += n === null ? text(c, at, s, f.type === "long" ? LONG : 0) : `<c r="${letters(c)}${at}"${f.type === "date" ? ` s="${DAY}"` : f.type === "datetime" ? ` s="${MOMENT}"` : ""}><v>${n}</v></c>`;
      });
      rows.push(`<row r="${at}">${out}</row>`);
    });
    const end = letters(Math.max(part.fields.length - 1, 0));
    return (
      `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView${first ? ' tabSelected="1"' : ""} workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft"/></sheetView></sheetViews>` +
      `<cols>${wide.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${Math.max(10, w)}" customWidth="1"/>`).join("")}</cols><sheetData>${rows.join("")}</sheetData><autoFilter ref="A1:${end}${part.records.length + 1}"/><pageSetup orientation="landscape" fitToHeight="0"/></worksheet>`
    );
  };

  /** Names a spreadsheet takes: 31 letters, none of these marks, no two the same. */
  const sheetNames = (parts: OutPart[]): string[] => {
    const had = new Set<string>(["history"]);
    return parts.map((p) => {
      // biome-ignore lint/suspicious/noControlCharactersInRegex: they are what is taken out
      const plain = capital(p.t.many).replace(/[[\]:*?/\\\u0000-\u001f]/g, " ").replace(/\s+/g, " ").replace(/^[\s']+|[\s']+$/g, "") || "Records";
      let name = plain.slice(0, 31).trim();
      for (let i = 2; had.has(name.toLowerCase()); i++) name = `${plain.slice(0, 27).trim()} ${i}`;
      had.add(name.toLowerCase());
      return name;
    });
  };

  const xlsx = async (parts: OutPart[]): Promise<Uint8Array<ArrayBuffer>> => {
    const words = wordsOf();
    const names = sheetNames(parts);
    const TOP = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
    const RELS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    const main = "application/vnd.openxmlformats-officedocument.spreadsheetml.";
    const files: [string, string][] = [
      ["[Content_Types].xml", `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${main}sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${main}styles+xml"/>${parts.map((_p, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${main}worksheet+xml"/>`).join("")}</Types>`],
      ["_rels/.rels", `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${RELS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
      ["xl/workbook.xml", `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${RELS}"><sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`],
      ["xl/_rels/workbook.xml.rels", `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${parts.map((_p, i) => `<Relationship Id="rId${i + 1}" Type="${RELS}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${parts.length + 1}" Type="${RELS}/styles" Target="styles.xml"/></Relationships>`],
      ["xl/styles.xml", STYLES],
    ];
    for (const [i, p] of parts.entries()) {
      files.push([`xl/worksheets/sheet${i + 1}.xml`, sheet(p, words, i === 0)]);
      await new Promise<void>((go) => setTimeout(go, 0));
    }
    return zip(files.map(([name, text]) => [name, TOP + text]));
  };

  // ---- the file it is all in

  const pack = async (bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer> | null> => {
    // An older computer has no way to make it smaller: the file is only larger there.
    if (typeof CompressionStream !== "function") return null;
    try {
      return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());
    } catch {
      return null;
    }
  };
  const zip = async (files: [string, string][]): Promise<Uint8Array<ArrayBuffer>> => {
    const table = Uint32Array.from({ length: 256 }, (_x, n) => {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      return c;
    });
    const sum = (bytes: Uint8Array) => {
      let c = 0xffffffff;
      for (let i = 0; i < bytes.length; i++) c = (table[(c ^ (bytes[i] as number)) & 0xff] as number) ^ (c >>> 8);
      return (c ^ 0xffffffff) >>> 0;
    };
    const say = new TextEncoder();
    const now = new Date();
    const stamp = [(now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1), ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()] as const;
    /** Numbers of two bytes, or of four where given as `[n]`. */
    const head = (...parts: (number | [number])[]) => {
      const out = new Uint8Array(parts.reduce<number>((n, p) => n + (typeof p === "number" ? 2 : 4), 0));
      const view = new DataView(out.buffer);
      let at = 0;
      for (const p of parts) {
        if (typeof p === "number") view.setUint16(at, p, true);
        else view.setUint32(at, p[0], true);
        at += typeof p === "number" ? 2 : 4;
      }
      return out;
    };
    const body: Uint8Array<ArrayBuffer>[] = [];
    const list: Uint8Array<ArrayBuffer>[] = [];
    let at = 0;
    for (const [path, text] of files) {
      const name = say.encode(path);
      const raw = say.encode(text);
      const small = await pack(raw);
      const data = small ?? raw;
      // What both headers say of it, in the same order.
      const about = [0x0800, small ? 8 : 0, ...stamp, [sum(raw)], [data.length], [raw.length], name.length, 0] as (number | [number])[];
      const local = head([0x04034b50], 20, ...about);
      list.push(head([0x02014b50], 20, 20, ...about, 0, 0, 0, [0], [at]), name);
      body.push(local, name, data);
      at += local.length + name.length + data.length;
    }
    const size = list.reduce((n, p) => n + p.length, 0);
    const all = [...body, ...list, head([0x06054b50], 0, 0, files.length, files.length, [size], [at], 0)];
    const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
    let to = 0;
    for (const p of all) {
      out.set(p, to);
      to += p.length;
    }
    return out;
  };

  return { csv, tabbed, xlsx };
}
