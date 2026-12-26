// Which of the other apps' actions a request is about (docs/design/builder-cross-app-data.md): the order `catalogText`
// (crossApp.ts) lists them in, and what it leaves out. Pure word matching over what each action says of itself, plus a
// small lexicon of everyday words, so "photos" finds an app of files. No app is assumed to be installed: the lexicon
// names kinds of data, and a kind counts for whichever installed app carries one of its words in its name or ids.

/** What the ranking reads of an action. */
export interface Rankable {
  id: string;
  title: string;
  app: string;
  about: string;
  fields: readonly string[];
  returns: string;
}

const words = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** One word without its everyday ending, the same way for the request and the actions: notes, noted and note agree. */
export function stem(word: string): string {
  let w = word;
  if (w.length > 4 && w.endsWith("ies")) w = `${w.slice(0, -3)}y`;
  else if (w.length > 3 && w.endsWith("s") && !/(?:ss|us|is)$/.test(w)) w = w.slice(0, -1);
  const cut = w.length > 5 && w.endsWith("ing") ? 3 : w.length > 4 && w.endsWith("ed") ? 2 : 0;
  if (cut) {
    w = w.slice(0, -cut);
    if (/([^lsz])\1$/.test(w)) w = w.slice(0, -1);
  }
  return w.length > 3 && w.endsWith("e") ? w.slice(0, -1) : w;
}

const setOf = (text: string): Set<string> => new Set(words(text).map(stem));

/** Words that say nothing of what the app is about: grammar, and what every request for an app says. */
const STOP = setOf(`a an and any are as at be but by can do does for from get give go has have how i if in into is it its just
  let like make me mine my of off on one only or our out over own per so some such than that the their them then there these
  they this those to too up us use using want was we were what when where which who will with would you your
  about across all also always app apps application at build builder button big can change clean colour color create
  design display each easy every find glance good help home keep kept less list listing little look many mini more most much
  my need new nice number open page panel person please pretty put read screen search see set show showing simple small
  something thing things tool track tracker tracking view way web whole widget work works add everything lets`);
/** Words too common to call an app up by themselves: times, and nouns nearly every app uses. They only move a match up. */
const FAINT = setOf(`today tomorrow yesterday day daily week weekly weekend month monthly year yearly morning evening night
  date time hour minute next upcoming coming soon late last recent current now due old open item text line word place name
  title run check test state status report count total sum chart answer reading writing back left long short live log site
  save saved value key code step point end start large plan history`);

interface Kind {
  /** What a person says when they mean this kind; two words in a row are a phrase. */
  said: string[];
  /** Said about this kind and about much else, so they only move it up. */
  hint?: string[];
  /** What an app of this kind has in its name or its actions' ids. */
  has: Set<string>;
}
const kind = (said: string, has: string, hint = ""): Kind => {
  const list = (text: string) => text.split(",").map((p) => words(p).map(stem).join(" ")).filter(Boolean);
  return { said: list(said), has: setOf(has), ...(hint ? { hint: list(hint) } : {}) };
};

/** The kinds of data people keep, the most everyday first: also the order of the few offered when a request names none. */
const KINDS: readonly Kind[] = [
  kind("note, notebook, journal, diary, idea, jot, thought, memo, clipping, weekly review, week in review", "note notebook"),
  kind(
    "to do, todo, task, board, kanban, ticket, sprint, backlog, project, overdue, deadline, assignee, assigned, checklist, my day, day plan, plan my, weekly review, week in review, standup",
    "task board todo teamboard",
    "today, week, plan, due, late",
  ),
  kind(
    "meeting, calendar, appointment, event, agenda, schedule, call, booked, invite, my day, day plan, plan my, my week, weekly review, week in review, free time, busy, availability",
    "schedule calendar event",
    "today, tomorrow, week, day, morning, next, upcoming, plan",
  ),
  kind("file, folder, document, download, pdf, attachment, workspace, markdown", "file folder"),
  kind("photo, picture, image, gallery, album, slideshow, screenshot", "file picture"),
  kind("csv, tsv, spreadsheet, table, sheet, excel, column, row", "table sheet csv file"),
  kind("contact, birthday, friend, family, people, gift, anniversary, relative, person, keep in touch, catch up", "contact people person touch keepintouch birthday"),
  kind("bill, subscription, renewal, rent, invoice, payment, utility", "bill subscription payment"),
  kind("spend, spent, expense, budget, money, purchase, cost, saving", "spend expense budget money"),
  kind("split, owe, owed, settle, shared cost, roommate, flatmate, iou", "sharedcosts cost"),
  kind("habit, streak, routine", "habit"),
  kind("chore, cleaning, household, laundry, maintenance, vacuum, housework", "chore household"),
  kind("trip, travel, vacation, holiday, itinerary, packing, flight, journey, hotel", "trip travel itinerary"),
  kind("recipe, cook, cooking, dinner, lunch, meal, dish, grocery, groceries, shopping, ingredient, menu, food", "cookbook dish meal shopping grocery food"),
  kind("flashcard, study, vocabulary, revise, revision, memorise, memorize, deck", "flashcard deck card"),
  kind("belonging, warranty, warranties, inventory, lent, borrowed, serial, possession, insurance", "belonging inventory"),
  kind("focus, pomodoro, concentration, concentrate, deep work", "focus"),
  kind("bookmark, link, browser, tab, website, browsing, history", "bookmark tab history browser"),
  kind("chat, conversation, bot, agent", "conversation chat bot agent"),
  kind("canvas, whiteboard, diagram, sketch, sticky note, board kit", "canvas board kit sketch"),
  kind("creative, brainstorm, retro, retrospective, workshop, voting, session, review session", "creative session brainstorm outcome"),
  kind("team, teammate, colleague, coworker, check in", "team checkin"),
  kind("cpu, memory, disk, processor, resource", "sysmon monitor"),
  kind("biggest, largest, big file, large file, disk space, taking up space", "large"),
];
/** Asking to look back: it calls nothing up by itself, but moves up an app's own summing up. */
const LOOK_BACK = kind("weekly review, week in review, review, recap, progress, finished, completed, accomplished, done, missed, while i was away", "report digest recap ticked");
/** Asking to search/find inside an app: moves up that app's search action without calling unrelated apps up on its own. */
const SEARCH_FOR = kind("search, search my, find in, match, matching, look up", "search");
/** Asking to read rows/columns/contents of a file: moves up the file reader above folder/history listings. */
const READ_CONTENT = kind("csv, tsv, rows, columns, spreadsheet, contents, inside", "read");

