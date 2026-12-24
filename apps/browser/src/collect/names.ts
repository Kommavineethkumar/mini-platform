// Save what's on this page (Labs, `labsCollect`): names. What a file is called when it is kept, from the words of its link and never from
// where those words would lead. The rules for a safe name mirror apps/files/src/zip/paths.ts, which Files holds this to again
// (apps/files/src/pageFiles.ts): nothing unseen, nothing that turns text around, no path, no name a computer keeps for itself. Pure.

/** Kinds of files a page can hold, by the end of their name. */
export const DOC = ["pdf", "doc", "docx", "odt", "rtf", "txt", "md", "pages", "xls", "xlsx", "ods", "csv", "tsv", "numbers", "ppt", "pptx", "pps", "ppsx", "odp", "key", "epub", "mobi", "zip", "7z", "rar", "tar", "gz", "tgz", "ics", "vcf", "json", "xml", "gpx", "kml", "geojson", "ai", "eps", "psd", "indd", "sketch", "dwg", "dxf", "stl", "docm", "xlsm", "pptm"] as const;
export const PICTURE = ["png", "jpg", "jpeg", "jfif", "gif", "webp", "avif", "svg", "bmp", "tif", "tiff", "heic"] as const;
export const SOUND = ["mp3", "m4a", "wav", "ogg", "oga", "opus", "flac", "aac"] as const;
export const VIDEO = ["mp4", "m4v", "webm", "mov", "mkv", "avi", "ogv"] as const;
/** What runs when it is opened. */
export const PROGRAM = ["exe", "msi", "msix", "appx", "com", "scr", "pif", "cpl", "bat", "cmd", "ps1", "psm1", "vbs", "vbe", "wsf", "wsh", "hta", "js", "mjs", "jse", "lnk", "reg", "jar", "app", "pkg", "mpkg", "dmg", "command", "workflow", "sh", "bash", "zsh", "csh", "run", "deb", "rpm", "appimage", "desktop", "apk", "ipa", "docm", "xlsm", "pptm"] as const;
const has = (list: readonly string[], ext: string) => list.includes(ext);
export const isProgram = (ext: string): boolean => has(PROGRAM, ext);
export const isPicture = (ext: string): boolean => has(PICTURE, ext);
export const isSound = (ext: string): boolean => has(SOUND, ext);
export const isVideo = (ext: string): boolean => has(VIDEO, ext);
export const isFile = (ext: string): boolean => has(DOC, ext) || isProgram(ext);

const WORDS: Record<string, string> = {
  pdf: "PDF", doc: "Word", docx: "Word", docm: "Word with macros", odt: "Text document", rtf: "Text document", txt: "Text", md: "Text", pages: "Pages", xls: "Excel", xlsx: "Excel", xlsm: "Excel with macros", ods: "Spreadsheet", csv: "Table", tsv: "Table", numbers: "Numbers",
  ppt: "Slides", pptx: "Slides", pps: "Slides", ppsx: "Slides", pptm: "Slides with macros", odp: "Slides", key: "Keynote", epub: "Book", mobi: "Book", zip: "Zip", "7z": "Archive", rar: "Archive", tar: "Archive", gz: "Archive", tgz: "Archive", ics: "Calendar", vcf: "Contact", gpx: "Map track", kml: "Map",
};
/** "PDF", "Slides", "Program". */
export const typeWords = (ext: string): string => WORDS[ext] ?? (isProgram(ext) ? "Program" : isPicture(ext) ? "Picture" : isSound(ext) ? "Sound" : isVideo(ext) ? "Video" : ext ? ext.toUpperCase() : "File");

const TYPES: Record<string, string> = {
  "application/pdf": "pdf", "application/msword": "doc", "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx", "application/vnd.oasis.opendocument.text": "odt", "application/rtf": "rtf", "text/rtf": "rtf", "text/plain": "txt", "text/markdown": "md",
  "application/vnd.ms-excel": "xls", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx", "application/vnd.oasis.opendocument.spreadsheet": "ods", "text/csv": "csv",
  "application/vnd.ms-powerpoint": "ppt", "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx", "application/vnd.oasis.opendocument.presentation": "odp", "application/epub+zip": "epub", "application/zip": "zip", "application/x-zip-compressed": "zip",
  "text/calendar": "ics", "text/vcard": "vcf", "text/x-vcard": "vcf", "application/json": "json", "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/avif": "avif", "image/svg+xml": "svg", "image/bmp": "bmp", "image/tiff": "tif", "image/heic": "heic",
  "audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/wav": "wav", "audio/x-wav": "wav", "audio/ogg": "ogg", "audio/flac": "flac", "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov",
  "application/x-msdownload": "exe", "application/x-msdos-program": "exe", "application/vnd.microsoft.portable-executable": "exe", "application/x-apple-diskimage": "dmg", "application/java-archive": "jar", "application/x-sh": "sh", "application/vnd.android.package-archive": "apk", "text/javascript": "js", "application/javascript": "js",
};
export const extOfType = (type: string): string => TYPES[(type.split(";")[0] ?? "").trim().toLowerCase()] ?? "";
/** The site answered with a page where a file should be: most often its sign-in. */
export const isPageType = (type: string): boolean => /^\s*(text\/html|application\/xhtml\+xml)/i.test(type);

