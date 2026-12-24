// Films about work of many kinds, as an agent writes them with only the guide to go by. Made-up jobs. They keep the scene format and the
// close-ups honest: what one of these cannot say, the kit cannot say.
import type { BoardDoc } from "../src/index";
import { fixtures } from "./boards";

export interface Film { work: string; board: BoardDoc; scenes: unknown[] }
const made = (name: string): BoardDoc => fixtures.find((f) => f.name === name)?.board as unknown as BoardDoc;
const part = (id: string, kind: string, title: string, note?: string) => ({ id, kind, title, ...(note ? { note } : {}) });

export const films: Film[] = [
  {
    work: "finding a bug in an app",
    board: made("crash"),
    scenes: [
      { title: "What goes wrong", show: "map", say: "On cheap phones the app closes when someone opens the order map. It began with version 5.2.", simple: "The app shuts down on some phones.", closeup: { is: "bars", items: { "Version 5.1": 0.2, "Version 5.2": 3.8 }, unit: "%", pick: "Version 5.2" } },
      { title: "How it happens", show: ["photos", "memory"], say: "The map asks for every photo at once, at full size. The phone runs out of memory at the third step.", closeup: { is: "steps", items: ["Open the order map", "The app asks for all 60 photos", "Each photo is unpacked at full size", "Android closes the app"], pick: 3 } },
      { title: "The proof", show: "crash", say: "The crash log names the photo loader, not the map.", code: "java.lang.OutOfMemoryError: Failed to allocate 8294412 bytes\n  at PhotoLoader.decode(PhotoLoader.kt:88)", source: { name: "Crash log, Pixel 4a, Monday 09:12" } },
      { title: "Does it fit?", show: "memory", say: "Sixty large photos need almost twice what a small phone gives an app.", closeup: { is: "bars", items: { "Full-size photos": "480 MB", "Small photos": "38 MB" }, limit: { name: "A small phone gives", at: "256 MB" }, pick: "Small photos" } },
      { title: "The fix", show: "small", say: "Now a photo is made small first, and loaded only when it comes into view.", closeup: { is: "compare", before: ["All 60 photos at once", "Full size, 8 MB each"], after: ["Only the photos in view", "Made small first, 0.6 MB each"], pick: "After" }, weighed: "Asking Android for more memory. It would only move the crash to the next smaller phone." },
      { title: "Still open", show: ["phones", "rate"], say: "I still have to run it on five cheap phones. The real rate is only known after the release." },
    ],
  },
  {
    work: "reviewing a contract",
    board: {
      title: "Office lease", goal: "Know what to change in the lease before you sign it on Friday.",
      picture: { title: "The clauses that matter", parts: [part("notice", "problem", "Notice period", "90 days for both sides."), part("repairs", "problem", "Repairs", "All repairs are for the tenant."), part("rent", "part", "Rent", "It rises 3% a year."), part("deposit", "part", "Deposit", "Three months.")] },
      checks: { items: [{ id: "lawyer", title: "A lawyer has read it", state: "todo" }] },
    } as unknown as BoardDoc,
    scenes: [
      { title: "What a lease holds", say: "The lease is 14 pages, but only four parts of it can cost you money.", closeup: { is: "parts", whole: "The lease", items: { "Money": ["Rent", "Deposit", "Yearly rise"], "Leaving": ["Notice", "Breaking it early"], "The rooms": ["Repairs", "Changes you make"], "The rest": ["Keys", "House rules"] }, pick: "Leaving" } },
      { title: "The notice clause", show: "notice", say: "You could not leave quickly. If the team grows, you would pay for an empty office for three months.", closeup: { is: "quote", text: "Either party may terminate this Agreement at the end of a calendar month by giving the other party not less than ninety (90) days' written notice, sent by registered post to the address stated in Schedule 1.", mark: ["not less than ninety (90) days' written notice", "registered post"], from: "Lease draft, clause 12.2" } },
      { title: "What to ask for", show: ["notice", "repairs"], say: "I would ask for two changes. Both are common for an office of this size.", closeup: { is: "table", columns: ["Clause", "What it says now", "What to ask for"], rows: [["12.2 Notice", "90 days for both sides, by registered post", "30 days for you, 90 for the owner, email is enough"], ["8.1 Repairs", "The tenant pays for all repairs, also the roof and the heating", "The tenant pays for small repairs up to $300 each"]], use: ["What to ask for"] } },
      { title: "The rent", show: "rent", say: "After five years you would pay about $700 more a month.", closeup: { is: "timeline", items: [{ when: "2027", name: "$4,400 a month" }, { when: "2029", name: "$4,668 a month" }, { when: "2032", name: "$5,101 a month", note: "The first year you may end it without a reason" }] } },
      { title: "Not sure", show: "lawyer", say: "I am not a lawyer. Have one read clause 8 before you sign, because the law on repairs differs by state.", more: "Some states do not allow a lease to pass roof repairs to a tenant at all. Then the clause would not count." },
    ],
  },
  {
    work: "planning a product launch",
    board: made("launch"),
    scenes: [
      { title: "The way to March 14", show: ["page", "letter", "launch"], say: "Everything leads to one day. The letter has to go out a week before it.", closeup: { is: "steps", items: { "Feb 10": "Sign-up page is live", "Feb 24": "Four creators post their videos", "Mar 7": "Letter to 9,200 customers", "Mar 14": "The iced tea goes on sale" }, pick: "Mar 7" } },
      { title: "The money", show: "budget", say: "Most of the money goes to people who make videos. $1,800 is not spent yet.", closeup: { is: "parts", whole: "Budget", items: { "Food creators": "$2,400", "Tasting day": "$1,800" }, total: "$6,000" } },
      { title: "No online ads", show: "ads", say: "An ad costs more than the tea earns, so we leave ads out.", closeup: { is: "bars", items: { "One sale through ads costs": 11, "The tea sells for": 9 }, unit: "$" } },
      { title: "The letter", show: "letter", say: "It goes out in groups, so the shop can answer the first questions before the rest arrive.", closeup: { is: "batches", total: "9,200", size: 500, unit: "letters" } },
      { title: "Are we on time?", show: "signups", say: "640 people signed up so far. At this pace we reach about 1,300, so the creators have to bring the rest.", closeup: { is: "bars", items: { "So far": 640, "At this pace": 1300 }, limit: { name: "Goal", at: 1500 }, unit: "sign-ups" } },
    ],
  },
  {
    work: "analysing survey results",
    board: {
      title: "Guest survey", goal: "Know what guests want changed before the summer.",
      picture: { parts: [part("answers", "part", "412 answers", "Out of 2,000 guests we asked."), part("again", "part", "Would they come again?"), part("change", "part", "What changed since spring"), part("words", "part", "What they wrote")], links: [["answers", "again"], ["answers", "change"]] },
      checks: { items: [{ id: "tags", title: "The tags are right", state: "run" }] },
    } as unknown as BoardDoc,
    scenes: [
      { title: "Who answered", show: "answers", say: "One in five guests answered. Unhappy guests answer more often, so read the numbers with care.", closeup: { is: "parts", whole: "Guests we asked", items: { "Answered": 412 }, total: 2000 } },
      { title: "Most would come again", show: "again", say: "Six in ten would come again. Almost a third are not sure, and those are the ones to win.", closeup: { is: "parts", items: { "Would come again": 62, "Not sure": 29, "Would not": 9 }, unit: "%", pick: "Not sure" } },
      { title: "What moved", show: "change", say: "Service went up. The price lost the most, after the rise in April.", closeup: { is: "bars", items: { Service: "+12", Rooms: "+3", Breakfast: "-2", Price: "-8" }, unit: "points since spring" } },
      { title: "In their words", show: "words", say: "Forty people wrote something like this. It is about the extra fees, not about the price of the room.", closeup: { is: "quote", text: "Lovely stay, but **I felt tricked** when parking and towels were added at the end.", from: "Guest, answer 188" } },
      { title: "How I checked", show: "tags", say: "A model put each comment under a topic. I read 60 of them myself to see if it was right.", closeup: { is: "sample", take: 60, oneIn: 20, unit: "comments" }, more: "Two of the 60 were wrong, both about breakfast. I put all breakfast comments right by hand." },
    ],
  },
  {
    work: "writing a report from sources",
    board: made("report"),
    scenes: [
      { title: "The outline", say: "The council reads results first and what it costs last.", closeup: { is: "parts", whole: "Library report", items: [{ name: "Visits", has: ["212,000", "up 9%"] }, { name: "Children", has: ["1,340 in the program"] }, { name: "North branch", has: ["opened in June"] }, { name: "Money and asks", has: ["$140,000 for Sunday hours"] }] } },
      { title: "Where numbers come from", show: "sources", say: "Every number has one source, and I check each against it before you read the report.", closeup: { is: "table", columns: ["Number", "Source", "Checked"], rows: [["212,000 visits", "Door counters", "Yes"], ["1,340 children", "Program sign-up sheet", "Yes"], ["31,000 visits, north", "Branch log, kept by hand", "Not yet"]], pick: "31,000 visits, north" } },
      { title: "A gap in March", show: "gap", say: "The door counter was broken for 11 days. I used last year's days and say so in the report.", simple: "We had to guess eleven days.", weighed: "Leaving the days out. Then March would look like a bad month, and it was not." },
      { title: "What the source says", show: "money", say: "The finance export says the library stayed under its budget. I use its words.", closeup: { is: "quote", quote: "Total operating spend was $3.1 million, 2% below the approved budget.", highlight: "2% below the approved budget", source: "Finance export, page 3" } },
      { title: "Short enough", show: "length", say: "It is at 10 pages with the pictures, so there is room for one more chart.", closeup: { is: "bars", items: { "Pages now": 10, "Without pictures": 7 }, limit: { name: "At most", at: 12 }, unit: "pages" } },
    ],
  },
  {
    work: "planning a trip",
    board: made("trip"),
    scenes: [
      { title: "Three places left", show: ["farm", "lake", "hotel"], say: "Three places fit the budget and the train. The farm costs the least.", closeup: { is: "table", columns: ["Place", "Price", "Train", "Meeting rooms"], rows: [["Farm stay", "$4,100", "2 h 45 min", "Big barn"], ["Lake house", "$5,400", "2 h 10 min", "One, seats 12"], ["City hotel", "$6,900", "50 min", "Two"]], pick: "Farm stay" } },
      { title: "Farm or lake", show: ["farm", "lake"], say: "It comes down to the meetings. At the lake six people would have to stand.", closeup: { is: "compare", options: [{ name: "Farm stay", points: ["Room for all 18 in the barn", "Weak internet", "$1,300 cheaper"] }, { name: "Lake house", points: ["Everyone sleeps on site", "The meeting room seats 12"] }], pick: "Farm stay" } },
      { title: "The first day", show: "farm", say: "The train is the fixed point. Everything else moves around it.", closeup: { is: "steps", items: "09:14 Train leaves\n11:59 Arrive at the village\n12:15 Bus to the farm\n13:00 Lunch in the barn" } },
      { title: "How far to walk", show: "farm", say: "The farm is close enough to walk from the station, the lake house is not.", closeup: { is: "bars", items: { "Farm stay": "800 m", "Lake house": "2,400 m" } } },
      { title: "Your choice", show: "internet", say: "If the owner can bring a mobile router, I would book the farm. I have asked, and there is no answer yet.", diagram: "flowchart LR\n a[Ask the owner] --> b{Router?}\n b -->|yes| c[Farm stay]\n b -->|no| d[Lake house]" },
    ],
  },
  {
    work: "changing a design",
    board: {
      title: "Sign-up", goal: "More people finish signing up, without asking them for less than we need.",
      picture: { parts: [part("now", "part", "The form today", "Seven screens."), part("drop", "problem", "Where people stop", "At the phone number."), part("new", "part", "The new form", "Three screens.")], links: [["now", "drop"], ["drop", "new"]] },
      checks: { items: [{ id: "five", title: "Five people can use it", state: "todo" }] },
    } as unknown as BoardDoc,
    scenes: [
      { title: "Where people stop", show: "drop", say: "Half of the people who start leave at the phone number.", closeup: { type: "chart", items: [{ label: "Start", value: 1000 }, { label: "Email", value: 910 }, { label: "Phone number", value: 440 }, { label: "Done", value: 402 }], unit: "people", pick: "Phone number" } },
      { title: "Before and after", show: ["now", "new"], say: "The new form asks for the phone number later, when there is a parcel to deliver.", compare: { Before: ["Seven screens", "Phone number first", "Password with four rules"], After: ["Three screens", "Phone number at the first order", "A link by email, no password"] } },
      { title: "The new path", show: "new", say: "Each screen asks one thing, and says why.", closeup: { is: "path", steps: [{ title: "Email", detail: "We send a link, so no password is needed" }, { title: "Name", detail: "For the parcel" }, { title: "Done", detail: "They see the shop at once" }] } },
      { title: "Who works on it", show: "new", say: "Three people work at once. More would wait for each other, because they share the same screens.", closeup: { is: "lanes", count: 3, safe: 4, label: "People", into: "New form" } },
      { title: "The test", show: "five", say: "Five people try it on Thursday. With five we find what most people trip over, not the rare cases." },
    ],
  },
];
