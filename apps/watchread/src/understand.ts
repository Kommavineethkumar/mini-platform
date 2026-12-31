// Reading a line the way a person writes one down: "Dune book from Ravi", "The Bear series on Disney+", "Perfect Days, film, 2023".
// Everything found is shown before it is kept, so this guesses only where a wrong guess is rarer than a right one, and leaves the rest
// in the title: "Letters from Iwo Jima", "Murder on the Orient Express", "Stand by Me", "The Truman Show", "Wonder Woman 1984". Pure.
import { titleInLink } from "./link";
import { addDays, isDay, readDay } from "./days";
import { fold, type Kind, type Length } from "./title";

export interface Understood { name: string; kind?: Kind; by?: string; from?: string; where?: string; year?: number; length?: Length; out?: string; until?: string; lists?: string[]; season?: number; episode?: number; notes?: string }
type Facts = Partial<Omit<Understood, "name">>;
/** What the person already uses, so that "from ravi" is the Ravi of the other titles. `thisYear`: a later year is part of a title. */
export interface Known { thisYear: number; /** For a day without its year: the next one there is. */ today?: string; /** The person's own lists. */ lists?: readonly string[]; from?: readonly string[]; where?: readonly string[] }

const KIND_WORDS: Record<Kind, string> = {
  film: "short films?|films?|movies?|documentary|documentaries", series: "mini-?series|mini series|limited series|docuseries|tv shows?|tv series|series|shows?|tv|sitcom|anime",
  book: "audio ?books?|graphic novels?|comics?|manga|books?|novels?|memoir", podcast: "podcasts?", game: "video ?games?|board ?games?|games?",
};
const KIND_OF = (Object.entries(KIND_WORDS) as [Kind, string][]).map(([kind, words]) => [kind, new RegExp(`^(?:${words})$`, "i")] as const);
const ANY_KIND = Object.values(KIND_WORDS).join("|");
/** At the end of a line without a comma a kind is a small word: "Squid Game" and "The Lego Movie" are titles. */
const KIND_LAST = new RegExp(`^(.*\\S)\\s+(${ANY_KIND})$`);
const KIND_FIRST = new RegExp(`^(${ANY_KIND})\\s*:\\s*(\\S.*)$`, "i");
/** Titles that end like a kind, also when they are written small. */
const WHOLE = /\b(?:truman show|picture show|morning show|late show|daily show|jungle book|green book|graveyard book|squid game|imitation game|ender'?s game|lego movie|scary movie|(?:the|a) (?:game|book|show|movie))$|^(?:wonder woman 1984|class of 1984|death race 2000|the class of '?92)$/i;

/** Where things are watched, read, heard and played: as people write it, as it is called, and what it is for when it is only for one kind. */
const PLACES: [names: string, called: string, kind?: Kind][] = [
  ["netflix", "Netflix"], ["disney+|disney plus|disney", "Disney+"], ["prime video|amazon prime|amazon prime video|prime|amazon", "Prime Video"], ["apple tv+|apple tv plus|apple tv", "Apple TV+"],
  ["hbo max|hbo", "HBO Max"], ["hulu", "Hulu"], ["paramount+|paramount plus", "Paramount+"], ["peacock", "Peacock"], ["bbc iplayer|iplayer|bbc", "BBC iPlayer"], ["itvx|itv", "ITVX"], ["channel 4|all 4", "Channel 4"],
  ["arte", "Arte"], ["mubi", "MUBI"], ["criterion channel|criterion", "Criterion Channel"], ["youtube|yt", "YouTube"], ["crunchyroll", "Crunchyroll"], ["britbox", "BritBox"], ["hotstar|jiohotstar|disney+ hotstar", "JioHotstar"],
  ["sonyliv|sony liv", "SonyLIV"], ["zee5", "ZEE5"], ["plex", "Plex"], ["kanopy", "Kanopy"], ["tubi", "Tubi"], ["now tv", "NOW TV"], ["dvd", "DVD"], ["blu-ray|bluray|blu ray", "Blu-ray"],
  ["cinema|cinemas|the cinema|theaters|theatres|the movies", "Cinema", "film"], ["spotify", "Spotify", "podcast"], ["apple podcasts", "Apple Podcasts", "podcast"], ["overcast", "Overcast", "podcast"], ["pocket casts", "Pocket Casts", "podcast"],
  ["audible", "Audible", "book"], ["kindle", "Kindle", "book"], ["kobo", "Kobo", "book"], ["libby", "Libby", "book"], ["apple books", "Apple Books", "book"], ["library|local library", "Library", "book"],
  ["steam", "Steam", "game"], ["switch|nintendo switch", "Switch", "game"], ["ps5|playstation 5", "PS5", "game"], ["ps4", "PS4", "game"], ["playstation", "PlayStation", "game"], ["xbox", "Xbox", "game"], ["game pass|xbox game pass", "Game Pass", "game"], ["gog", "GOG", "game"],
];
const PLACE = new Map(PLACES.flatMap(([names, called, kind]) => names.split("|").map((n) => [n, { called, kind }] as const)));
const KIND_AT = new Map(PLACES.map(([, called, kind]) => [called, kind]));

