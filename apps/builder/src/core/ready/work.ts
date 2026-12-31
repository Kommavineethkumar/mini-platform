// biome-ignore-all lint/suspicious/noTemplateCurlyInString: these strings are pieces of the app's own script, whose template literals run there
// The ready-made apps for work (spec.ts says what each part is). Their words follow the briefs of the same names in core/examples.ts,
// so "Use this app" and "Describe my own version" are about the same thing.
import { HUE, js, NOTE_LOOK, NOTES, on, type ReadySpec, STYLES } from "./spec";

const working = (n: number) => js(`inWorkdays(${n})`);

const tracker: ReadySpec = {
  id: "tracker", name: "Project tracker", icon: "kanban", style: STYLES.tracker,
  description: "Projects with their owner, status and tasks, and what is due this week.",
  tables: {
    projects: { one: "project", many: "projects", title: "name", fields: { name: "text!", owner: "text", status: "choice: Planned | In progress | Waiting | Done", due: "date", notes: "long" } },
    tasks: { one: "task", many: "tasks", title: "task", fields: { task: "text!", project: "link!: projects", who: "text", due: "date", repeats: "repeat: due", done: "yesno" } },
  },
  main: "projects",
  hands: { projects: "owner", tasks: "who" },
  views: {
    board: { kind: "board", label: "Board", about: "every project by its status; drag one to move it", table: "projects", by: "status", sort: js('byDate("due")'),
      sub: js("(r) => line(r.owner, r.due && nearWords(r.due))"), empty: ["No projects yet", "Add your first project, then give it tasks."] },
    projects: { kind: "list", label: "Projects", about: "all projects, with search and filters by owner and status", table: "projects",
      search: js("(r) => [r.name, r.owner, r.notes]"), filters: { Owner: js("(r) => r.owner"), Status: js("(r) => r.status") }, order: { Status: ["Planned", "In progress", "Waiting", "Done"] },
      sort: js('(a, b) => (a.status === "Done") - (b.status === "Done") || byDate("due")(a, b)'), empty: ["No projects yet", "Add your first project, then give it tasks."] },
    week: { kind: "list", label: "This week", about: "tasks that are late or due in the next 7 days", table: "tasks", keep: js("isDue"),
      search: js('(r) => [r.task, r.who, nameOf("projects", r.project)]'), filters: { Person: js("(r) => r.who") }, sort: js('byDate("due")'), group: js("(r) => dueGroup(r.due)"),
      empty: ["Nothing due this week", "Tasks with a date in the next 7 days show here."] },
  },
  show: {
    projects: { lead: js('(r, from) => (from === "board" ? face(r.owner) : ring(shareDone(r)))'), sub: js("(r) => line(r.owner, tasksLeft(r))"), tag: js("(r) => r.status"), due: js("(r) => r.due"), done: js('(r) => r.status === "Done"') },
    tasks: { lead: js("(r) => face(r.who)"), sub: js('(r, from) => line(from !== "projects" && nameOf("projects", r.project), r.who, often(r.repeats))'), due: js("(r) => r.due"), done: js("(r) => r.done"), tick: js("(r) => ({ done: !r.done })"), tickWord: "Done" },
  },
  pages: {
    projects: { sub: js('(r) => r.status !== "Done" && r.due && daysTo(r.due) < 0 ? `Was due ${dateWords(r.due)}` : ""'), quick: ["status"], facts: ["owner", "due"], texts: ["notes"],
      lists: [{ table: "tasks", by: "project", sort: js('(a, b) => a.done - b.done || byDate("due")(a, b)'), empty: "No tasks yet. Add the first thing to do." }] },
  },
  hues: { Planned: HUE.grey, "In progress": HUE.blue, Waiting: HUE.amber, Done: HUE.green },
  headline: js(`() => {
  const open = rows("projects").filter((p) => p.status !== "Done").length;
  const due = rows("tasks").filter(isDue).length;
  return line(count(open, "open project", "open projects"), due ? \`\${count(due, "task", "tasks")} due this week\` : "nothing due this week");
}`),
  helpers: js(`const isDue = (t) => !t.done && !!t.due && daysTo(t.due) <= 7;
/** The share of its tasks that are done. One with no tasks is done when it says so. */
function shareDone(project) {
  const all = linked("tasks", "project", project.id);
  return all.length ? all.filter((t) => t.done).length / all.length : Number(project.status === "Done");
}
function tasksLeft(project) {
  const all = linked("tasks", "project", project.id);
  return all.length ? \`\${all.filter((t) => t.done).length} of \${count(all.length, "task", "tasks")} done\` : "";
}`),
  widget: js(`(own) => {
  const due = own("tasks").filter(isDue).sort(byDate("due"));
  return due.length
    ? { label: "Due this week", caption: count(due.length, "task", "tasks"), items: due.map((t) => glance(t.task, nameOf("projects", t.project), t.due, "tasks", t.id)) }
    : { label: "Due this week", value: "0", caption: "No tasks due" };
}`),
  reminders: js('(own) => own("tasks").filter((t) => !t.done && t.due).map((t) => ({ date: t.due, set: t.updatedAt, text: `${t.task} is due today (${nameOf("projects", t.project)})` }))'),
  examples: {
    projects: [
      { id: "p1", name: "New website", owner: "Priya Nair", status: "In progress", due: on(18), notes: "Go live before the spring fair. The old address has to keep working." },
      { id: "p2", name: "Office move", owner: "Jonas Berg", status: "In progress", due: on(33), notes: "Lease on the old office ends a month after the move." },
      { id: "p3", name: "Customer survey", owner: "Amara Okafor", status: "Waiting", due: on(9), notes: "Waiting for the list of customers from sales." },
      { id: "p4", name: "Spring fair stand", owner: "Priya Nair", status: "Planned", due: on(41), notes: "" },
      { id: "p5", name: "New price list", owner: "Mateo Silva", status: "Done", due: on(-6), notes: "Sent to every customer." },
    ],
    tasks: [
      { task: "Agree the page list", project: "p1", who: "Priya", due: on(-1), done: true },
      { task: "Write the About page", project: "p1", who: "Mateo", due: on(-2), done: false },
      { task: "Take photos of the team", project: "p1", who: "Mei", due: on(3), done: false },
      { task: "Get three quotes from movers", project: "p2", who: "Jonas", due: on(0), done: false },
      { task: "Tell everyone where the move stands", project: "p2", who: "Jonas", due: on(6), repeats: "Every week", done: false },
      { task: "Measure the meeting room", project: "p2", who: "Amara", due: on(-4), done: true },
      { task: "Write the questions", project: "p3", who: "Amara", due: on(5), done: false },
      { task: "Book the stand", project: "p4", who: "Priya", due: on(12), done: false },
    ],
  },
  plan: {
    who: "Someone who looks after several projects and wants to see where each one stands, alone or with a team.",
    features: ["Add, edit and remove projects and tasks, with Undo", "Drag a project to another status on the board", "Open a project to change its status, read its notes and tick off its tasks", "Search projects and filter them by owner or status", "See the tasks that are late or due this week", "Let a task come back every day, week or month"],
    rules: ["A task that comes back: when it is done, the next one is added with its next date", "Due this week: a task that is not done and has a date up to 7 days from today, late ones included", "Projects are in order of their due date, finished ones last"],
    widget: "tasks due this week, soonest first", doneWhen: ["Ticking off a task due this week takes it off This week and lowers the number under the app's name; Undo brings it back"],
  },
};