/** Reads that copy out, bring back or try out, not what someone means by "my notes": last, unless the request says so. */
const LAST = /\.(?:backup|export|copy|trash|deleted|checkpoint|revisions|preview|test|setup)\./;
/** The plain way in to what an app keeps: its list, or its day, week or month. */
const DOOR = /\.(?:list|upcoming|today|coming|month|search|(?:day|week)\.get)\.v\d+$/;

interface Known<T> {
  action: T;
  at: number;
  owner: string;
  /** The app's own name: its display name and the first part of its ids. */
  name: Set<string>;
  id: Set<string>;
  title: Set<string>;
  about: Set<string>;
  gives: Set<string>;
  required: string[];
  door: boolean;
  last: RegExpExecArray | null;
}

function know<T extends Rankable>(action: T, at: number): Known<T> {
  const [owner = "", ...rest] = action.id.split(".").slice(0, -1);
  const required = action.fields.filter((f) => /^[^ ]*\*/.test(f)).map((f) => f.slice(0, f.indexOf("*")));
  return {
    action,
    at,
    owner,
    name: setOf(`${action.app} ${owner}`),
    id: setOf(rest.join(" ")),
    title: setOf(action.title),
    about: setOf(action.about),
    gives: setOf(action.returns),
    required,
    door: DOOR.test(action.id) && required.length === 0,
    last: LAST.exec(action.id),
  };
}

const meets = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => {
  for (const x of a) if (b.has(x)) return true;
  return false;
};

/** An action at under this part of the best one's score is left out: the few that fit serve the planner better than many. */
const CUT = 0.25;
/** What each further action of one app counts, so an app with many reads leaves room for the others the request names. */
const AGAIN = 0.7;

/**
 * The actions of `catalog` that `ask` is about, best first. Empty when its words name nothing any of these apps keeps.
 * A word that many apps use counts less; the app's name and the id's words count most, then the title, then the
 * description and the fields of the answer, which never call an action up by one word alone.
 */
