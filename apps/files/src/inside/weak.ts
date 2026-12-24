// Names from what is inside (Labs): which names say nothing about the file ("scan0012", "IMG_2034", "document(4)"), and which
// are somebody's own words. When in doubt a name is good, because a good name must never be made worse. Pure.
import { splitEnding } from "../pick/names";
import { dayInName } from "./dates";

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

export const isWeak = (name: string, kind = "file"): boolean => kind === "file" && !name.startsWith(".") && weakStem(splitEnding(name, kind)[0]);

/** "07" of "07.md", where the folder counts its files: that number is an order somebody set, so it stays in front. */
export const countOf = (stem: string): string => /^\d{1,3}$/.exec(stem.trim())?.[0] ?? "";
