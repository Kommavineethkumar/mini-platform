// biome-ignore-all lint/suspicious/noTemplateCurlyInString: these strings are pieces of the app's own script, whose template literals run there
// Ready-made apps for looking after things (spec.ts says what each part is): what people report, visits, plants and goals.
import { HUE, js, NOTE_LOOK, NOTES, on, type ReadySpec, STYLES } from "./spec";

const feedback: ReadySpec = {
  id: "feedback", name: "Bugs and feedback", icon: "chat", style: STYLES.feedback,
  description: "What people tell you is broken or missing, and how many asked for it.",
  tables: {
    reports: { one: "report", many: "reports", title: "title", labels: { photo: "Photos" }, fields: { title: "text!", kind: "choice: Problem | Idea | Question", status: "choice: New | Looking at it | Planned | Done | Not now", timesAsked: "number", part: "text", from: "text", details: "long", photo: "files" } },
    notes: NOTES("report"),
  },
  main: "reports",
  views: {
    open: { kind: "list", label: "Open", about: "everything not finished, what most people asked for first", table: "reports", keep: js("isOpen"), search: js("(r) => [r.title, r.part, r.from, r.details]"),
      filters: { Kind: js("(r) => r.kind"), Part: js("(r) => r.part") }, sort: js("mostAsked"), empty: ["Nothing to look at", "Add what somebody told you, in their words."] },
    board: { kind: "board", label: "Board", about: "every report by its status; drag one to move it", table: "reports", by: "status", sort: js("mostAsked"), sub: js('(r) => line(r.kind, r.timesAsked > 1 && `asked ${r.timesAsked} times`)'), empty: ["Nothing here yet", "Add what somebody told you, in their words."] },
    closed: { kind: "list", label: "Finished", about: "what is done or will not be done", table: "reports", keep: js("(r) => !isOpen(r)"), search: js("(r) => [r.title, r.part, r.from, r.details]"), sort: js("(a, b) => b.updatedAt - a.updatedAt"), empty: ["Nothing finished yet", "A report moves here when its status is Done or Not now."] },
  },
  show: {
    reports: { lead: js("(r) => mark(r.kind)"), sub: js("(r) => line(r.kind, r.part, r.from && `from ${r.from}`)"), tag: js("(r) => r.status"), done: js("(r) => !isOpen(r)"), steps: { field: "timesAsked", more: "One more asked" } },
    notes: NOTE_LOOK,
  },
  pages: {
    reports: { sub: js("(r) => line(r.kind, `added ${dateWords(dayOf(new Date(r.createdAt)))}`)"), quick: ["status"], facts: ["part", "from", ["Asked", js('count(r.timesAsked || 0, "time", "times")')]], texts: ["details", "photo"], lists: [{ table: "notes", by: "report", sort: js('newestFirst("date")'), notes: true }] },
  },
  hues: { New: HUE.violet, "Looking at it": HUE.amber, Planned: HUE.blue, Done: HUE.green, "Not now": HUE.grey, Problem: HUE.red, Idea: HUE.amber, Question: HUE.blue },
  marks: { Problem: "warn", Idea: "idea", Question: "chat" },
  headline: js(`() => {
  const open = rows("reports").filter(isOpen);
  const broken = open.filter((r) => r.kind === "Problem").length;
  return line(\`\${open.length} open\`, broken > 0 && count(broken, "problem", "problems"));
}`),
  helpers: js(`const isOpen = (r) => r.status !== "Done" && r.status !== "Not now";
const mostAsked = (a, b) => (b.timesAsked || 0) - (a.timesAsked || 0) || b.createdAt - a.createdAt;`),
  fresh: { reports: js("() => ({ timesAsked: 1 })") },
  widget: js(`(own) => {
  const open = own("reports").filter(isOpen).sort(mostAsked);
  return open.length
    ? { label: "Asked for most", caption: \`\${open.length} open\`, items: open.map((r) => ({ title: r.title, subtitle: r.status, badge: String(r.timesAsked || 1), table: "reports", record: r.id })) }
    : { label: "Open reports", value: "0", caption: "Nothing to look at" };
}`),
  examples: {
    reports: [
      { id: "f1", title: "The booking page forgets the date when I go back", kind: "Problem", status: "Looking at it", timesAsked: 7, part: "Booking", from: "Priya Nair", details: "On a phone. Pick a date, go on, go back: the date is empty again." },
      { id: "f2", title: "Pay by bank transfer", kind: "Idea", status: "Planned", timesAsked: 12, part: "Paying", from: "", details: "Mostly from people who book for a group." },
      { id: "f3", title: "A larger map with the bus stops", kind: "Idea", status: "New", timesAsked: 3, part: "How to find us", from: "Tomasz Nowak", details: "" },
      { id: "f4", title: "Can I bring my own food?", kind: "Question", status: "New", timesAsked: 5, part: "House rules", from: "Several guests", details: "Put the answer on the page about the house." },
      { id: "f5", title: "The door code did not come by text", kind: "Problem", status: "Done", timesAsked: 2, part: "Booking", from: "Elif Yilmaz", details: "" },
      { id: "f6", title: "A page in every language", kind: "Idea", status: "Not now", timesAsked: 1, part: "", from: "", details: "" },
    ],
    notes: [{ report: "f1", date: on(-1), text: "It happens only when the page is opened from the email." }],
  },
  plan: {
    who: "Someone who hears what is wrong or missing in a product, a place or a service, and decides what comes first.",
    features: ["Add, edit and remove reports, with Undo", "Press + when one more person asks for the same thing", "See what most people asked for first, and drag a report to another status", "Open a report for its details, its photos and dated notes", "Search everything, and filter by kind or part"],
    rules: ["Open means the status is not Done and not Not now", "Order: how many asked, then the newest"],
    widget: "what most people asked for", doneWhen: ["Pressing + on a report raises its number by one and moves it up when it passes another"],
  },
};

