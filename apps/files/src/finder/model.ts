// Find a file (Labs): what is looked for and which files fit it. Pure.
import { inSpan, midnight, shortDay, spanWords, unitSpan, dayOfField, type Clock, type Span } from "./dates";
import { fold, holds } from "./words";

export type Kind = "document" | "sheet" | "slides" | "picture" | "sound" | "video" | "code" | "zip" | "other";
/** A family of files, or one ending of a name: ".pdf". */
export type KindPick = Kind | `.${string}`;
export const KINDS: readonly { id: Kind; label: string; icon: string }[] = [
  { id: "document", label: "Documents", icon: "doc" }, { id: "sheet", label: "Spreadsheets", icon: "grid" }, { id: "slides", label: "Slides", icon: "present" },
  { id: "picture", label: "Pictures", icon: "image" }, { id: "sound", label: "Sound", icon: "speaker" }, { id: "video", label: "Video", icon: "play" },
  { id: "code", label: "Code", icon: "code" }, { id: "zip", label: "Zip files", icon: "box" }, { id: "other", label: "Other", icon: "file" },
];
const ENDINGS: Record<Exclude<Kind, "other">, string> = {
  document: "pdf doc docx docm dot dotx rtf odt pages txt text md markdown mdx epub mobi tex org rst wpd",
  sheet: "xls xlsx xlsm xlsb xltx ods numbers csv tsv",
  slides: "ppt pptx pptm ppsx potx odp",
  picture: "png jpg jpeg gif webp svg avif bmp heic heif tif tiff ico psd ai eps raw cr2 cr3 nef arw dng raf",
  sound: "mp3 m4a wav flac ogg oga opus aac aif aiff wma mid midi",
  video: "mp4 mov m4v avi mkv webm wmv mpg mpeg 3gp",
  code: "js jsx mjs cjs ts tsx rs py go c h cc cpp hpp cs java kt swift rb php lua r sql sh bash zsh ps1 bat css scss less html htm vue svelte json jsonc yaml yml toml xml ini ipynb",
  zip: "zip gz tgz bz2 xz 7z rar tar zst",
};
const BY_ENDING = new Map(Object.entries(ENDINGS).flatMap(([kind, all]) => all.split(" ").map((e) => [e, kind as Kind] as const)));
export const endingOf = (name: string): string => { const dot = name.lastIndexOf("."); return dot > 0 ? name.slice(dot + 1).toLowerCase() : ""; };
export const kindOf = (name: string): Kind => BY_ENDING.get(endingOf(name)) ?? "other";
const SAME: Record<string, string[]> = { jpg: ["jpg", "jpeg"], docx: ["doc", "docx", "docm"], xlsx: ["xls", "xlsx", "xlsm", "xlsb"], pptx: ["ppt", "pptx", "pptm"], html: ["html", "htm"], md: ["md", "markdown"], tif: ["tif", "tiff"], heic: ["heic", "heif"], yaml: ["yaml", "yml"], mov: ["mov"], txt: ["txt", "text"] };
const NAMED: Record<string, string> = { docx: "Word documents", xlsx: "Excel files", pptx: "PowerPoint files", txt: "Text files", md: "Markdown files" };
export const fitsKind = (name: string, picks: readonly KindPick[]): boolean => {
  if (!picks.length) return true;
  const ending = endingOf(name), kind = kindOf(name);
  return picks.some((p) => p.startsWith(".") ? (SAME[p.slice(1)] ?? [p.slice(1)]).includes(ending) : p === kind);
};
export const kindWord = (pick: KindPick): string => pick.startsWith(".") ? NAMED[pick.slice(1)] ?? pick.slice(1).toUpperCase() : KINDS.find((k) => k.id === pick)?.label ?? pick;
export function kindWords(picks: readonly KindPick[]): string {
  const [a, b] = picks;
  return !a ? "Any kind" : !b ? kindWord(a) : picks.length === 2 ? `${kindWord(a)}, ${kindWord(b)}` : `${kindWord(a)} and ${picks.length - 1} more`;
}

