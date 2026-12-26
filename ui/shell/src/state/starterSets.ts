// Starter sets (docs/design/project-starters.md): a small, ready set of first items for a team's empty workspace or project, and the
// plan it makes for one name and one day. Pure: the sets are data, a day is counted from the one the person picks, and nothing here
// reads the screen or the team. `starters.ts` makes what a plan says; `starterValues.ts` writes it the way each app keeps it.
//
// In a set's words `{name}` is what the person typed and `{date}` the day they picked.
/** How a meeting comes back, in Schedule's words for it. */
export type SetRepeat = "daily" | "weekdays" | "weekly" | "monthly" | "yearly";
/** `day` counts from the day the person picks: -2 is two days before it. Days before it that fall on a weekend move to the Friday. A task a team saved without a day has null. */
export interface SetTask { title: string; notes?: string; day: number | null; /** Linked to the canvas too, not only to the first note. */ canvas?: true }
export interface SetNote { title: string; text: string }
export interface SetEvent { title: string; kind: "meeting" | "brainstorm" | "build" | "review"; day: number; minutes: number; notes?: string; repeat?: SetRepeat; every?: number; /** A series that starts next week and ends by the day picked. */ upTo?: true;
  // What a team's own set says as well (shapeOf.ts).
  /** When it starts, in minutes after midnight; ten in the morning otherwise. */ at?: number;
  /** The weekday a weekly series is on, Sunday 0. */ weekday?: number;
  /** How many times it happens. */ count?: number;
  /** The last day of the series, counted like `day`. */ endDay?: number }
export interface SetBoard { title: string; columns: { title: string; stickies: string[] }[] }
/** One of the first steps for everybody new. `note`: which of the set's notes it opens. */
export interface SetStep { text: string; note?: number }
/** Something people will need to ask about. Who looks after it is chosen when the set is used. */
export interface SetTopic { topic: string; covers?: string }
export interface StarterSet {
  id: string;
  name: string;
  /** One line under its name. */
  blurb: string;
  nameLabel: string;
  dateLabel: string;
  /** Days from today the date starts out at. */
  dateIn: number;
  tasks: SetTask[];
  /** The first note is the one the tasks link to and the team shelf keeps. */
  notes: SetNote[];
  events: SetEvent[];
  board?: SetBoard;
  /** What everybody new does first here. */
  steps?: SetStep[];
  /** What people will ask about: who looks after each is chosen when the set is used. */
  topics?: SetTopic[];
}

