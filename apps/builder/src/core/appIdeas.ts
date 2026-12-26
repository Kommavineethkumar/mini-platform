// Ideas made from the apps on this Mini (docs/design/builder-cross-app-data.md, "Ideas"): a made app can read the person's notes,
// tasks, events and files, and nobody knows that from an empty box. Start offers a few of these in place of some of its starters,
// each only when every action it reads is in the catalog. Which ones is worked out from the list of actions alone: nothing the
// person keeps is read. Like a starter, a press fills the box and nothing is sent. Pure: no DOM, no Preact, no clock.
import type { CatalogAction } from "./app/crossApp";
import type { WebSource } from "./app/webData";

export interface AppIdea {
  /** The card's name, and the name of its app. */
  label: string;
  /** A kit icon name. */
  icon: string;
  /** What the box gets: the data by name, the screen, and what to say when there is none. */
  text: string;
  /** Every action it reads. test/app-ideas.test.ts holds them, and that the planner is shown them for `text`, against the shipped manifests. */
  needs: readonly string[];
  /** How its card is drawn: its apps side by side, one list, or pictures in a grid. */
  look: "beside" | "list" | "grid";
}

/** An idea and the names of the apps it reads, as this Mini has them. */
export interface OfferedIdea extends AppIdea {
  apps: string[];
}

/** At most this many at a time; the rest of Start's cards stay its starters. */
export const MAX_APP_IDEAS = 3;

export const APP_IDEAS: readonly AppIdea[] = [
  { label: "My day", icon: "cal", look: "beside", needs: ["schedule.events.list.v1", "teamboard.tasks.list.v1"],
    text: "My day on one page: today's events from my schedule next to my open tasks from the board. Show the events in order with their times and mark the one that is on now or next. List tasks that are late first, then those due today, then the rest, each with its due date and column. Let me look at tomorrow too, and add a Refresh button. Say so plainly when the day is free or nothing is open." },
  { label: "Everything to do", icon: "check", look: "beside", needs: ["notes.todos.open.v1", "teamboard.tasks.list.v1"],
    text: "Everything I still have to do in one list: the open to-dos in my notes together with my open tasks from the board. Show for each where it comes from, the note's title or the board's column, and when it is due. Put late ones first and group the rest by this week, later and no date. Let me search, and show only notes or only tasks. Say so plainly when nothing is open." },
  { label: "Notes to bring", icon: "note", look: "beside", needs: ["schedule.events.list.v1", "notes.search.v1"],
    text: "Search my notes for the event I am about to join: list what is in my schedule for today and tomorrow with its time, and when I pick one, show my notes that have its title in them, with the words around each match. Let me search my notes with words of my own too. Say so plainly when no note matches or nothing is coming." },
  { label: "Due this week", icon: "clock", look: "beside", needs: ["bills.upcoming.v1", "chores.list.v1"],
    text: "What is due this week at home: the bills to pay with their amounts, next to the chores that are due or late. Order both by day with today marked, and add up what the bills come to. Let me look at this week or the next thirty days for the bills. Say so plainly when nothing is due." },
  { label: "Money this month", icon: "chart", look: "beside", needs: ["spending.month.v1", "bills.upcoming.v1"],
    text: "My money this month on one page: what I have spent so far in each category as bars, with the total and how it compares with the month before, next to the bills that are still to come with their dates and amounts. Show what is spent and what is still to be paid as two clear figures at the top. Let me look at earlier months of spending." },
  { label: "Habits and focus", icon: "flag", look: "beside", needs: ["habits.today.v1", "focus.session.digest.v1"],
    text: "My habits and my focus time side by side: today's habits with which are done and how many are left, next to how long I spent in focus sessions each day this week as a small bar chart. Show today's focus time and habits done as two figures at the top. Say so plainly when there is nothing for today yet." },
  { label: "Birthdays ahead", icon: "users", look: "beside", needs: ["keepintouch.coming.v1", "schedule.events.list.v1"],
    text: "Whose birthday is next: a countdown to the next birthday from my contacts, then the birthdays and other dates to come over the next two months. Beside each, show what is already in my schedule on that day, or that the day is free. Show how old they will be when that is known. Say so plainly when no birthday is coming." },
  { label: "Week in review", icon: "history", look: "beside", needs: ["teamboard.report.v1", "schedule.events.list.v1"],
    text: "A review of my week: what was finished on the board in the last seven days and what is still open, next to the meetings that were in my schedule on those days. Show how much was finished and how many hours went to meetings as two figures at the top. Give me a box for a few words of my own about the week, kept with its date, so I can look back at earlier weeks. Say so plainly when nothing was finished yet." },
  { label: "Meals this week", icon: "list", look: "list", needs: ["cookbook.week.get.v1", "cookbook.shopping.list.v1"],
    text: "Our meal plan for the week, to hang in the kitchen: the meals planned for each day in big, clear type with today first, and below them the shopping list of what is still to buy, by group. Make it easy to read from across the room. Say so plainly for a day with no meal planned." },
  { label: "Next trip", icon: "globe", look: "list", needs: ["trips.next.v1"],
    text: "My next trip: a countdown to the day I leave, with the trip's name, its dates and places, what is planned for the first days, and how many things are still to pack. Make it calm and easy to read at a glance. Say so plainly when no trip is planned." },
  { label: "Pinned notes", icon: "pin", look: "grid", needs: ["notes.list.v1"],
    text: "A wall of my pinned notes: each pinned note as a card with its title and first lines, the newest change first, in columns that fit the window. Press a card to read the whole note large, and use the arrow keys to go to the next one. Let me search the wall, and say so plainly when I have no pinned notes yet." },
  { label: "Photo gallery", icon: "image", look: "grid", needs: ["files.list.v1", "files.picture.read.v1"],
    text: "A gallery of the pictures in a folder: list the folders of my files, and when I pick one, show its pictures as small tiles and load them a few at a time. Press one to see it large with its name and date, and go through them with the arrow keys or as a slideshow. Remember the folder I picked, and say so plainly when a folder has no pictures." },
  { label: "Chart a table", icon: "chart", look: "list", needs: ["files.list.v1", "files.read.v1"],
    text: "Charts from a csv file: let me pick one of the csv files in my folders, show its rows as a table I can sort, and draw a bar or a line chart from the two columns I choose. Show the total and the average of the numbers, and remember the file and the columns for next time. Say so plainly when a file has no numbers to draw." },
  { label: "Cards to learn", icon: "book", look: "list", needs: ["flashcards.decks.list.v1", "flashcards.cards.search.v1"],
    text: "A quiz from my flashcards: list my decks with how many cards are ready in each, and when I pick one, show the front of one card at a time in large type and turn it over on a press or the space bar. Let me say whether I knew it, count how many I got right, and go again through the ones I missed. Say so plainly when a deck has no cards." },
];