export type WhenPick = { t: "today" | "week" | "month" | "year" } | { t: "before"; date: string } | { t: "between"; from: string; to: string };
/** When a file changed. `or`: words that also do in its name, for a month or a day that may just as well stand there. */
export interface When extends Span { label: string; or?: readonly string[] }
export function whenOf(pick: WhenPick, clock: Clock): When | undefined {
  switch (pick.t) {
    case "today": return { ...unitSpan("day", 0, clock), label: "Today" };
    case "week": return { ...unitSpan("week", 0, clock), label: "This week" };
    case "month": return { ...unitSpan("month", 0, clock), label: "This month" };
    case "year": return { ...unitSpan("year", 0, clock), label: "This year" };
    case "before": { const to = dayOfField(pick.date); return to === undefined ? undefined : { to, label: `Before ${shortDay(to, clock)}` }; }
    case "between": {
      const a = dayOfField(pick.from), b = dayOfField(pick.to);
      if (a === undefined || b === undefined) return undefined;
      const span = { from: Math.min(a, b), to: midnight(Math.max(a, b), 1) };
      return { ...span, label: span.to > clock.now ? `${shortDay(span.from, clock)} to ${shortDay(Math.max(a, b), clock)}` : spanWords(span, clock) };
    }
  }
}

export interface Size { min?: number; max?: number; label: string }
export const MB = 1024 * 1024;
export const SIZES: readonly { id: string; size: Size }[] = [
  { id: "u100k", size: { max: 100 * 1024, label: "Under 100 KB" } }, { id: "u1m", size: { max: MB, label: "Under 1 MB" } },
  { id: "o1m", size: { min: MB, label: "Over 1 MB" } }, { id: "o10m", size: { min: 10 * MB, label: "Over 10 MB" } }, { id: "o100m", size: { min: 100 * MB, label: "Over 100 MB" } },
];

/** One word to find. In quotes it is taken as it stands, small words too. */
export interface Word { text: string; quoted?: true }
export interface Query { words: readonly string[]; kinds: readonly KindPick[]; when?: When; size?: Size; /** All that was typed, as `plainName` writes it, where some of it was read as a filter: a file called that fits whatever it is. */ named?: string }
export const isEmpty = (q: Query): boolean => !q.words.length && !q.kinds.length && !q.when && !q.size;

export interface FileFact { path: string; name: string; size: number; mtime: number; /** Its path, folded, once it was needed. */ folded?: string }
const foldedOf = (file: FileFact): string => file.folded ??= fold(file.path);
/** A name to compare with what was typed: folded, and with the marks people put between words as spaces. */
export const plainName = (name: string): string => fold(name).replace(/[\s_.-]+/g, " ").trim();
/** The words that neither the name nor a folder below `root` holds: these would have to be in the file. */
export function missingWords(file: FileFact, words: readonly string[], rootLength: number): string[] {
  if (!words.length) return [];
  const path = foldedOf(file), at = rootLength ? path.slice(rootLength) : path;
  return words.filter((w) => !holds(at, w));
}
/** How much of a folded path is the folder looked in. */
export const rootLengthOf = (root: string): number => root ? fold(root).length + 1 : 0;
export const isUnder = (path: string, root: string): boolean => !root || path.startsWith(`${root}/`);

export function fitsFilters(file: FileFact, q: Pick<Query, "kinds" | "when" | "size" | "named">, rootLength = 0): boolean {
  if (q.named && plainName(file.name).includes(q.named)) return true;
  if (!fitsKind(file.name, q.kinds)) return false;
  if (q.size && ((q.size.min !== undefined && file.size < q.size.min) || (q.size.max !== undefined && file.size >= q.size.max))) return false;
  if (!q.when) return true;
  return (file.mtime > 0 && inSpan(file.mtime, q.when)) || !!q.when.or?.length && !missingWords(file, q.when.or, rootLength).length;
}

export interface Hit { file: FileFact; /** The line of the file that holds a word its name does not. */ line?: string }
export type SortBy = "date" | "name" | "size";
export const SORTS: readonly { id: SortBy; label: string }[] = [{ id: "date", label: "Newest first" }, { id: "name", label: "By name" }, { id: "size", label: "Largest first" }];
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const nameOrder = (a: Hit, b: Hit) => byName.compare(a.file.name, b.file.name) || (a.file.path < b.file.path ? -1 : a.file.path > b.file.path ? 1 : 0);

