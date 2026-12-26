// What in a file is a title somebody wrote, and what only stands where one would: a template's word, a program's name, an address, a
// day. Used by Files ("Names from what is inside") and by Recipes (facts.ts). No name beats a poor one, so anything less sure is not
// a title. Pure.
import { dayInName } from "./days";

// ---- names that say nothing ----

/** Names other people and programs look for, whatever is in the file. */
const KEPT = /^(readme|licen[cs]e|copying|notice|changelog|contributing|authors|index|main|default|makefile|dockerfile|agents|claude|robots|humans|sitemap|manifest|package|tsconfig|config|settings|todo|inbox)$/i;

/** Words a program or a hurried person puts there, in a few languages. A name of these and numbers alone is weak. */
const EMPTY = new Set(("scan scans scanned scanner untitled unnamed unknown document documents doc docs file files new copy copie kopie copia of text txt texte page img image images photo photos picture pictures pic pics "
  + "download downloads downloaded attachment attachments att message messages email mail export exported output temp tmp blank empty draft final version ver rev v note memo pdf jpg jpeg png markdown md csv table data sheet workbook presentation slide slides spreadsheet "
  + "dokument unbenannt neu neues neue datei foto fotos bild sin título titulo documento nuevo archivo imagen sans titre nouveau fichier senza nuovo sem novo arquivo naamloos nieuw bestand "
  // Cameras, phones and scanners.
  + "dsc dscn dscf dcim pxl mvimg vid video mov dji gopr gx gh sam pict imgp cimg pano burst screenshot whatsapp wa wp mg epson canon hp adobe camscanner asdf asdfasdf qwerty").split(" "));

/** "document (4)", "notes - Copy", "Copy of plan": the name under the marks a second copy gets. */
export function withoutCopyMarks(stem: string): string {
  let name = stem.trim();
  for (let i = 0; i < 4; i++) {
    const next = name.replace(/[ _-]*\(\d{1,4}\)$/, "").replace(/[ _]*[-–]? *\b(?:copy|copie|kopie)(?:[ _-]?\d{1,3})?$/i, "").replace(/^copy(?: \d{1,3}| \(\d{1,3}\))? of /i, "").trim();
    if (next === name) break;
    name = next;
  }
  return name;
}

const UUID = /^\{?[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}\}?$/i;
/** Letters and digits that change places over and over, as in "a8f3k29xq1": nobody typed that. */
function random(name: string): boolean {
  if (UUID.test(name)) return true;
  if (!/^[a-z0-9_-]+$/i.test(name)) return false;
  const solid = name.replace(/[_-]/g, ""), runs = solid.match(/[a-z]+|\d+/gi) ?? [];
  const letters = Math.max(0, ...runs.filter((run) => /[a-z]/i.test(run)).map((run) => run.length));
  if (/^[0-9a-f]{8,}$/i.test(solid) && runs.length >= 4) return true;
  return solid.length >= 10 && runs.length >= 5 && letters <= 4;
}

/** Whether a name, its ending left off, says nothing about the file. */
export function weakStem(stem: string): boolean {
  if (KEPT.test(stem.trim())) return false;
  const name = withoutCopyMarks(stem.normalize("NFC"));
  if (!/[\p{L}\p{N}]/u.test(name)) return true;
  // "a.txt": one letter is a key somebody hit.
  if (/^[^\p{L}\p{N}]*[a-z][^\p{L}\p{N}]*$/iu.test(name)) return true;
  if (random(name) || /^p\d{7}$/i.test(name)) return true;
  const day = dayInName(name), rest = day ? `${name.slice(0, day.at)} ${name.slice(day.at + day.length)}` : name;
  const words = rest.match(/\p{L}+|\p{N}+/gu) ?? [];
  // A day on its own is a good name (a daily note), unless a camera wrote it with the time run together.
  if (!words.length) return !!day?.packed && !!day.time;
  // "2026" is a year somebody chose.
  if (words.length === 1 && /^(19|20)\d\d$/.test(words[0] ?? "")) return false;
  // A screenshot that says when it was taken already says what it is.
  if (day && !day.packed && words.some((word) => /^(screenshot|whatsapp)$/i.test(word))) return false;
  return words.every((word) => /^\p{N}+$/u.test(word) || EMPTY.has(word.toLowerCase()));
}

// ---- titles ----

/** Titles that say nothing: a template's, a program's, or a part every document has. */
const NO_TITLE = /^(introduction|overview|contents|table of contents|summary|abstract|agenda|heading( \d+)?|title|your title( here)?|home|homepage|welcome|error|not found|40[34].*|loading|(powerpoint|microsoft word|microsoft excel|libreoffice)\b.*|(presentation|document|book|sheet|slide|page|chapter|section|artboard|layer|group|icon|logo|svg|vector|frame) ?\d*|hello world|lorem ipsum.*|hi|hello|test|section|begin|start|null|undefined|none|n\/a)$/i;
const FILE_NAME = /\.(docx?|xlsx?|pptx?|pdf|indd|qxd|pages|odt|rtf|txt|md|html?|tmp|png|jpe?g|svg|ai|psd|dwg|csv|key|log)$/i;