const desk: ReadySpec = {
  id: "desk", name: "Request desk", icon: "support", style: STYLES.desk,
  description: "Requests with who asked, how urgent they are, who has them and when they are due.",
  tables: {
    requests: { one: "request", many: "requests", title: "request", rules: { "status: In progress": { "takenBy?": "me" } }, fields: { request: "text!", askedBy: "text", urgency: "choice: Normal | Urgent | Can wait", takenBy: "text", status: "choice: New | In progress | Waiting | Done", due: "date", repeats: "repeat: due", details: "long", photos: "files" } },
    notes: NOTES("request"),
  },
  main: "requests",
  hands: { requests: "takenBy" },
  views: {
    open: { kind: "list", label: "Open", about: "every request that is not finished, the most urgent first", table: "requests", keep: js("isOpen"),
      search: js("(r) => [r.request, r.askedBy, r.takenBy, r.details]"), filters: { Person: js("(r) => r.takenBy"), Status: js("(r) => r.status") }, order: { Status: ["New", "In progress", "Waiting"] },
      sort: js("mostUrgent"), group: js("(r) => r.urgency"), empty: ["No open requests", "Add one when somebody asks for something."] },
    mine: { kind: "list", label: "Mine", about: "the open requests one person has", table: "requests", keep: js("isOpen"), whose: js("(r) => r.takenBy"),
      search: js("(r) => [r.request, r.askedBy, r.details]"), sort: js("mostUrgent"), empty: ["Nothing here", "Choose a name above to see the open requests that person has."] },
    finished: { kind: "list", label: "Finished", about: "requests that are done, the last one first", table: "requests", keep: js("(r) => !isOpen(r)"),
      search: js("(r) => [r.request, r.askedBy, r.takenBy, r.details]"), filters: { Person: js("(r) => r.takenBy") }, sort: js("(a, b) => b.updatedAt - a.updatedAt"), empty: ["Nothing finished yet", "A request moves here when its status is Done."] },
  },
  show: {
    requests: { lead: js('(r, from) => face(from === "board" ? r.takenBy : r.askedBy)'), sub: js('(r) => line(r.askedBy && `From ${r.askedBy}`, r.takenBy ? `with ${r.takenBy}` : "nobody has it yet", often(r.repeats))'), tag: js("(r) => r.status"), due: js("(r) => r.due"), done: js("(r) => !isOpen(r)") },
    notes: NOTE_LOOK,
  },
  pages: {
    requests: { sub: js("(r) => `Added ${dateWords(dayOf(new Date(r.createdAt)))}`"), quick: ["status", "urgency"], facts: ["askedBy", "takenBy", "due", "repeats"], texts: ["details", "photos"],
      lists: [{ table: "notes", by: "request", sort: js('newestFirst("date")'), notes: true }] },
  },
  hues: { Urgent: HUE.red, Normal: HUE.blue, "Can wait": HUE.grey, New: HUE.violet, "In progress": HUE.blue, Waiting: HUE.amber, Done: HUE.green },
  headline: js(`() => {
  const open = rows("requests").filter(isOpen);
  const free = open.filter((r) => !r.takenBy).length;
  return line(count(open.length, "open request", "open requests"), free > 0 && \`\${free} nobody has yet\`);
}`),
  helpers: js(`const isOpen = (r) => r.status !== "Done";
const URGENCY = ["Urgent", "Normal", "Can wait"];
const urgency = (r) => URGENCY.indexOf(r.urgency) + 1 || 99;
const mostUrgent = (a, b) => urgency(a) - urgency(b) || byDate("due")(a, b);`),
  widget: js(`(own) => {
  const open = own("requests").filter(isOpen).sort(mostUrgent);
  return open.length
    ? { label: "Open requests", caption: count(open.filter((r) => r.urgency === "Urgent").length || "none", "urgent", "urgent"), items: open.map((r) => glance(r.request, r.takenBy || "Nobody has it yet", r.due, "requests", r.id)) }
    : { label: "Open requests", value: "0", caption: "All done" };
}`),
  reminders: js('(own) => own("requests").filter((r) => isOpen(r) && r.due).map((r) => ({ date: r.due, set: r.updatedAt, text: `${r.request} is due today` }))'),
  examples: {
    requests: [
      { id: "r1", request: "Projector in the big room does not turn on", askedBy: "Fatima Haddad", urgency: "Urgent", takenBy: "Tomasz", status: "In progress", due: on(0), details: "There is a client visit in that room this afternoon." },
      { id: "r2", request: "Laptop for a new starter", askedBy: "Liam Byrne", urgency: "Normal", takenBy: "Elif", status: "Waiting", due: on(5), details: "Starts on Monday next week. Needs a large screen too." },
      { id: "r3", request: "Access to the shared drive", askedBy: "Mei Tanaka", urgency: "Normal", takenBy: "", status: "New", due: on(2), details: "" },
      { id: "r4", request: "More chairs for the kitchen", askedBy: "Kwame Mensah", urgency: "Can wait", takenBy: "Tomasz", status: "New", due: null, details: "Four would be enough." },
      { id: "r5", request: "Door badge stopped working", askedBy: "Sofia Rossi", urgency: "Urgent", takenBy: "", status: "New", due: on(-1), details: "" },
      { request: "Test the fire alarm", askedBy: "Amara Okafor", urgency: "Normal", takenBy: "Tomasz", status: "New", due: on(8), repeats: "Every month", details: "" },
      { request: "New toner for the printer", askedBy: "Noor Ali", urgency: "Normal", takenBy: "Elif", status: "Done", due: on(-3), details: "" },
    ],
    notes: [
      { request: "r1", date: on(0), text: "The cable is fine, so it is probably the lamp. A spare one is in the storeroom." },
      { request: "r2", date: on(-1), text: "Ordered. The shop says it arrives on Thursday." },
    ],
  },
  plan: {
    who: "A small team that gets asked for things and wants nothing to get lost. It works for one person too.",
    features: ["Add, edit and remove requests, with Undo", "Open requests with the most urgent first; filter by person or status, and search", "Mine: the open requests of the person whose name is chosen; the choice is remembered", "Open a request to change its status or urgency, see its photos and add dated notes; in a team, setting it to In progress puts your name on one nobody has", "Let a request come back every week, month or year", "Finished requests have their own list"],
    rules: ["Open means the status is not Done", "A request that comes back: when it is done, the next one is added with its next date", "Order: Urgent, Normal, Can wait, and inside each the soonest due date first"],
    widget: "open requests, the most urgent first", doneWhen: ["Setting a request's status to Done moves it from Open to Finished"],
  },
};

