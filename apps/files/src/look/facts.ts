// Quick look and details (Labs): the facts of one file. What the list knows is there at once; the rest is read with the readers Files
// has already (kinds/, inside/, photos/, zip/), a part of the file at a time, and only read.
import { mini } from "@mini/sdk";
import { parseDelimited } from "../core";
import { pdfTitle } from "../inside/pdf";
import { openPack } from "../kinds/pack";
import { openBytes } from "../kinds/read";
import { clock, spoken } from "../kinds/media";
import { openBook } from "../kinds/sheet";
import { readDeck } from "../kinds/slides";
import { readWord } from "../kinds/word";
import { factsOf, HEAD_MORE } from "../photos/facts";
import { WORKSPACE } from "../policy";
import { openZip } from "../zip/disk";
import { cameraFacts, exifIn, svgSize, webpSize } from "./camera";
import { endingOf, kindWords, sortOf, type LookItem } from "./item";
import { mediaOf } from "./length";
import { holdPdf } from "./pdfs";
import { count, dateFact, megapixels, paperWords, placeWords, plural, sizeFact, type Fact, type FactGroup } from "./words";

/** What the list says of it, without reading it. */
export function firstFacts(item: LookItem, now = Date.now()): FactGroup {
  const changed = dateFact("changed", "Changed", item.mtime, now);
  return { key: "file", title: item.kind === "dir" ? "Folder" : "File", facts: [
    { key: "kind", label: "Kind", value: kindWords(item) },
    ...(item.kind === "file" ? [sizeFact(Math.max(0, item.size))] : []),
    ...(item.path ? [{ key: "place", label: "Place", value: placeWords(item.path), copy: item.path }] : []),
    ...(changed ? [changed] : []),
  ] };
}

/** The most text that is read through to count it. */
const MOST_TEXT = 40 * 1024 * 1024, MOST_TABLE = 20 * 1024 * 1024, STEP = 2 * 1024 * 1024;
export interface TextCount { lines: number; words: number; letters: number }
/** Counts as it goes, so a long file is never held whole. Chinese and Japanese have no spaces: each letter counts as a word, as in Word. */
export function textCounter(): { add: (text: string) => void; done: () => TextCount } {
  let breaks = 0, words = 0, letters = 0, inside = false, last = 0;
  return {
    add(text) {
      for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        if (c < 0xdc00 || c > 0xdfff) letters++;
        if (c === 10 ? last !== 13 : c === 13) breaks++;
        last = c;
        if (c === 32 || (c >= 9 && c <= 13) || c === 0xa0 || c === 0x3000 || (c >= 0x2000 && c <= 0x200a) || c === 0x2028 || c === 0x2029) inside = false;
        else if ((c >= 0x3040 && c <= 0x30ff) || (c >= 0x3400 && c <= 0x9fff)) { words++; inside = false; }
        else if (!inside) { words++; inside = true; }
      }
    },
    done: () => ({ lines: letters ? breaks + (last === 10 || last === 13 ? 0 : 1) : 0, words, letters }),
  };
}

const say = (key: string, title: string, facts: (Fact | undefined | false | "")[]): FactGroup[] => { const some = facts.filter((f): f is Fact => !!f); return some.length ? [{ key, title, facts: some }] : []; };

async function pictureFacts(item: LookItem, workspace: string | undefined): Promise<FactGroup[]> {
  const { range } = openBytes(item.path, workspace), head = await range(0, Math.min(item.size, HEAD_MORE)), end = endingOf(item.path);
  let { w, h } = factsOf(head);
  if (!w || !h) ({ w, h } = webpSize(head) ?? (end === "svg" ? svgSize(new TextDecoder().decode(head)) : undefined) ?? { w: undefined, h: undefined });
  const exif = end === "svg" ? undefined : exifIn(head), mp = w && h && end !== "svg" ? megapixels(w, h) : "";
  return [
    ...say("picture", "Picture", [w && h ? { key: "pixels", label: "Dimensions", value: `${count(w)} × ${count(h)}`, ...(mp ? { sub: mp } : {}) } : undefined]),
    ...say("camera", "Camera", exif ? cameraFacts(exif) : []),
  ];
}