/** A row of the list: a heading or a file. */
export type Row = { t: "head"; label: string; count: number } | { t: "hit"; hit: Hit };
export function arrange(hits: readonly Hit[], by: SortBy, clock: Clock): Row[] {
  const sorted = [...hits].sort(by === "name" ? nameOrder : by === "size" ? (a, b) => b.file.size - a.file.size || nameOrder(a, b) : (a, b) => b.file.mtime - a.file.mtime || nameOrder(a, b));
  if (by !== "date") return sorted.map((hit) => ({ t: "hit", hit }));
  const today = midnight(clock.now), week = unitSpan("week", 0, clock).from ?? today;
  const groups: { label: string; hits: Hit[] }[] = [{ label: "Today", hits: [] }, { label: "This week", hits: [] }, { label: "Earlier", hits: [] }];
  for (const hit of sorted) groups[hit.file.mtime >= today ? 0 : hit.file.mtime >= week ? 1 : 2]?.hits.push(hit);
  // One heading that says "Earlier" over everything says nothing.
  if (hits.length && groups[2]?.hits.length === hits.length) return sorted.map((hit) => ({ t: "hit", hit }));
  return groups.flatMap((g): Row[] => g.hits.length ? [{ t: "head", label: g.label, count: g.hits.length }, ...g.hits.map((hit): Row => ({ t: "hit", hit }))] : []);
}

export const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** One of the plain ways to begin, worked out from what is there. */
export interface Starter { label: string; count: number; icon: string; kinds: KindPick[]; when?: WhenPick; size?: string }
/** At most three, each about something else: when, what kind, how big. None that shows nothing, or everything. */
export function starters(files: readonly FileFact[], clock: Clock): Starter[] {
  const count = (s: Omit<Starter, "count" | "label" | "icon">) => {
    const q = { kinds: s.kinds, when: s.when && whenOf(s.when, clock), size: SIZES.find((x) => x.id === s.size)?.size };
    let n = 0;
    for (const f of files) if (fitsFilters(f, q)) n++;
    return n;
  };
  const useful = (all: readonly Omit<Starter, "count">[]): Starter | undefined => {
    for (const s of all) { const n = count(s); if (n > 0 && n < files.length) return { ...s, count: n }; }
    return undefined;
  };
  const tally = new Map<Kind, number>();
  for (const f of files) { const k = kindOf(f.name); tally.set(k, (tally.get(k) ?? 0) + 1); }
  // What people look for, before what only makes up the numbers.
  const people: Kind[] = ["sheet", "document", "slides", "picture", "video", "sound"];
  const [first] = people.filter((k) => tally.get(k)).sort((a, b) => (tally.get(b) ?? 0) - (tally.get(a) ?? 0));
  const label = first && kindWord(first), icon = KINDS.find((k) => k.id === first)?.icon ?? "doc";
  const out = [
    useful([{ label: "Changed this week", icon: "clock", kinds: [], when: { t: "week" } }, { label: "Changed this month", icon: "clock", kinds: [], when: { t: "month" } }, { label: "Changed this year", icon: "clock", kinds: [], when: { t: "year" } }]),
    first && label ? useful([{ label: `${label} this month`, icon, kinds: [first], when: { t: "month" } }, { label: `${label} this year`, icon, kinds: [first], when: { t: "year" } }, { label, icon, kinds: [first] }]) : undefined,
    useful([{ label: "Files over 100 MB", icon: "box", kinds: [], size: "o100m" }, { label: "Files over 10 MB", icon: "box", kinds: [], size: "o10m" }, { label: "Files over 1 MB", icon: "box", kinds: [], size: "o1m" }]),
    useful(people.filter((k) => k !== first).map((k) => ({ label: kindWord(k), icon: KINDS.find((x) => x.id === k)?.icon ?? "file", kinds: [k] }))),
  ];
  return out.flatMap((s) => s ?? []).slice(0, 3);
}