const leave: ReadySpec = {
  id: "leave", name: "Team leave", icon: "cal", style: STYLES.leave,
  description: "Who is away and when, and how many days each person has left.",
  tables: {
    people: { one: "person", many: "people", title: "name", fields: { name: "text!", daysAYear: "number", notes: "long" } },
    leave: { one: "time off", many: "time off", title: "what", fields: { person: "link!: people", what: "text", from: "date!", until: "date!", dayPart: "choice: Whole days | Mornings only | Afternoons only", answer: "choice: Asked | Agreed" }, labels: { dayPart: "How much of each day" } },
    extra: { one: "extra days", many: "extra days", title: "why", fields: { person: "link!: people", days: "number!", year: "text!", why: "text", broughtFrom: "text" }, labels: { year: "For the year", why: "What for" } },
    holidays: { one: "day off for all", many: "days off for all", title: "what", fields: { what: "text!", day: "date!" } },
  },
  main: "leave",
  views: {
    week: { kind: "list", label: "This week", about: "who is away today and in the next 7 days", table: "leave",
      top: js('() => rows("leave").length > 0 && weekStrip((date) => (asDate(date).getDay() % 6 ? awayOn(date) : []), "Nobody is away")'), keep: js("(r) => r.until >= today() && r.from <= inDays(6)"),
      search: js('(r) => [nameOf("people", r.person), r.what]'), sort: js('byDate("from")'), group: js('(r) => (r.from <= today() ? "Away today" : "Next 7 days")'),
      empty: ["Everyone is in this week", "Time off shows here while it lasts."] },
    calendar: { kind: "month", label: "Month", about: "all time off on a calendar; press a day to add some", table: "leave", date: "from", end: "until", tint: js('(r) => nameOf("people", r.person)'), day: js("(date) => ({ from: date, until: date })") },
    people: { kind: "list", label: "People", cards: true, top: js("yearBar"), about: "each person and the days they have left, for this year or another one", table: "people", search: js("(r) => [r.name, r.notes]"), sort: js('byName("name")'),
      empty: ["No people yet", "Add each person with the days they have for the year."] },
    all: { kind: "list", label: "All time off", about: "every booking, with a filter by person", table: "leave", search: js('(r) => [nameOf("people", r.person), r.what]'),
      filters: { Person: js('(r) => nameOf("people", r.person)'), Answer: js("(r) => r.answer") }, sort: js('(a, b) => (a.until < today()) - (b.until < today()) || byDate("from")(a, b)'),
      group: js('(r) => (r.until < today() ? "Over" : "Now and coming")'), empty: ["No time off yet", "Add the first one, for a person and its first and last day."] },
    holidays: { kind: "list", label: "Days off for all", about: "public holidays and other days nobody works, which cost no leave", table: "holidays", search: js("(r) => [r.what]"), sort: js('(a, b) => (a.day < today()) - (b.day < today()) || byDate("day")(a, b)'),
      group: js('(r) => (r.day < today() ? "Over" : r.day.slice(0, 4))'), empty: ["No days off for all yet", "Add public holidays. A day here is taken off nobody's leave."] },
  },
  show: {
    people: { lead: js("(r) => face(r.name)"), sub: js("(r) => (r.daysAYear === null ? `${daysOff(r.id)} days booked ${inYear()}` : `${daysLeft(r)} of ${allDays(r)} days left`)"), tag: js('(r) => (linked("leave", "person", r.id).some(isAway) ? "Away" : "")') },
    leave: { lead: js('(r, from) => (from === "people" ? leaf(r.from) : face(nameOf("people", r.person)))'), title: js('(r, from) => (from === "people" ? r.what || "Time off" : nameOf("people", r.person) || "Removed person")'), sub: js('(r, from) => line(spanWords(r), r.dayPart !== "Whole days" && r.dayPart?.toLowerCase(), count(daysOf(r), "day", "days"), from !== "people" && r.what)'), tag: js("(r) => r.answer") },
    extra: { title: js('(r) => `${count(r.days, "day", "days")} for ${r.year}`'), sub: js('(r, from) => line(from !== "people" && nameOf("people", r.person), r.why)') },
    holidays: { lead: js("(r) => leaf(r.day)"), sub: js('(r) => written(asDate(r.day), { weekday: "long", day: "numeric", month: "long", year: "numeric" })') },
  },
  pages: {
    people: { figures: js(`(r) => [
      ...(r.daysAYear === null ? [] : [["Days left", daysLeft(r), \`of \${allDays(r)} \${inYear()}\`]]),
      ["Agreed", daysOff(r.id, "Agreed"), \`days \${inYear()}\`],
      ["Asked for", daysOff(r.id, "Asked"), \`days \${inYear()}\`],
    ]`), facts: ["daysAYear"], texts: ["notes"], lists: [{ table: "leave", by: "person", sort: js('newestFirst("from")'), empty: "No time off yet." }, { table: "extra", by: "person", sort: js("(a, b) => b.year.localeCompare(a.year)"), empty: "Days brought over from last year, or given on top, go here." }] },
  },
  hues: { Asked: HUE.amber, Agreed: HUE.green, Away: HUE.violet },
  headline: js(`() => {
  const away = awayOn(today());
  return away.length ? \`Away today: \${few(away)}\` : "Nobody is away today";
}`),
  helpers: js(`/** The day that many working days from today, for the examples. */
function inWorkdays(n) {
  let day = 0;
  for (let left = Math.abs(n); left > 0;) if (asDate(inDays(day += Math.sign(n))).getDay() % 6) left -= 1;
  return inDays(day);
}
const isAway = (r) => r.from <= today() && r.until >= today();
/** Who is away on a day, each once: a morning and an afternoon can be two bookings. */
const awayOn = (date) => [...new Set(rows("leave").filter((r) => r.from <= date && r.until >= date).map((r) => nameOf("people", r.person)))];
/** The days nobody works, which are taken off nobody's leave. */
const forAll = () => once("for all", () => new Set(rows("holidays").map((r) => r.day)));
/** Monday to Friday, both ends counted, without the days off for all. With a year, only the days in that year. */
function workdays({ from, until }, year = "") {
  const all = [];
  for (const d = asDate(from), last = asDate(until); d <= last; d.setDate(d.getDate() + 1)) if (d.getDay() % 6 && dayOf(d).startsWith(year) && !forAll().has(dayOf(d))) all.push(dayOf(d));
  return all;
}
/** What a booking takes of each day: 1 the morning, 2 the afternoon, 3 both. */
const takes = (r) => ({ "Mornings only": 1, "Afternoons only": 2 })[r.dayPart] || 3;
const daysOf = (r) => workdays(r).length * (takes(r) === 3 ? 1 : 0.5);
const thisYear = () => today().slice(0, 4);
/** The year the days are counted for: this one, until another is picked above People. */
let picked = null;
const year = () => picked || thisYear();
const inYear = () => (year() === thisYear() ? "this year" : \`in \${year()}\`);
/** The working days a person has booked in a year: all of them, or only the ones with this answer. What two bookings have in common counts once. */
function daysOff(person, answer, y = year()) {
  const took = new Map();
  for (const r of linked("leave", "person", person)) if (!answer || r.answer === answer) for (const d of workdays(r, y)) took.set(d, took.get(d) | takes(r));
  return [...took.values()].reduce((n, t) => n + (t === 3 ? 1 : 0.5), 0);
}
/** The days a person has in a year with the extra ones. Days brought over on two computers at once count once, as they were changed last. */
function allDays(r, y = year()) {
  const own = linked("extra", "person", r.id).filter((x) => x.year === y), over = own.filter((x) => x.broughtFrom).sort((a, b) => b.updatedAt - a.updatedAt);
  return exact(total([...own.filter((x) => !x.broughtFrom), ...over.slice(0, 1)], (x) => x.days) + (r.daysAYear || 0));
}
/** Somebody who works four days a week has 22.4 days, and 22.4 less 7 is 15.4. */
const exact = (n) => Math.round(n * 100) / 100;
const daysLeft = (r, y = year()) => exact(allDays(r, y) - daysOff(r.id, "", y));
/** Above People: which year it is about, and what is left from the one before, brought over with one press. */
function yearBar() {
  if (!rows("people").length) return null;
  const now = year(), before = String(now - 1);
  const step = (words, by) => {
    const el = button(words, "", () => { picked = String(Number(now) + by); draw(); });
    el.dataset.key = words;
    return el;
  };
  // Only people who were here then, once that year is over.
  const over = before < thisYear() && mini.can("add", "extra") && !rows("extra").some((x) => x.year === now && x.broughtFrom)
    ? rows("people").filter((r) => !r.demo && r.daysAYear !== null && dayOf(new Date(r.createdAt)) < \`\${now}-01-01\`).map((r) => [r, daysLeft(r, before)]).filter(([, n]) => n > 0) : [];
  const bring = button(\`Bring over what is left from \${before}\`, "", () => {
    const added = over.map(([r, days]) => TABLES.extra.add({ person: r.id, days, year: now, why: \`Left from \${before}\`, broughtFrom: before }));
    undoToast(\`Brought over for \${count(added.length, "person", "people")}. Change it on a person's page\`, () => { for (const x of added) TABLES.extra.remove(x.id); });
  });
  bring.dataset.key = "bring";
  return make("div", "toolbar bar", make("h2", "grow", now), ...(over.length ? [bring] : []), step("Year before", -1), step("Next year", 1));
}
const spanWords = (r) => (r.from === r.until ? dateWords(r.from) : \`\${dateWords(r.from)} to \${dateWords(r.until)}\`);`),
  fresh: { leave: js("() => ({ from: today(), until: today() })"), people: js("() => ({ daysAYear: 25 })"), extra: js("() => ({ year: year() })") },
  own: { extra: ["broughtFrom"] },
  check: { extra: js('(v) => (/^\\d{4}$/.test(v.year) ? "" : "Give the year in four figures, like 2027.")'), leave: js('(v) => (v.until < v.from ? "The last day is before the first day." : asDate(v.until) - asDate(v.from) > 366 * 86400000 ? "That is more than a year. Check the dates." : "")') },
  widget: js(`(own) => {
  // The days are written out, so the widget stays right when the app is not opened for a while.
  const next = own("leave").filter((r) => r.until >= today()).sort(byDate("from"));
  return next.length
    ? { label: "Away now and next", items: next.map((r) => ({ title: nameOf("people", r.person), subtitle: spanWords(r), ...(r.answer === "Asked" ? { badge: "Asked" } : {}) })) }
    : { label: "Away now and next", value: "Nobody", caption: "No time off is coming" };
}`),
  examples: {
    people: [
      { id: "a1", name: "Aroha Williams", daysAYear: 25, notes: "" },
      { id: "a2", name: "Elif Yilmaz", daysAYear: 25, notes: "" },
      { id: "a3", name: "Kwame Mensah", daysAYear: 25, notes: "" },
      { id: "a4", name: "Mateo Silva", daysAYear: 20, notes: "Works Monday to Thursday." },
      { id: "a5", name: "Priya Nair", daysAYear: 25, notes: "" },
    ],
    leave: [
      { person: "a2", from: working(-1), until: working(2), what: "Family visit", answer: "Agreed" },
      { person: "a4", from: working(3), until: working(3), what: "Moving house", answer: "Agreed" },
      { person: "a1", from: working(8), until: working(14), what: "Holiday", answer: "Asked" },
      { person: "a5", from: working(11), until: working(12), what: "Long weekend", answer: "Agreed" },
      { person: "a3", from: working(-16), until: working(-12), what: "Holiday", answer: "Agreed" },
    ],
    extra: [{ person: "a3", days: 3, year: js("thisYear()"), why: "Left from last year" }],
  },
  plan: {
    who: "A small team that plans around each other's time off.",
    features: ["Add, edit and remove time off, with Undo; press a day on the calendar to start from it", "See who is away today and in the next 7 days", "Open a person to see the days they have left and all their time off", "Filter all time off by person or answer", "Book mornings or afternoons only; each counts as half a day", "Look at the days of another year, and bring over what was left from the year before, for everybody with one press; give a person extra days", "Keep public holidays, which are taken off nobody's leave"],
    rules: ["A day counts when it is Monday to Friday and no day off for all; both the first and the last day count", "Days left: the days a year and the extra days of that year, less the working days booked in it, asked for or agreed", "The last day cannot be before the first"],
    widget: "who is away now and next, with the dates", doneWhen: ["Adding two working days for a person lowers their days left by 2; Undo puts them back"],
  },
};

