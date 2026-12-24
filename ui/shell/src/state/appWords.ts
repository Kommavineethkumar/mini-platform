// Everyday words for what an app helps with: what a person types when they need something and do not know that Mini has an app for
// it, or what it is called. The Library's search and the launcher both read them. Pure; nothing typed is stored or sent.
import { fold, variantsOf } from "./words";

/** Mini's own apps, by the last part of the id: words that their names and descriptions do not use. Another maker's come from
 *  `keywords`. Each reads well after "Helps with"; the first four also stand in the app's details. */
const HELPS: Readonly<Record<string, readonly string[]>> = {
  agent: ["ai assistant", "chatbot", "questions", "help"],
  belongings: ["inventory", "receipts", "guarantees", "insurance", "lost things", "home inventory", "warranties", "serial numbers", "manuals", "appliances", "possessions", "things I lent"],
  bills: ["rent", "subscriptions", "electricity", "insurance", "loans", "phone bill", "due dates", "money", "renewals", "utilities", "EMI", "council tax", "taxes", "direct debits", "standing orders", "autopay", "mobile recharges", "memberships"],
  browser: ["internet", "websites", "bookmarks", "google"],
  builder: ["make an app", "create an app", "no code"],
  canvas: ["drawing", "whiteboard", "diagrams"],
  capital: ["time tracking", "planner", "hours", "focus"],
  checkin: ["standup", "status updates", "team"],
  chores: ["cleaning", "laundry", "housework", "maintenance", "reminders", "changing a filter", "bins", "vacuuming", "dusting", "repairs", "car service", "watering plants", "household jobs", "jobs around the house"],
  cookbook: ["recipes", "food", "meals", "groceries", "cooking", "dinner", "lunch", "breakfast", "baking", "ingredients", "the kitchen"],
  countdowns: ["days until", "days left", "days since", "anniversary", "an exam date", "a wedding date", "birthdays", "events", "how long until"],
  creative: ["brainstorming", "ideas", "voting", "workshop"],
  dashboard: ["home screen", "widgets", "overview"],
  editor: ["programming", "source code", "text files"],
  files: ["documents", "folders", "photos", "backup"],
  flashcards: ["words to learn", "vocabulary", "languages", "studying", "exams", "memory", "school", "revision", "a quiz", "memorising"],
  focus: ["pomodoro", "concentration", "timer", "breaks"],
  habits: ["exercise", "routines", "streaks", "health", "water", "goals", "a morning routine", "daily routines", "workouts", "the gym", "meditation", "yoga", "drinking water", "resolutions", "quitting smoking"],
  invoices: ["billing clients", "freelancing", "getting paid", "self-employed", "GST", "VAT", "quotes", "customers", "small business", "money", "a bill for a client"],
  keepintouch: ["birthdays", "friends", "family", "contacts", "gifts", "anniversaries", "gift ideas", "relatives", "an address book", "a phone book"],
  notes: ["writing", "to-do list", "journal", "diary", "lists"],
  people: ["contacts", "an address book", "phone numbers", "email addresses"],
  qrcodes: ["qr", "a qr code", "wi-fi password", "share wi-fi", "guest wi-fi", "upi", "a payment code", "a contact card"],
  reader: ["books", "documents", "ebooks", "articles"],
  recipes: ["automation", "routines", "shortcuts"],
  remote: ["phone", "mobile", "remote control"],
  schedule: ["calendar", "appointments", "events", "meetings"],
  sharedcosts: ["splitting bills", "roommates", "flatmates", "group trips", "debts", "money", "splitting a dinner", "shared expenses", "group expenses", "IOUs", "settling up", "who owes whom"],
  spending: ["budget", "expenses", "money", "groceries", "savings", "personal finance", "cash", "household accounts", "bookkeeping", "receipts"],
  sysmon: ["performance", "slow computer", "battery"],
  tables: ["spreadsheet", "excel", "csv", "figures", "totals"],
  teamboard: ["to-do list", "projects", "kanban", "tickets"],
  terminal: ["command line", "shell", "ssh"],
  texttools: ["count words", "word count", "find and replace", "sort lines", "remove duplicates", "compare text", "clean up text", "capital letters", "uppercase", "text"],
  trips: ["travel", "flights", "hotels", "holidays", "vacation", "packing list", "itinerary", "a weekend away", "visas", "passports", "tours", "journeys", "sightseeing"],
  vault: ["passwords", "logins", "two-step codes", "security"],
  vehicles: ["car", "bike", "scooter", "motorcycle", "fuel", "petrol", "diesel", "mileage", "car insurance", "car service", "a pollution check", "road tax", "electric car"],
  voice: ["dictation", "speaking", "microphone", "read aloud"],
  watchread: ["movies", "films", "tv shows", "series", "books to read", "a reading list", "a watchlist", "podcasts", "video games", "what to watch", "what to read"],
  workouts: ["the gym", "exercise", "fitness", "weights", "lifting", "strength training", "running", "cycling", "sets and reps", "training", "yoga"],
};
const ownKey = (id: string | undefined): string => /^dev\.mini\.([a-z0-9-]+)$/.exec(id ?? "")?.[1] ?? "";

