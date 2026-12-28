// What to improve next, for this very app (docs/design/builder-ideas.md): at most three changes offered under a finished one, each with
// the reason it fits. Four places are read, all on this device: how the app is used (its records, only ever counted), what its planner
// left for later (the NEXT part of the brief), what it keeps set against what it shows (fields and choices by the person's own names),
// and what is missing for anyone (ideas.ts). What the app has, what was asked for before and what was turned down is never offered.
// Nothing fits: nothing is offered. Pure: no I/O, no model; the day comes from outside.
import type { AppRecord, TableField, TableSpec } from "./app/records";
import { nextOf } from "./app/planread";
import { SEND_USE } from "./app/sends";
import { surfacesOf } from "./app/surfaces";
import { basicIdeas, hasSearch, hasSort, hasUndo, type Idea, MAX_IDEAS, type Read, readApp } from "./ideas";

export interface NextInput {
  html: string | undefined;
  /** Everything the person asked for in this app, in their words. */
  asked: readonly string[];
  /** The plan the app was made from. Its NEXT part names what was left for later. */
  plan?: string;
  /** Asks that come with a ready-made app: they were written for it, so they go first. */
  ready?: readonly string[];
  /** Keys of ideas the person turned down for this app. */
  passed?: readonly string[];
  /** What is kept in the app, by table; examples that came with it are not counted. */
  rows?: ReadonlyMap<string, readonly AppRecord[]>;
  /** "2026-12-28", where the person is. */
  today?: string;
  /** The app may hand things to other apps (sends.ts `sendsOn`). */
  sends?: boolean;
  /** Mini's calendar can be read by an app here (crossApp.ts `readCatalog`). */
  calendar?: boolean;
  max?: number;
}

/** The most ideas turned down that are kept with an app. The oldest go first. */
export const MAX_PASSED = 60;

/** This many records make a list long. */
const LONG = 12;
/** From this many on, a field nobody fills in says something. */
const ENOUGH = 8;