const follow: ReadySpec = {
  id: "follow", name: "Meeting follow-ups", icon: "check", style: STYLES.follow,
  description: "What was agreed in each meeting, who does it and by when.",
  tables: {
    meetings: { one: "meeting", many: "meetings", title: "title", fields: { title: "text!", date: "date", people: "text", notes: "long", papers: "files" } },
    followups: { one: "follow-up", many: "follow-ups", title: "what", fields: { what: "text!", who: "text", due: "date", meeting: "link: meetings", repeats: "repeat: due", done: "yesno" } },
  },
  main: "followups",
  hands: { followups: "who" },
  views: {
    open: { kind: "list", label: "Open", about: "everything still to do from all meetings, late ones first", table: "followups", keep: js("(r) => !r.done"),
      search: js('(r) => [r.what, r.who, nameOf("meetings", r.meeting)]'), filters: { Person: js("(r) => r.who") }, sort: js('byDate("due")'), group: js("(r) => dueGroup(r.due)"),
      empty: ["Nothing left to do", "Add a follow-up, or a meeting to keep a few together."] },
    meetings: { kind: "list", label: "Meetings", about: "every meeting with its notes and what was agreed", table: "meetings",
      search: js('(r) => [r.title, r.people, r.notes, ...linked("followups", "meeting", r.id).map((f) => f.what)]'), sort: js('newestFirst("date")'),
      empty: ["No meetings yet", "Add a meeting, write the notes, then add what was agreed."] },
    done: { kind: "list", label: "Done", about: "follow-ups that are ticked off", table: "followups", keep: js("(r) => r.done"),
      search: js('(r) => [r.what, r.who, nameOf("meetings", r.meeting)]'), filters: { Person: js("(r) => r.who") }, sort: js("(a, b) => b.updatedAt - a.updatedAt"), empty: ["Nothing done yet", "Follow-ups move here when you tick them off."] },
  },
  show: {
    meetings: { lead: js("(r) => leaf(r.date)"), sub: js("(r) => line(dateWords(r.date), r.people)"), side: js('(r) => { const n = linked("followups", "meeting", r.id).filter((f) => !f.done).length; return n ? `${n} open` : ""; }') },
    followups: { lead: js("(r) => face(r.who)"), sub: js('(r, from) => line(r.who, from !== "meetings" && nameOf("meetings", r.meeting), often(r.repeats))'), due: js("(r) => r.due"), done: js("(r) => r.done"), tick: js("(r) => ({ done: !r.done })"), tickWord: "Done" },
  },
  pages: {
    meetings: { sub: js("(r) => dateWords(r.date)"), facts: ["people"], texts: ["notes", "papers"],
      lists: [{ table: "followups", by: "meeting", sort: js('(a, b) => a.done - b.done || byDate("due")(a, b)'), empty: "Nothing agreed yet. Add who does what, and by when." }] },
  },
  headline: js(`() => {
  const open = rows("followups").filter((r) => !r.done);
  const late = open.filter((r) => r.due && daysTo(r.due) < 0).length;
  return line(\`\${open.length} open\`, late > 0 && \`\${late} late\`);
}`),
  fresh: { meetings: js("() => ({ date: today() })") },
  widget: js(`(own) => {
  const open = own("followups").filter((r) => !r.done).sort(byDate("due"));
  return open.length
    ? { label: "Open follow-ups", caption: count(open.length, "thing to do", "things to do"), items: open.map((r) => glance(r.what, r.who, r.due, "followups", r.id)) }
    : { label: "Open follow-ups", value: "0", caption: "Nothing left to do" };
}`),
  reminders: js('(own) => own("followups").filter((r) => !r.done && r.due).map((r) => ({ date: r.due, set: r.updatedAt, text: line(`${r.what} is due today`, r.who) }))'),
  examples: {
    meetings: [
      { id: "m1", title: "Monday planning", date: on(-3), people: "Sofia, Jonas, Noor", notes: "The new opening hours start next month. Weekend cover is still open.\nNoor asked for a second till before the summer." },
      { id: "m2", title: "Meeting with the supplier", date: on(-8), people: "Sofia, Harbour Foods", notes: "Prices stay the same until autumn if we order twice a month." },
      { id: "m3", title: "Budget for next year", date: on(-15), people: "Jonas, Liam", notes: "First draft is good. Travel is too high." },
    ],
    followups: [
      { what: "Print the new opening hours", who: "Noor", due: on(2), meeting: "m1", done: false },
      { what: "Ask two people about weekend cover", who: "Jonas", due: on(-1), meeting: "m1", done: false },
      { what: "Get a price for a second till", who: "Sofia", due: on(10), meeting: "m1", done: false },
      { what: "Send the signed offer back", who: "Sofia", due: on(0), meeting: "m2", done: false },
      { what: "Send the week's orders to the supplier", who: "Noor", due: on(4), meeting: "m2", repeats: "Every week", done: false },
      { what: "Change the order to twice a month", who: "Noor", due: on(-5), meeting: "m2", done: true },
      { what: "Cut the travel costs in the draft", who: "Liam", due: on(5), meeting: "m3", done: false },
    ],
  },
  plan: {
    who: "Someone who leaves meetings with promises and wants none of them forgotten.",
    features: ["Add, edit and remove meetings and follow-ups, with Undo", "Everything still open across all meetings, late ones first; tick one off", "Open a meeting to read its notes and papers and add what was agreed", "Let a follow-up come back every day, week or month", "Search the notes, and filter follow-ups by who does them"],
    rules: ["Late: not done, with a date before today", "A follow-up that comes back: when it is done, the next one is added with its next date", "Open follow-ups are in order of their date; those with no date come last"],
    widget: "open follow-ups, soonest first", doneWhen: ["Ticking off a follow-up moves it from Open to Done; Undo brings it back"],
  },
};