export function rankFor<T extends Rankable>(catalog: readonly T[], ask: string): T[] {
  const said = words(ask).map(stem);
  const line = ` ${said.join(" ")} `;
  const has = (phrase: string) => line.includes(` ${phrase} `);
  // The words of a phrase that means a kind ("weekly review") count as the phrase, not each for itself.
  const spoken = new Set([...KINDS, LOOK_BACK].flatMap((k) => k.said).filter((p) => p.includes(" ") && has(p)).flatMap((p) => p.split(" ")));
  const asked = [...new Set(said)].filter((w) => !STOP.has(w) && !spoken.has(w) && w.length > 1);
  const kinds = KINDS.map((k) => ({ k, full: k.said.some(has), faint: k.hint?.some(has) ?? false })).filter((x) => x.full || x.faint);
  const back = LOOK_BACK.said.some(has);
  const searching = SEARCH_FOR.said.some(has);
  const reading = READ_CONTENT.said.some(has);
  if (asked.length === 0 && kinds.length === 0) return [];

  const known = catalog.map(know);
  const owners = new Set(known.map((a) => a.owner)).size;
  const rare = new Map(
    asked.map((w) => {
      const by = new Set(known.filter((a) => a.name.has(w) || a.id.has(w) || a.title.has(w)).map((a) => a.owner)).size;
      return [w, Math.log(1 + owners / Math.max(1, by)) / Math.log(1 + owners)] as const;
    }),
  );

  const scored: { a: Known<T>; score: number }[] = [];
  for (const a of known) {
    let named = 0;
    let extra = 0;
    let told = 0;
    for (const { k, full } of kinds) {
      const n = meets(a.name, k.has) ? (meets(a.id, k.has) ? 6.5 : 5) : meets(a.id, k.has) ? 3.5 : 0;
      if (full) named += n;
      else extra += n * 0.2;
    }
    if (back && meets(a.id, LOOK_BACK.has)) extra += 3.5;
    if (searching && meets(a.id, SEARCH_FOR.has)) extra += 3.5;
    if (reading && meets(a.id, READ_CONTENT.has)) extra += 3.5;
    for (const w of asked) {
      const by = rare.get(w) ?? 1;
      const n = by * (a.name.has(w) ? 4 : a.id.has(w) ? 3 : a.title.has(w) ? 2 : 0);
      // How an app is set up, and what it copies out, is called up by the app's name or its own word: "a unit converter" is
      // not about which units Workouts is set to.
      const byTitle = !a.name.has(w) && !a.id.has(w);
      if (n && !(FAINT.has(w) && !a.name.has(w)) && !(a.last && byTitle)) named += n;
      else if (n) extra += n * 0.8;
      else if (a.about.has(w) || a.gives.has(w)) {
        extra += by * (a.about.has(w) ? 1 : 0.5);
        if (!FAINT.has(w)) told += 1;
      }
    }
    if (named === 0 && told < 2) continue;
    // Narrower than what was asked for: bookmarks of folders when it was files.
    const narrower = [...a.id].filter((w) => !STOP.has(w) && !FAINT.has(w) && !said.includes(w) && !kinds.some((x) => x.k.has.has(w))).length;
    // An answer that needs a value first, an id most of all, is a second step: the app's own list comes before it.
    const needs = Math.min(a.required.length, 2) + (a.required.some((f) => /id$/i.test(f)) ? 1 : 0);
    let score = named + extra + (a.door && !narrower ? 2 : 0) - needs - Math.min(narrower, 2) * 1.5;
    if (!a.action.returns) score *= 0.7;
    if (a.last && !asked.includes(stem(a.last[0].split(".")[1] ?? ""))) score *= 0.35;
    if (score > 0) scored.push({ a, score });
  }

  // One at a time, the best left; each one taken makes its app's others count less.
  const best = new Map<string, Known<T>>();
  for (const { a, score } of scored) if (a.door && !a.last && score > (scored.find((s) => s.a === best.get(a.owner))?.score ?? 0)) best.set(a.owner, a);
  const taken = new Map<string, number>();
  const out: T[] = [];
  let top = 0;
  while (scored.length) {
    let at = 0;
    let most = -1;
    scored.forEach(({ a, score }, i) => {
      const now = score * AGAIN ** (taken.get(a.owner) ?? 0);
      if (now > most) {
        at = i;
        most = now;
      }
    });
    if (!top) top = most;
    if (most < top * CUT) break;
    const [pick] = scored.splice(at, 1);
    if (!pick) break;
    taken.set(pick.a.owner, (taken.get(pick.a.owner) ?? 0) + 1);
    out.push(pick.a.action);
  }
  // An app that is offered at all is offered its plain way in too: a narrower read ("the next meeting") seldom does alone.
  // It is one of the app's first three, not behind everyone's, where the list may be full.
  for (const [owner, door] of best) {
    if (!taken.has(owner)) continue;
    const own = out.filter((a) => a.id.split(".")[0] === owner);
    const second = own[1] ?? own[0];
    if (own.indexOf(door.action) >= 0 && own.indexOf(door.action) < 2) continue;
    if (own.includes(door.action)) out.splice(out.indexOf(door.action), 1);
    out.splice(second ? out.indexOf(second) + 1 : out.length, 0, door.action);
  }
  return out;
}

/**
 * A few ways in to what people keep most (notes, tasks, events, files, …), one for each app, for a request whose words
 * name nothing: it may be written in another language, or in words the lexicon does not have, and the planner reads both.
 */
export function frontDoors<T extends Rankable>(catalog: readonly T[], max: number): T[] {
  const known = catalog.map(know).filter((a) => a.door && !a.last && a.action.returns);
  const out: T[] = [];
  const owners = new Set<string>();
  for (const k of KINDS) {
    const fits = known.filter((a) => !owners.has(a.owner) && meets(a.name, k.has)).sort((x, y) => x.action.id.split(".").length - y.action.id.split(".").length || x.at - y.at);
    const first = fits.find((a) => meets(a.id, k.has)) ?? fits[0];
    if (!first) continue;
    owners.add(first.owner);
    out.push(first.action);
    if (out.length >= max) break;
  }
  return out;
}