/** The everyday words for what an app helps with: its maker's keywords, then Mini's own list. */
export const everydayWords = (id: string | undefined, keywords: readonly string[] = []): string[] => [...keywords, ...(HELPS[ownKey(id)] ?? [])];

/** A word that most people mean one app by, though others have it too: a recipe is food before it is an automation. */
const MEANT_FIRST: Readonly<Record<string, readonly string[]>> = { cookbook: ["recipe", "recipes"], spending: ["money"] };

/** What people in one place or another say, or a service they know it by, and the plain word for it. */
const SAME: Readonly<Record<string, string>> = {
  kharcha: "expenses", outgoings: "expenses", netflix: "subscriptions", spotify: "subscriptions", bijli: "electricity",
  splitwise: "splitting bills", tricount: "splitting bills", tiffin: "lunch", supper: "dinner",
  spanish: "languages", french: "languages", german: "languages", hindi: "languages", italian: "languages", japanese: "languages", anki: "vocabulary", duolingo: "languages", vocab: "vocabulary",
  hoover: "vacuuming", hoovering: "vacuuming", rubbish: "bins", garbage: "bins", trash: "bins", stuff: "possessions", gadgets: "appliances",
  bday: "birthdays", bdays: "birthdays", mum: "family", mom: "family", dad: "family", parents: "family", crm: "contacts",
  trek: "journeys", yatra: "journeys", workout: "exercise", kasrat: "exercise", jogging: "running", goodreads: "books to read", letterboxd: "films", strava: "running",
};
/** Words about keeping something, not about the thing: a search that finds nothing with them is made again without them. */
const KEEPING = new Set("add buy build call cancel change changed changing check keep keeping list log make manage manager need new note organise organiser organize organizer pay plan planner planning record remember remind reminder save start track tracker tracking want write writing down".split(" "));
/** Words that carry nothing to look for; a search made only of these is taken as it is. */
const SMALL = new Set("a an and app apps are around at been by can did do does find for from get go goes had has have house how i in is it last me my of off on or our something somewhere that the them thing things this to track up was we were what when where which who whom with you your".split(" "));

/** The same few hundred texts and words are looked at again for every letter typed, so what was worked out is kept. */
function kept<T>(work: (s: string) => T, most = 2000): (s: string) => T {
  const done = new Map<string, T>();
  return (s) => {
    const had = done.get(s);
    if (had !== undefined) return had;
    if (done.size >= most) done.clear();
    const out = work(s);
    done.set(s, out);
    return out;
  };
}

/** "To-do", "to do" and "todos" are one word here: apart, both halves say nothing. */
export const wordsOf: (s: string) => readonly string[] = kept((s) => fold(s).replace(/\bto[- ]?dos?\b/g, "todo").split(/[^\p{L}\p{N}]+/u).filter(Boolean));
/** The words of a search worth looking for. */
export const queryWords = (q: string): string[] => { const all = wordsOf(q); const some = all.filter((w) => !SMALL.has(w)); return some.length ? some : [...all]; };
/** The same search in plainer words, for when the words as typed are nowhere: null when there is no other way to say it. */
export function plainer(words: readonly string[]): string[] | null {
  const about = words.filter((w) => !KEEPING.has(w));
  const said = (about.length ? about : words).flatMap((w) => SAME[w]?.split(" ") ?? [w]);
  return said.length === words.length && said.every((w, i) => w === words[i]) ? null : said;
}

/** Is the thing looked for, small words aside, what most people mean this app by? */
export function meantFirst(id: string | undefined, words: readonly string[]): boolean {
  const about = words.filter((w) => !KEEPING.has(w));
  return about.length === 1 && !!MEANT_FIRST[ownKey(id)]?.some((w) => w === about[0]);
}

/** What may follow a whole word and leave it the same word: "cooking" and "planner", not "plants" for "plan". */
const ENDING = /^(?:s|es|d|ed|r|er|ers|ing|ings|ly|([a-z])(?:ed|er|ers|ing))$/;
const sameWord = (longer: string, word: string): boolean => {
  const m = ENDING.exec(longer.slice(word.length));
  return !!m && (!m[1] || m[1] === word.at(-1));
};
/** The ways a word may be written: as it is, one or several, British or American. */
const spellings = kept((w) => [w, ...variantsOf(w)]);
/** "bake" for "baking" and back. */
const turned = kept((w) => spellings(w).flatMap((x) => (x.length > 3 && x.endsWith("e") ? [`${x.slice(0, -1)}ing`] : x.length > 5 && x.endsWith("ing") ? [`${x.slice(0, -3)}e`] : [])));
/** The same word whole, and not only the beginning of another. */
export const isWord = (typed: string, written: string): boolean => [...spellings(typed), ...turned(typed)].includes(written) || spellings(written).includes(typed);
/** A typed word meets a written one when it begins it, or is the same word with another ending. */
export const meets = (typed: string, written: string): boolean =>
  spellings(typed).some((f) => written.startsWith(f) || (written.length >= 4 && f.startsWith(written) && sameWord(f, written))) || turned(typed).some((f) => written.startsWith(f));