const customers: ReadySpec = {
  id: "customers", name: "Customer list", icon: "users", style: STYLES.customers,
  description: "The people you work with, what was said, and who to contact next.",
  tables: {
    customers: { one: "customer", many: "customers", title: "name", fields: { name: "text!", company: "text", email: "email", phone: "text", stage: "choice: New | Talking | Customer | Past", contactNext: "date", about: "long", papers: "files" } },
    notes: NOTES("customer"),
  },
  main: "customers",
  views: {
    customers: { kind: "list", label: "Customers", cards: true, about: "everyone, with search and a filter by stage", table: "customers", top: js('() => mixBar("customers", "stage")'), search: js('(r) => [r.name, r.company, r.email, r.phone, r.about, ...linked("notes", "customer", r.id).map((n) => n.text)]'),
      filters: { Stage: js("(r) => r.stage") }, order: { Stage: ["New", "Talking", "Customer", "Past"] }, sort: js('byName("name")'), empty: ["No customers yet", "Add the first person you want to keep up with."] },
    week: { kind: "list", label: "To contact", about: "who to contact now and in the next 7 days", table: "customers", keep: js("isNext"), search: js("(r) => [r.name, r.company]"),
      sort: js('byDate("contactNext")'), group: js("(r) => dueGroup(r.contactNext)"), empty: ["Nobody to contact this week", "Give a customer a date under Contact next, and they show here in time."] },
    board: { kind: "board", label: "Stages", about: "customers by stage; drag one to move it", table: "customers", by: "stage", sort: js('byDate("contactNext")'),
      sub: js("(r) => line(r.company, r.contactNext && nearWords(r.contactNext))"), empty: ["No customers yet", "Add the first person you want to keep up with."] },
  },
  show: {
    customers: { lead: js("(r) => face(r.name)"), sub: js("(r) => r.company"), tag: js("(r) => r.stage"), due: js("(r) => r.contactNext") },
    notes: NOTE_LOOK,
  },
  pages: {
    customers: { sub: js("(r) => r.company"), quick: ["stage"], facts: ["contactNext", "email", "phone"], texts: ["about", "papers"], lists: [{ table: "notes", by: "customer", sort: js('newestFirst("date")'), notes: true }] },
  },
  hues: { New: HUE.blue, Talking: HUE.amber, Customer: HUE.green, Past: HUE.grey },
  headline: js(`() => {
  const next = rows("customers").filter(isNext).length;
  return line(count(rows("customers").length, "person", "people"), next ? \`\${next} to contact this week\` : "nobody to contact this week");
}`),
  helpers: js("const isNext = (r) => !!r.contactNext && daysTo(r.contactNext) <= 7;"),
  widget: js(`(own) => {
  const next = own("customers").filter((r) => r.contactNext).sort(byDate("contactNext"));
  return next.length
    ? { label: "Contact next", items: next.map((r) => glance(r.name, r.company, r.contactNext, "customers", r.id)) }
    : { label: "Contact next", value: "Nobody", caption: "No dates are set" };
}`),
  reminders: js('(own) => own("customers").filter((r) => r.contactNext).map((r) => ({ date: r.contactNext, set: r.updatedAt, text: `Contact ${line(r.name, r.company)} today` }))'),
  examples: {
    customers: [
      { id: "c1", name: "Fatima Haddad", company: "Cedar Bakery", email: "fatima@cedarbakery.example", phone: "555 0142", stage: "Talking", contactNext: on(0), about: "Wants to open a second shop in autumn. Prefers a call in the morning." },
      { id: "c2", name: "Tomasz Nowak", company: "Nowak Garden Design", email: "tomasz@nowakgardens.example", phone: "555 0117", stage: "Customer", contactNext: on(6), about: "With us for three years." },
      { id: "c3", name: "Mei Tanaka", company: "Blue Door Studio", email: "mei@bluedoor.example", phone: "", stage: "New", contactNext: on(-2), about: "Met at the spring fair." },
      { id: "c4", name: "Kwame Mensah", company: "Mensah and Sons", email: "", phone: "555 0190", stage: "Talking", contactNext: on(12), about: "" },
      { id: "c5", name: "Sofia Rossi", company: "Rossi Travel", email: "sofia@rossitravel.example", phone: "555 0163", stage: "Past", contactNext: null, about: "Closed the office last year." },
    ],
    notes: [
      { customer: "c1", date: on(-4), text: "Sent the offer. They want to talk it over at home first." },
      { customer: "c1", date: on(-16), text: "First visit. Two ovens, both old." },
      { customer: "c2", date: on(-30), text: "Happy with the last order. Asked about a larger one for spring." },
      { customer: "c3", date: on(-9), text: "Gave Mei a card and promised to write." },
    ],
  },
  plan: {
    who: "Someone who keeps up with customers by themselves or with a few others, without a large sales system.",
    features: ["Add, edit and remove customers, with Undo", "Search names, companies and notes, and filter by stage", "Open a customer to change the stage, keep papers and add dated notes", "See who to contact this week, late ones first", "Drag a customer to another stage"],
    rules: ["To contact: the date under Contact next is up to 7 days from today, or past"],
    widget: "who to contact next, soonest first", doneWhen: ["Adding a note to a customer shows it at the top of their notes with today's date"],
  },
};

