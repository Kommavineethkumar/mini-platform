// The list as a CSV file, in and out. In: what Goodreads and Letterboxd export, the file this app makes, and any table with a column of
// titles. Out: everything, in columns this can read back. Pure.
//
// The column names of Goodreads and Letterboxd are written from what is known of their exports, not checked against a fresh one.
import { dayOrder, readDay as dayIn } from "@mini/bring/day";
import { readDay } from "./days";
import { LENGTH_WORD, type Row, STATE_WORD, VERDICT_WORD } from "./rows";
import { type KeptThought, readThoughtsCell, THOUGHTS_MAX, thoughtsCell } from "./thoughts";
import { EPISODE_MAX, fold, type Kind, KINDS, LENGTHS, LINE_MAX, listNames, NAME_MAX, NOTES_MAX, PAGE_MAX, Shelf, type State, STATES, type Title, TITLES_MAX, VERDICTS, YEARS_AHEAD } from "./title";

/** A title from a file, ready for the worker. */
export type Given = Partial<Omit<Title, "v" | "id" | "in" | "kind" | "name">> & { name: string; kind: Kind; /** What was kept from it, the first written first. */ thoughts?: KeptThought[] };

// ---------------------------------------------------------------- CSV text

export interface Csv { rows: string[][]; /** The line of the file each row starts on. */ lines: number[]; /** The line of a quotation mark that never closes. */ unclosedAt?: number }

/** Reads CSV leniently: commas, semicolons or tabs, quoted fields with line breaks, any line end. Blank lines are skipped. */
export function parseCsv(text: string): Csv {
  const s = text.replace(/^\ufeff/, ""), head = /^[^\r\n]*/.exec(s)?.[0].replace(/"[^"]*"/g, "") ?? "";
  const sep = [",", ";", "\t"].reduce((best, c) => (head.split(c).length > head.split(best).length ? c : best));
  const out: Csv = { rows: [], lines: [] };
  let row: string[] = [], cell = "", line = 1, start = 1, quoteAt = 0;
  const endRow = () => { row.push(cell); cell = ""; if (row.length > 1 || row[0]) { out.rows.push(row); out.lines.push(start); } row = []; };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    const newLine = c === "\n" || (c === "\r" && s[i + 1] !== "\n");
    if (newLine) line++;
    if (quoteAt) {
      if (c !== '"') cell += c; else if (s[i + 1] === '"') { cell += '"'; i++; } else quoteAt = 0;
    } else if (c === '"' && !cell) quoteAt = line;
    else if (c === sep) { row.push(cell); cell = ""; }
    else if (newLine) { endRow(); start = line; }
    else if (c !== "\r") cell += c;
  }
  // What stands after a mark that never closes is not a row anybody wrote.
  if (quoteAt) out.unclosedAt = quoteAt; else if (cell || row.length) endRow();
  return out;
}

/** What a file knows of titles that are here and not finished, when it has them as finished: a list that is exported again a year later. */
export interface Ended { id: string; name: string; fields: { state: "finished"; ended?: string; stopped?: boolean; verdict?: Title["verdict"] } }
export function endedIn(rows: readonly Row[], items: readonly Given[]): Ended[] {
  const there = new Shelf(rows), seen = new Set<string>();
  return items.flatMap((g): Ended[] => {
    const t = g.state === "finished" ? there.find(g) : undefined;
    // Finished before it was begun once more: that is the time before this one.
    if (!t || t.state === "finished" || t.soon || seen.has(t.id) || (g.ended && (t.before?.includes(g.ended) || (t.before?.length && t.began && g.ended < t.began)))) return [];
    seen.add(t.id);
    return [{ id: t.id, name: t.name, fields: { state: "finished", ...(g.ended ? { ended: g.ended } : {}), ...(g.stopped ? { stopped: true } : {}), ...(g.verdict ? { verdict: g.verdict } : {}) } }];
  });
}