async function pdfFacts(item: LookItem, workspace: string | undefined): Promise<FactGroup[]> {
  const held = holdPdf(item.path, item.size, item.mtime, workspace);
  try {
    const doc = await held.doc, page = await doc.getPage(1), { width, height } = page.getViewport({ scale: 1 });
    const { range } = openBytes(item.path, workspace), start = await range(0, Math.min(item.size, 65_536)), end = item.size > 65_536 ? await range(Math.max(65_536, item.size - 131_072), Math.min(131_072, item.size - 65_536)) : undefined;
    const title = pdfTitle(end ? [start, end] : [start])?.replace(/\s+/g, " ").trim();
    return say("pdf", "Document", [
      title && { key: "title", label: "Title", value: title },
      { key: "pages", label: "Pages", value: count(doc.numPages) },
      { key: "paper", label: "Page size", value: paperWords(width, height) },
    ]);
  } finally { held.free(); }
}

async function officeFacts(item: LookItem, sort: "word" | "sheet" | "slides", workspace: string | undefined): Promise<FactGroup[]> {
  const pack = await openPack(item.size, openBytes(item.path, workspace).range);
  if (sort === "word") { const doc = await readWord(pack); return say("word", "Document", [{ key: "words", label: "Words", value: `${count(doc.words)}${doc.cut ? " or more" : ""}` }]); }
  if (sort === "slides") { const deck = await readDeck(pack), n = deck.slides.length + deck.more, out = deck.slides.filter((s) => s.hidden).length; return say("slides", "Slides", [{ key: "slides", label: "Slides", value: count(n), ...(out ? { sub: `${count(out)} ${out === 1 ? "is" : "are"} left out of the show` } : {}) }]); }
  const book = await openBook(pack), first = book.sheets.find((s) => s.part && !s.hidden) ?? book.sheets.find((s) => s.part), sheet = first && await book.read(first).catch(() => undefined);
  const hidden = book.sheets.filter((s) => s.hidden).length;
  return say("sheet", "Workbook", [
    { key: "sheets", label: "Sheets", value: count(book.sheets.length), sub: [book.sheets.slice(0, 4).map((s) => s.name).join(", ") + (book.sheets.length > 4 ? "…" : ""), hidden ? `${hidden} hidden` : ""].filter(Boolean).join(" · ") },
    sheet && { key: "cells", label: book.sheets.length > 1 ? `In “${first?.name}”` : "Cells", value: `${plural(sheet.rows.length + sheet.moreRows, "row")}, ${plural(sheet.columns + sheet.moreColumns, "column")}` },
  ]);
}

async function mediaFacts(item: LookItem, sort: "sound" | "video", workspace: string | undefined): Promise<FactGroup[]> {
  const m = await mediaOf(openBytes(item.path, workspace).range, item.size);
  return say("media", sort === "sound" ? "Sound" : "Video", [
    m.seconds !== undefined && { key: "length", label: "Length", value: clock(m.seconds) || "0:00", ...(m.seconds >= 60 ? { sub: spoken(m.seconds) } : {}) },
    sort === "video" && m.w && m.h ? { key: "pixels", label: "Dimensions", value: `${count(m.w)} × ${count(m.h)}` } : undefined,
    m.rate ? { key: "quality", label: "Quality", value: [`${Number((m.rate / 1000).toFixed(1))} kHz`, m.channels === 1 ? "one channel" : m.channels === 2 ? "stereo" : m.channels ? `${m.channels} channels` : ""].filter(Boolean).join(", ") } : undefined,
    m.seconds ? { key: "bitrate", label: "Data rate", value: `${count(Math.round((item.size * 8) / m.seconds / 1000))} kbit/s` } : undefined,
  ]);
}