/** "Letters from Iwo Jima" is a title: a place after "from" is hardly ever a friend. */
const NOT_A_PERSON = /^(?:above|abroad|afar|alcatraz|beyond|earth|everywhere|heaven|hell|home|iwo jima|mars|new york|nowhere|outer space|prison|space|underground|within|[a-z]\.[a-z.]*)$/i;

const capital = (s: string): string => `${s.charAt(0).toUpperCase()}${s.slice(1)}`;
const count = (s: string): number => s.split(/\s+/).length;
const usual = (s: string, all: readonly string[] | undefined): string | undefined => all?.find((k) => fold(k) === fold(s));
const lengthOf = (minutes: number): Length => (minutes <= 60 ? "short" : minutes <= 180 ? "evening" : "long");
const placeOf = (s: string): string | undefined => PLACE.get(fold(s).replace(/^(?:the|my|our) /, "") === "movies" ? "the movies" : fold(s).replace(/^(?:the|my|our) /, ""))?.called;

/**
 * What one piece of a line says, or null when it is not something this knows. `sure`: it stands between commas or right after the
 * kind, where a title has ended.
 */
function readPiece(piece: string, sure: boolean, known: Known): Facts | null {
  const s = piece.trim();
  if (!s || s.length > 60) return null;
  let m: RegExpExecArray | null;
  if (sure) {
    const kind = KIND_OF.find(([, words]) => words.test(s))?.[0];
    if (kind) return { kind };
    if (/^(?:1[5-9]|20)\d\d$/.test(s) && Number(s) <= known.thisYear + 5) return { year: Number(s) };
    m = /^(short|(?:an |one )?evening|long)$/i.exec(s);
    if (m) return { length: /^s/i.test(s) ? "short" : /^l/i.test(s) ? "long" : "evening" };
    m = /^(\d{1,3}) ?(?:min|mins|minutes)$/i.exec(s);
    if (m) return { length: lengthOf(Number(m[1])) };
    m = /^(\d{1,2}) ?(?:h|hr|hrs|hours?)(?: ?(\d{1,2}) ?(?:m|min|mins)?)?$/i.exec(s);
    if (m) return { length: lengthOf(Number(m[1]) * 60 + Number(m[2] ?? 0)) };
    const at = placeOf(s) ?? usual(s, known.where);
    if (at) return { where: at };
    m = /^(?:episode|ep)\.? ?(\d{1,4})$/i.exec(s);
    if (m) return { episode: Number(m[1]) };
  }
  m = /^s(\d{1,2}) ?e(\d{1,4})$/i.exec(s) ?? /^(?:season|series) (\d{1,2})(?:,? (?:episode|ep)\.? ?(\d{1,4}))?$/i.exec(s);
  if (m) return { season: Number(m[1]), ...(m[2] ? { episode: Number(m[2]) } : {}), kind: "series" };

  m = /^(?:recommended|suggested|told) by (.+)$/i.exec(s) ?? /^(?:a )?(?:tip|recommendation|rec|idea) (?:from|by) (.+)$/i.exec(s) ?? /^(.+) (?:said|says|recommends|recommended it|told me)$/i.exec(s);
  if (m?.[1]) return { from: person(m[1], known) };
  m = /^(?:from|via) (.+)$/i.exec(s);
  if (m?.[1]) {
    const who = m[1], at = placeOf(who);
    if (at) return { where: at };
    const friend = usual(who, known.from) || (sure ? count(who) <= 5 : /^(?:my|our) /i.test(who) ? count(who) <= 4 : count(who) <= 2 && !/^(?:the|a|an) |\d/i.test(who) && !NOT_A_PERSON.test(who));
    return friend ? { from: person(who, known) } : null;
  }
  m = /^(?:on|in|at) (.+)$/i.exec(s);
  if (m?.[1]) {
    const at = placeOf(m[1]) ?? usual(m[1], known.where);
    return at ? { where: at } : sure && count(m[1]) <= 4 ? { where: capital(m[1]) } : null;
  }
  m = /^(?:(?:comes?|coming|came) out|out|released?|releases) (?:on )?(.+)$/i.exec(s);
  if (m?.[1]) { const out = outDay(m[1], known); return out ? { out } : null; }
  m = /^(?:until|till|due(?: back)?|leaves|leaving|gone after|expires|back by) (?:on )?(.+)$/i.exec(s);
  if (m?.[1]) { const until = outDay(m[1], known); return until ? { until } : null; }
  m = /^by (.+)$/i.exec(s);
  if (m?.[1] && count(m[1]) <= 5 && (sure || /^\p{Lu}\S*(?: \p{Lu}\S*)+$/u.test(m[1]))) return { by: m[1] };
  return null;
}
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
/** "today", "tomorrow", "Friday" as the next one after today, "in 3 weeks". */
function nearDay(s: string, today: string): string | undefined {
  const word = s.trim().toLowerCase(), m = /^in (\d{1,3}|an?) (day|week)s?$/.exec(word), wanted = WEEKDAYS.indexOf(word.replace(/^this /, ""));
  if (m) return addDays(today, (Number(m[1]) || 1) * (m[2] === "week" ? 7 : 1));
  if (wanted >= 0) return addDays(today, ((wanted - new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7) + 1);
  return word === "today" ? today : word === "tomorrow" ? addDays(today, 1) : undefined;
}
/** "14 Mar 2027", "2027-03-14", "tomorrow", and "14 Mar" as the next one there is. */
function outDay(s: string, known: Known): string | undefined {
  const near = known.today && nearDay(s, known.today);
  if (near) return near;
  const whole = readDay(s);
  if (isDay(whole)) return whole;
  if (whole || /\d{4}/.test(s)) return undefined;
  // 29 February comes round after eight years at the latest.
  const days = Array.from({ length: 9 }, (_, i) => readDay(`${s} ${known.thisYear + i}`)).filter(isDay);
  return days.find((d) => !known.today || d >= known.today) ?? days[0];
}
const person = (s: string, known: Known): string => usual(s, known.from) ?? capital(s);

const CUT = /\s*(?:[,;|·\t]|\s[–—-]\s)\s*/u;
const AT_END = /\s((?:(?:recommended|suggested|told) by|(?:tip|recommendation|rec|idea) (?:from|by)|(?:comes?|coming|came) out|out|released?|releases|until|till|due(?: back)?|leaves|leaving|expires|back by|from|via|on|in|at|by|season|series|s\d{1,2} ?e\d) ?.*)$/i;

/** Takes one known piece off the end of `s`, or null when the end is part of the title. `kind`: the kind was taken just before, so a year can stand here. */
function takeEnd(s: string, kind: boolean, known: Known): [string, Facts] | null {
  let m = /^(.+?)\s*[([]([^()[\]]+)[)\]]$/.exec(s);
  if (m?.[1] && m[2]) {
    const all = m[2].split(CUT).map((p) => readPiece(p, true, known));
    return all.every((f) => f) ? [m[1], Object.assign({}, ...all)] : null;
  }
  if (WHOLE.test(s)) return null;
  m = KIND_LAST.exec(s);
  if (m?.[1] && m[2]) return [m[1], readPiece(m[2], true, known) ?? {}];
  // The last words first: "from Ravi" of "Girl from Nowhere from Ravi".
  for (let from = s.length; from > 0; ) {
    const cut = s.slice(0, from).search(/\s\S*$/), end = cut < 0 ? null : AT_END.exec(s.slice(cut));
    if (cut < 0) break;
    if (end?.index === 0 && end[1]) {
      const before = s.slice(0, cut).trim(), facts = before && readPiece(end[1], KIND_LAST.test(before), known);
      if (facts) return [facts.out ? before.replace(/\s(?:comes?|coming|came)$/i, "") : before, facts];
    }
    from = cut;
  }
  // "Dune 2021 film": a year right before the kind.
  m = kind ? /^(.*\S)\s+((?:1[89]|20)\d\d)$/.exec(s) : null;
  return m?.[1] && m[2] && Number(m[2]) <= known.thisYear + 5 ? [m[1], { year: Number(m[2]) }] : null;
}

const MARK = /^\s*(?:[-*•–—]\s+|\d{1,3}[.)]\s+|\[[ xX]?\]\s*)/;
/** “The Covenant of Water” - Abraham Verghese: a title in quotes is over where they close, so a name after a dash, a comma or “by” made it. */
const QUOTED = /^[“"«](.+?)[”"»]\s*(?:[–—-]|,|by\s)\s*(\p{Lu}[^\s,]*(?: \p{Lu}[^\s,]*){1,3})(?=$|\s*[,(])/u;
const unquote = (s: string): string => s.replace(/^[“"«‘'](.+)[”"»’']$/u, "$1");

export function understand(line: string, known: Known): Understood {
  let s = line;
  while (MARK.test(s)) s = s.replace(MARK, "");
  const found: Facts = {}, links: string[] = [], notes: string[] = [];
  /** What was said first stands: the end of the line is read before its middle. */
  const keep = (f: Facts) => { for (const [k, v] of Object.entries(f)) if (!(k in found)) Object.assign(found, { [k]: v }); };
  // "#halloween": on that list. A number after the mark is part of a title: "Dune #2".
  const lists: string[] = [];
  s = s.replace(/(^|[\s,;])#(\p{L}[\p{L}\p{N}_-]{1,39})(?=$|[\s,;])/gu, (_all, before: string, tag: string) => { const said = tag.replace(/[_-]+/g, " "); lists.push(known.lists?.find((l) => fold(l).replace(/\s/g, "") === fold(said).replace(/\s/g, "")) ?? capital(said)); return before; });
  s = s.replace(/https?:\/\/\S+/gi, (u) => { links.push(u); return " "; }).replace(/\s+/g, " ").trim();
  // A link alone, or with nothing but who told of it: many links hold the title.
  const said = links.length === 1 && (!s || /^(?:,|(?:from|via|recommended by|suggested by|told by) )/i.test(s)) ? titleInLink(links[0] ?? "", known.thisYear) : null;
  if (said && !(s && fold(said.name).includes(fold(s)))) s = `${said.name}${s ? `, ${s.replace(/^[\s,]+/, "")}` : ""}`;
  const linked: Facts = said ? { ...(said.kind ? { kind: said.kind } : {}), ...(said.year ? { year: said.year } : {}) } : {};
  const all = s;
  const quoted = QUOTED.exec(s);
  // “Ted Lasso” - Apple TV+ says where it is, which is read further down.
  if (quoted?.[1] && quoted[2] && !readPiece(quoted[2], true, known)) { keep({ by: quoted[2] }); s = `“${quoted[1]}”${s.slice(quoted[0].length)}`; }
  const first = KIND_FIRST.exec(s);
  if (first?.[1] && first[2]) { keep(readPiece(first[1], true, known) ?? {}); s = first[2]; }

  // Pieces between commas. Once one of them says the kind or the year the title is over, and what is not understood after it is a note.
  const pieces = s.split(CUT), read = pieces.map((p, i) => (i ? readPiece(p, true, known) : null)), end = pieces.length > 1 ? takeEnd(pieces[0] ?? "", false, known)?.[1] : undefined;
  const over = end && (end.kind || end.where) ? 1 : read.findIndex((f) => f && (f.kind || f.year) && !f.season);
  if (over > 0) {
    const [title = "", maker = "", ...more] = pieces.slice(0, over);
    pieces.slice(over).forEach((p, i) => { const f = read[over + i]; if (f) keep(f); else if (p) notes.push(p); });
    // A title in quotes that are still open goes on: nobody made “Tick,
    const goesOn = /^[“"«]/.test(title) && !/.[”"»]$/u.test(title);
    if (found.kind === "book" && !more.length && !goesOn && /^\p{Lu}\S*(?: \p{Lu}\S*){1,3}$/u.test(maker) && !/\b(?:the|a|and|of)\b/i.test(maker)) { keep({ by: maker }); s = title; }
    else s = s.slice(0, s.indexOf(pieces[over] ?? "", pieces.slice(0, over).join("").length)).replace(/[\s,;|·–—-]+$/u, "");
  }
  for (;;) {
    s = s.replace(/[\s,;|·]+$|\s[–—-]$/gu, "");
    const at = pieces.length > 1 ? Math.max(...[...s.matchAll(new RegExp(CUT.source, "gu"))].map((m) => m.index), 0) : 0;
    const last = at ? readPiece(s.slice(at).replace(/^[\s,;|·–—-]+/u, ""), true, known) : null;
    const took: [string, Facts] | null = last ? [s.slice(0, at), last] : takeEnd(s, !!found.kind, known);
    if (!took) break;
    keep(took[1]); s = took[0];
  }
  keep(linked);
  let name = unquote(s.replace(/\s*:$/, "").trim());
  // Nothing but facts: then it was a title after all, like “Film” or “1917”.
  if (!name) return { name: all || line.trim(), ...(lists.length ? { lists } : {}) };
  if (name === name.toLowerCase()) name = capital(name);
  const place = found.where ? KIND_AT.get(found.where) : undefined, kind = found.kind ?? place ?? (found.by ? "book" : undefined);
  const note = [...notes, ...links].join("\n");
  return { name, ...found, ...(kind ? { kind } : {}), ...(note ? { notes: note } : {}), ...(lists.length ? { lists } : {}) };
}

// ---------------------------------------------------------------- many lines

const PLURAL: [Kind, RegExp][] = [["film", /^(?:films|movies)$/i], ["series", /^(?:series|shows|tv|tv shows|tv series)$/i], ["book", /^books$/i], ["podcast", /^podcasts$/i], ["game", /^games$/i]];
/** The headings of the text this app itself makes. */
const OWN = /^(?:to watch or read|under way|finished(?: in \d{4}| on a day nobody wrote down)?)$/i;

export interface Line { text: string; got: Understood }

/** One title on each line. A heading like “Books:” or “From Ravi:” goes for the lines under it. */
export function understandLines(text: string, known: Known): Line[] {
  const lines = text.split(/\r\n?|\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return lines.map((l) => ({ text: l, got: understand(l, known) }));
  let under: Facts = {};
  return lines.flatMap((l) => {
    const plain = l.replace(/^#+\s*/, "").replace(/\s*:$/, ""), topic = plain.replace(/^my /i, "").replace(/ (?:to (?:watch|read|play|hear|listen to)|list)$/i, "");
    if (OWN.test(plain)) { under = {}; return []; }
    const kind = PLURAL.find(([, words]) => words.test(topic))?.[0], from = l.endsWith(":") ? /^(?:from|via) (.{1,40})$/i.exec(plain)?.[1] : undefined;
    if (kind || from) { under = from ? { from: person(from, known) } : { kind }; return []; }
    return [{ text: l, got: { ...under, ...understand(l, known) } }];
  });
}
