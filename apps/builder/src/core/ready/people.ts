// biome-ignore-all lint/suspicious/noTemplateCurlyInString: these strings are pieces of the app's own script, whose template literals run there
// Ready-made apps about people and their time (spec.ts says what each part is): looking for a job, a rota, lessons and a guest list.
import { at, HUE, js, NOTE_LOOK, NOTES, on, type ReadySpec, STYLES } from "./spec";

const jobsearch: ReadySpec = {
  id: "jobsearch", name: "Job search", icon: "deal", style: STYLES.jobsearch,
  description: "Jobs you apply for, how far each one is, and what to do next.",
  tables: {
    applications: { one: "job", many: "jobs", title: "job", fields: { job: "text!", company: "text", stage: "choice: Interested | Applied | Interview | Offer | Closed", nextStep: "text", nextDate: "date", appliedOn: "date", place: "text", advert: "url", about: "long" } },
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
    applications: { sub: js("(r) => line(r.company, r.place)"), quick: ["stage"], facts: ["nextStep", "nextDate", "appliedOn", "advert"], texts: ["about"], lists: [{ table: "notes", by: "application", sort: js('newestFirst("date")'), notes: true }] },
  },
  hues: { Interested: HUE.grey, Applied: HUE.blue, Interview: HUE.violet, Offer: HUE.green, Closed: HUE.grey },
  headline: js(`() => {
  const open = rows("applications").filter((r) => !["Interested", "Closed"].includes(r.stage)).length;
  const talks = rows("applications").filter((r) => r.stage === "Interview").length;
  return line(\`\${open} in progress\`, talks > 0 && count(talks, "interview", "interviews"));
}`),
  helpers: js('const isWaiting = (r) => r.stage !== "Closed" && !!(r.nextDate || r.nextStep);'),
  after: { applications: js('(v, was) => (v.stage && !["Interested", "Closed"].includes(v.stage) && !v.appliedOn && !was.appliedOn ? { appliedOn: today() } : {})') },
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
    features: ["Add, edit and remove jobs, with Undo", "Drag a job to its next stage", "See the next step for each job, late ones first", "Open a job to read about it, open its advert and add dated notes", "Search everything, notes too, and filter by stage"],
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
      top: js('() => rows("shifts").length > 0 && weekStrip((date) => [...new Set(rows("shifts").filter((r) => day(r.starts) === date).sort((a, b) => !!a.person - !!b.person).map((r) => nameOf("people", r.person)))], "No shifts")'),
      about: "every shift from today on, day by day", table: "shifts", keep: js("(r) => daysTo(day(r.starts)) >= 0 && daysTo(day(r.starts)) < 7"),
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
      facts: ["phone"], texts: ["canWork"], lists: [{ table: "shifts", by: "person", sort: js('newestFirst("starts")'), empty: "No shifts yet." }] },
  },
  tones: { "Nobody yet": "hot" },
  hues: { "Nobody yet": HUE.red },
  headline: js(`() => {
  const open = rows("shifts").filter(isOpen).length;
  const now = rows("shifts").filter((r) => r.person && day(r.starts) === today()).map((r) => nameOf("people", r.person));
  return line(now.length ? \`Today: \${few([...new Set(now)])}\` : "Nobody works today", open > 0 && \`\${count(open, "shift needs", "shifts need")} somebody\`);
}`),
  helpers: js(`const isOpen = (r) => !nameOf("people", r.person) && daysTo(day(r.starts)) >= 0;
const hoursWords = (n) => count(Math.round(n * 10) / 10, "hour", "hours");
const endOf = (r) => new Date(new Date(r.starts).getTime() + r.hours * 3600000);
const times = (r) => \`\${clock(r.starts)} to \${clock(endOf(r))}\`;
/** The shifts a person has from today to the seventh day. */
const coming = (person) => linked("shifts", "person", person.id).filter((r) => daysTo(day(r.starts)) >= 0 && daysTo(day(r.starts)) < 7);
/** Another shift the person has at the same time. */
const clash = (v, id) => v.person && linked("shifts", "person", v.person).find((r) => r.id !== id && new Date(r.starts) < endOf(v) && new Date(v.starts) < endOf(r));`),
  fresh: { shifts: js('() => ({ starts: `${inDays(1)}T09:00`, hours: 4 })') },
  check: { shifts: js(`(v, id) => {
  if (!(v.hours > 0 && v.hours <= 24)) return "Give the hours as a number up to 24.";
  const other = clash(v, id);
  return other ? \`\${nameOf("people", v.person)} already has \${other.shift} then, \${times(other)}.\` : "";
}`) },
  widget: js(`(own) => {
  const next = own("shifts").filter((r) => day(r.starts) >= today()).sort(byDate("starts"));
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
    rules: ["A person cannot have two shifts at the same time", "Hours: the sum of the hours of a person's shifts in the next 7 days, today included"],
    widget: "the next shifts with who has them", doneWhen: ["Choosing a person for a shift takes it off Needs somebody and adds its hours to that person"],
  },
};

const lessons: ReadySpec = {
  id: "lessons", name: "Lesson planner", icon: "school", style: STYLES.lessons,
  description: "Your students, the lessons coming up, and what each one works on.",
  tables: {
    students: { one: "student", many: "students", title: "name", fields: { name: "text!", learning: "text", level: "text", contact: "text", goal: "long" } },
    lessons: { one: "lesson", many: "lessons", title: "topic", fields: { student: "link!: students", starts: "datetime!", minutes: "number", topic: "text", practice: "text", howItWent: "long", taught: "yesno" } },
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
    lessons: { sub: js('(r) => line(dateWords(day(r.starts)), clock(r.starts), r.minutes && `${r.minutes} minutes`)'), facts: ["topic", "practice"], texts: ["howItWent"] },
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
      { id: "t4", name: "Mateo Silva", learning: "Singing", level: "First year", contact: "555 0150", goal: "" },
    ],
    lessons: [
      { student: "t1", starts: at(0, "16:00"), minutes: 45, topic: "Left hand of the waltz", practice: "", howItWent: "", taught: false },
      { student: "t2", starts: at(0, "17:00"), minutes: 30, topic: "Changing from G to C", practice: "", howItWent: "", taught: false },
      { student: "t3", starts: at(1, "15:30"), minutes: 60, topic: "Exam piece, second page", practice: "", howItWent: "", taught: false },
      { student: "t4", starts: at(4, "18:00"), minutes: 45, topic: "Breathing", practice: "", howItWent: "", taught: false },
      { student: "t1", starts: at(-7, "16:00"), minutes: 45, topic: "Waltz, first page", practice: "the right hand, slowly", howItWent: "Counts well now. Still rushes the end.", taught: true },
      { student: "t3", starts: at(-6, "15:30"), minutes: 60, topic: "Scales", practice: "A flat major", howItWent: "", taught: true },
    ],
  },
  plan: {
    who: "Someone who teaches people one at a time or in small groups: music, a language, sport or school subjects.",
    features: ["Add, edit and remove students and lessons, with Undo", "See the lessons coming up by day, and a month on a calendar; press a day to add one", "Tick a lesson off when it is over, and write what to practise and how it went", "Open a student to see their goal, next lesson and everything they worked on"],
    rules: ["A lesson that is over and not ticked off stays at the top of Coming up", "The next lesson of a student is the soonest one from today that is not taught"],
    widget: "the next lessons with their time", doneWhen: ["Ticking off a lesson moves it from Coming up to Taught; Undo brings it back"],
  },
};

const guests: ReadySpec = {
  id: "guests", name: "Guest list", icon: "ticket", style: STYLES.guests,
  description: "Who is invited, who is coming, what they eat and where they sit.",
  tables: {
    guests: { one: "guest", many: "guests", title: "name", fields: { name: "text!", howMany: "number", reply: "choice: No answer yet | Coming | Not coming", table: "link: tables", food: "text", contact: "text", notes: "long", arrived: "yesno" }, labels: { arrived: "they are here" } },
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
    tables: { figures: js('(r) => [["Seated", heads(seated(r)), "people"], ...(r.seats === null ? [] : [["Seats left", Math.max(0, r.seats - heads(seated(r))), `of ${r.seats}`]])]'), facts: [], texts: [], lists: [{ table: "guests", by: "table", sort: js('byName("name")'), empty: "Nobody sits here yet." }] },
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

export const PEOPLE: readonly ReadySpec[] = [jobsearch, rota, lessons, guests];