/** A cell that starts like this can run as a formula in a spreadsheet. An apostrophe in front keeps it text. */
const FORMULA = /^'*[=+\-@\t\r]/;
const field = (v: string | number | undefined): string => {
  if (typeof v === "number") return String(v);
  const text = v && FORMULA.test(v) ? `'${v}` : v ?? "";
  return /[",;\r\n\t]|^\s|\s$/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};
const toCsv = (rows: readonly (readonly (string | number | undefined)[])[]): string => `\ufeff${rows.map((r) => `${r.map(field).join(",")}\r\n`).join("")}`;

// ---------------------------------------------------------------- out

type Kept = ReadonlyMap<string, readonly KeptThought[]>;
const COLUMNS: [string, (r: Row, kept: Kept) => string | number | undefined][] = [
  ["Title", (r) => r.name], ["Kind", (r) => r.kind], ["List", (r) => STATE_WORD[r.state]], ["By", (r) => r.by], ["Told by", (r) => r.from], ["Where", (r) => r.where], ["Year", (r) => r.year],
  ["Comes out", (r) => r.out], ["Until", (r) => r.until], ["Lists", (r) => r.lists?.map((l) => l.replace(/[\\;]/g, "\\$&")).join("; ")], ["Up next", (r) => r.next], ["Length", (r) => r.length && LENGTH_WORD[r.length]], ["Season", (r) => r.season], ["Episode", (r) => r.episode], ["Episodes", (r) => r.episodes], ["Chapter", (r) => r.chapter], ["Chapters", (r) => r.chapters], ["Page", (r) => r.page], ["Pages", (r) => r.pages],
  ["Added", (r) => r.added], ["Started", (r) => r.began], ["Finished on", (r) => r.ended], ["Stopped halfway", (r) => r.stopped && "yes"], ["How it was", (r) => r.verdict && VERDICT_WORD[r.verdict]],
  ["Finished before", (r) => r.before?.join(" ")], ["Notes", (r) => r.notes], ["Thoughts", (r, kept) => thoughtsCell(kept.get(r.id) ?? [])],
];
/** "Up next" goes out as a place, 1 for the first, and not as the moment it was put there. `kept`: the thoughts of each title, by its id, the first written first. */
export function listCsv(rows: readonly Row[], kept: Kept = new Map()): string {
  const places = new Map([...rows].filter((r) => r.state === "waiting" && r.next).sort((a, b) => (a.next ?? 0) - (b.next ?? 0)).map((r, i) => [r.id, i + 1]));
  return toCsv([COLUMNS.map(([name]) => name), ...rows.map((r) => COLUMNS.map(([, of]) => of({ ...r, next: places.get(r.id) } as Row, kept)))]);
}
/** The names in a cell of this app's own file: a semicolon with a backslash in front belongs to a name. */
const ownLists = (cell: string): string[] => [...cell.matchAll(/((?:\\[\\;]|[^;])*)(?:;|$)/g)].map((m) => (m[1] ?? "").replace(/\\([\\;])/g, "$1"));

// ---------------------------------------------------------------- in

type Column = "name" | "kind" | "state" | "by" | "from" | "where" | "year" | "length" | "season" | "episode" | "episodes" | "chapter" | "chapters" | "page" | "pages" | "added" | "began" | "ended" | "stopped" | "rating" | "verdict" | "before" | "notes" | "out" | "until" | "lists" | "next" | "thoughts";
/** The names a column can have, the best first, as `keyOf` makes them. */
const NAMES: Record<Column, string[]> = {
  name: ["title", "name", "film", "movie", "book", "booktitle", "originaltitle"], kind: ["kind", "type", "titletype", "mediatype", "category"], state: ["list", "exclusiveshelf", "status", "state", "shelf"],
  by: ["by", "author", "authors", "director", "directors", "creator"], from: ["toldby", "recommendedby", "from"], where: ["where", "service", "platform"], year: ["originalpublicationyear", "year", "releaseyear", "yearpublished"],
  length: ["length"], season: ["season"], episode: ["episode"], episodes: ["episodes", "numberofepisodes", "episodecount"], chapter: ["chapter"], chapters: ["chapters", "numberofchapters"], page: ["page"], pages: ["pages", "numberofpages", "pagecount"], added: ["added", "dateadded", "date"], began: ["started", "datestarted", "startdate"],
  ended: ["finishedon", "watcheddate", "dateread", "datewatched", "datefinished", "finished", "enddate"], stopped: ["stoppedhalfway"], rating: ["myrating", "yourrating", "rating", "stars"], verdict: ["howitwas"],
  next: ["upnext"], lists: ["lists", "bookshelves", "tags"], out: ["comesout", "releasedate"], until: ["until", "duedate", "dueback", "due"], before: ["finishedbefore"], notes: ["notes", "myreview", "review", "comment", "comments"], thoughts: ["thoughts"],
};
const keyOf = (s: string): string => fold(s).replace(/[^\p{L}\p{N}]+/gu, "");

const KIND_CELL: [Kind, RegExp][] = [["series", /series|show|\btv(?!.?movie)|episode|anime/], ["film", /film|movie|documentary|short|video(?!.?game)/], ["podcast", /podcast/], ["game", /game/], ["book", /book|novel|comic|manga|poetry|fiction/]];
const readKind = (cell: string): Kind | undefined => KIND_CELL.find(([, r]) => r.test(fold(cell)))?.[0];
const STATE_CELL: Record<string, State | "stopped"> = Object.fromEntries([
  ...["read", "finished", "watched", "done", "completed", "complete", "played", "seen", "heard", "listened"].map((k) => [k, "finished"]),
  ...["currentlyreading", "currentlywatching", "currentlyplaying", "reading", "watching", "playing", "listening", "underway", "inprogress", "started"].map((k) => [k, "underway"]),
  ...["toread", "towatch", "toplay", "tolisten", "towatchorread", "wanttoread", "wanttowatch", "wanttoplay", "plantowatch", "plantoread", "planned", "watchlist", "wishlist", "todo", "backlog", "tbr"].map((k) => [k, "waiting"]),
  ...["dnf", "didnotfinish", "didntfinish", "abandoned", "dropped", "stopped", "gaveup", "unfinished"].map((k) => [k, "stopped"]),
]);

/** What the person said about a file that does not say it itself. */
export interface Said { kind?: Kind; state?: State; /** Whether 03/12/2026 is in December. It counts only when the file's other days do not settle it. */ dayFirst?: boolean }
export interface ListRead {
  source: "Goodreads" | "Letterboxd" | "own" | "other";
  items: Given[]; left: { line: number; text: string; why: string }[];
  /** What the file does not say, and what goes for all of it until the person chooses. */
  asks: { kind: boolean; state: boolean }; kind: Kind; state: State;
  /** Set when the days in the file can be read in two ways: one of them, and which way it is read for now, if any. */
  unsure?: { text: string; dayFirst?: boolean };
  /** Sentences on what was changed, joined or left empty on the way. */
  notes: string[];
}

const oneLine = (s: string, max: number): string => s.replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, max).replace(/[\ud800-\udbff]$/, "").trim();
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

export function readList(text: string, fileName: string, said: Said, today: string): ListRead | { help: string } {
  const { rows, lines, unclosedAt } = parseCsv(text), keysOf = (r: readonly string[] = []) => r.map(keyOf);
  if (!rows.length) return { help: "This file is empty." };
  // Letterboxd's lists begin with a few lines about the list itself.
  const head = rows.slice(0, 10).findIndex((r) => keysOf(r).some((k) => NAMES.name.slice(0, 2).includes(k)) && (r.length > 1 || rows.length > 1));
  if (head < 0) return { help: "There is no column named Title or Name in this file. Choose a CSV file with one title in each row and a row of column names on top." };
  const keys = keysOf(rows[head]), at = Object.fromEntries((Object.entries(NAMES) as [Column, string[]][]).map(([c, names]) => [c, names.map((n) => keys.indexOf(n)).find((i) => i >= 0) ?? -1])) as Record<Column, number>;
  const data = rows.slice(head + 1), own = COLUMNS.slice(0, 7).every(([n], i) => keys[i] === keyOf(n));
  if (!data.length) return { help: "This file has column names and no titles under them." };
  if (data.length > TITLES_MAX) return { help: `This file has ${data.length} rows. Watch and read holds up to ${TITLES_MAX} titles, so split the file first.` };
  const source = own ? "own" : keys.includes("exclusiveshelf") ? "Goodreads" : keys.includes("letterboxduri") || keys.includes("watcheddate") ? "Letterboxd" : "other";

  const finishedFile = at.ended >= 0 || at.rating >= 0, file = fold(fileName);
  const asks = { kind: source !== "Goodreads" && source !== "Letterboxd" && at.kind < 0, state: at.state < 0 && !(source === "Letterboxd" && finishedFile) };
  const kind = said.kind ?? (source === "Goodreads" ? "book" : source === "Letterboxd" ? "film" : KINDS.find((k) => file.includes(k)) ?? "film");
  const state = said.state ?? (finishedFile || /watched|\bread\b|finished|seen/.test(file) ? "finished" : "waiting");

  const cellOf = (cells: readonly string[], c: Column): string => { const v = (cells[at[c]] ?? "").trim(); return own && /^'+[=+\-@]/.test(v) ? v.slice(1) : v; };
  const ratings = data.map((r) => Number.parseFloat(cellOf(r, "rating").replace(",", "."))).filter(Number.isFinite), outOf = Math.max(5, ...ratings) > 5 ? 10 : 5;
  // A spreadsheet that saved the file again writes 12/3/2026 for 2026-12-03. Any day past the 12th in the file says which number is the day.
  const order = dayOrder(data.flatMap((r) => (["added", "began", "ended", "out", "until"] as const).map((c) => cellOf(r, c)).concat(cellOf(r, "before").split(/\s+/)))), dayFirst = order.dayFirst ?? said.dayFirst;
  const dayOf = (v: string): string | undefined => { const d = readDay(v); if (d && d !== "unclear") return d; const a = dayIn(v, true), b = dayIn(v, false); return (a && b && a !== b ? (dayFirst === undefined ? undefined : dayFirst ? a : b) : a ?? b) ?? undefined; };
  const out: ListRead = { source, items: [], left: [], asks, kind, state, notes: [], ...(order.unclear ? { unsure: { text: order.unclear, ...(dayFirst === undefined ? {} : { dayFirst }) } } : {}) };
  let joined = 0, noDay = 0, shortened = 0, rated = 0, thoughtsCut = 0;
  const shelves = new Map<string, number>(), shelf = new Shelf<Given>([]);

  data.forEach((cells, i) => {
    const cell = (c: Column) => cellOf(cells, c), line = lines[head + 1 + i] ?? 0, name = oneLine(cell("name"), NAME_MAX);
    const leave = (why: string) => { out.left.push({ line, text: oneLine(name || cells.filter((c) => c.trim()).join(", "), 100), why }); };
    if (!name) { if (cells.some((c) => c.trim())) leave("It has no title"); return; }
    const kindCell = cell("kind"), itsKind = !kindCell || at.kind < 0 ? kind : readKind(kindCell);
    if (!itsKind) { leave(`Its kind, ${oneLine(kindCell, 30)}, is not a film, series, book, podcast or game`); return; }
    const g: Given = { name, kind: itsKind };
    for (const c of ["by", "from", "where"] as const) { const v = oneLine(cell(c), LINE_MAX); if (v) g[c] = v; }
    const day = (c: Column): string | undefined => { const v = cell(c); if (!v) return undefined; const d = dayOf(v); if (d && d <= today) return d; noDay++; return undefined; };
    const whole = (c: Column, max: number): number | undefined => { const n = Number(cell(c) || Number.NaN); return Number.isInteger(n) && n >= 1 && n <= max ? n : undefined; };
    const lastYear = Number(today.slice(0, 4)) + YEARS_AHEAD, year = whole("year", lastYear), place = whole("next", TITLES_MAX);
    if (place) g.next = place;
    if (year) g.year = year;
    for (const c of ["season", "episode", "episodes", "chapter", "chapters", "page", "pages"] as const) { const n = whole(c, c === "page" || c === "pages" ? PAGE_MAX : EPISODE_MAX); if (n) g[c] = n; }
    if (g.page && g.pages && g.page > g.pages) delete g.pages;
    if (g.episode && g.episodes && g.episode > g.episodes) delete g.episodes;
    if (g.chapter && g.chapters && g.chapter > g.chapters) delete g.chapters;
    // Goodreads names its own three shelves among the person's, and writes theirs with hyphens.
    const lists = listNames(own ? ownLists(cell("lists")) : cell("lists").split(/[;,]/).map((l) => l.trim().replace(/[-_]+/g, " ")).filter((l) => !STATE_CELL[keyOf(l)]).map((l) => l.trim()).map((l) => `${l.charAt(0).toUpperCase()}${l.slice(1)}`));
    if (lists.length) g.lists = lists;
    const last = dayOf(cell("until"));
    if (last && Number(last.slice(0, 4)) <= lastYear) g.until = last;
    const comes = dayOf(cell("out"));
    if (comes && Number(comes.slice(0, 4)) <= lastYear) g.out = comes;
    const length = LENGTHS.find((l) => keyOf(LENGTH_WORD[l]) === keyOf(cell("length")));
    if (length) g.length = length;

    const shelfCell = cell("state"), known = STATES.find((s) => keyOf(STATE_WORD[s]) === keyOf(shelfCell)) ?? STATE_CELL[keyOf(shelfCell)];
    if (shelfCell && !known) shelves.set(shelfCell, (shelves.get(shelfCell) ?? 0) + 1);
    g.state = asks.state || (at.state < 0 && !shelfCell) ? state : known === "stopped" ? "finished" : known ?? "waiting";
    const added = day("added"), began = day("began"), ended = day("ended");
    if (added) g.added = added;
    if (g.state !== "waiting" && began && !(ended && began > ended)) g.began = began;
    if (g.state === "finished") {
      if (ended) g.ended = ended;
      if (known === "stopped" || cell("stopped")) g.stopped = true;
      const stars = Number.parseFloat(cell("rating").replace(",", ".")) * (outOf === 10 ? 0.5 : 1), said = VERDICTS.find((v) => keyOf(VERDICT_WORD[v]) === keyOf(cell("verdict")));
      if (said) g.verdict = said; else if (stars > 0) { g.verdict = stars >= 4 ? "loved" : stars >= 2.5 ? "fine" : "notForMe"; rated++; }
    }
    const before = cell("before").split(/\s+/).flatMap((v) => { const d = dayOf(v); return d && d <= today ? [d] : []; });
    if (before.length) g.before = before;
    // Goodreads writes a review as a page. In this app's own file a “<” is one that the person typed.
    const noted = cell("notes"), notes = (own ? noted : noted.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]{1,200}>/g, "")).replace(/\r\n?/g, "\n").trim();
    if (notes.length > NOTES_MAX) shortened++;
    if (notes) g.notes = notes.slice(0, NOTES_MAX).replace(/[\ud800-\udbff]$/, "").trim();

    if (own && cell("thoughts")) { const { all, cut } = readThoughtsCell(cell("thoughts"), today); if (all.length) g.thoughts = all; thoughtsCut += cut; }

    // A diary has a row for each time: the last one counts, and the others are days it was finished before.
    const twin = shelf.find(g);
    if (!twin) { shelf.add(g); out.items.push(g); return; }
    joined++;
    if (g.thoughts) {
      const both = [...(twin.thoughts ?? []), ...g.thoughts].sort((a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : 0));
      twin.thoughts = both.slice(0, THOUGHTS_MAX); thoughtsCut += both.length - twin.thoughts.length;
    }
    if (twin.state === "finished" && g.state === "finished") {
      const days = [...new Set([...(twin.before ?? []), ...(g.before ?? []), twin.ended, g.ended].filter((d): d is string => !!d))].sort(), last = days.pop();
      if (g.ended && g.ended === last && g.verdict) twin.verdict = g.verdict;
      if (last) twin.ended = last;
      if (days.length) twin.before = days;
      if (g.notes && !twin.notes) twin.notes = g.notes;
    }
  });

  out.notes = [
    joined ? `${plural(joined, "row names", "rows name")} a title that is already in this file, so each title is added once.` : "",
    rated ? `Stars become words: ${outOf === 10 ? "8 or more is" : "4 and 5 are"} “Loved it”, ${outOf === 10 ? "5 to 7 is" : "3 is"} “Fine”, fewer is “Not for me”.` : "",
    ...[...shelves].slice(0, 3).map(([s, n]) => `${plural(n, "title is", "titles are")} on a shelf called “${oneLine(s, 40)}”, so ${n === 1 ? "it goes" : "they go"} to “${STATE_WORD.waiting}”.`),
    noDay ? `${plural(noDay, "day")} could not be read for certain and ${noDay === 1 ? "is" : "are"} left empty.` : "",
    shortened ? `${plural(shortened, "note")} longer than ${NOTES_MAX} characters ${shortened === 1 ? "is" : "are"} cut there.` : "",
    thoughtsCut ? `${plural(thoughtsCut, "thought is", "thoughts are")} longer than the app keeps, or past the ${THOUGHTS_MAX} of one title, and ${thoughtsCut === 1 ? "is" : "are"} cut there.` : "",
    unclosedAt ? `The file could be read only up to row ${unclosedAt}: a quotation mark there never closes.` : "",
  ].filter(Boolean);
  return out;
}