const words = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const an = (word: string) => `${/^[aeiou]/i.test(word) ? "an" : "a"} ${word}`;
const num = (n: number) => n.toLocaleString();
/** A field as the person reads it: its own words, or its name taken apart ("contactNext"). */
const say = (f: TableField) => (f.label ?? f.name).replace(/_/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
const field = (f: TableField) => `“${f.label ?? cap(say(f))}”`;
/** `the “Renews on” date`, and `“Next date”` when it says so itself. */
const dayOf = (f: TableField) => `${field(f)}${/\b(?:date|day)$/.test(say(f)) ? "" : " date"}`;

// ---- what an ask is about ------------------------------------------------------------------------

/** One thing an app can have: how an ask names it, and how its file shows it. */
interface Topic { said: RegExp; has: (r: Read) => boolean }
const inScript = (re: RegExp) => (r: Read) => re.test(r.script);
const seen = (re: RegExp) => (r: Read) => re.test(r.text) || re.test(r.script);
const TOPICS: Readonly<Record<string, Topic>> = {
  board: { said: /\b(?:board|kanban)\b(?! (?:game|meeting|member))/i, has: (r) => /(?<![\w$.])board\s*\(|kanban|dragstart|data-move/i.test(r.script) },
  calendar: { said: /\bcalendar\b/i, has: (r) => /(?<![\w$.])month\s*\(/.test(r.script) || seen(/\bcalendar\b/i)(r) },
  remind: { said: /\bremind|\bnotif(?:y|ication)/i, has: (r) => Boolean(surfacesOf(r.html).reminders) || /app:reminders|mini\.notify/.test(r.script) },
  // Mini draws charts of an app's records itself, in its Reports window (core/app/reports.ts), for every app with tables.
  chart: { said: /\b(?:chart|graph|plot)\b/i, has: (r) => r.tables.length > 0 || /(?<![\w$.])chart\s*\(|polyline|\bbars?\b[^;]{0,80}(?:height|width)/i.test(r.script) },
  // What it comes to, on the app's own screen: a line that says it, or a heading over what is added up by what or over how many months.
  total: { said: /\btotals?\b|\bso far\b|\b(?:this|last) (?:week|month)['’]s\b/i, has: (r) => seen(/\btotal\b|\bso far\b|\b(?:this|last) (?:week|month)\b/i)(r) || /(?<![\w$.])chart\s*\(/.test(r.script)
    || /<h[1-6][^>]*>[^<]*\b(?:(?:spen[dt]\w*|spending|amounts?|costs?|income|hours|minutes|time) (?:by|per|for each) \w+|(?:last|past) (?:\w+ )?(?:weeks|months)|trends?|over time)\b/i.test(r.html) },
  limit: { said: /\b(?:budget|limit)s?\b/i, has: seen(/\bbudgets?\b|\b(?:monthly|weekly|daily|spending) limits?\b/i) },
  mine: { said: /\b(?:only (?:my|mine)|just my|my own|assigned to me)\b/i, has: seen(/\b(?:mine|my own|only my|just my|assigned to me)\b/i) },
  photo: { said: /\b(?:photo|picture|receipt|attach)/i, has: (r) => fileFields(r) || /type\s*=\s*["']?file|image\//i.test(`${r.body} ${r.script}`) },
  print: { said: /\b(?:print|pdf)\b/i, has: (r) => /(?<![\w$])print\s*\(/.test(r.script) },
  search: { said: /\bsearch\b/i, has: hasSearch },
  sort: { said: /\bsort\b/i, has: hasSort },
  widget: { said: /\bwidget\b/i, has: (r) => Boolean(surfacesOf(r.html).widget) },
  late: { said: /\b(?:late|overdue)\b/i, has: seen(/\b(?:late|overdue|past due)\b/i) },
  repeat: { said: /\b(?:repeat|recurring|every (?:week|month|day))/i, has: seen(/\b(?:repeats?|recurring)\b/i) },
  undo: { said: /\bundo\b/i, has: hasUndo },
  // Mini puts records into a file and takes them from one, for every app with tables.
  export: { said: /\b(?:csv|spreadsheet|export)\b|save .{0,30} as a file/i, has: (r) => r.tables.length > 0 || /\.download\s*=|setAttribute\(\s*["']download|\bcsv\b/i.test(r.script) },
  import: { said: /\bimport\b/i, has: (r) => r.tables.length > 0 || seen(/\bimport\b/i)(r) },
  dark: { said: /\bdark (?:mode|theme)\b/i, has: (r) => r.dressed },
  tasks: { said: /\b(?:to|on) (?:my|the|our) (?:tasks|board)\b/i, has: inScript(/mini\.send\s*\(\s*["'`]task/) },
  schedule: { said: /\bschedule\b|\bmy calendar\b/i, has: inScript(/schedule\.events|mini\.send\s*\(\s*["'`]event/) },
};
const fileFields = (r: Read) => r.tables.some((t) => t.fields.some((f) => f.type === "file"));

/** What an ask is about, as far as it is one of the things above. */
export const topicOf = (ask: string): string | undefined => Object.keys(TOPICS).find((k) => TOPICS[k]?.said.test(ask));

// ---- the parts of an app a reason is made from ---------------------------------------------------

const STAGE = /^(?:status|stage|state|step|progress|phase|shelf)$/i;
const FLOW = /^(?:to ?do|doing|done|new|open|closed|won|lost|in progress|waiting|ready|planned|approved|paid|sent|draft|published)$/i;
/** A date of something that is still to come: only these are worth a reminder. */
const COMING = /due|deadline|\bnext\b|follow|renew|expir|again|starts?\b|goes out|deliver|return by|book|appoint|event|exam|by when/i;
/** Has an answer for "is it finished?". */
const FINISHED = /done|finished|complete|returned|closed|fixed|paid|taught|cancel|won|lost|past|published|delivered|\bend(?:ed)?\b|\bgot\b|not now/i;
const MONEY = /amount|cost|total|\bfee\b|spent|paid|revenue|income|donation/i;
const EFFORT = /hours|minutes|kilomet|\bkm\b|miles|steps|pages|calories|distance|litres/i;
const PERSON = /^(?:who|owner|assignee|assigned to|assigned|taken by|done by|responsible|person|looked after by|on it)$/i;
const NOTE_LIKE = /\b(?:note|comment|entry|log|line|message|update)s?\b/i;
const PHOTO_OF = /recipe|plant|tool|equipment|product|room|property|repair|damage|visit|\bpet\b|\bcar\b|asset|dish|book|outfit|wine|animal|artwork|garden/i;
const RECEIPT = /expense|receipt|spending|purchase|\bbill\b|transaction/i;
const HANDED = /invoice|quote|\border\b|certificate|inspection/i;
const ON_PAPER = /recipe|checklist|\brota\b|\bmenu\b|label|agenda|packing|shopping|lesson plan/i;

const kept = (t: TableSpec) => t.fields.filter((f) => !f.works);
const dates = (t: TableSpec) => kept(t).filter((f) => f.type === "date" || f.type === "datetime");
const coming = (t: TableSpec) => dates(t).find((f) => COMING.test(say(f))) ?? dates(t).find((f) => f.type === "datetime" && !/finish|created|added|logged/i.test(say(f)));
const stageLike = (f: TableField) => STAGE.test(say(f)) || (f.options ?? []).filter((o) => FLOW.test(o)).length >= 2;
const stage = (t: TableSpec) => kept(t).find((f) => f.type === "choice" && (f.options?.length ?? 0) >= 3 && (f.options?.length ?? 0) <= 7 && stageLike(f));
/** The day something happened, for what is added up over time. */
const happened = (t: TableSpec) => dates(t).find((f) => !COMING.test(say(f)) || f.type === "datetime") && !dates(t).every((f) => /\blast\b/i.test(say(f))) ? dates(t).find((f) => !/\blast\b/i.test(say(f))) : undefined;
/** What is added up. A longer name of an effort is a setting or a plan ("minutes it takes"), not what was done. */
const amount = (t: TableSpec) => kept(t).find((f) => f.type === "number" && MONEY.test(say(f))) ?? kept(t).find((f) => f.type === "number" && EFFORT.test(say(f)) && /^\S+(?: \S+)?$/.test(say(f)));
/** Records that stand on their own, not the notes and lines of another. */
const main = (tables: readonly TableSpec[]) => tables.filter((t) => !NOTE_LIKE.test(t.one));
/** Whether this word of a choice says that it is over. The last of the stages does, unless it names trouble. */
const over = (f: TableField, word: string) => (FINISHED.test(word) && !/^not (?!now)/i.test(word))
  || (stageLike(f) && word === f.options?.at(-1) && !/late|overdue|block|hold|wait|problem|\bnot\b/i.test(word));
const finished = (t: TableSpec, r: AppRecord) => t.fields.some((f) => (f.type === "yesno" && r[f.name] === true && FINISHED.test(say(f)))
  || (f.type === "choice" && typeof r[f.name] === "string" && over(f, r[f.name] as string))
  || (f.type === "date" && FINISHED.test(say(f)) && typeof r[f.name] === "string" && r[f.name] !== ""));
const empty = (v: unknown) => v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);

interface Fit extends Idea { topic: string }
const offer = (topic: string, t: TableSpec | undefined, ask: string, why: string): Fit => ({ id: "fits", key: t ? `${topic}:${t.name}` : topic, topic, ask, why });

/** How the app is used: only counts leave the records, and only the reason has them, never the ask. */
function fromUse(r: Read, rows: NextInput["rows"], today: string | undefined): Fit[] {
  const out: Fit[] = [];
  for (const t of main(r.tables)) {
    const all = (rows?.get(t.name) ?? []).filter((x) => x.demo !== true);
    const due = coming(t);
    if (due && today && !TOPICS.late?.has(r)) {
      const open = all.filter((x) => !finished(t, x) && typeof x[due.name] === "string" && x[due.name] !== "");
      const late = open.filter((x) => String(x[due.name]).slice(0, 10) < today);
      if (late.length >= 2 && t.fields.some((f) => FINISHED.test(say(f)) || (f.options ?? []).some((o) => over(f, o)))) {
        out.push(offer("late", t, `Put ${t.many} that are past their ${dayOf(due)} first, and mark them as late`, `${num(late.length)} of your ${num(open.length)} open ${t.many} are past it, and nothing in the list says so.`));
      }
    }
    if (all.length >= LONG && !hasSearch(r)) out.push(search(t, `You have ${num(all.length)} ${t.many} now, and finding one means scrolling.`));
    // On a board the person puts them in order.
    else if (all.length >= LONG && !hasSort(r) && !TOPICS.board?.has(r) && (due || amount(t))) {
      out.push(offer("sort", t, `Let me sort ${t.many} by ${due ? `their ${dayOf(due)}` : say(amount(t) as TableField)} or by name`,
        `You have ${num(all.length)} ${t.many} now. Sorted, the ${due ? "next ones are" : "largest are"} on top.`));
    }
    if (all.length >= ENOUGH) {
      const unused = kept(t).find((f) => f.name !== t.title && !f.required && f.type !== "yesno" && f.type !== "choice" && all.every((x) => empty(x[f.name])));
      if (unused) out.push(offer(`unused-${unused.name}`, t, `Move ${field(unused)} under More in the form for ${an(t.one)}`, `None of your ${num(all.length)} ${t.many} has one, so the form can be shorter.`));
    }
  }
  return out;
}

const search = (t: TableSpec, why: string): Fit => {
  const by = kept(t).filter((f) => f.name !== t.title && (f.type === "text" || f.type === "email" || f.type === "link"))[0];
  const title = t.fields.find((f) => f.name === t.title);
  return offer("search", t, `Let me search ${t.many} by ${title ? say(title) : "name"}${by ? ` or ${say(by)}` : ""}`, why);
};

/** What the app keeps, set against what it shows. In order of how much it changes a day with the app. */
function fromShape(r: Read, input: NextInput): Fit[] {
  const out: Fit[] = [];
  const mains = main(r.tables);
  const once = (topic: string, make: (t: TableSpec) => Fit | undefined) => {
    if (TOPICS[topic]?.has(r)) return;
    for (const t of mains) { const it = make(t); if (it) { out.push(it); return; } }
  };
  once("board", (t) => {
    const f = stage(t), o = f?.options ?? [];
    return f && offer("board", t, `Show ${t.many} on a board with a column for each ${say(f)}, and let me drag one across`, `${cap(an(t.one))} moves from “${o[0]}” to “${o[o.length - 1]}”. A board shows where things are stuck.`);
  });
  once("remind", (t) => {
    const f = coming(t);
    return f && offer("remind", t, `Remind me when the ${dayOf(f)} of ${an(t.one)} comes`, `Each ${t.one} has a ${dayOf(f)}, but nothing tells you when it is here.`);
  });
  once("total", (t) => {
    const f = amount(t);
    if (!f || !happened(t)) return undefined;
    const span = MONEY.test(say(f)) ? "month" : "week";
    return offer("total", t, `Show this ${span}'s ${say(f)} at the top, next to last ${span}'s`, `You keep ${field(f)} with every ${t.one}. Reports adds it up, and here you would see it each time.`);
  });
  once("calendar", (t) => {
    const f = coming(t);
    return f && offer("calendar", t, `Show ${t.many} on a month calendar by their ${dayOf(f)}`, "A list says what comes next. A month shows which weeks are too full.");
  });
  once("mine", (t) => {
    const f = kept(t).find((x) => x.type === "text" && x.name !== t.title && PERSON.test(say(x)));
    return f && (coming(t) || stage(t) || t.fields.some((x) => x.type === "yesno")) ? offer("mine", t, `Add a switch that shows only my own ${t.many}`, `Each ${t.one} has a person under ${field(f)}, and most days you only need yours.`) : undefined;
  });
  if (!TOPICS.photo?.has(r)) {
    const paid = mains.find((t) => RECEIPT.test(`${t.one} ${t.many}`)), pictured = mains.find((t) => PHOTO_OF.test(t.one));
    if (paid) out.push(offer("photo", paid, `Let me keep a photo of the receipt with each ${paid.one}`, "The receipt is what someone asks for later."));
    else if (pictured) out.push(offer("photo", pictured, `Let me add a photo to each ${pictured.one}`, `A picture tells you which ${pictured.one} it is faster than its name.`));
  }
  once("print", (t) => {
    if (HANDED.test(t.one)) return offer("print", t, `Let me print ${an(t.one)} on one page`, `${cap(an(t.one))} is something you hand to someone else.`);
    return ON_PAPER.test(t.one) ? offer("print", t, `Let me print ${an(t.one)} on one page`, `${cap(an(t.one))} is handy on paper, away from the screen.`) : undefined;
  });
  for (const t of mains) {
    const link = kept(t).find((f) => f.type === "link" && f.table && f.table !== t.name), to = link && r.tables.find((x) => x.name === link.table);
    if (!link || !to || new RegExp(`\\.${link.name}\\b\\s*[!=]==?|[!=]==?\\s*[\\w$.]+\\.${link.name}\\b|["'\`]${link.name}["'\`]`).test(r.script)) continue;
    out.push(offer("inside", t, `Open ${an(to.one)} and see its ${t.many} there`, `Each ${t.one} belongs to ${an(to.one)}, but the two are only shown apart.`));
    break;
  }
  // Mini's own apps. Handing things over is an option of Mini's that may be off; reading the calendar asks the person first.
  if (input.sends || SEND_USE.test(r.script)) {
    once("tasks", (t) => (coming(t) && !/\btask|to-?do\b/i.test(t.one) ? offer("tasks", t, `Add a button that puts ${an(t.one)} on my tasks, with its ${dayOf(coming(t) as TableField)}`, "Then it is in the list you already work from.") : undefined));
    once("schedule", (t) => { const f = coming(t); return f?.type === "datetime" ? offer("schedule", t, `Add a button that puts ${an(t.one)} in my calendar`, "Then the time is kept free in Schedule too.") : undefined; });
  } else if (input.calendar) {
    once("schedule", (t) => { const f = coming(t); return f?.type === "datetime" ? offer("schedule", t, `Show what is in my Schedule on the same day when I pick a time for ${an(t.one)}`, "Then you see a clash before you make it.") : undefined; });
  }
  once("widget", (t) => {
    const f = coming(t);
    return f && offer("widget", t, `Add a widget for the Dashboard with the ${t.many} of this week`, "You would see them without opening the app.");
  });
  once("search", (t) => search(t, `Once there are many ${t.many}, finding one means scrolling.`));
  return out;
}

/** Whether a planner's line is one to offer: a plain ask, not a paragraph and not code. */
const plainAsk = (ask: string) => ask.length >= 8 && ask.length <= 140 && !/[<>{}`]|https?:|\bmini\.|app:/.test(ask);

/** The changes to offer for this app, best first, at most `max`, no two about the same thing. */
export function nextIdeas(input: NextInput): Idea[] {
  const max = input.max ?? MAX_IDEAS;
  const r = input.html?.trim() ? readApp(input.html) : null;
  if (!r) return [];
  const passed = new Set(input.passed ?? []);
  const asked = new Set(input.asked.map(words));
  const askedAbout = new Set(input.asked.flatMap((a) => Object.keys(TOPICS).filter((k) => TOPICS[k]?.said.test(a))));

  const written = (asks: readonly { ask: string; why: string }[], id: Idea["id"]): Fit[] => asks.map(({ ask, why }) => {
    const key = `said:${words(ask)}`;
    return { id, key, ask, why, topic: topicOf(ask) ?? key };
  });
  const ready = written((input.ready ?? []).map((ask) => ({ ask, why: "" })), "follow-up");
  const planned = written(nextOf(input.plan).filter((n) => plainAsk(n.ask) && n.why.length <= 160), "planned")
    .filter((n) => !askedAbout.has(n.topic) && !TOPICS[n.topic]?.has(r));
  const basic: Fit[] = basicIdeas(r).map((i) => ({ ...i, topic: i.id === "reminders" ? "remind" : i.id }))
    // Tables say which of their dates are worth a reminder, and sorting them helps once there are many (above).
    .filter((i) => (i.topic !== "remind" || r.tables.length === 0) && (i.topic !== "sort" || r.tables.length === 0));
  const use = fromUse(r, input.rows, input.today), shape = fromShape(r, input).filter((i) => !askedAbout.has(i.topic));
  // What is lost or cannot be used at all comes before anything new, one at a time; the rest of what is missing for anyone comes last.
  const broken = basic.filter((i) => i.id === "remember" || i.id === "icon-names" || i.id === "field-labels")
    .sort((a, b) => Number(b.id === "remember") - Number(a.id === "remember")).slice(0, 1);

  const out: Fit[] = [];
  const add = (list: readonly Fit[], most = max) => {
    let n = 0;
    for (const i of list) {
      if (out.length >= max || n >= most) return;
      if (asked.has(words(i.ask)) || passed.has(i.key) || out.some((o) => o.topic === i.topic || words(o.ask) === words(i.ask))) continue;
      // Turned down once for one table is turned down for the app: the same thing for another table reads as the same offer.
      if ([...passed].some((p) => p === i.topic || p.startsWith(`${i.topic}:`))) continue;
      out.push(i); n += 1;
    }
  };
  add(use, 1);
  add(ready);
  add(planned, 2);
  add(broken.filter((i) => i.id === "remember"));
  add(shape, Math.max(1, max - out.length - (broken.length > 0 ? 1 : 0)));
  add(broken);
  add(use); add(planned); add(shape); add(basic);
  return out.map(({ topic: _t, ...i }) => i);
}