async function zipFacts(item: LookItem): Promise<FactGroup[]> {
  const { layout } = await openZip(item.path), bytes = layout.items.reduce((n, one) => n + one.entry.size, 0), locked = layout.items.filter((one) => one.entry.locked).length;
  return say("zip", "What is in it", [
    { key: "files", label: "Files", value: count(layout.items.length), ...(layout.folders.length ? { sub: `In ${plural(layout.folders.length, "folder")}` } : {}) },
    bytes > 0 && { ...sizeFact(bytes), key: "unpacked", label: "Unpacked" },
    locked > 0 && { key: "locked", label: "Password", value: locked === layout.items.length ? "Needed for all of it" : `Needed for ${plural(locked, "file")}` },
  ]);
}

/** Text, by what is in it and not by its name. Nothing for a file that is not text. */
async function textFacts(item: LookItem, sort: string, workspace: string | undefined, live: () => boolean): Promise<FactGroup[]> {
  if (item.size > MOST_TEXT) return say("text", "Text", sort === "other" ? [] : [{ key: "long", label: "Words", value: "Too long to count" }]);
  const { piece } = openBytes(item.path, workspace), decode = new TextDecoder("utf-8", { fatal: true }), counter = textCounter(), table = sort === "table" && item.size <= MOST_TABLE;
  let whole = "";
  try {
    for (let at = 0; at < item.size && live();) {
      const { bytes } = await piece(at, Math.min(at ? STEP : 65_536, item.size - at));
      if (!bytes.length) break;
      if (bytes.includes(0)) return [];
      at += bytes.length;
      const text = decode.decode(bytes, { stream: at < item.size });
      counter.add(text);
      if (table) whole += text;
    }
  } catch (e) { if (e instanceof TypeError) return []; throw e; }
  if (!live()) return [];
  const { lines, words, letters } = counter.done();
  if (table) {
    const rows = parseDelimited(whole.replace(/^\ufeff/, ""), endingOf(item.path) === "tsv" ? "\t" : ",", Number.MAX_SAFE_INTEGER), columns = rows.reduce((n, row) => Math.max(n, row.length), 0);
    return say("table", "Table", [{ key: "rows", label: "Rows", value: count(rows.length), ...(rows.length > 1 ? { sub: "With the heading row" } : {}) }, { key: "columns", label: "Columns", value: count(columns), sub: rows[0]?.some(Boolean) ? `${rows[0].slice(0, 4).filter(Boolean).join(", ")}${rows[0].length > 4 ? "…" : ""}` : undefined }]);
  }
  return say("text", "Text", [
    { key: "words", label: "Words", value: count(words) }, { key: "lines", label: "Lines", value: count(lines) }, { key: "letters", label: "Characters", value: count(letters) },
  ]);
}

/** What the kind of file has to say besides. An empty answer is a fact too: there is nothing more. */
export async function moreFacts(item: LookItem, workspace: string | undefined, live: () => boolean): Promise<FactGroup[]> {
  if (item.kind !== "file" || !item.size || item.blocked) return [];
  const sort = sortOf(item);
  switch (sort) {
    case "picture": return pictureFacts(item, workspace);
    case "pdf": return pdfFacts(item, workspace);
    case "word": case "sheet": case "slides": return officeFacts(item, sort, workspace);
    case "sound": case "video": return mediaFacts(item, sort, workspace);
    case "zip": return zipFacts(item);
    default: {
      if (/^(heic|heif|tiff?|dng|nef|arw|cr2)$/.test(endingOf(item.path))) {
        const exif = exifIn(await openBytes(item.path, workspace).range(0, Math.min(item.size, HEAD_MORE)));
        return exif ? say("camera", "Camera", cameraFacts(exif)) : [];
      }
      return textFacts(item, sort, workspace, live);
    }
  }
}

/** The file as it is on disk now, where the host says: the list may be a while old. */
export async function freshItem(item: LookItem): Promise<LookItem> {
  if (item.kind !== "file" || !mini.fs?.stat) return item;
  try {
    const now = await mini.fs.stat(`${WORKSPACE}/${item.path}`);
    return now?.exists === false || now?.kind !== "file" ? item : { ...item, size: now.size, mtime: now.mtime || item.mtime };
  } catch { return item; }
}