const visits: ReadySpec = {
  id: "visits", name: "Site visits", icon: "camera", style: STYLES.visits,
  description: "Visits to each place with photos, what you found, and what has to be fixed.",
  tables: {
    places: { one: "place", many: "places", title: "place", labels: { checkEvery: "Check every (days)" }, fields: { place: "text!", address: "text", contact: "text", checkEvery: "number", notes: "long" } },
    visits: { one: "visit", many: "visits", title: "name", labels: { whatISaw: "What I saw" }, fields: { name: "text", place: "link!: places", date: "date!", by: "text", result: "choice: All fine | Something to fix | Not safe | Planned", whatISaw: "long", photos: "files" } },
    fixes: { one: "repair", many: "repairs", title: "what", fields: { what: "text!", place: "link!: places", who: "text", due: "date", details: "long", photos: "files", state: "choice: To fix | Sent back | To check | Done", checkedBy: "text", visit: "link: visits", repeats: "repeat: due | checkedBy | visit" } },
  },
  main: "visits",
  views: {
    fixes: { kind: "list", label: "To fix", about: "what has to be fixed at every place, late ones first, and what waits to be signed off", table: "fixes", keep: js('(r) => r.state !== "Done"'), search: js('(r) => [r.what, r.who, nameOf("places", r.place), r.details]'),
      filters: { Place: js('(r) => nameOf("places", r.place)'), Person: js("(r) => r.who") }, sort: js('(a, b) => over(b) - over(a) || byDate("due")(a, b)'), group: js('(r) => (over(r) ? "To check" : dueGroup(r.due))'), empty: ["Nothing to fix", "Add what you find on a visit, with who fixes it and by when."] },
    visits: { kind: "list", label: "Visits", about: "every visit, planned or done, the newest first", table: "visits", search: js('(r) => [nameOf("places", r.place), r.by, r.whatISaw]'),
      filters: { Result: js("(r) => r.result") }, sort: js('newestFirst("date")'), group: js('(r) => (planned(r) ? "Planned" : written(asDate(r.date), { month: "long", year: "numeric" }))'), empty: ["No visits yet", "Add one while you are there, with photos."] },
    places: { kind: "list", label: "Places", cards: true, about: "each place with its last visit, and when the next one is due", table: "places", search: js("(r) => [r.place, r.address, r.contact]"), sort: js('byName("place")'), empty: ["No places yet", "Add a building, a machine or a shop you look after."] },
  },
  show: {
    places: { lead: js("(r) => mark(\"\", r.place)"), sub: js('(r) => { const last = lastOf(r); return line(last ? `Last visit ${dateWords(last.date)}` : "No visit yet", openAt(r) > 0 && `${openAt(r)} to fix`); }'), tag: js('(r) => { const v = lastOf(r), found = linked("fixes", "place", r.id).filter((x) => x.visit && x.state !== "Done"); return found[0] ? ([v, ...found.map((x) => TABLES.visits.get(x.visit))].some((x) => x?.result === "Not safe") ? "Not safe" : "Something to fix") : linked("fixes", "visit", v?.id)[0] ? "All fine" : v?.result || ""; }'), due: js("nextVisit") },
    visits: { lead: js("(r) => leaf(r.date)"), title: js('(r) => `${nameOf("places", r.place)}, ${dateWords(r.date)}`'), sub: js('(r) => line(r.by, r.photos.length && count(r.photos.length, "photo", "photos"))'), tag: js("(r) => r.result") },
    fixes: { lead: js("(r) => face(r.who)"), sub: js('(r, from) => line(from !== "places" && nameOf("places", r.place), r.who || "nobody yet", often(r.repeats))'), due: js("(r) => r.due"), tag: js('(r) => (r.state === "To fix" ? "" : r.state)'), done: js("over"), tick: js('(r) => ({ state: over(r) ? "To fix" : named() ? "To check" : "Done" })'), tickWord: "Fixed" },
  },
  pages: {
    places: { sub: js("(r) => r.address"), facts: ["contact", ["Next visit", js("line(dateWords(nextVisit(r)), plannedAt(r)?.by)")]], texts: ["notes"],
      lists: [{ table: "fixes", by: "place", sort: js('(a, b) => over(a) - over(b) || byDate("due")(a, b)'), empty: "Nothing to fix here." }, { table: "visits", by: "place", sort: js('newestFirst("date")'), empty: "No visit yet." }] },
    visits: { sub: js("(r) => r.by"), quick: ["result"], facts: [], texts: ["whatISaw", "photos"], lists: [{ table: "fixes", by: "visit", stays: true, sort: js('byDate("due")'), empty: "Nothing to fix." }] },
    fixes: { sub: js('(r) => line(r.state, nameOf("places", r.place), often(r.repeats))'), facts: ["who", "due", "checkedBy"], texts: ["details", "photos"],
      acts: js('(r) => (r.state === "To check" ? [["Sign off", { state: "Done" }], ["Send back", { state: "Sent back" }, true]] : r.state === "Done" ? [] : [["Fixed", SHOW.fixes.tick(r)]])') },
  },
  hues: { "All fine": HUE.green, "Something to fix": HUE.amber, "Not safe": HUE.red, Planned: HUE.blue, "Sent back": HUE.red, "To check": HUE.violet, Done: HUE.green },
  headline: js(`() => {
  const all = rows("fixes"), check = all.filter((r) => r.state === "To check").length, due = rows("places").filter((p) => daysTo(nextVisit(p)) <= 7).length;
  return line(\`\${all.filter((r) => !over(r)).length} to fix\`, check && \`\${check} to check\`, \`\${count(due, "visit", "visits")} due this week\`);
}`),
  // Said here and not in the page, which is close to the usual size. `named`: your name, once the app is shared. `nextVisit`: the day
  // planned, or the last visit and the days between two.
  helpers: js(`const named = () => mini.people?.().find((p) => p.me)?.name || "";
const over = (r) => r.state === "To check" || r.state === "Done";
const planned = (v) => v.result === "Planned";
const visitsTo = (place) => linked("visits", "place", place.id).sort(newestFirst("date"));
const lastOf = (place) => visitsTo(place).find((v) => !planned(v));
const plannedAt = (place) => { const last = lastOf(place)?.date || ""; return visitsTo(place).findLast((v) => planned(v) && v.date > last); };
const openAt = (place) => linked("fixes", "place", place.id).filter((r) => !over(r)).length;
function nextVisit(place) {
  const next = plannedAt(place)?.date, last = lastOf(place)?.date;
  if (next || !place.checkEvery) return next;
  return last ? dayOf(new Date(+asDate(last) + place.checkEvery * 86400000)) : today();
}`),
  fresh: { visits: js("() => ({ date: today(), by: named() })"), places: js("() => ({ checkEvery: 30 })"), fixes: js('(given) => ({ place: TABLES.visits.get(given.visit)?.place })') },
  check: {
    visits: js('(v) => (daysTo(v.date) > 0 && !planned(v) ? "That day is still to come: pick Planned." : "")'),
  },
  own: { visits: ["name"], fixes: ["checkedBy"] },
  after: { visits: js('(v, was) => ({ name: `${nameOf("places", v.place || was.place)}, ${dateWords(v.date || was.date)}` })'), fixes: js('(v, was) => (!v.state || v.state === was.state ? {} : { checkedBy: v.state === "Done" ? named() : "" })') },
  widget: js(`(own) => {
  const open = own("fixes").filter((r) => !over(r)).sort(byDate("due"));
  return { label: "To fix", ...(open.length ? { caption: count(open.length, "thing", "things"), items: open.map((r) => glance(r.what, nameOf("places", r.place), r.due, "fixes", r.id)) } : { value: "0", caption: "All places are fine" }) };
}`),
  reminders: js('(own) => [...own("places").filter(nextVisit).map((p) => ({ date: nextVisit(p), set: lastOf(p)?.updatedAt || p.updatedAt, text: `Time to visit ${p.place}` })), ...own("fixes").filter((r) => !over(r) && r.due).map((r) => ({ date: r.due, set: r.updatedAt, text: `To fix by today: ${line(r.what, nameOf("places", r.place))}` }))]'),
  examples: {
    places: [
      { id: "v1", place: "Mill lane playground", address: "Mill lane 8", contact: "Liam, the caretaker", checkEvery: 14 },
      { id: "v2", place: "Community hall", address: "Market 1", contact: "Amara Okafor", checkEvery: 30 },
      { id: "v3", place: "Riverside flats", address: "Quay street 20", checkEvery: 90 },
    ],
    visits: [
      { place: "v1", date: on(-11), by: "Jonas", result: "Something to fix", whatISaw: "One swing has a worn chain." },
      { place: "v2", date: on(-32), by: "Mei", result: "All fine", whatISaw: "Lights and fire exits checked." },
      { place: "v3", date: on(-20), by: "Jonas", result: "Not safe", whatISaw: "A stair rail is loose." },
      { place: "v2", date: on(1), by: "Mei", result: "Planned" },
    ],
    fixes: [
      { what: "Change the swing's chain", place: "v1", who: "Liam", due: on(2) },
      { what: "Screw the stair rail back on", place: "v3", who: "Tomasz", due: on(-1), state: "To check" },
      { what: "Test the smoke alarms", place: "v2", who: "Amara", due: on(9), repeats: "Every month" },
    ],
  },
  plan: {
    who: "Someone who checks places regularly: buildings, playgrounds, rented homes, machines or shops.",
    features: ["Add, edit and remove places, visits and things to fix, with Undo", "Plan a visit, or write one down with its result, its photos and what has to be fixed", "See what still has to be fixed everywhere, late ones first, and tick it off", "In a team somebody signs off what is fixed, or sends it back", "Open a place for its next visit, its visits and what is still to fix there", "Let work come back every week, month or year"],
    rules: ["What is fixed waits under To check until it is signed off; in an app that is not shared it is done at once", "The next visit: the one that is planned, else the last one plus the days under Check every", "A place that was never visited is due today"],
    widget: "what still has to be fixed, soonest first", doneWhen: ["Adding a visit today to a place that is checked every 14 days moves its next visit to 14 days from now"],
  },
};

