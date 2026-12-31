// biome-ignore-all lint/suspicious/noTemplateCurlyInString: these strings are pieces of the app's own script, whose template literals run there
// Ready-made apps about people and their time (spec.ts says what each part is): looking for a job, a rota, lessons, a guest list, and members with their fees.
import { at, HUE, js, NOTE_LOOK, NOTES, on, type ReadySpec, STYLES } from "./spec";

const jobsearch: ReadySpec = {
  id: "jobsearch", name: "Job search", icon: "deal", style: STYLES.jobsearch,
  description: "Jobs you apply for, how far each one is, and what to do next.",
  tables: {
    applications: { one: "job", many: "jobs", title: "job", labels: { papers: "Letter and papers" }, rules: { "stage: Applied": { "appliedOn?": "today" }, "stage: Interview": { "appliedOn?": "today" }, "stage: Offer": { "appliedOn?": "today" } }, fields: { job: "text!", company: "text", stage: "choice: Interested | Applied | Interview | Offer | Closed", nextStep: "text", nextDate: "date", appliedOn: "date", place: "text", advert: "url", about: "long", papers: "files" } },
    notes: NOTES("application"),
  },
  main: "applications",
  views: {
    board: { kind: "board", label: "Board", about: "every job by stage; drag one to move it", table: "applications", by: "stage", sort: js('byDate("nextDate")'),
      sub: js("(r) => line(r.company, r.nextDate && nearWords(r.nextDate))"), empty: ["No jobs yet", "Add the first one you like the look of."] },
    next: { kind: "list", label: "Next steps", about: "what to do next for each job, late ones first", table: "applications", keep: js("isWaiting"), search: js("(r) => [r.job, r.company, r.nextStep]"),
      sort: js('byDate("nextDate")'), group: js("(r) => dueGroup(r.nextDate)"), empty: ["No next steps", "Give a job a next step and a date, and it shows here."] },
    all: { kind: "list", label: "All jobs", about: "every job, with search and a filter by stage", table: "applications", search: js('(r) => [r.job, r.company, r.place, r.about, ...linked("notes", "application", r.id).map((n) => n.text)]'),
      filters: { Stage: js("(r) => r.stage") }, order: { Stage: ["Interested", "Applied", "Interview", "Offer", "Closed"] }, sort: js('newestFirst("appliedOn")'), empty: ["No jobs yet", "Add the first one you like the look of."] },
  },
  show: {
    applications: { lead: js("(r) => mark(\"\", r.company)"), sub: js("(r) => line(r.company, isWaiting(r) && r.nextStep)"), tag: js("(r) => r.stage"), due: js('(r) => (r.stage === "Closed" ? null : r.nextDate)') },
    notes: NOTE_LOOK,
  },
  pages: {
    applications: { sub: js("(r) => line(r.company, r.place)"), quick: ["stage"], facts: ["nextStep", "nextDate", "appliedOn", "advert"], texts: ["about", "papers"], lists: [{ table: "notes", by: "application", sort: js('newestFirst("date")'), notes: true }] },
  },
  hues: { Interested: HUE.grey, Applied: HUE.blue, Interview: HUE.violet, Offer: HUE.green, Closed: HUE.grey },
  headline: js(`() => {
  const open = rows("applications").filter((r) => !["Interested", "Closed"].includes(r.stage)).length;
  const talks = rows("applications").filter((r) => r.stage === "Interview").length;
  return line(\`\${open} in progress\`, talks > 0 && count(talks, "interview", "interviews"));
}`),
  helpers: js('const isWaiting = (r) => r.stage !== "Closed" && !!(r.nextDate || r.nextStep);'),
  widget: js(`(own) => {
  const next = own("applications").filter(isWaiting).sort(byDate("nextDate"));
  return next.length
    ? { label: "Next steps", items: next.map((r) => glance(r.nextStep || r.job, line(r.nextStep && r.job, r.company), r.nextDate, "applications", r.id)) }
    : { label: "Jobs", value: String(own("applications").length), caption: "No next steps are set" };
}`),
  reminders: js('(own) => own("applications").filter((r) => r.nextDate && r.stage !== "Closed").map((r) => ({ date: r.nextDate, set: r.updatedAt, text: `Today: ${line(r.nextStep || "Next step", r.job, r.company)}` }))'),
  examples: {
    applications: [
      { id: "j1", job: "Pastry chef", company: "Harbour Hotel", stage: "Interview", nextStep: "Bake two desserts for the kitchen", nextDate: on(3), appliedOn: on(-12), place: "Old town", advert: "https://harbourhotel.example/jobs/pastry-chef", about: "Early shifts, two weekends off a month. The head chef trained in Lyon." },
      { id: "j2", job: "Baker", company: "Cedar Bakery", stage: "Applied", nextStep: "Call and ask if they read it", nextDate: on(0), appliedOn: on(-8), place: "Station road", advert: null, about: "" },
      { id: "j3", job: "Kitchen manager", company: "Greenfield School", stage: "Interested", nextStep: "Send the application", nextDate: on(5), appliedOn: null, place: "Greenfield", advert: null, about: "School holidays off. They want a food safety certificate." },
      { id: "j4", job: "Cook", company: "Rossi Travel", stage: "Offer", nextStep: "Say yes or no", nextDate: on(6), appliedOn: on(-20), place: "On a river boat", advert: null, about: "Four weeks on, two weeks off." },
      { id: "j5", job: "Cake decorator", company: "Blue Door Cakes", stage: "Applied", nextStep: "", nextDate: null, appliedOn: on(-2), place: "Mill lane", advert: null, about: "" },
      { id: "j6", job: "Night baker", company: "City Bread", stage: "Closed", nextStep: "", nextDate: null, appliedOn: on(-30), place: "", advert: null, about: "They took somebody who can start at once." },
    ],
    notes: [
      { application: "j1", date: on(-5), text: "Spoke to Amara from the hotel. The team is six people, and uniform is paid for." },
      { application: "j4", date: on(-1), text: "They offered more than I asked for. Cabin is shared." },
    ],
  },
  plan: {
    who: "Someone looking for a job who applies to several places and does not want to lose track of any.",
    features: ["Add, edit and remove jobs, with Undo", "Drag a job to its next stage", "See the next step for each job, late ones first", "Open a job to read about it, open its advert, keep the letter you sent and add dated notes", "Search everything, notes too, and filter by stage"],
    rules: ["A job that leaves Interested gets today as the day of applying, unless one is set", "Closed jobs have no next step"],
    widget: "the next steps, soonest first", doneWhen: ["Dragging a job from Interested to Applied sets Applied on to today"],
  },
};