const decisions: ReadySpec = {
  id: "decisions", name: "Decision log", icon: "book", style: STYLES.decisions,
  description: "What was decided, why, and when to look at it again.",
  tables: {
    decisions: { one: "decision", many: "decisions", title: "decision", fields: { decision: "text!", topic: "text", date: "date", status: "choice: Decided | Thinking about it | Changed", decidedBy: "text", lookAgain: "date", reason: "long", otherOptions: "long", papers: "files" } },
  },
  main: "decisions",
  views: {
    decisions: { kind: "list", label: "Decisions", about: "every decision, the newest first, with search and filters", table: "decisions", search: js("(r) => [r.decision, r.topic, r.decidedBy, r.reason, r.otherOptions]"),
      filters: { Topic: js("(r) => r.topic"), Status: js("(r) => r.status") }, order: { Status: ["Decided", "Thinking about it", "Changed"] }, sort: js('newestFirst("date")'),
      empty: ["No decisions yet", "Write down the first one with its reason, while you still remember it."] },
    again: { kind: "list", label: "Look again", about: "decisions with a date to look at them again, the soonest first", table: "decisions", keep: js("(r) => r.lookAgain"), search: js("(r) => [r.decision, r.topic, r.reason]"),
      sort: js('byDate("lookAgain")'), group: js('(r) => (daysTo(r.lookAgain) <= 0 ? "Now" : dueGroup(r.lookAgain))'), empty: ["Nothing to look at again", "Give a decision a date under Look again, and it shows here."] },
  },
  show: { decisions: { lead: js('(r) => (view === "again" && !page ? leaf(r.lookAgain, daysTo(r.lookAgain) <= 0) : mark(r.topic))'), sub: js("(r) => line(r.topic, r.decidedBy, r.lookAgain && `look again ${dateWords(r.lookAgain)}`)"), tag: js('(r) => (r.status === "Decided" ? "" : r.status)'), side: js("(r) => dateWords(r.date)") } },
  pages: { decisions: { sub: js("(r) => line(r.topic, dateWords(r.date))"), quick: ["status"], facts: ["decidedBy", "lookAgain"], texts: ["reason", "otherOptions", "papers"] } },
  hues: { Decided: HUE.green, "Thinking about it": HUE.amber, Changed: HUE.grey },
  headline: js(`() => {
  const now = rows("decisions").filter((r) => r.lookAgain && daysTo(r.lookAgain) <= 0).length;
  return line(count(rows("decisions").length, "decision", "decisions"), now > 0 && \`\${now} to look at again\`);
}`),
  fresh: { decisions: js("() => ({ date: today() })") },
  widget: js(`(own) => {
  const again = own("decisions").filter((r) => r.lookAgain).sort(byDate("lookAgain"));
  const last = own("decisions").sort(newestFirst("date"));
  return again.length
    ? { label: "Look again", items: again.map((r) => glance(r.decision, r.topic, r.lookAgain, "decisions", r.id)) }
    : { label: "Last decided", items: last.map((r) => ({ title: r.decision, subtitle: line(r.topic, dateWords(r.date)) })) };
}`),
  reminders: js('(own) => own("decisions").filter((r) => r.lookAgain).map((r) => ({ date: r.lookAgain, set: r.updatedAt, text: `Look again at: ${r.decision}` }))'),
  examples: {
    decisions: [
      { decision: "Close the shop on Mondays", topic: "Opening hours", date: on(-12), status: "Decided", decidedBy: "Sofia and Liam", reason: "Mondays brought in the least all year, and everyone gets two days off in a row.", otherOptions: "Open later every day.\nClose on Tuesdays instead.", lookAgain: on(20) },
      { decision: "Stay with the same bank", topic: "Money", date: on(-40), status: "Decided", decidedBy: "Liam", reason: "Moving would take a month and save very little.", otherOptions: "Two other banks. Both charge for cash.", lookAgain: on(-1) },
      { decision: "Buy the van instead of leasing it", topic: "Transport", date: on(-5), status: "Thinking about it", decidedBy: "", reason: "Leasing costs more after the third year.", otherOptions: "Lease for two years.\nKeep the old van for one more winter.", lookAgain: on(4) },
      { decision: "Use one supplier for coffee", topic: "Suppliers", date: on(-73), status: "Changed", decidedBy: "Sofia", reason: "They could not deliver in December, so there are two again.", otherOptions: "", lookAgain: null },
    ],
  },
  plan: {
    who: "Someone who wants to remember why things were decided, for themselves or for people who join later.",
    features: ["Add, edit and remove decisions, with Undo", "Newest first; search every word, and filter by topic or status", "Open a decision to read the reason, the other options and the papers behind it", "Set a date to look at a decision again, and see the ones that are due"],
    rules: ["Decisions are in order of their date, the newest first", "Now: the date under Look again is today or past"],
    widget: "decisions to look at again, soonest first", doneWhen: ["Searching for a word that is only in a reason finds that decision"],
  },
};

const equipment: ReadySpec = {
  id: "equipment", name: "Equipment log", icon: "box", style: STYLES.equipment,
  description: "What you own, who has it, and when it is due back.",
  tables: {
    items: { one: "item", many: "items", title: "name", labels: { photos: "Photos and receipt" }, fields: { name: "text!", kind: "text", label: "text unique", state: "choice: Works | In repair | Missing | No longer used", bought: "date", warrantyUntil: "date", notes: "long", photos: "files" } },
    loans: { one: "loan", many: "loans", title: "who", fields: { item: "link!: items", who: "text!", since: "date", dueBack: "date", returned: "date" } },
  },
  main: "items",
  views: {
    out: { kind: "list", label: "Out now", about: "what is lent out, with late ones first; tick one when it is back", table: "loans", keep: js("(r) => !r.returned"),
      search: js('(r) => [nameOf("items", r.item), r.who]'), filters: { Person: js("(r) => r.who") }, sort: js('byDate("dueBack")'), group: js("(r) => dueGroup(r.dueBack)"),
      empty: ["Everything is here", "Add a loan when somebody takes something."] },
    items: { kind: "list", label: "Equipment", about: "everything you own and where it is", table: "items", search: js('(r) => [r.name, r.kind, r.label, r.notes, loanOf(r.id)?.who || "", whereIs(r)]'),
      filters: { Kind: js("(r) => r.kind"), Place: js("(r) => whereIs(r)") }, order: { Place: ["Here", "Out", "In repair", "Missing", "No longer used"] }, sort: js('(a, b) => gone(a) - gone(b) || byName("name")(a, b)'), empty: ["No equipment yet", "Add the things people borrow: a camera, a drill, a set of keys."] },
  },
  show: {
    items: { lead: js("(r) => mark(r.kind)"), sub: js("(r) => line(r.kind, r.label, loanOf(r.id) && `with ${loanOf(r.id).who}`)"), tag: js("(r) => whereIs(r)"), done: js("(r) => gone(r)") },
    loans: { lead: js("(r) => face(r.who)"), title: js('(r, from) => (from === "items" ? r.who : nameOf("items", r.item) || "Removed item")'), sub: js('(r, from) => line(from !== "items" && r.who, r.since && `since ${dateWords(r.since)}`, r.returned && `back ${dateWords(r.returned)}`, twice(r) && `${twice(r).who} has it too`)'),
      due: js("(r) => (r.returned ? null : r.dueBack)"), done: js("(r) => !!r.returned"), tick: js("(r) => ({ returned: r.returned ? null : today() })"), tickWord: "Back" },
  },
  pages: {
    items: { sub: js('(r) => (loanOf(r.id) ? `With ${loanOf(r.id).who}${loanOf(r.id).dueBack ? `, due back ${dateWords(loanOf(r.id).dueBack)}` : ""}` : whereIs(r))'), quick: ["state"], facts: ["kind", "label", "bought", "warrantyUntil"], texts: ["notes", "photos"],
      lists: [{ table: "loans", by: "item", sort: js('(a, b) => !!a.returned - !!b.returned || newestFirst("since")(a, b)'), empty: "Nobody has borrowed this yet." }] },
  },
  hues: { Out: HUE.amber, Here: HUE.green, "In repair": HUE.blue, Missing: HUE.red, "No longer used": HUE.grey },
  marks: { Photo: "camera", Events: "speaker", Tools: "tools", Computers: "laptop", Books: "book", Keys: "key", Sport: "trophy", Games: "game", Music: "music", Garden: "plant" },
  headline: js(`() => {
  const out = rows("loans").filter((r) => !r.returned);
  const late = out.filter((r) => r.dueBack && daysTo(r.dueBack) < 0).length;
  const repair = rows("items").filter((r) => r.state === "In repair").length, items = rows("items").filter((r) => !gone(r));
  return line(\`\${items.filter((r) => loanOf(r.id)).length} of \${count(items.length, "item", "items")} out\`, late > 0 && \`\${late} late\`, repair > 0 && \`\${repair} in repair\`);
}`),
  helpers: js(`/** The loan an item is out on, if it is. */
const loanOf = (item) => linked("loans", "item", item).find((r) => !r.returned);
/** Another loan of the same thing, when two people wrote one down at the same moment. */
const twice = (r) => !r.returned && linked("loans", "item", r.item).find((x) => !x.returned && x.id !== r.id);
/** What does not work or is not there says so first; the rest is out on a loan or here. */
const whereIs = (r) => (r.state && r.state !== "Works" ? r.state : loanOf(r.id) ? "Out" : "Here");
/** Kept only for what it was: it counts nowhere. */
const gone = (r) => r.state === "No longer used";`),
  fresh: { loans: js("() => ({ since: today(), dueBack: inDays(7) })") },
  check: { loans: js(`(v, id) => {
    const out = linked("loans", "item", v.item).find((r) => !r.returned && r.id !== id);
    if (out && !v.returned) return \`\${out.who} has this now. Tick that loan when it is back.\`;
    const item = rows("items").find((r) => r.id === v.item);
    if (!id && item && item.state && item.state !== "Works") return \`\${item.name} is marked "\${item.state}". Change that first.\`;
    return v.since && v.dueBack && v.dueBack < v.since ? "It would be due back before it was taken." : "";
  }`) },
  widget: js(`(own) => {
  const out = own("loans").filter((r) => !r.returned).sort(byDate("dueBack"));
  return out.length
    ? { label: "Out now", caption: count(out.length, "item", "items"), items: out.map((r) => glance(nameOf("items", r.item), r.who, r.dueBack, "items", r.item)) }
    : { label: "Out now", value: "0", caption: "Everything is here" };
}`),
  reminders: js('(own) => own("loans").filter((r) => !r.returned && r.dueBack).map((r) => ({ date: r.dueBack, set: r.updatedAt, text: `${nameOf("items", r.item)} is due back today from ${r.who}` })).concat(own("items").filter((r) => r.warrantyUntil && !gone(r)).map((r) => ({ date: inDays(daysTo(r.warrantyUntil) - 30), set: r.updatedAt, text: `The warranty of ${r.name} ends in 30 days` })))'),
  examples: {
    items: [
      { id: "e1", name: "Camera with two lenses", kind: "Photo", label: "PH-01", notes: "Charger is in the side pocket of the bag." },
      { id: "e2", name: "Projector", kind: "Events", label: "EV-04", notes: "" },
      { id: "e3", name: "Cordless drill", kind: "Tools", label: "TL-12", notes: "Second battery lasts longer." },
      { id: "e4", name: "Folding ladder", kind: "Tools", label: "TL-03", notes: "" },
      { id: "e5", name: "Speaker set", kind: "Events", label: "EV-02", state: "In repair", notes: "One cable is broken." },
      { id: "e6", name: "Spare laptop", kind: "Computers", label: "PC-20", bought: on(-400), warrantyUntil: on(330), notes: "" },
    ],
    loans: [
      { item: "e1", who: "Mei Tanaka", since: on(-10), dueBack: on(-3), returned: null },
      { item: "e2", who: "Kwame Mensah", since: on(-1), dueBack: on(1), returned: null },
      { item: "e6", who: "Liam Byrne", since: on(-20), dueBack: on(24), returned: null },
      { item: "e3", who: "Aroha Williams", since: on(-15), dueBack: on(-9), returned: on(-9) },
      { item: "e1", who: "Jonas Berg", since: on(-41), dueBack: on(-34), returned: on(-33) },
    ],
  },
  plan: {
    who: "A team, a club or a school that hands out equipment and wants to know where it is.",
    features: ["Add, edit and remove equipment and loans, with Undo", "See what is out now, late ones first, and tick one when it is back", "Search the equipment and filter it by kind or by what is here, out, in repair or missing", "Open an item for its photos, its receipt and everyone who has had it"],
    rules: ["An item is out while it has a loan with no date under Returned; it cannot be lent twice at the same time", "What is in repair, missing or no longer used cannot be lent; what is no longer used does not count", "Late: out, with a date under Due back before today"],
    widget: "what is out, the soonest due back first", doneWhen: ["Ticking a loan as back takes it off Out now and shows the item as Here; Undo puts it back"],
  },
};