const decode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
const ENDING = /\.([a-z0-9]{1,8})$/i;
const known = (ext: string) => isFile(ext) || isPicture(ext) || isSound(ext) || isVideo(ext);
/** The last part of an address and what kind of file it says it is: from its path, else from a part after "?" that names a file. */
export function fromAddress(url: string): { leaf: string; ext: string } {
  let u: URL;
  try { u = new URL(url); } catch { return { leaf: "", ext: "" }; }
  const leaf = decode(u.pathname.split("/").filter(Boolean).at(-1) ?? "").slice(0, 300), ext = (ENDING.exec(leaf)?.[1] ?? "").toLowerCase();
  if (known(ext)) return { leaf, ext };
  let n = 0;
  for (const [, value] of u.searchParams) {
    if (++n > 30) break;
    const last = value.split(/[/\\]/).at(-1) ?? "", its = (ENDING.exec(last)?.[1] ?? "").toLowerCase();
    if (last.length <= 300 && known(its)) return { leaf: last, ext: its };
  }
  return { leaf, ext: "" };
}

// Turns text around, or cannot be seen: a name could look like another file's.
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this takes out.
const UNSEEN = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/g;
const DEVICE = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?=\.|$)/i;
const NAME_MAX = 90;
const encoder = new TextEncoder();
/** Words cut at a space, whole characters only. */
function cut(s: string, max: number): string {
  const all = [...s];
  if (all.length <= max && encoder.encode(s).length <= 200) return s;
  let out = all.slice(0, max).join("");
  while (encoder.encode(out).length > 200) out = [...out].slice(0, -1).join("");
  const at = out.lastIndexOf(" ");
  return (at > max / 2 ? out.slice(0, at) : out).replace(/[\s.,;:–-]+$/, "");
}
/** One name any computer can keep, without its ending. Empty when nothing of it is left. */
export function cleanName(raw: string, max = NAME_MAX): string {
  const s = raw.slice(0, 2000).normalize("NFC").replace(/[\t\n\r]+/g, " ").replace(UNSEEN, "").replace(/\s*:\s+|\s+:\s*/g, " - ").replace(/[/\\:]+/g, "-").replace(/[<>"|?*]+/g, " ").replace(/\s+/g, " ").replace(/^[.\s-]+/, "").replace(/[.\s-]+$/, "");
  const done = cut(s, max).replace(/[.\s-]+$/, "");
  return DEVICE.test(done) ? `${done} file` : done;
}
/** The file's name: clean words, then the ending of what it is. A name that ends like a file does ("notes.exe") cannot pass for another. */
export const fileNameOf = (words: string, ext: string): string => `${cleanName(words) || "File"}${ext ? `.${ext}` : ""}`;

/** A name out of an address: "salt_marshes-v2.pdf" is "salt marshes v2". */
export const wordsOfLeaf = (leaf: string): string => {
  const stem = leaf.replace(ENDING, "");
  return cleanName(/\s/.test(stem) ? stem : stem.replace(/[_+]+/g, " ").replace(/-+/g, " "));
};

/** Words of a link that say what to press, not what the file is, in the languages people meet them most. */
const PRESS = /^(\W*(\(\d{1,3}\)|click|tap|here|this|now|link|file|files|document|attachment|download|downloads|downloaden|view|open|read|more|details|see|get|it|show|save|add|to|calendar|calender|full|size|print|version|preview|the|as|a|pdf|word|excel|doc|docx|xls|xlsx|ppt|pptx|csv|zip|ics|vcf|slides|picture|image|photo|herunterladen|hier|klicken|datei|ansehen|öffnen|télécharger|telecharger|ici|voir|ouvrir|fichier|descargar|aquí|aqui|ver|abrir|archivo|baixar|scarica|apri|qui|pobierz|скачать|下载|ダウンロード|다운로드)\W*)+$/iu;
export const saysNothing = (words: string): boolean => { const s = words.replace(UNSEEN, "").trim(); return !/[\p{L}\p{N}]/u.test(s) || /^\W*\d{1,2}\W*$/.test(s) || PRESS.test(s); };
const SIZE = "(?:\\d+(?:[.,]\\d+)?\\s*(?:bytes|[kmg]i?b|[kmg]o))", KIND = `(?:${[...DOC, ...PICTURE, ...SOUND, ...VIDEO].join("|")}|word|excel|powerpoint|slides)`;
const TAIL_BRACKETS = new RegExp(`\\s*[([][^()[\\]]*(?:\\b${KIND}\\b|${SIZE})[^()[\\]]*[)\\]]\\s*$`, "iu");
const TAIL_BARE = new RegExp(`(?:\\s*[,|·–—-]\\s*|\\s+)(?:(?:${KIND}|${SIZE}|file|document)[\\s,/|·–—-]*)+$`, "iu");
const LEAD = /^(download|view|open|get|see|read|save)\s+(the\s+|our\s+|your\s+)?(?=\S)/i;
/** The words of a link without its size and kind and without "Download the". Empty when nothing says what the file is. */
export function linkWords(raw: string): string {
  let s = raw.replace(UNSEEN, "").replace(/\s+/g, " ").trim();
  if (saysNothing(s)) return "";
  // A name that is an address or a file's own name is read like one.
  if (/^\S+\.[a-z0-9]{2,5}$/i.test(s) && known((ENDING.exec(s)?.[1] ?? "").toLowerCase())) return saysNothing(wordsOfLeaf(s)) ? "" : wordsOfLeaf(s);
  for (let i = 0; i < 3; i++) {
    const next = s.replace(TAIL_BRACKETS, "").trim(), bare = next.replace(new RegExp(`\\.${KIND}$`, "i"), "").replace(TAIL_BARE, "").trim();
    // "Slides" and "Excel" at the end are often part of the name ("Week 3 slides"): only what is plainly a kind or a size goes.
    const kept = /\b(slides|word|excel|document|file)$/i.test(next) ? next : bare;
    if (kept === s || saysNothing(kept)) break;
    s = kept;
  }
  const led = s.replace(LEAD, "");
  return led !== s && !saysNothing(led) ? led.slice(0, 1).toUpperCase() + led.slice(1) : s;
}
/** A size the page itself says beside the link, in bytes. */
export function sizeIn(words: string): number | undefined {
  const m = /(\d+(?:[.,]\d+)?)\s*([kmg])i?[bo]\b/i.exec(words);
  const n = m ? Number((m[1] ?? "").replace(",", ".")) * { k: 1e3, m: 1e6, g: 1e9 }[(m[2] ?? "k").toLowerCase() as "k" | "m" | "g"] : 0;
  return Number.isFinite(n) && n > 0 ? Math.round(n) : undefined;
}

/** The folder's name: what the page is called, without the site's own name behind a line. */
export function folderName(page: { title: string; head: string; host: string }): string {
  const head = cleanName(page.head, 60);
  if (head && [...page.head.trim()].length <= 80 && !saysNothing(head) && !/^(home|welcome|menu|search)$/i.test(head)) return head;
  const parts = page.title.split(/\s+[|·•–—-]\s+|\s*\|\s*/).map((p) => cleanName(p, 60)).filter((p) => p && !saysNothing(p));
  return parts[0] || cleanName(page.host.replace(/^www\./, ""), 60) || "Saved files";
}

/** Names the files in one go: each different from the others and from what is there, on a disk that tells no capitals apart. */
export function apart(names: readonly string[], taken: Iterable<string> = []): string[] {
  const key = (s: string) => s.normalize("NFC").toLowerCase(), used = new Set([...taken].map(key));
  return names.map((name) => {
    const dot = name.lastIndexOf("."), stem = dot > 0 ? name.slice(0, dot) : name, end = dot > 0 ? name.slice(dot) : "";
    let now = name;
    for (let n = 2; used.has(key(now)); n++) now = `${stem} ${n}${end}`;
    used.add(key(now));
    return now;
  });
}
/** "01 The market opens": so many digits that the names sort as the page has them. */
export const numberedName = (name: string, n: number, last: number): string => `${String(n).padStart(Math.max(2, String(last).length), "0")} ${name}`;
const order = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
/** The names, sorted as a folder shows them, would stand in another order than on the page. */
export const losesOrder = (names: readonly string[]): boolean => names.some((name, i) => i > 0 && order.compare(names[i - 1] as string, name) > 0);