const rota: ReadySpec = {
  id: "rota", name: "Shift rota", icon: "clock", style: STYLES.rota,
  description: "Who works or helps when, which shifts still need somebody, and hours for each person.",
  tables: {
    people: { one: "person", many: "people", title: "name", fields: { name: "text!", phone: "text", canWork: "long" } },
    shifts: { one: "shift", many: "shifts", title: "shift", fields: { shift: "text!", person: "link: people", starts: "datetime!", hours: "number!", notes: "long" } },
  },
  main: "shifts",
  views: {
    week: { kind: "list", label: "Next 7 days",
      top: js('() => rows("shifts").length > 0 && make("div", "", weekStrip((date) => [...new Set(rows("shifts").filter((r) => day(r.starts) === date).sort((a, b) => !!a.person - !!b.person).map((r) => nameOf("people", r.person)))], "No shifts"), nextWeek())'),
      about: "every shift from today on, day by day", table: "shifts", keep: js("(r) => goesOn(r) || (daysTo(day(r.starts)) >= 0 && daysTo(day(r.starts)) < 7)"),
      search: js('(r) => [r.shift, nameOf("people", r.person), r.notes]'), filters: { Person: js('(r) => nameOf("people", r.person) || "Nobody yet"') }, sort: js('byDate("starts")'), group: js("(r) => dayGroup(r.starts)"),
      empty: ["No shifts this week", "Add one, or press a day under Month."] },
    open: { kind: "list", label: "Needs somebody", about: "coming shifts that nobody has yet", table: "shifts", keep: js("isOpen"), search: js("(r) => [r.shift, r.notes]"), sort: js('byDate("starts")'), group: js("(r) => dayGroup(r.starts)"),
      empty: ["Every shift has somebody", "A shift with no person shows here until someone takes it."] },
    month: { kind: "month", label: "Month", about: "all shifts on a calendar; press a day to add one", table: "shifts", date: "starts", tint: js('(r) => nameOf("people", r.person) || "Nobody yet"'), day: js("(date) => ({ starts: `${date}T09:00` })") },
    people: { kind: "list", label: "People", cards: true, about: "each person with their hours in the next 7 days", table: "people", search: js("(r) => [r.name, r.canWork]"), sort: js('byName("name")'), empty: ["No people yet", "Add everyone who can take a shift."] },
  },
  show: {
    people: { lead: js("(r) => face(r.name)"), sub: js('(r) => line(count(coming(r).length, "shift", "shifts") + " this week", r.phone)'), side: js('(r) => (coming(r).length ? hoursWords(total(coming(r), (s) => s.hours)) : "")') },
    shifts: { lead: js('(r, from) => (from === "people" ? leaf(day(r.starts)) : face(nameOf("people", r.person)))'), sub: js('(r, from) => line(from === "people" && dateWords(day(r.starts)), times(r), from !== "people" && nameOf("people", r.person))'), tag: js('(r) => (r.person ? "" : "Nobody yet")') },
  },
  pages: {
    people: { figures: js('(r) => [["Next 7 days", hoursWords(total(coming(r), (s) => s.hours)), count(coming(r).length, "shift", "shifts")], ["This month", hoursWords(total(linked("shifts", "person", r.id).filter((s) => day(s.starts).slice(0, 7) === today().slice(0, 7)), (s) => s.hours)), "all shifts"]]'),
      facts: ["phone"], texts: ["canWork"], lists: [{ table: "shifts", by: "person", stays: true, sort: js('newestFirst("starts")'), empty: "No shifts yet." }] },
  },
  tones: { "Nobody yet": "hot" },
  hues: { "Nobody yet": HUE.red },
  headline: js(`() => {
  const open = rows("shifts").filter(isOpen).length;
  const now = rows("shifts").filter((r) => nameOf("people", r.person) && (day(r.starts) === today() || goesOn(r))).map((r) => nameOf("people", r.person));
  return line(now.length ? \`Today: \${few([...new Set(now)])}\` : "Nobody works today", open > 0 && \`\${count(open, "shift needs", "shifts need")} somebody\`);
}`),
  helpers: js(`const isOpen = (r) => !nameOf("people", r.person) && daysTo(day(r.starts)) >= 0;
const hoursWords = (n) => count(Math.round(n * 100) / 100, "hour", "hours");
const endOf = (r) => new Date(new Date(r.starts).getTime() + r.hours * 3600000);
/** A night shift from the day before that is not over yet. */
const goesOn = (r) => day(r.starts) < today() && endOf(r) > new Date();
const times = (r) => \`\${clock(r.starts)} to \${clock(endOf(r))}\`;
/** The shifts a person has from today to the seventh day. */
const coming = (person) => linked("shifts", "person", person.id).filter((r) => daysTo(day(r.starts)) >= 0 && daysTo(day(r.starts)) < 7);
/** The shift a week on. */
const weekOn = (r) => { const d = asDate(day(r.starts)); d.setDate(d.getDate() + 7); return { shift: r.shift, person: nameOf("people", r.person) ? r.person : null, starts: dayOf(d) + r.starts.slice(10), hours: r.hours, notes: r.notes }; };
/** The shifts of the next 7 days that are not there a week later. One somebody else has by then is there. */
function notYet() {
  const there = rows("shifts").filter((r) => daysTo(day(r.starts)) >= 7 && daysTo(day(r.starts)) < 14);
  const has = (v, who) => { const i = there.findIndex((r) => r.shift === v.shift && r.starts === v.starts && (!who || r.person === v.person)); return i >= 0 && there.splice(i, 1).length > 0; };
  return rows("shifts").filter((r) => !r.demo && daysTo(day(r.starts)) >= 0 && daysTo(day(r.starts)) < 7).sort(byDate("starts")).map(weekOn).filter((v) => !has(v, true)).filter((v) => !has(v));
}
/** Under the week: the same shifts for the week after, with one press. */
function nextWeek() {
  const left = mini.can("add", "shifts") ? notYet() : [];
  if (!left.length) return null;
  const again = button("Same again next week", "", () => {
    // A person who has something else then is left out: somebody has to look at that shift.
    const added = notYet().map((v) => TABLES.shifts.add(clash(v) ? { ...v, person: null } : v));
    undoToast(\`Added \${count(added.length, "shift", "shifts")} for next week\`, () => { for (const r of added) TABLES.shifts.remove(r.id); });
  });
  again.dataset.key = "again";
  return make("div", "toolbar bar", again, make("span", "sub", \`Copies \${count(left.length, "shift", "shifts")}, with who has them\`));
}
/** Another shift the person has at the same time. */
const clash = (v, id) => v.person && linked("shifts", "person", v.person).find((r) => r.id !== id && new Date(r.starts) < endOf(v) && new Date(v.starts) < endOf(r));`),
  fresh: { shifts: js('() => ({ starts: `${inDays(1)}T09:00`, hours: 4 })') },
  check: { shifts: js(`(v, id) => {
  if (!(v.hours > 0 && v.hours <= 24)) return "Give the hours as a number up to 24.";
  const other = clash(v, id);
  return other ? \`\${nameOf("people", v.person)} already has \${other.shift} then, \${times(other)}.\` : "";
}`) },
  widget: js(`(own) => {
  const next = own("shifts").filter((r) => day(r.starts) >= today() || goesOn(r)).sort(byDate("starts"));
  return next.length
    ? { label: "Next shifts", items: next.map((r) => glance(r.shift, line(nameOf("people", r.person) || "Nobody yet", times(r)), day(r.starts), "shifts", r.id)) }
    : { label: "Next shifts", value: "None", caption: "No shifts are coming" };
}`),
  reminders: js('(own) => own("shifts").map((r) => ({ date: day(r.starts), set: r.updatedAt, text: nameOf("people", r.person) ? `Today: ${line(r.shift, nameOf("people", r.person), times(r))}` : `Nobody has ${r.shift} today, ${times(r)}` }))'),
  examples: {
    people: [
      { id: "s1", name: "Noor Ali", phone: "555 0124", canWork: "Mornings, not on Wednesday." },
      { id: "s2", name: "Tomasz Nowak", phone: "555 0117", canWork: "Any day after three." },
      { id: "s3", name: "Aroha Williams", phone: "", canWork: "Weekends." },
      { id: "s4", name: "Liam Byrne", phone: "555 0171", canWork: "" },
    ],
    shifts: [
      { shift: "Open the food bank", person: "s1", starts: at(0, "09:00"), hours: 3, notes: "Keys are at the desk next door." },
      { shift: "Sort donations", person: "s2", starts: at(0, "15:00"), hours: 3, notes: "" },
      { shift: "Open the food bank", person: null, starts: at(1, "09:00"), hours: 3, notes: "" },
      { shift: "Drive the van", person: "s4", starts: at(1, "10:30"), hours: 2.5, notes: "Two stops: the market and the bakery." },
      { shift: "Welcome desk", person: "s3", starts: at(3, "09:00"), hours: 4, notes: "" },
      { shift: "Sort donations", person: null, starts: at(3, "13:00"), hours: 3, notes: "" },
      { shift: "Open the food bank", person: "s1", starts: at(5, "09:00"), hours: 3, notes: "" },
      { shift: "Welcome desk", person: "s3", starts: at(8, "09:00"), hours: 4, notes: "" },
    ],
  },
  plan: {
    who: "Someone who fills shifts: a shop, a café, a club or a group of volunteers.",
    features: ["Add, edit and remove shifts and people, with Undo", "See the next 7 days by day, and a month on a calendar; press a day to add a shift", "See the shifts that nobody has yet", "Open a person to see their hours and all their shifts", "Filter by person"],
    rules: ["A person cannot have two shifts at the same time", "Removing a person leaves their shifts: the coming ones then need somebody", "Hours: the sum of the hours of a person's shifts in the next 7 days, today included"],
    widget: "the next shifts with who has them", doneWhen: ["Choosing a person for a shift takes it off Needs somebody and adds its hours to that person"],
  },
};