const hiring: ReadySpec = {
  id: "hiring", name: "Hiring tracker", icon: "hire", style: STYLES.hiring,
  description: "Candidates by stage, with notes, a score and the next step for each.",
  tables: {
    candidates: { one: "candidate", many: "candidates", title: "name", labels: { papers: "CV and papers" }, fields: { name: "text!", role: "text", stage: "choice: Applied | Call | Interview | Offer | Hired | Not now", score: "choice: No score | 1 of 5 | 2 of 5 | 3 of 5 | 4 of 5 | 5 of 5", nextStep: "date", email: "email", website: "url", about: "long", papers: "files" } },
    notes: NOTES("candidate"),
  },
  main: "candidates",
  views: {
    board: { kind: "board", label: "Board", about: "candidates by stage; drag one to move it", table: "candidates", by: "stage", sort: js("bestFirst"), sub: js("(r) => line(r.role, scored(r), r.nextStep && nearWords(r.nextStep))"),
      empty: ["No candidates yet", "Add the first person who applied."] },
    candidates: { kind: "list", label: "Candidates", about: "everyone, with search and filters by role and stage", table: "candidates", search: js('(r) => [r.name, r.role, r.email, r.about, ...linked("notes", "candidate", r.id).map((n) => n.text)]'),
      filters: { Role: js("(r) => r.role"), Stage: js("(r) => r.stage") }, order: { Stage: ["Applied", "Call", "Interview", "Offer", "Hired", "Not now"] }, sort: js("bestFirst"), empty: ["No candidates yet", "Add the first person who applied."] },
    week: { kind: "list", label: "This week", about: "next steps that are late or in the next 7 days", table: "candidates", keep: js("isNext"), search: js("(r) => [r.name, r.role]"),
      sort: js('byDate("nextStep")'), group: js("(r) => dueGroup(r.nextStep)"), empty: ["No next steps this week", "Give a candidate a date under Next step, and they show here in time."] },
  },
  show: {
    candidates: { lead: js("(r) => face(r.name)"), sub: js("(r) => line(r.role, scored(r))"), tag: js("(r) => r.stage"), due: js("(r) => (isActive(r) ? r.nextStep : null)") },
    notes: NOTE_LOOK,
  },
  pages: {
    candidates: { sub: js("(r) => r.role"), quick: ["stage", "score"], facts: ["nextStep", "email", "website"], texts: ["about", "papers"], lists: [{ table: "notes", by: "candidate", sort: js('newestFirst("date")'), notes: true }] },
  },
  hues: { Applied: HUE.blue, Call: HUE.teal, Interview: HUE.violet, Offer: HUE.amber, Hired: HUE.green, "Not now": HUE.grey },
  headline: js(`() => {
  const active = rows("candidates").filter(isActive);
  const next = active.filter(isNext).length;
  return line(count(active.length, "candidate", "candidates"), next > 0 && \`\${count(next, "next step", "next steps")} this week\`);
}`),
  helpers: js(`const isActive = (r) => r.stage !== "Hired" && r.stage !== "Not now";
const isNext = (r) => isActive(r) && !!r.nextStep && daysTo(r.nextStep) <= 7;
const scored = (r) => (r.score === "No score" ? "" : r.score);
const bestFirst = (a, b) => scored(b).localeCompare(scored(a)) || byDate("nextStep")(a, b);`),
  widget: js(`(own) => {
  const next = own("candidates").filter((r) => isActive(r) && r.nextStep).sort(byDate("nextStep"));
  return next.length
    ? { label: "Next steps", items: next.map((r) => glance(r.name, line(r.stage, r.role), r.nextStep, "candidates", r.id)) }
    : { label: "Candidates", value: String(own("candidates").filter(isActive).length), caption: "No next steps are set" };
}`),
  reminders: js('(own) => own("candidates").filter((r) => isActive(r) && r.nextStep).map((r) => ({ date: r.nextStep, set: r.updatedAt, text: `Today: ${line(r.name, r.stage, r.role)}` }))'),
  examples: {
    candidates: [
      { id: "h1", name: "Noor Ali", role: "Shop manager", stage: "Interview", score: "4 of 5", nextStep: on(1), email: "noor@mail.example", website: "", about: "Ran a team of eight for four years. Can start in two months." },
      { id: "h2", name: "Lucas Almeida", role: "Shop manager", stage: "Call", score: "No score", nextStep: on(3), email: "lucas@mail.example", website: "", about: "" },
      { id: "h3", name: "Hana Kim", role: "Designer", stage: "Offer", score: "5 of 5", nextStep: on(0), email: "hana@mail.example", website: "https://hanakim.example", about: "Sent three pieces of work. The packaging was the best we saw." },
      { id: "h4", name: "Oskar Lind", role: "Designer", stage: "Applied", score: "No score", nextStep: null, email: "oskar@mail.example", website: "https://oskarlind.example", about: "" },
      { id: "h5", name: "Zanele Dube", role: "Shop manager", stage: "Applied", score: "No score", nextStep: on(-1), email: "zanele@mail.example", website: "", about: "Recommended by Kwame." },
      { id: "h6", name: "Marta Vidal", role: "Designer", stage: "Not now", score: "3 of 5", nextStep: null, email: "marta@mail.example", website: "", about: "Good, but wants to work fewer days than we need." },
    ],
    notes: [
      { candidate: "h1", date: on(-2), text: "Calm and clear on the phone. Asked good questions about the stock room." },
      { candidate: "h1", date: on(-7), text: "Strong letter. Invite for a call." },
      { candidate: "h3", date: on(-1), text: "Everyone wants Hana on the team. Make the offer today." },
    ],
  },
  plan: {
    who: "Someone who hires a few people a year and wants every candidate treated well.",
    features: ["Add, edit and remove candidates, with Undo", "Drag a candidate to the next stage", "Open a candidate to change the stage or score, keep their CV and add dated notes", "Search everything that was written, and filter by role or stage", "See the next steps of this week"],
    rules: ["Next steps count only for candidates who are not hired or set to Not now", "Candidates with the best score come first"],
    widget: "the next step of each candidate, soonest first", doneWhen: ["Moving a candidate to Hired takes them off This week"],
  },
};