/** A title as one plain line: no control or direction marks, no pictures, no quotes around it. */
export function plainTitle(raw: string): string {
  const line = raw.slice(0, 400).normalize("NFC").replace(/[\p{Cc}\p{Zl}\p{Zp}\p{Zs}]+/gu, " ").replace(/[\p{Cf}\p{Co}\p{Cn}\uFFFD]/gu, "").replace(/\p{Extended_Pictographic}\uFE0F?/gu, " ").replace(/\s+/g, " ").trim();
  return line.replace(/^["'“”‘’«»*_=~#\s·•–—-]+|["'“”‘’«»*_=~#\s·•–—:;,-]+$/gu, "").replace(/(?<!\b\p{L})\.+$/u, "").trim();
}

const SMALL = new Set("a an and at by for from in of on or the to with de la le el et und von der die das y e".split(" ")), SHORT_NAMES = new Set("usa uk eu uae".split(" "));
/** "ACME SUPPLIES LTD" as a person would type it. A word with no vowel (BBC, NHS) is an abbreviation and stays. */
export function calm(title: string): string {
  const letters = title.replace(/[^\p{L}]/gu, "");
  if (letters.length < 5 || letters !== letters.toUpperCase() || letters === letters.toLowerCase()) return title;
  let first = true;
  return title.replace(/\p{L}[\p{L}'’]*/gu, (word) => {
    const low = word.toLowerCase(), lead = first;
    first = false;
    if (SHORT_NAMES.has(low) || (word.length > 1 && word.length <= 4 && !/[aeiouyà-ü]/i.test(word) && !/^(ltd|st|mr|mrs|dr)$/i.test(word))) return word;
    return SMALL.has(low) && !lead ? low : (word[0] ?? "") + low.slice(1);
  });
}

/** The title, made plain, or nothing when it is not one worth a name. */
export function usable(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const title = plainTitle(raw), letters = title.match(/\p{L}/gu)?.length ?? 0;
  if (letters < (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(title) ? 2 : 3) || letters / title.length < 0.45) return undefined;
  if (NO_TITLE.test(title) || weakStem(title) || FILE_NAME.test(title) || /https?:|www\.|[\w.]@[\w-]+\.|^[a-z]:\\|^\/|[{}<>=]|\$\{|lorem ipsum/i.test(title)) return undefined;
  return calm(title);
}

// ---- lines of plain text ----

export const DAY_LABEL = /^\W{0,4}((?:invoice|issue|statement|receipt|order|bill|letter|quote|payment|delivery|contract|meeting|report) date|date of (?:issue|invoice)|date issued|issued(?: on)?|dated|date)\b\W{0,4}\s{0,3}(.{4,60})$/i;
export const NUMBER_LABEL = /^\W{0,4}(?:invoice|receipt|order|quote|statement|bill|account|reference|ref)\s{0,2}(?:number|num|no\.?|nr\.?|#|id)?\s{0,2}[:#]\s{0,3}([a-z0-9][a-z0-9/_-]{1,20})\s*$/i;
const PAPERS = "invoice|receipt|quote|quotation|estimate|statement|purchase order|credit note|delivery note|bill";
export const PAPER = new RegExp(`^(?:tax |sales |vat |pro ?forma )?(${PAPERS})\\b`, "i");
export const PAPER_ONLY = new RegExp(`^(?:tax |sales |vat |pro ?forma )?(${PAPERS})(?:\\s{0,2}(?:number|no\\.?|nr\\.?|#)?\\s{0,2}[:#]?\\s{0,2}[a-z]{0,4}[-/ ]?\\d[\\w/-]{0,20})?$`, "i");

export const cutLines = (text: string, most: number): string[] => text.split(/\r\n|\r|\n/, most).map((line) => line.slice(0, 400));

export const DETAIL = /^\d+[\w\s,.-]*\b(?:street|st|road|rd|lane|avenue|ave|quay|way|drive|square)\b|^(?:tel|phone|fax|e-?mail|web|vat|page)\b|^\+?[\d\s()./-]{6,}$|@|www\./i;
const looksWritten = (line: string) => /^[\p{Lu}\p{Lt}\p{Lo}\p{N}"“'‘«(#¿¡]/u.test(line);
/** A line somebody would put above the text, and not the text itself. */
export function titleLine(line: string, next: string | undefined): string | undefined {
  if (line.length > 90 || /[;{}\\]$|[,]$|^[-+*>]\s|^\d{1,2}:\d\d|^\[|\t.*\t/.test(line) || (/^\d{4}-\d\d-\d\d[T ]\d\d:/.test(line))) return undefined;
  const count = line.split(/\s+/).length;
  if (/^(?:hi|hello|hey|dear|good (?:morning|afternoon|evening)|thanks|thank you)\b/i.test(line)) return undefined;
  if (count > 12 || (/[.!?]$/.test(line) && count > 6) || !looksWritten(line)) return undefined;
  const apart = next === undefined || !next.trim() || /^\s*[=\-_*~]{3,}\s*$/.test(next);
  return count < 2 && !apart ? undefined : usable(line);
}