const lessons: ReadySpec = {
  id: "lessons", name: "Lesson planner", icon: "school", style: STYLES.lessons,
  description: "Your students, the lessons coming up, and what each one works on.",
  tables: {
    students: { one: "student", many: "students", title: "name", fields: { name: "text!", learning: "text", level: "text", contact: "text", goal: "long" } },
    lessons: { one: "lesson", many: "lessons", title: "topic", fields: { student: "link!: students", starts: "datetime!", minutes: "number", topic: "text", practice: "text", howItWent: "long", repeats: "repeat: starts | practice | howItWent", taught: "yesno" } },
  },
  main: "lessons",
  views: {
    coming: { kind: "list", label: "Coming up",
      top: js('() => rows("lessons").length > 0 && weekStrip((date) => rows("lessons").filter((r) => day(r.starts) === date).sort(byDate("starts")).map((r) => nameOf("students", r.student)), "No lessons")'),
      about: "the lessons still to teach, day by day", table: "lessons", keep: js("(r) => !r.taught"), search: js('(r) => [nameOf("students", r.student), r.topic, r.practice]'),
      filters: { Student: js('(r) => nameOf("students", r.student)') }, sort: js('byDate("starts")'), group: js('(r) => (daysTo(day(r.starts)) < 0 ? "Not ticked off yet" : dayGroup(r.starts))'), empty: ["No lessons coming up", "Add one for a student, with its day and time."] },
    month: { kind: "month", label: "Month", about: "all lessons on a calendar; press a day to add one", table: "lessons", date: "starts", tint: js('(r) => nameOf("students", r.student)'), day: js("(date) => ({ starts: `${date}T16:00` })") },
    students: { kind: "list", label: "Students", cards: true, about: "each student and their next lesson", table: "students", search: js("(r) => [r.name, r.learning, r.goal]"), filters: { Learning: js("(r) => r.learning") }, sort: js('byName("name")'), empty: ["No students yet", "Add a student, then plan their first lesson."] },
    taught: { kind: "list", label: "Taught", about: "lessons that are done, with what to practise", table: "lessons", keep: js("(r) => r.taught"), search: js('(r) => [nameOf("students", r.student), r.topic, r.practice, r.howItWent]'),
      filters: { Student: js('(r) => nameOf("students", r.student)') }, sort: js('newestFirst("starts")'), empty: ["Nothing taught yet", "Tick a lesson off when it is over, and it moves here."] },
  },
  show: {
    students: { lead: js("(r) => face(r.name)"), sub: js("(r) => line(r.learning, r.level)"), side: js('(r) => { const next = nextOf(r); return next ? `${nearWords(day(next.starts))}, ${clock(next.starts)}` : "No lesson planned"; }') },
    lessons: { lead: js('(r, from) => (from === "students" ? leaf(day(r.starts)) : face(nameOf("students", r.student)))'), title: js('(r, from) => (from === "students" ? r.topic || "Lesson" : nameOf("students", r.student) || "Removed student")'), sub: js('(r, from) => line(from !== "students" && r.topic, r.practice && `Practise ${r.practice}`)'),
      side: js('(r, from) => (from === "students" || r.taught ? dateWords(day(r.starts)) : clock(r.starts))'), done: js("(r) => r.taught"), tick: js("(r) => ({ taught: !r.taught })"), tickWord: "Taught" },
  },
  pages: {
    students: { sub: js("(r) => line(r.learning, r.level)"), figures: js('(r) => { const mine = linked("lessons", "student", r.id), next = nextOf(r); return [["Next lesson", next ? nearWords(day(next.starts)) : "None", next ? clock(next.starts) : ""], ["Taught", mine.filter((l) => l.taught).length, "lessons"]]; }'),
      facts: ["contact"], texts: ["goal"], lists: [{ table: "lessons", by: "student", sort: js('(a, b) => a.taught - b.taught || (a.taught ? newestFirst("starts")(a, b) : byDate("starts")(a, b))'), empty: "No lessons yet. Plan the first one." }] },
    lessons: { sub: js('(r) => line(dateWords(day(r.starts)), clock(r.starts), r.minutes && `${r.minutes} minutes`)'), facts: ["topic", "practice", "repeats"], texts: ["howItWent"] },
  },
  headline: js(`() => {
  const now = rows("lessons").filter((r) => !r.taught && day(r.starts) === today()).sort(byDate("starts"));
  return now.length ? \`\${count(now.length, "lesson", "lessons")} today, the first at \${clock(now[0].starts)}\` : "No lessons today";
}`),
  helpers: js('const nextOf = (student) => linked("lessons", "student", student.id).filter((r) => !r.taught && day(r.starts) >= today()).sort(byDate("starts"))[0];'),
  fresh: { lessons: js('() => ({ starts: `${inDays(1)}T16:00`, minutes: 45 })') },
  widget: js(`(own) => {
  const next = own("lessons").filter((r) => !r.taught && day(r.starts) >= today()).sort(byDate("starts"));
  return next.length
    ? { label: "Next lessons", items: next.map((r) => glance(nameOf("students", r.student), line(clock(r.starts), r.topic), day(r.starts), "lessons", r.id)) }
    : { label: "Next lessons", value: "None", caption: "No lessons are planned" };
}`),
  reminders: js('(own) => own("lessons").filter((r) => !r.taught).map((r) => ({ date: day(r.starts), set: r.updatedAt, text: `Lesson today at ${clock(r.starts)}: ${line(nameOf("students", r.student), r.topic)}` }))'),
  examples: {
    students: [
      { id: "t1", name: "Mei Tanaka", learning: "Piano", level: "Second year", contact: "Parent: Yuki, 555 0108", goal: "Play two pieces at the summer concert." },
      { id: "t2", name: "Kwame Mensah", learning: "Guitar", level: "Beginner", contact: "kwame@mail.example", goal: "Play along with friends." },
      { id: "t3", name: "Elif Yilmaz", learning: "Piano", level: "Fourth year", contact: "", goal: "Pass the grade exam in spring." },
    ],
    lessons: [
      { student: "t1", starts: at(0, "16:00"), minutes: 45, topic: "Left hand of the waltz", practice: "", howItWent: "", repeats: "Every week", taught: false },
      { student: "t2", starts: at(0, "17:00"), minutes: 30, topic: "Changing from G to C", practice: "", howItWent: "", taught: false },
      { student: "t3", starts: at(1, "15:30"), minutes: 60, topic: "Exam piece, second page", practice: "", howItWent: "", taught: false },
      { student: "t1", starts: at(-7, "16:00"), minutes: 45, topic: "Waltz, first page", practice: "the right hand, slowly", howItWent: "Counts well now. Still rushes the end.", taught: true },
      { student: "t3", starts: at(-6, "15:30"), minutes: 60, topic: "Scales", practice: "A flat major", howItWent: "", taught: true },
    ],
  },
  plan: {
    who: "Someone who teaches people one at a time or in small groups: music, a language, sport or school subjects.",
    features: ["Add, edit and remove students and lessons, with Undo", "See the lessons coming up by day, and a month on a calendar; press a day to add one", "Tick a lesson off when it is over, and write what to practise and how it went", "Let a lesson come back every week", "Open a student to see their goal, next lesson and everything they worked on"],
    rules: ["A lesson that comes back: when it is taught, the next one is added at the same time with its next date", "A lesson that is over and not ticked off stays at the top of Coming up", "The next lesson of a student is the soonest one from today that is not taught"],
    widget: "the next lessons with their time", doneWhen: ["Ticking off a lesson moves it from Coming up to Taught; Undo brings it back"],
  },
};

