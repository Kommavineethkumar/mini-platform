// See Word, Excel, sound and video (Labs): what a file is by the ending of its name, and the sentence for the ones Files keeps
// closed. Pure: no imports.

export type Family = "word" | "sheet" | "slides" | "sound" | "video";
export interface Kind {
  family: Family;
  /** "Word document", "Sound (MP3)": what the quiet line over it says. */
  word: string;
  /** Sound and video: the types to try, the best first. */
  types?: readonly string[];
  /** Why it is not opened, and what to do. */
  closed?: string;
}

const NAMES = { word: ["Word", "Word document", "docx"], sheet: ["Excel", "Excel workbook", "xlsx"], slides: ["PowerPoint", "PowerPoint slides", "pptx"] } as const;
type Office = keyof typeof NAMES;
const NEW: Record<string, Office> = { docx: "word", dotx: "word", xlsx: "sheet", xltx: "sheet", pptx: "slides", potx: "slides", ppsx: "slides" };
const MACRO: Record<string, Office> = { docm: "word", dotm: "word", xlsm: "sheet", xltm: "sheet", pptm: "slides", potm: "slides", ppsm: "slides" };
const OLD: Record<string, Office> = { doc: "word", dot: "word", xls: "sheet", xlt: "sheet", ppt: "slides", pps: "slides" };

const MEDIA: Record<string, [Family, string, ...string[]]> = {
  mp3: ["sound", "MP3", "audio/mpeg"], m4a: ["sound", "M4A", "audio/mp4", "audio/x-m4a"], aac: ["sound", "AAC", "audio/aac"], wav: ["sound", "WAV", "audio/wav"],
  ogg: ["sound", "Ogg", "audio/ogg"], oga: ["sound", "Ogg", "audio/ogg"], opus: ["sound", "Opus", "audio/ogg", "audio/opus"], flac: ["sound", "FLAC", "audio/flac"],
  mp4: ["video", "MP4", "video/mp4"], m4v: ["video", "MP4", "video/mp4"], webm: ["video", "WebM", "video/webm"],
  // A camera's .mov is an MP4 in all but name: a browser that turns the name down often plays it as one.
  mov: ["video", "QuickTime", "video/quicktime", "video/mp4"],
};

export const WORDS = {
  macro: (app: string, ending: string) => `This ${app} file can run macros, so Files keeps it closed. Save a copy without macros as .${ending} to read it here.`,
  old: (app: string, ending: string) => `This is an older kind of ${app} file. Open it in ${app} and save it as .${ending} to read it here.`,
  password: (app: string) => `This ${app} file is protected with a password, so Files can't read it.`,
} as const;
export const appOf = (family: Family): readonly [app: string, word: string, ending: string] => NAMES[family as Office] ?? ["", "", ""];

const ending = (path: string): string => /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? "";

/** What kind of file it is, or nothing when this feature has no part in it. */
export function kindOf(path: string): Kind | undefined {
  const end = ending(path), own = <T,>(map: Record<string, T>): T | undefined => Object.hasOwn(map, end) ? map[end] : undefined;
  const media = own(MEDIA);
  if (media) return { family: media[0], word: `${media[0] === "sound" ? "Sound" : "Video"} (${media[1]})`, types: media.slice(2) };
  const fresh = own(NEW), macro = own(MACRO), old = own(OLD), office = fresh ?? macro ?? old;
  if (!office) return undefined;
  const [app, word, better] = NAMES[office];
  return { family: office, word, ...(macro ? { closed: WORDS.macro(app, better) } : old ? { closed: WORDS.old(app, better) } : {}) };
}