/** An idea for website data the person saved in the Browser (core/app/webData.ts): its card says the site in place of an app. */
const webIdea = (s: WebSource): OfferedIdea => ({
  label: s.name, icon: "globe", look: "list", needs: [], apps: [s.site],
  text: `Show “${s.name}” my way: the newest data from ${s.site} on one clear page, easy to read at a glance, with what matters most on top. Let me search, sort and mark the ones I care about, and show those first. Say when the site last had something new, and say so plainly when there is nothing to show.`,
});

/** "Uses Schedule and Board". */
export const usesLine = (apps: readonly string[]): string => `Uses ${apps.length <= 1 ? (apps[0] ?? "") : `${apps.slice(0, -1).join(", ")} and ${apps[apps.length - 1]}`}`;

/** The day a time is on, by the person's own clock, as a count of days: another set of ideas each day. */
export const dayOf = (at: Date): number => Math.floor((at.getTime() - at.getTimezoneOffset() * 60_000) / 86_400_000);

/**
 * The ideas to offer on `day`: only those whose every action this Mini has, two that put two apps together and one of a single app,
 * each kind filling in where the other has too few. Website data the person saved gives one, before the others. The same all day, and
 * others the next while there are more.
 */
export function ideasFrom(catalog: readonly CatalogAction[], day: number, web: readonly WebSource[] = []): OfferedIdea[] {
  const app = new Map(catalog.map((a) => [a.id, a.app]));
  const all = APP_IDEAS.filter((i) => i.needs.every((id) => app.has(id)))
    .map((i): OfferedIdea => ({ ...i, apps: [...new Set(i.needs.map((id) => app.get(id) ?? ""))] }));
  const turned = (list: OfferedIdea[], step: number) => {
    const from = list.length ? (((day * step) % list.length) + list.length) % list.length : 0;
    return [...list.slice(from), ...list.slice(0, from)];
  };
  const saved = turned(web.map(webIdea), 1).slice(0, 1);
  const both = turned(all.filter((i) => i.apps.length > 1), MAX_APP_IDEAS - 1);
  const one = turned(all.filter((i) => i.apps.length === 1), 1);
  const firstBoth = both.slice(0, Math.max(MAX_APP_IDEAS - 1, MAX_APP_IDEAS - one.length));
  return [...saved, ...firstBoth, ...one].slice(0, MAX_APP_IDEAS);
}