export const STARTER_SETS: readonly StarterSet[] = [
  {
    id: "launch", name: "A launch", blurb: "From agreeing what is in it to looking back", nameLabel: "What are you launching?", dateLabel: "Launch day", dateIn: 28,
    tasks: [
      { title: "Agree what is in and what is not", day: -21 },
      { title: "Decide who does what", day: -20, canvas: true },
      { title: "Try it with five people", day: -12, notes: "Watch them use it. Write down where they stop." },
      { title: "Write the announcement", day: -10 },
      { title: "Fix what the five people found", day: -5 },
      { title: "Check that everything is ready", day: -2 },
      { title: "Launch {name}", day: 0 },
      { title: "Look back on the launch", day: 7 },
    ],
    notes: [
      { title: "{name} launch brief", text: "Launch day: {date}\n\n## Who it is for\n\n\n## What changes for them\n\n\n## In this launch\n- \n\n## Not in this launch\n- \n\n## How we know it worked\n- " },
      { title: "{name} launch day", text: "What happens on {date}, in order. The why is in [[{name} launch brief]].\n\n- [ ] Turn it on\n- [ ] Check it as a new person would see it\n- [ ] Send the announcement\n- [ ] Watch what people say for the first hours\n\n## If something goes wrong\nWho decides: \nHow we turn it off: " },
    ],
    events: [
      { title: "{name} check-in", kind: "meeting", day: 0, minutes: 30, repeat: "weekly", upTo: true, notes: "What moved, what is stuck, what is next. Go through the board together." },
      { title: "Ready to launch {name}?", kind: "review", day: -2, minutes: 45, notes: "Go through the launch day note. Leave with a yes or a new date." },
      { title: "Look back on {name}", kind: "review", day: 7, minutes: 45 },
    ],
    board: { title: "{name} launch", columns: [{ title: "Before", stickies: ["What has to be true before we launch?"] }, { title: "On the day", stickies: ["Who does what, and when?"] }, { title: "After", stickies: ["What do we look at in the first week?"] }] },
    steps: [{ text: "Read the launch brief", note: 0 }],
  },
  {
    id: "weekly", name: "A weekly team", blurb: "How you work, a weekly meeting and a look back", nameLabel: "What is the team called?", dateLabel: "First weekly meeting", dateIn: 7,
    tasks: [
      { title: "Agree what this team is here to do", day: 0 },
      { title: "Fill in how we work", day: 0 },
      { title: "Put what everyone is doing now on this board", day: 0 },
      { title: "Choose who runs the next meeting", day: 0 },
    ],
    notes: [
      { title: "{name}: how we work", text: "## What we are here to do\n\n\n## How we decide\n\n\n## Where things are\n- What we do now is on the Board\n- What we agree in meetings is in [[{name}: weekly meeting]]\n\n## When you need something from someone\n" },
      { title: "{name}: weekly meeting", text: "Newest on top.\n\n## {date}\n**What moved**\n- \n\n**What is stuck**\n- \n\n**What we decided**\n- " },
    ],
    events: [
      { title: "{name} weekly", kind: "meeting", day: 0, minutes: 45, repeat: "weekly", notes: "What moved, what is stuck, what we decide. Write it in the weekly meeting note." },
      { title: "{name} look back", kind: "review", day: 28, minutes: 60, repeat: "weekly", every: 4, notes: "What went well, what to improve, one thing to try." },
    ],
    board: { title: "Look back", columns: [{ title: "Went well", stickies: [""] }, { title: "To improve", stickies: [""] }, { title: "Try next", stickies: [""] }] },
    steps: [{ text: "Read how we work", note: 0 }, { text: "Read what was decided in the last meeting", note: 1 }],
  },
  {
    id: "find-out", name: "Something to find out", blurb: "A question, conversations and what you learned", nameLabel: "What is it about?", dateLabel: "Share it by", dateIn: 21,
    tasks: [
      { title: "Write the question in one sentence", day: -18 },
      { title: "List what we believe now, and how sure we are", day: -17 },
      { title: "Invite six people to talk to", day: -15 },
      { title: "Hold the conversations", day: -6 },
      { title: "Sort what we heard on the canvas", day: -4, canvas: true },
      { title: "Share what we learned", day: 0 },
    ],
    notes: [
      { title: "{name}: what we want to learn", text: "To share by {date}\n\n## The question\n\n\n## What we believe now\n- \n\n## What we will do differently, depending on the answer\n- " },
      { title: "{name}: conversations", text: "One heading for each person. The question is in [[{name}: what we want to learn]].\n\n## Ask everyone\n- Tell me about the last time you did this\n- What was hard about it?\n- What did you do next?\n\n## Person 1\n" },
    ],
    events: [
      { title: "Sort what we heard: {name}", kind: "brainstorm", day: -4, minutes: 60, notes: "Bring your notes. One thing heard on each sticky note." },
      { title: "What we learned: {name}", kind: "review", day: 0, minutes: 45 },
    ],
    board: { title: "{name}: what we heard", columns: [{ title: "We heard", stickies: [""] }, { title: "It could mean", stickies: [""] }, { title: "We will", stickies: [""] }] },
    steps: [{ text: "Read what we want to learn", note: 0 }],
  },
  {
    id: "event", name: "An event", blurb: "The place, the people, the day itself and what is left after it", nameLabel: "What is the event called?", dateLabel: "Day of the event", dateIn: 42,
    tasks: [
      { title: "Agree what it is for and what it may cost", day: -35 },
      { title: "Book the place", day: -30, notes: "Ask what is there already, when you can get in, and until when you can cancel." },
      { title: "Send the invitations", day: -25 },
      { title: "Decide what happens when", day: -14, canvas: true },
      { title: "Order food and drinks", day: -10, notes: "Ask first what people cannot eat." },
      { title: "Tell everybody where to be and when", day: -3 },
      { title: "{name}", day: 0 },
      { title: "Thank the people who helped, and pay what is open", day: 5 },
    ],
    notes: [
      { title: "{name}: the plan", text: "On {date}. The day itself is in [[{name}: on the day]].\n\n## What it is for\n\n\n## Who comes\n\n\n## Where\n\n\n## What it may cost\n- \n\n## Still open\n- " },
      { title: "{name}: on the day", text: "What happens on {date}, in order, and who does it. The rest is in [[{name}: the plan]].\n\n- [ ] Get in and set up\n- [ ] Welcome people\n- [ ] Start\n- [ ] Clear up and give back the keys\n\n## If something goes wrong\nWho decides: \nWho to call at the place: " },
    ],
    events: [
      { title: "{name}: where we are", kind: "meeting", day: 0, minutes: 30, repeat: "weekly", upTo: true, notes: "What is booked, what is not, who needs help. Go through the board together." },
      { title: "Walk through the day: {name}", kind: "review", day: -2, minutes: 45, notes: "Read the note for the day out loud, from start to end. Write down what nobody does yet." },
      { title: "Look back on {name}", kind: "review", day: 7, minutes: 30 },
    ],
    board: { title: "{name}: the day", columns: [{ title: "Before people come", stickies: ["What has to be there?"] }, { title: "While they are here", stickies: ["What happens when?"] }, { title: "After", stickies: ["Who clears up?"] }] },
    steps: [{ text: "Read the plan", note: 0 }, { text: "See what is yours to do on the day", note: 1 }],
    topics: [{ topic: "The place", covers: "The room, keys, getting in" }, { topic: "Guests", covers: "Invitations, names, the list" }, { topic: "What it costs", covers: "Budget, invoices" }],
  },
  {
    id: "client", name: "Work for a client", blurb: "What was agreed, a weekly update and handing it over", nameLabel: "What is the work called?", dateLabel: "Hand it over by", dateIn: 42,
    tasks: [
      { title: "Write down what was agreed", day: -40 },
      { title: "Hold the first meeting with the client", day: -38 },
      { title: "Agree who answers the client", day: -37 },
      { title: "Show a first version", day: -21, canvas: true, notes: "Early enough that they can still change their mind." },
      { title: "Work in what they said", day: -12 },
      { title: "Check it against what was agreed", day: -3 },
      { title: "Hand over {name}", day: 0 },
      { title: "Ask the client how it went", day: 10 },
    ],
    notes: [
      { title: "{name}: what we agreed", text: "To hand over by {date}\n\n## What they get\n- \n\n## What is not in it\n- \n\n## What we need from them, and by when\n- \n\n## What changed since\nWrite each change here with the day and who said yes to it. Why we decided it is in [[{name}: talks with the client]].\n" },
      { title: "{name}: talks with the client", text: "Newest on top. Everybody in this place can read it.\n\n## First meeting\n**Who was there**\n- \n\n**What they said**\n- \n\n**What we promised**\n- " },
    ],
    events: [
      { title: "{name}: where we are", kind: "meeting", day: 0, minutes: 30, repeat: "weekly", upTo: true, notes: "What we can show, what we wait for, what to tell the client this week." },
      { title: "Before we show it: {name}", kind: "review", day: -22, minutes: 45, notes: "Look at it as the client will. Go by the note on what we agreed." },
      { title: "Look back on {name}", kind: "review", day: 12, minutes: 45, notes: "What the client said, what took longer than we thought, what to keep for the next one." },
    ],
    board: { title: "{name}: first version", columns: [{ title: "They asked for", stickies: [""] }, { title: "We show", stickies: [""] }, { title: "They said", stickies: [""] }] },
    steps: [{ text: "Read what we agreed with the client", note: 0 }, { text: "Read the talks so far", note: 1 }],
    topics: [{ topic: "The client", covers: "Customer, calls, questions" }, { topic: "What was agreed", covers: "Scope, contract, changes" }],
  },
  {
    id: "hiring", name: "Hiring somebody", blurb: "What the job is, fair conversations and a decision", nameLabel: "What is the job called?", dateLabel: "Decide by", dateIn: 42,
    tasks: [
      { title: "Agree what this person will do", day: -38 },
      { title: "Write the job text", day: -35 },
      { title: "Choose the questions everybody is asked", day: -30, canvas: true, notes: "The same ones, in the same order, so that the answers can be compared." },
      { title: "Read the applications", day: -18 },
      { title: "Hold the conversations", day: -5 },
      { title: "Decide", day: 0 },
      { title: "Tell everybody who applied", day: 2, notes: "Those who did not get it too." },
      { title: "Get their first day ready", day: 7, notes: "Mini can keep a first task and a few words for them. Type “coming” in the command bar." },
    ],
    notes: [
      { title: "{name}: the job", text: "To decide by {date}. What everybody is asked is in [[{name}: questions]].\n\n## What this person will do\n- \n\n## What they have to know already\n- \n\n## What they can learn here\n- \n\n## Who decides\n" },
      { title: "{name}: questions", text: "Ask everybody the same. Everybody in this place can read this, so keep notes about people somewhere only those who decide can.\n\n## The questions\n- Tell us about something you made that you are glad about\n- What would you do in your first month here?\n- What do you need from us to work well?\n\n## What a good answer has\n- " },
    ],
    events: [
      { title: "What do we look for: {name}", kind: "meeting", day: -36, minutes: 45, notes: "Leave with the job in five lines, and the questions." },
      { title: "Who do we meet: {name}", kind: "review", day: -16, minutes: 45 },
      { title: "Decide: {name}", kind: "review", day: 0, minutes: 60, notes: "Everybody writes down what they think before anybody says it." },
    ],
    board: { title: "{name}: the job", columns: [{ title: "Will do", stickies: [""] }, { title: "Has to know", stickies: [""] }, { title: "Can learn here", stickies: [""] }] },
    steps: [{ text: "Read what the job is", note: 0 }, { text: "Read the questions everybody is asked", note: 1 }],
    topics: [{ topic: "Hiring", covers: "Applications, candidates, questions" }],
  },
];