const guests: ReadySpec = {
  id: "guests", name: "Guest list", icon: "ticket", style: STYLES.guests,
  description: "Who is invited, who is coming, what they eat and where they sit.",
  tables: {
    guests: { one: "guest", many: "guests", title: "name", fields: { name: "text!", howMany: "number", reply: "choice: No answer yet | Coming | Not coming", table: "link: tables", food: "text", contact: "text", notes: "long", arrived: "yesno" } },
    tables: { one: "table", many: "tables", title: "name", fields: { name: "text!", seats: "number" } },
  },
  main: "guests",
  views: {
    guests: { kind: "list", label: "Guests", top: js('() => mixBar("guests", "reply", people)'), about: "everyone invited, with search and a filter by reply", table: "guests", search: js('(r) => [r.name, r.food, r.notes, nameOf("tables", r.table)]'),
      filters: { Reply: js("(r) => r.reply"), Table: js('(r) => nameOf("tables", r.table) || "No table"') }, order: { Reply: ["Coming", "No answer yet", "Not coming"] }, sort: js('byName("name")'), empty: ["Nobody invited yet", "Add the first guest. A family can be one, with how many they are."] },
    tables: { kind: "list", label: "Tables", cards: true, about: "each table with who sits there and the seats left", table: "tables", search: js("(r) => [r.name]"), sort: js('byName("name")'), empty: ["No tables yet", "Add a table with its seats, then choose it for a guest."] },
    door: { kind: "list", label: "At the door", about: "on the day: everyone who may come, ticked off when they are here", table: "guests", keep: js('(r) => r.arrived || r.reply !== "Not coming"'), search: js('(r) => [r.name, nameOf("tables", r.table)]'),
      group: js('(r) => (r.arrived ? "Here" : r.reply === "Coming" ? "Not here yet" : "Did not answer")'), sort: js('(a, b) => a.arrived - b.arrived || (a.reply !== "Coming") - (b.reply !== "Coming") || byName("name")(a, b)'), empty: ["Nobody to wait for yet", "Everyone who is invited stands here on the day, to tick off as they come in."] },
    replies: { kind: "summary", label: "Replies", about: "how many come, what they eat and who has not answered", table: "guests", of: js(`() => {
      const by = (reply) => heads(rows("guests").filter((r) => r.reply === reply));
      const coming = rows("guests").filter(isComing);
      return {
        figures: [["Coming", by("Coming"), "people"], ["No answer yet", by("No answer yet"), "people"], ["Not coming", by("Not coming"), "people"]],
        charts: [{ label: "What to tell the kitchen", kind: "bars", format: String, empty: "What guests eat shows here.", rows: valuesOf(coming, (r) => r.food).map((food) => ({ label: food, value: heads(coming.filter((r) => r.food === food)) })) }],
        lists: [
          { label: "Still to ask", table: "guests", records: rows("guests").filter((r) => r.reply === "No answer yet").sort(byName("name")), empty: "Everyone has answered." },
          { label: "Coming, with no table", table: "guests", records: coming.filter((r) => !nameOf("tables", r.table)).sort(byName("name")), empty: "Everyone who is coming has a table." },
        ],
      };
    }`) },
  },
  show: {
    guests: { lead: js("(r) => face(r.name)"), sub: js('(r, from) => line(people(r) > 1 && `${people(r)} people`, from !== "tables" && nameOf("tables", r.table), r.food)'), tag: js('(r) => (view === "door" ? "" : r.reply)'),
      done: js("(r) => r.arrived"), tick: js('(r) => ({ arrived: !r.arrived, ...(r.arrived ? {} : { reply: "Coming" }) })'), tickWord: "Here", tickOn: "door" },
    tables: { lead: js("(r) => (r.seats ? ring(heads(seated(r)) / r.seats) : mark(\"\", r.name))"), sub: js('(r) => seated(r).map((g) => g.name).join(", ") || "Nobody yet"'), tag: js('(r) => (r.seats === null ? "" : heads(seated(r)) > r.seats ? "Too many" : heads(seated(r)) === r.seats ? "Full" : "")'), side: js('(r) => (r.seats === null ? "" : `${heads(seated(r))} of ${r.seats} seats`)') },
  },
  pages: {
    guests: { quick: ["reply"], facts: ["howMany", "table", "food", "contact", "arrived"], texts: ["notes"] },
    tables: { figures: js('(r) => [["Seated", heads(seated(r)), "people"], ...(r.seats === null ? [] : [["Seats left", Math.max(0, r.seats - heads(seated(r))), `of ${r.seats}`]])]'), facts: [], texts: [], lists: [{ table: "guests", by: "table", stays: true, sort: js('byName("name")'), empty: "Nobody sits here yet." }] },
  },
  tones: { "Too many": "hot" },
  hues: { Coming: HUE.green, "No answer yet": HUE.amber, "Not coming": HUE.grey, Full: HUE.green },
  headline: js(`() => {
  const waiting = heads(rows("guests").filter((r) => r.reply === "No answer yet"));
  const here = heads(rows("guests").filter((r) => r.arrived));
  return line(\`\${heads(rows("guests").filter(isComing))} coming\`, here > 0 && \`\${here} here\`, waiting > 0 && \`\${waiting} still to answer\`);
}`),
  helpers: js(`const people = (r) => r.howMany || 1;
/** People, not lines on the list: a family of four counts four. */
const heads = (records) => total(records, people);
const isComing = (r) => r.reply === "Coming";
const seated = (table) => linked("guests", "table", table.id).filter((r) => r.reply !== "Not coming");`),
  fresh: { guests: js('() => ({ howMany: 1, ...(view === "door" ? { reply: "Coming", arrived: true } : {}) })'), tables: js("() => ({ seats: 8 })") },
  after: { guests: js('(v, was) => (v.arrived && !was.arrived ? { reply: "Coming" } : {})') },
  check: { guests: js('(v) => (typeof v.howMany === "number" && (v.howMany < 1 || v.howMany % 1) ? "Give how many they are as a whole number, 1 or more." : "")'), tables: js('(v) => (v.seats < 0 ? "Give the seats, or leave it empty." : "")') },
  widget: js(`(own) => {
  const all = own("guests");
  return { label: "Coming", progress: { value: heads(all.filter(isComing)), max: Math.max(1, heads(all)) }, caption: \`\${heads(all.filter((r) => r.reply === "No answer yet"))} still to answer\` };
}`),
  examples: {
    tables: [
      { id: "g1", name: "Table 1, by the window", seats: 8 },
      { id: "g2", name: "Table 2", seats: 6 },
      { id: "g3", name: "Table 3, near the garden", seats: 8 },
    ],
    guests: [
      { name: "The Okafor family", howMany: 4, reply: "Coming", table: "g1", food: "No nuts", contact: "amara@mail.example", notes: "Two children. A high chair, please." },
      { name: "Priya and Dev Nair", howMany: 2, reply: "Coming", table: "g1", food: "Vegetarian", contact: "555 0133", notes: "" },
      { name: "Grandmother Rosa", howMany: 1, reply: "Coming", table: "g3", food: "", contact: "", notes: "A seat without steps, away from the music." },
      { name: "Jonas Berg", howMany: 2, reply: "No answer yet", table: null, food: "", contact: "jonas@mail.example", notes: "" },
      { name: "Fatima Haddad", howMany: 1, reply: "Coming", table: null, food: "Halal", contact: "", notes: "" },
      { name: "The Tanaka family", howMany: 5, reply: "No answer yet", table: "g2", food: "", contact: "555 0108", notes: "" },
      { name: "Sofia Rossi", howMany: 1, reply: "Not coming", table: null, food: "", contact: "", notes: "Sends her love." },
    ],
  },
  plan: {
    who: "Someone who plans a wedding, a birthday, a dinner or an open day.",
    features: ["Add, edit and remove guests and tables, with Undo; a family can be one line with how many they are", "Search guests and filter them by reply or table", "See who sits at each table and the seats left", "See how many are coming, what they eat, who has not answered and who has no table", "On the day, tick guests off at the door; two people can do it at once"],
    rules: ["Counts are people, not lines: the sum of How many", "Seats left: a table's seats less the people there who have not said no", "A table with more people than seats says Too many", "Whoever is ticked off at the door is coming; a guest added there is here"],
    widget: "how many of the people invited are coming", doneWhen: ["Setting a guest of two to Coming raises Coming by 2", "Ticking a family of four off at the door says 4 here"],
  },
};