const plants: ReadySpec = {
  id: "plants", name: "Plant care", icon: "plant", style: STYLES.plants,
  description: "Your plants, which ones need water today, and what each one likes.",
  tables: {
    plants: { one: "plant", many: "plants", title: "name", labels: { photo: "Photos" }, fields: { name: "text!", where: "text", waterEvery: "number!", lastWatered: "date", light: "choice: Bright | Some shade | Shade", care: "long", photo: "files" } },
    notes: NOTES("plant"),
  },
  main: "plants",
  views: {
    today: { kind: "list", label: "Water next", about: "the plants to water now and in the next days; tick one when it is watered", table: "plants", keep: js("(r) => daysTo(waterOn(r)) <= 3"), search: js("(r) => [r.name, r.where]"),
      sort: js("(a, b) => waterOn(a).localeCompare(waterOn(b)) || byName(\"name\")(a, b)"), group: js('(r) => (daysTo(waterOn(r)) <= 0 ? "Water now" : "Next 3 days")'), empty: ["Nothing needs water", "Plants show here three days before they need it."] },
    all: { kind: "list", label: "All plants", cards: true, about: "every plant by where it stands", table: "plants", search: js("(r) => [r.name, r.where, r.care]"), filters: { Light: js("(r) => r.light") }, order: { Light: ["Bright", "Some shade", "Shade"] },
      sort: js('(a, b) => (a.where || "~").localeCompare(b.where || "~") || byName("name")(a, b)'), group: js('(r) => r.where || "No place yet"'), empty: ["No plants yet", "Add one, with how many days it can wait for water."] },
  },
  show: {
    plants: { lead: js("(r) => mark(r.light)"), sub: js('(r) => line(r.where, !r.lastWatered ? "not watered yet" : daysTo(r.lastWatered) >= -1 ? `watered ${nearWords(r.lastWatered).toLowerCase()}` : `watered ${dateWords(r.lastWatered)}`)'), due: js("waterOn"), done: js("() => false"), tick: js("() => ({ lastWatered: today() })"), tickWord: "Watered" },
    notes: NOTE_LOOK,
  },
  pages: {
    plants: { sub: js("(r) => r.where"), figures: js('(r) => [["Next water", nearWords(waterOn(r)), `every ${count(r.waterEvery, "day", "days")}`]]'), facts: ["light", "lastWatered"], texts: ["care", "photo"], lists: [{ table: "notes", by: "plant", sort: js('newestFirst("date")'), notes: true }] },
  },
  hues: { Bright: HUE.amber, "Some shade": HUE.green, Shade: HUE.indigo },
  marks: { Bright: "sun", "Some shade": "plant", Shade: "moon" },
  headline: js(`() => {
  const now = rows("plants").filter((r) => daysTo(waterOn(r)) <= 0).length;
  return now ? \`\${count(now, "plant needs", "plants need")} water today\` : "Nothing needs water today";
}`),
  helpers: js(`/** The day a plant needs water: the last time, plus the days it can wait. */
function waterOn(r) {
  if (!r.lastWatered) return today();
  const d = asDate(r.lastWatered);
  d.setDate(d.getDate() + r.waterEvery);
  return dayOf(d);
}`),
  fresh: { plants: js("() => ({ waterEvery: 7, lastWatered: today() })") },
  check: { plants: js('(v) => (v.waterEvery >= 1 && v.waterEvery <= 365 ? "" : "Give the days between watering, from 1 to 365.")') },
  widget: js(`(own) => {
  const next = own("plants").sort((a, b) => waterOn(a).localeCompare(waterOn(b)));
  return next.length
    ? { label: "Water next", items: next.map((r) => glance(r.name, r.where, waterOn(r), "plants", r.id)) }
    : { label: "Water next", value: "Nothing", caption: "No plants yet" };
}`),
  reminders: js('(own) => own("plants").map((r) => ({ date: waterOn(r), set: r.updatedAt, text: `Water ${line(r.name, r.where)} today` }))'),
  examples: {
    plants: [
      { id: "w1", name: "Monstera", where: "Living room", waterEvery: 7, lastWatered: on(-7), light: "Some shade", care: "Wipe the leaves once a month. Likes a pole to climb." },
      { id: "w2", name: "Basil", where: "Kitchen", waterEvery: 2, lastWatered: on(-3), light: "Bright", care: "Pick from the top, so it grows wide." },
      { id: "w3", name: "Aloe vera", where: "Kitchen", waterEvery: 21, lastWatered: on(-19), light: "Bright", care: "Better too dry than too wet." },
      { id: "w4", name: "Peace lily", where: "Bedroom", waterEvery: 5, lastWatered: on(-4), light: "Shade", care: "Hangs its leaves when it is thirsty." },
      { id: "w5", name: "Tomatoes", where: "Balcony", waterEvery: 1, lastWatered: on(-1), light: "Bright", care: "Water in the morning, at the roots." },
      { id: "w6", name: "Orchid from Rosa", where: "Bedroom", waterEvery: 10, lastWatered: on(-2), light: "Some shade", care: "" },
    ],
    notes: [
      { plant: "w1", date: on(-20), text: "New pot, one size larger." },
      { plant: "w6", date: on(-9), text: "First new flower." },
    ],
  },
  plan: {
    who: "Someone with plants at home, on a balcony or in a garden, who sometimes forgets one.",
    features: ["Add, edit and remove plants, with Undo", "See which plants need water now and in the next 3 days; tick one when it is watered", "Open a plant for what it likes, its photos and dated notes", "Search plants and filter them by light"],
    rules: ["Next water: the day it was last watered plus the days under Water every", "A plant that was never watered needs water today"],
    widget: "which plants to water next", doneWhen: ["Ticking a plant that is watered every 7 days moves it to 7 days from now; Undo puts it back"],
  },
};