// ---------------------------------------------------------------- days, in the person's own time

const pad = (n: number): string => String(n).padStart(2, "0");
export const dayKey = (t: number | Date): string => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
/** Midnight of a `YYYY-MM-DD`, or null when it is no real day. */
export function dayFromKey(key: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return dayKey(d) === key ? d : null;
}
const plusDays = (d: Date, n: number): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const isWeekend = (d: Date): boolean => d.getDay() % 6 === 0;
/** Off a weekend: back to the Friday, or on to the Monday where Friday would be too early. */
function workday(d: Date, notBefore: Date, forward: boolean): Date {
  let at = d < notBefore ? notBefore : d;
  if (!forward) while (isWeekend(at) && plusDays(at, -1) >= notBefore) at = plusDays(at, -1);
  while (isWeekend(at)) at = plusDays(at, 1);
  return at;
}
/** The day a set starts out with: never a weekend. */
export const firstDate = (set: StarterSet, now: number): string => { const today = plusDays(new Date(now), 0); return dayKey(workday(plusDays(today, set.dateIn), today, true)); };

// ---------------------------------------------------------------- the plan

/** Short enough that a note's title is never cut, so the links between notes hold. */
export const NAME_MAX = 50;
/** A name as it can stand in a title: one line, without the marks that would end a link to a note or read as a heading or a list. */
export const cleanName = (v: string): string => [...v.replace(/[\s\p{Cc}]+/gu, " ").replace(/[[\]|]/g, "").replace(/^[\s#>*+-]+/, "")].slice(0, NAME_MAX).join("").trim();
export type PlanItem = { id: string; title: string } & (
  | { kind: "task"; notes?: string; /** None for a task without a day. */ due?: string; canvas?: true }
  | { kind: "note"; text: string }
  | { kind: "event"; type: SetEvent["kind"]; start: number; end: number; notes?: string; repeat?: SetRepeat; every?: number; count?: number; until?: string }
  | { kind: "board"; columns: SetBoard["columns"] }
);
/** What a set asks before it can make a plan. */
export interface Ask { name: string; date: string; now: number }

/** Meetings start at ten, one after another when two fall on one day. */
const START = 10 * 60;
/** As long as Schedule and Board take one. */
const TITLE_MAX = 120;

/** What a set makes for this name and day, in the order it is shown: tasks, notes, events, the board. Null when the day is not one. */
export function planStarter(set: StarterSet, ask: Ask): PlanItem[] | null {
  const day = dayFromKey(ask.date);
  if (!day) return null;
  const today = plusDays(new Date(ask.now), 0), name = cleanName(ask.name) || "Our team";
  const said = day.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const words = (t: string): string => t.replaceAll("{name}", name).replaceAll("{date}", said);
  const title = (t: string): string => { const w = words(t); return [...(w[0].toUpperCase() + w.slice(1))].slice(0, TITLE_MAX).join(""); };
  // The day itself is the person's own choice, a weekend too.
  const on = (n: number, soonest = today): Date => (n === 0 && day >= soonest ? day : workday(plusDays(day, n), soonest, n > 0));
  const out: PlanItem[] = set.tasks.map((t, i) => ({ id: `task-${i}`, kind: "task", title: title(t.title), ...(t.day === null ? {} : { due: dayKey(on(t.day)) }), ...(t.notes ? { notes: words(t.notes) } : {}), ...(t.canvas ? { canvas: true } : {}) }));
  set.notes.forEach((n, i) => { const head = title(n.title); out.push({ id: `note-${i}`, kind: "note", title: head, text: `${head}\n\n${words(n.text)}` }); });
  const taken = new Set<number>(), tomorrow = plusDays(today, 1);
  set.events.forEach((e, i) => {
    // A series up to the day: the same weekday as the day, or the next working day after today when that is the weekend.
    let at = e.upTo ? workday(plusDays(day, -7 * Math.floor(Math.round((+day - +tomorrow) / 864e5) / 7)), tomorrow, true) : on(e.day, tomorrow);
    if (e.upTo && at >= day) return;
    if (e.repeat === "weekdays") while (isWeekend(at)) at = plusDays(at, 1);
    if (e.repeat === "weekly" && e.weekday !== undefined) at = plusDays(at, (e.weekday - at.getDay() + 7) % 7);
    // Never two at once.
    let start = +new Date(at.getFullYear(), at.getMonth(), at.getDate(), 0, e.at ?? START);
    while (taken.has(start)) start += 3_600_000;
    taken.add(start);
    out.push({
      id: `event-${i}`, kind: "event", title: title(e.title), type: e.kind, start, end: start + e.minutes * 60_000, ...(e.notes ? { notes: words(e.notes) } : {}),
      ...(e.repeat ? { repeat: e.repeat, ...(e.every ? { every: e.every } : {}), ...(e.count ? { count: e.count } : {}), ...(e.upTo ? { until: dayKey(plusDays(day, -1)) } : e.endDay !== undefined ? { until: dayKey(Math.max(+plusDays(day, e.endDay), start)) } : {}) } : {}),
    });
  });
  if (set.board) out.push({ id: "board", kind: "board", title: title(set.board.title), columns: set.board.columns.map((c) => ({ title: words(c.title), stickies: c.stickies.map(words) })) });
  return out;
}

export interface PlanStep { id: string; text: string; /** The planned note it opens. */ note?: { id: string; title: string } }
export interface PlanTopic { id: string; topic: string; covers?: string }
/** The two lists a set brings, for this name: the first steps for everybody new, and what people will need to ask about. */
export function planLists(set: StarterSet, ask: Pick<Ask, "name">, plan: readonly PlanItem[]): { steps: PlanStep[]; topics: PlanTopic[] } {
  const words = (t: string): string => t.replaceAll("{name}", cleanName(ask.name) || "Our team");
  return {
    steps: (set.steps ?? []).map((s, i) => { const to = s.note === undefined ? undefined : plan.find((p) => p.id === `note-${s.note}`); return { id: `step-${i}`, text: words(s.text), ...(to ? { note: { id: to.id, title: to.title } } : {}) }; }),
    topics: (set.topics ?? []).map((t, i) => ({ id: `topic-${i}`, topic: words(t.topic), ...(t.covers ? { covers: words(t.covers) } : {}) })),
  };
}

const UNIT: Record<SetRepeat, string> = { daily: "day", weekdays: "weekday", weekly: "week", monthly: "month", yearly: "year" };
/** "Every week", "Every 2 months". */
export const repeatWords = (repeat: SetRepeat, every = 1): string => (every > 1 ? `Every ${every} ${UNIT[repeat]}s` : `Every ${UNIT[repeat]}`);
/** One line under an item in the preview: when it is, or what is in it. */
export function itemLine(p: PlanItem): string {
  const day = (t: number | Date) => new Date(t).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  if (p.kind === "task") return p.due ? `Due ${day(dayFromKey(p.due) ?? 0)}` : "No day";
  if (p.kind === "board") return p.columns.map((c) => c.title).join(", ");
  if (p.kind === "note") return [...p.text.matchAll(/^#{1,6} (.+)$/gm)].slice(0, 3).map((m) => m[1]).join(", ");
  const at = `${day(p.start)} at ${new Date(p.start).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
  if (!p.repeat) return at;
  return `${repeatWords(p.repeat, p.every)} from ${at}${p.count ? `, ${p.count} times` : ""}${p.until ? `, until ${day(dayFromKey(p.until) ?? 0)}` : ""}`;
}