/** Members of a club, a school group or volunteers, and who has paid for which term. What is paid is kept with the member, by the id of the term, so a term can be renamed. */
const members: ReadySpec = {
  id: "members", name: "Members and fees", icon: "card", style: STYLES.members,
  description: "Who belongs to your group, how to reach them, and who has paid for the term.",
  tables: {
    members: { one: "member", many: "members", title: "name", fields: { name: "text!", group: "text", state: "choice: Member | Trying it out | Left", phone: "text", email: "email", family: "text", joined: "date", ownFee: "number", notes: "long" }, labels: { family: "Parent or carer", ownFee: "Fee, if not the usual one" } },
    terms: { one: "term", many: "terms", title: "name", fields: { name: "text!", starts: "date!", fee: "number", currency: "text" }, labels: { starts: "First day" } },
    payments: { one: "payment", many: "payments", title: "how", fields: { member: "link!: members", term: "link!: terms", amount: "number!", paidOn: "date", how: "text", part: "yesno", ticked: "yesno" }, labels: { how: "How it was paid", part: "Only a part, the rest comes later" } },
  },
  main: "members",
  views: {
    members: { kind: "list", label: "Members", about: "everybody with their group and how to reach them, with search and a filter by group", table: "members", search: js("(r) => [r.name, r.group, r.phone, r.email, r.family, r.notes]"),
      filters: { Group: js('(r) => r.group || "No group"'), State: js("(r) => r.state") }, order: { State: ["Member", "Trying it out", "Left"] }, sort: js('(a, b) => (a.state === "Left") - (b.state === "Left") || byName("name")(a, b)'), empty: ["No members yet", "Add the first one, or bring in the list you have."] },
    fees: { kind: "list", label: "Fees", top: js("termBar"), about: "for one term: who still has to pay, ticked off when they have", table: "members", keep: js("(r) => !!term() && (isPaid(r) || owes(r))"), search: js("(r) => [r.name, r.group, r.family]"),
      filters: { Group: js('(r) => r.group || "No group"') }, group: js('(r) => (isPaid(r) ? "Paid" : "To pay")'), sort: js('(a, b) => isPaid(a) - isPaid(b) || byName("name")(a, b)'), empty: ["Nobody has to pay yet", "Add a term with its fee, and members. Who has to pay shows here, to tick off."] },
    terms: { kind: "list", label: "Terms", cards: true, about: "each term with its fee and how many have paid", table: "terms", search: js("(r) => [r.name]"), sort: js('newestFirst("starts")'), empty: ["No terms yet", "Add a term, a season or a year, with its first day and its fee."] },
  },
  show: {
    members: { lead: js("(r) => face(r.name)"), sub: js('(r) => (view === "fees" ? line(r.group, r.family, term() && !isPaid(r) && gotOf(r) > 0 && `${money(gotOf(r))} came in`) : line(r.group, r.phone || r.email))'), tag: js('(r) => (r.state === "Member" ? "" : r.state)'), side: js('(r) => (view === "fees" && term() && !isPaid(r) ? money(leftOf(r)) : "")'),
      done: js("(r) => isPaid(r)"), tick: js("pay"), ticks: true, tickWord: "Paid", tickOn: "fees" },
    terms: { lead: js("(r) => ring(paidFor(r).length / payers(r).length || 0)"), sub: js('(r) => line(`from ${dateWords(r.starts)}`, r.fee !== null && money(r.fee))'), side: js("(r) => `${paidFor(r).length} of ${payers(r).length} paid`") },
    payments: { title: js('(r, from) => (from === "terms" ? nameOf("members", r.member) : nameOf("terms", r.term))'), sub: js('(r, from) => line(!from && nameOf("members", r.member), dateWords(r.paidOn), r.how, r.part && "a part", twice(r) && "ticked twice, counts once")'), side: js("(r) => money(r.amount)") },
  },
  pages: {
    members: { sub: js("(r) => r.group"), quick: ["state"], facts: ["phone", "email", "family", "joined", "ownFee", ["Has paid for", js('inOrder().filter((t) => isPaid(r, t)).map((t) => t.name).join(", ")')], ["Has to pay for", js('inOrder().filter((t) => t.starts <= soon() && owes(r, t)).map((t) => t.name).join(", ")')]], texts: ["notes"],
      lists: [{ table: "payments", by: "member", sort: js('newestFirst("paidOn")'), empty: "No payments yet. Tick this member under Fees, or add one here." }] },
    terms: { figures: js('(r) => [["Paid", paidFor(r).length, `of ${payers(r).length}`], ["Came in", money(cameIn(r))], ["Still to come", money(total(toPay(r), (m) => leftOf(m, r)))]]'), facts: ["starts", "fee"], texts: [],
      lists: [{ table: "payments", by: "term", sort: js('newestFirst("paidOn")'), empty: "Nobody has paid yet. Tick who has under Fees." }] },
  },
  hues: { "Trying it out": HUE.blue, Left: HUE.grey, Member: HUE.green },
  headline: js(`() => {
  const t = term(), left = t ? toPay(t).length : 0;
  return line(count(who((r) => r.state === "Member").length, "member", "members"), t && (left ? \`\${left} to pay for \${t.name}\` : payers(t).length > 0 && \`Everybody has paid for \${t.name}\`));
}`),
  // Said here and not in the page, which is close to the usual size. `picked` is the term picked above Fees: until one is picked it is
  // the one that goes on now, or that begins within a month. `pay`: a tick keeps what the fee was then as a payment, so a fee that changes
  // later changes nothing that came in. A payment marked as a part leaves the rest to pay, until the parts come to the fee; the next tick
  // is then the rest. One that is not marked settles the term, whatever it was: some pay less by agreement. `owes`: whoever joined after a term was over does not pay for it, and nobody pays a fee of nothing.
  // `termBar`, above Fees: which term it is about, and how to write to whoever still has to pay.
  helpers: js(`let picked = null;
const soon = () => inDays(30);
const inOrder = () => once("inOrder", () => rows("terms").sort(byDate("starts")));
const term = () => once("term", () => TABLES.terms.get(picked) || inOrder().filter((t) => t.starts <= soon()).pop() || inOrder()[0]);
const paidBy = (r, t = term()) => (t ? linked("payments", "member", r.id).filter((p) => p.term === t.id) : []);
const feeOf = (r, t = term()) => r.ownFee ?? t.fee ?? 0;
const cents = (n) => Math.round(n * 100) / 100;
/** What each member gave for a term, and whether a payment settled it. */
const given = (t) => once("given " + t.id, () => {
  const all = new Map();
  for (const p of linked("payments", "term", t.id)) {
    const was = all.get(p.member);
    all.set(p.member, { sum: (was?.sum || 0) + p.amount, whole: was?.whole || !p.part });
  }
  return all;
});
const gotOf = (r, t = term()) => cents(given(t).get(r.id)?.sum || 0);
const isPaid = (r, t = term()) => { const x = t && given(t).get(r.id); return !!x && (x.whole || cents(x.sum) >= feeOf(r, t)); };
const leftOf = (r, t) => cents(Math.max(0, feeOf(r, t) - gotOf(r, t)));
const owes = (r, t = term()) => {
  const next = once("to " + t.id, () => inOrder().find((x) => x.starts > t.starts));
  return r.state === "Member" && !isPaid(r, t) && r.ownFee !== 0 && !(next && (r.joined || "") >= next.starts);
};
const who = (is) => rows("members").filter(is);
const paidFor = (t) => who((r) => isPaid(r, t));
const toPay = (t) => who((r) => owes(r, t));
const payers = (t) => who((r) => isPaid(r, t) || owes(r, t));
/** Two leaders who tick the same member at once both keep a payment. The first one counts. */
const twice = (p) => p.ticked && linked("payments", "member", p.member).some((x) => x.ticked && x.term === p.term && (x.createdAt - p.createdAt || (x.id < p.id ? -1 : 1)) < 0 && x.id !== p.id);
const cameIn = (t) => total(linked("payments", "term", t.id), (p) => (twice(p) ? 0 : p.amount));
/** A tick under Fees is a payment of the fee as it is now, or of what is left of it. Taken off, what settled it goes. */
function pay(r) {
  const all = TABLES.payments;
  if (isPaid(r)) {
    // Of parts the last ones go, as many as it takes: they can come to more than the fee.
    const own = paidBy(r).sort((a, b) => (a.paidOn || "").localeCompare(b.paidOn || "") || a.createdAt - b.createdAt), parts = own.filter((p) => p.part), had = own.filter((p) => !p.part);
    while (parts.length && cents(total(parts, (p) => p.amount)) >= feeOf(r)) had.push(parts.pop());
    for (const p of had) all.remove(p.id);
    return undoToast(\`Not paid: \${short(r.name)}\`, () => { for (const p of had) all.restore(p); });
  }
  let p = { member: r.id, term: term().id, amount: leftOf(r), paidOn: today(), ticked: true };
  // Of an example it is one too.
  if (r.demo) all.examples([p = { ...p, id: \`try\${Date.now()}\` }]); else p = all.add(p);
  undoToast(\`Paid: \${short(r.name)}\`, () => all.remove(p.id));
}
function termBar() {
  const all = inOrder(), now = term();
  if (!now) return null;
  const step = (words, to) => {
    const el = button(words, "", () => { picked = to.id; draw(); });
    el.dataset.key = words;
    el.disabled = !to;
    return el;
  };
  const at = all.findIndex((t) => t.id === now.id), left = toPay(now), mails = [...new Set(left.map((r) => r.email).filter(Boolean))], none = left.filter((r) => !r.email).map((r) => r.name);
  const copy = button("Copy emails of those to pay", "", () => navigator.clipboard.writeText(mails.join(", ")).then(() => undoToast(\`Copied \${count(mails.length, "address", "addresses")}\${none.length ? \`. No email for \${none.slice(0, 3).join(", ")}\${none.length > 3 ? \` and \${none.length - 3} more\` : ""}\` : ""}\`)));
  copy.dataset.key = "copy";
  return make("div", "toolbar bar", make("h2", "grow", now.name), ...(mails.length ? [copy] : []), ...(all[1] ? [step("Term before", all[at - 1]), step("Next term", all[at + 1])] : []));
}`),
  fresh: { members: js("() => ({ joined: today() })"), terms: js("() => ({ starts: today(), fee: term()?.fee ?? null })"),
    payments: js('(given) => { const t = TABLES.terms.get(given.term) || term(), m = TABLES.members.get(given.member); return { term: t?.id, amount: m && t ? leftOf(m, t) || feeOf(m, t) : t?.fee ?? null, paidOn: today() }; }') },
  own: { payments: ["ticked"] },
  check: { payments: js('(v) => (v.amount < 0 ? "Give an amount of zero or more." : "")'), members: js('(v) => (v.ownFee < 0 ? "Give a fee of zero or more." : "")'), terms: js('(v) => (v.fee < 0 ? "Give a fee of zero or more." : "")') },
  widget: js(`(own) => {
  const t = term();
  if (!t) return { label: "Members", value: String(own("members").filter((r) => r.state === "Member").length), caption: "No term has been added" };
  const all = own("members").filter((r) => isPaid(r, t) || owes(r, t)), paid = all.filter((r) => isPaid(r, t)).length;
  return { label: \`Paid for \${t.name}\`, progress: { value: paid, max: Math.max(1, all.length) }, caption: all.length > paid ? \`\${all.length - paid} still to pay\` : "Everybody has paid" };
}`),
  reminders: js('(own) => own("terms").map((t) => ({ date: t.starts, set: t.updatedAt, text: `${t.name} begins today. Fees shows who still has to pay.` }))'),
  examples: {
    terms: [
      { id: "e1", name: "Autumn term", starts: on(-110), fee: 40 },
      { id: "e2", name: "Spring term", starts: on(-12), fee: 40 },
    ],
    members: [
      { id: "m1", name: "Zoya Rahman", group: "Juniors", state: "Member", phone: "555 0126", family: "Imran Rahman", joined: on(-300), notes: "Plays the violin." },
      { id: "m2", name: "Oskar Lind", group: "Juniors", state: "Member", phone: "555 0139", email: "lind@mail.example", family: "Maja Lind", joined: on(-300) },
      { id: "m3", name: "Nia Lind", group: "Juniors", state: "Member", phone: "555 0139", email: "lind@mail.example", family: "Maja Lind", joined: on(-90), ownFee: 20, notes: "Half the fee, as a sister." },
      { id: "m4", name: "Beatriz Costa", group: "Seniors", state: "Member", email: "beatriz@mail.example", joined: on(-420), notes: "Keeps the sheet music." },
      { name: "Henry Adeyemi", group: "Seniors", state: "Member", phone: "555 0162", joined: on(-8) },
      { name: "Anja Vogel", group: "Leaders", state: "Member", phone: "555 0190", email: "anja@mail.example", joined: on(-700), ownFee: 0, notes: "Has the key to the hall." },
      { name: "Sam Whitlock", group: "Seniors", state: "Trying it out", phone: "555 0114", joined: on(-3), notes: "Decides after two evenings." },
      { id: "m5", name: "Leila Karimi", group: "Juniors", state: "Left", joined: on(-500), notes: "Moved to another town." },
    ],
    payments: [
      { member: "m4", term: "e1", amount: 40, paidOn: on(-112), how: "Bank transfer" },
      { member: "m1", term: "e1", amount: 40, paidOn: on(-108) },
      { member: "m2", term: "e1", amount: 40, paidOn: on(-105), how: "Cash" },
      { member: "m5", term: "e1", amount: 40, paidOn: on(-104), how: "Cash" },
      { member: "m3", term: "e1", amount: 20, paidOn: on(-88) },
      { member: "m1", term: "e2", amount: 40, paidOn: on(-14) },
      { member: "m4", term: "e2", amount: 40, paidOn: on(-9), how: "Bank transfer" },
    ],
  },
  plan: {
    who: "Someone who keeps the members of a club, a choir, a team, a school group or volunteers, alone or with other leaders.",
    features: ["Add, edit and remove members and terms, with Undo", "Search members by name, group, phone or parent, and filter them by group", "Tick off who has paid for a term; go back to the term before or on to the next one", "Copy the email addresses of whoever still has to pay", "Give a member a fee of their own: half for a brother or sister, 0 for a leader", "Take a fee in parts: mark a payment as a part, and what is left stays to pay", "See how many paid for each term, what came in and what is still to come"],
    rules: ["The term under Fees is the one that goes on now or begins within 30 days, until another is picked", "Only members pay: not somebody who is trying it out or has left, nor whose own fee is 0", "Whoever joined after a term was over does not pay for it", "A tick keeps what the member paid then: a fee that changes later changes no payment", "A payment marked as a part leaves the rest to pay, until the parts come to the fee; one that is not marked settles the term", "What came in: the payments of the term added up"],
    widget: "how many have paid for the term", doneWhen: ["Ticking a member under Fees moves them to Paid and adds their fee to Came in", "Adding a term that begins this month asks every member for it, and who paid the term before stays there"],
  },
};

export const PEOPLE: readonly ReadySpec[] = [jobsearch, rota, lessons, guests, members];