const goals: ReadySpec = {
  id: "goals", name: "Goals", icon: "target", style: STYLES.goals,
  description: "What you want to reach this quarter, measured by a few key results.",
  tables: {
    goals: { one: "goal", many: "goals", title: "goal", fields: { goal: "text!", quarter: "text!", who: "text", why: "long" } },
    results: { one: "key result", many: "key results", title: "result", fields: { result: "text!", goal: "link!: goals", now: "number", target: "number!", start: "number", unit: "text", who: "text" }, labels: { start: "Where it began, if not at 0" } },
    notes: NOTES("goal"),
  },
  main: "goals",
  views: {
    now: { kind: "list", label: "This quarter", about: "the goals of this quarter and how far each one is", table: "goals", keep: js("(r) => r.quarter === quarterOf()"), search: js('(r) => [r.goal, r.who, r.why, ...linked("results", "goal", r.id).map((k) => k.result)]'),
      filters: { Person: js("(r) => r.who") }, sort: js("(a, b) => a.createdAt - b.createdAt"), empty: ["No goals for this quarter", "Add one, then how you will know that you reached it."] },
    results: { kind: "list", label: "Key results", about: "every key result of this quarter; press one to write down where it stands", table: "results", keep: js('(r) => TABLES.goals.get(r.goal)?.quarter === quarterOf()'), search: js("(r) => [r.result, r.who]"),
      filters: { Person: js("(r) => r.who") }, sort: js("(a, b) => share(a) - share(b)"), group: js('(r) => nameOf("goals", r.goal)'), empty: ["No key results yet", "Open a goal and add what you will measure."] },
    all: { kind: "list", label: "All goals", about: "goals of every quarter, the newest first", table: "goals", search: js("(r) => [r.goal, r.who, r.why]"), filters: { Quarter: js("(r) => r.quarter"), Person: js("(r) => r.who") },
      sort: js("(a, b) => b.quarter.localeCompare(a.quarter) || a.createdAt - b.createdAt"), group: js("(r) => quarterWords(r.quarter)"), empty: ["No goals yet", "Add the first one, then how you will know that you reached it."] },
  },
  show: {
    goals: { lead: js("(r) => ring(along(r))"), sub: js('(r) => line(r.who, count(linked("results", "goal", r.id).length, "key result", "key results"))') },
    results: { sub: js('(r) => line(r.start ? `${amount(r.now || 0)}${r.unit ? ` ${r.unit}` : ""}, from ${amount(r.start)} to ${amount(r.target)}` : `${amount(r.now || 0)} of ${amount(r.target)}${r.unit ? ` ${r.unit}` : ""}`, r.who)'), side: js("(r) => percent(share(r))"), bar: js("share") },
    notes: NOTE_LOOK,
  },
  pages: {
    goals: { sub: js("(r) => line(quarterWords(r.quarter), r.who)"), figures: js('(r) => [["So far", percent(along(r)), count(linked("results", "goal", r.id).length, "key result", "key results")], ...(r.quarter === quarterOf() ? [["Time left", count(daysLeft(), "day", "days"), "in this quarter"]] : [])]'), facts: [], texts: ["why"],
      lists: [{ table: "results", by: "goal", sort: js("(a, b) => a.createdAt - b.createdAt"), empty: "No key results yet. Add what you will measure, with its target." }, { table: "notes", by: "goal", sort: js('newestFirst("date")'), notes: true }] },
  },
  headline: js(`() => {
  const now = rows("goals").filter((r) => r.quarter === quarterOf());
  return line(quarterWords(quarterOf()), now.length > 0 && \`\${percent(total(now, along) / now.length)} so far\`, \`\${count(daysLeft(), "day", "days")} left\`);
}`),
  helpers: js(`/** The quarter a day is in, like "2027 Q1". It sorts as text. */
const quarterOf = (date = today()) => \`\${date.slice(0, 4)} Q\${Math.ceil(Number(date.slice(5, 7)) / 3)}\`;
/** "2027 Q1" as "January to March 2027". */
function quarterWords(q) {
  const month = (n) => new Date(Number(q.slice(0, 4)), n, 1).toLocaleDateString(undefined, { month: "long" });
  const first = (Number(q.slice(-1)) - 1) * 3;
  return \`\${month(first)} to \${month(first + 2)} \${q.slice(0, 4)}\`;
}
const daysLeft = () => { const q = quarterOf(); return daysTo(dayOf(new Date(Number(q.slice(0, 4)), Number(q.slice(-1)) * 3, 0))); };
/** How far a key result is on its way from where it began to its target, from 0 to 1, up or down, and a goal: the average of its key results. */
const share = (r) => { const from = r.start || 0, way = r.target - from; return way ? Math.max(0, Math.min(1, ((r.now || 0) - from) / way)) : 0; };
const along = (goal) => { const all = linked("results", "goal", goal.id); return all.length ? total(all, share) / all.length : 0; };
/** 100% only once it is reached. */
const percent = (n) => \`\${n < 1 ? Math.min(99, Math.round(n * 100)) : 100}%\`;
const amount = (n) => n.toLocaleString();`),
  fresh: { goals: js("() => ({ quarter: quarterOf() })"), results: js("() => ({ now: 0 })") },
  check: { goals: js('(v) => (/^\\d{4} Q[1-4]$/.test(v.quarter.trim()) ? "" : `Write the quarter like ${quarterOf()}.`)'), results: js(`(v, id) => {
      const none = (v.start ?? null) === null;
      if (v.target === (v.start || 0)) return none ? "Give a target above zero, or write where it began if it should go down." : "Give a target that is not where it began.";
      return !id && none && v.now > v.target ? "This is past its target already. If it should go down, write where it began. If not, write 0 there." : "";
    }`) },
  widget: js(`(own) => {
  const now = own("goals").filter((r) => r.quarter === quarterOf());
  return now.length
    ? { label: "This quarter", items: now.map((r) => ({ title: r.goal, subtitle: r.who, badge: percent(along(r)), table: "goals", record: r.id })) }
    : { label: "This quarter", value: "0", caption: "No goals yet" };
}`),
  examples: {
    goals: [
      { id: "q1", goal: "More people come back a second time", quarter: js("quarterOf()"), who: "Sofia", why: "A guest who comes back costs us nothing to find." },
      { id: "q2", goal: "Answer every message on the same day", quarter: js("quarterOf()"), who: "Kwame", why: "Late answers are what people complain about most." },
      { id: "q3", goal: "Learn enough Spanish to help guests", quarter: js("quarterOf()"), who: "Mei", why: "" },
      { id: "q4", goal: "Open on Sundays", quarter: js("quarterOf(inDays(-92))"), who: "Sofia", why: "" },
    ],
    results: [
      { result: "Guests who book again", goal: "q1", now: 34, target: 50, unit: "guests", who: "Sofia" },
      { result: "Thank-you letters sent", goal: "q1", now: 120, target: 150, unit: "letters", who: "Liam" },
      { result: "Messages answered the same day", goal: "q2", now: 81, target: 95, unit: "percent", who: "Kwame" },
      { result: "Answers written down for everyone", goal: "q2", now: 6, target: 20, unit: "answers", who: "Noor" },
      { result: "Lessons done", goal: "q3", now: 9, target: 24, unit: "lessons", who: "Mei" },
      { result: "Sundays open", goal: "q4", now: 12, target: 12, unit: "Sundays", who: "Sofia" },
    ],
    notes: [{ goal: "q1", date: on(-6), text: "The letters work. Three people brought theirs with them." }],
  },
  plan: {
    who: "A small team or one person who sets a few goals each quarter and wants to see how they go.",
    features: ["Add, edit and remove goals and key results, with Undo", "See this quarter's goals with how far each one is and the days left", "Press a key result to write down where it stands now", "Open a goal for why it matters, its key results and dated notes", "Look back at the goals of earlier quarters"],
    rules: ["A key result is as far as now is on the way from where it began, or 0, to its target, up or down, at most 100%", "A goal is as far as the average of its key results"],
    widget: "this quarter's goals with how far each one is", doneWhen: ["Setting a key result from 5 to 10 of 10 raises it to 100% and its goal with it", "A key result that began at 40 with a target of 10 is at 50% when it stands at 25"],
  },
};

export const UPKEEP: readonly ReadySpec[] = [feedback, visits, plants, goals];