const content: ReadySpec = {
  id: "content", name: "Content calendar", icon: "announce", style: STYLES.content,
  description: "What you publish, where and when, from first idea to published.",
  tables: {
    posts: { one: "post", many: "posts", title: "title", fields: { title: "text!", channel: "choice: Blog | Newsletter | Instagram | LinkedIn | Video | Other", goesOut: "date", status: "choice: Idea | Writing | Ready | Published", owner: "text", link: "url", repeats: "repeat: goesOut | link | text", text: "long", pictures: "files" } },
  },
  main: "posts",
  hands: { posts: "owner" },
  views: {
    calendar: { kind: "month", label: "Month", about: "every post on the day it goes out; press a day to add one", table: "posts", date: "goesOut", tint: js("(r) => r.channel"), day: js("(date) => ({ goesOut: date })") },
    board: { kind: "board", label: "Board", about: "posts from idea to published; drag one to move it", table: "posts", by: "status", sort: js('byDate("goesOut")'), sub: js("(r) => line(r.channel, r.goesOut && nearWords(r.goesOut))"),
      empty: ["No posts yet", "Add an idea. It can get a date later."] },
    posts: { kind: "list", label: "Posts", about: "all posts, with search and filters", table: "posts", search: js("(r) => [r.title, r.channel, r.owner, r.text]"),
      filters: { Channel: js("(r) => r.channel"), Status: js("(r) => r.status"), Owner: js("(r) => r.owner") }, order: { Status: ["Idea", "Writing", "Ready", "Published"] },
      sort: js('(a, b) => isOut(a) - isOut(b) || (isOut(a) ? newestFirst("goesOut") : byDate("goesOut"))(a, b)'), group: js('(r) => (isOut(r) ? "Published" : dueGroup(r.goesOut))'), empty: ["No posts yet", "Add an idea. It can get a date later."] },
  },
  show: { posts: { lead: js("(r) => mark(r.channel)"), sub: js("(r) => line(r.channel, r.owner)"), tag: js("(r) => r.status"), due: js("(r) => r.goesOut"), done: js("isOut") } },
  pages: { posts: { sub: js("(r) => r.channel"), quick: ["status", "channel"], facts: ["goesOut", "owner", "link", "repeats"], texts: ["text", "pictures"] } },
  hues: { Idea: HUE.grey, Writing: HUE.amber, Ready: HUE.blue, Published: HUE.green, Blog: HUE.orange, Newsletter: HUE.violet, Instagram: HUE.pink, LinkedIn: HUE.blue, Video: HUE.red, Other: HUE.grey },
  marks: { Blog: "text", Newsletter: "mail", Instagram: "image", LinkedIn: "briefcase", Video: "play", Other: "announce" },
  headline: js(`() => {
  const next = rows("posts").filter((r) => !isOut(r) && r.goesOut && daysTo(r.goesOut) >= 0).sort(byDate("goesOut"))[0];
  return next ? \`Next: \${next.title}, \${nearWords(next.goesOut)}\` : "Nothing is planned yet";
}`),
  helpers: js('const isOut = (r) => r.status === "Published";'),
  widget: js(`(own) => {
  const next = own("posts").filter((r) => !isOut(r) && r.goesOut).sort(byDate("goesOut"));
  return next.length
    ? { label: "Going out next", items: next.map((r) => glance(r.title, line(r.channel, r.status), r.goesOut, "posts", r.id)) }
    : { label: "Going out next", value: "Nothing", caption: "No post has a date" };
}`),
  reminders: js('(own) => own("posts").filter((r) => !isOut(r) && r.goesOut).map((r) => ({ date: r.goesOut, set: r.updatedAt, text: `${r.title} goes out today (${r.channel})` }))'),
  examples: {
    posts: [
      { title: "How we choose our coffee", channel: "Blog", goesOut: on(2), status: "Ready", owner: "Mei", text: "Three farms, one visit a year, and why the roast changed.", link: "" },
      { title: "Monthly letter", channel: "Newsletter", goesOut: on(6), status: "Writing", owner: "Jonas", text: "New opening hours, the spring menu, one story from the team.", link: "" },
      { title: "Behind the counter with Noor", channel: "Instagram", goesOut: on(-3), status: "Published", owner: "Mei", text: "", link: "https://social.example/behind-the-counter" },
      { title: "We are hiring a shop manager", channel: "LinkedIn", goesOut: on(4), status: "Writing", owner: "Sofia", text: "", link: "" },
      { title: "How to make cold brew", channel: "Video", goesOut: on(11), status: "Idea", owner: "Kwame", text: "One minute, no talking, big captions.", link: "" },
      { title: "A year of the new shop", channel: "Blog", goesOut: null, status: "Idea", owner: "", text: "", link: "" },
    ],
  },
  plan: {
    who: "Someone who publishes for a shop, a club or a team and wants to see the month at a glance.",
    features: ["Add, edit and remove posts, with Undo; press a day on the calendar to plan one", "Drag a post from idea to published", "Search posts, and filter by channel, status or owner", "Open a post to read its text, see its pictures, change its status and open its link", "Let a post come back every week or month"],
    rules: ["Late: not published, with a date before today", "A post that comes back: when it is published, the next one is added as an idea with its next date and no text"],
    widget: "what goes out next, soonest first", doneWhen: ["Moving a post to Published takes it out of Going out next"],
  },
};

export const WORK: readonly ReadySpec[] = [tracker, desk, leave, follow, customers, decisions, equipment, hiring, content];
