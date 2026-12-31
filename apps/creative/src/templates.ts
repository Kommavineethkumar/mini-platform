// Session templates (Labs): a gallery of ready-made sessions. Each one opens with a few cards already in their lanes, a set
// of steps for how the session goes, and a short warm-up to begin with.
//
// The spirit comes from Vinny's prototype "Apps made together" (references/live-building-design): tiny things a team makes
// for each other, ready to pick up and remix. Nothing is copied. What is Mini's own:
// - a template is shown as the session it will become: a small board with its starting cards in their lanes, and a ribbon of
//   its steps, each as wide as its minutes. Pointing at it plays the session through: the ribbon's light walks the steps and
//   the lane each step works in lights up on the small board, so a person sees how it goes before they open it;
// - "How long do you have?" refits the steps to the time there is (shorter, as planned, longer), keeping their shares;
// - the steps come into the session with it and show as one calm line over the board: the step on now, its time and what to
//   do, and the lane it works in lit.
//
// This file is pure: the catalogue, and the sums and words around it. The first-run stream's deck (welcome.ts, PR 473) uses
// six of the same ids, so it can read from here later.
import type { MiniCollab } from "@mini/sdk";
import { LIMITS_TPL, newGuide, plantOps, type Step } from "./guide";
import { shapeLanes, shapeWrites, type ShapeLane } from "./laneShape";
import { dateText, KIND_LABEL, newSessionId, roomOf, validItem, type Item, type Kind, type Opening, type Person, type SessionInfo } from "./model";
import type { Room } from "./rooms";

export { LIMITS_TPL, type Step };

/** Creative's own Labs switch, in its manifest (default off). */
export const TEMPLATES_SETTING = "labsTemplates";
/** The lab is on only when the setting is exactly `true`. */
export function templatesLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[TEMPLATES_SETTING] === true;
}

/** What a session is for: the gallery's filters. */
export const MOMENTS = ["back", "ideas", "feedback", "plan", "build"] as const;
export type Moment = (typeof MOMENTS)[number];
export const MOMENT_LABEL: Record<Moment, string> = { back: "Look back", ideas: "Ideas", feedback: "Feedback", plan: "Plan", build: "Build" };

/** A card a template starts with, and the lane it goes into. */
export interface StarterCard { lane: string; text: string }

/** A short game or question to begin with. */
export interface WarmUp { name: string; say: string; minutes: number }

export interface SessionTemplate {
  id: string;
  name: string;
  /** One short line on what it is for. */
  line: string;
  kind: Kind;
  moment: Moment;
  /** Its own lanes (saved.ts); absent for the lanes of its kind. */
  lanes?: readonly ShapeLane[];
  warmup: WarmUp;
  cards: readonly StarterCard[];
  /** The steps after the warm-up. */
  steps: readonly Step[];
}

const card = (lane: string, text: string): StarterCard => ({ lane, text });
const step = (name: string, minutes: number, lane: string | undefined, say: string): Step => (lane ? { name, minutes, lane, say } : { name, minutes, say });

export const TEMPLATES: readonly SessionTemplate[] = [
  {
    id: "retro", name: "Retro", line: "Look back on the last stretch together.", kind: "review", moment: "back",
    warmup: { name: "Weather check", say: "Say the weather of your week in one word: sunny, cloudy or stormy.", minutes: 3 },
    cards: [card("good", "What went well"), card("question", "What surprised us"), card("change", "What we'd try next time")],
    steps: [
      step("What went well", 6, "good", "Everyone writes what went well, one thing per card."),
      step("What to change", 6, "change", "Everyone writes what they would change."),
      step("Talk it through", 10, "question", "Read the cards together and ask about anything unclear."),
      step("Pick one change", 5, "change", "Agree on the one change to try first."),
    ],
  },
  {
    id: "premortem", name: "Pre-mortem", line: "Imagine it failed, and find out why before it does.", kind: "review", moment: "back",
    warmup: { name: "Best day", say: "Describe launch day going perfectly, in one sentence.", minutes: 3 },
    cards: [card("question", "It's six months on and this failed. Why?"), card("change", "What we could do now to stop it"), card("good", "What we're sure will hold")],
    steps: [
      step("Imagine it failed", 8, "question", "Everyone writes reasons it could fail, one per card."),
      step("Sort the risks", 6, "question", "Put the likely and the painful ones at the top."),
      step("What we'd do now", 8, "change", "For the top risks, write what we could do today."),
      step("Who keeps watch", 5, "change", "Give each risk someone who keeps an eye on it."),
    ],
  },
  {
    id: "debrief", name: "Interview debrief", line: "Share what people told you while it's fresh.", kind: "review", moment: "back",
    warmup: { name: "The line that stuck", say: "Share one thing someone said that you can't stop thinking about.", minutes: 3 },
    cards: [card("good", "What people liked"), card("question", "Where people got stuck"), card("change", "What we'd change first")],
    steps: [
      step("What we heard", 10, "good", "Each person writes what they heard, one finding per card."),
      step("Where they got stuck", 8, "question", "Write the moments people hesitated or got lost."),
      step("What to change", 9, "change", "Turn the biggest findings into changes."),
    ],
  },
  {
    id: "brainstorm", name: "Brainstorm", line: "Lots of ideas first, judging later.", kind: "brainstorm", moment: "ideas",
    warmup: { name: "What if", say: "Finish the sentence: wouldn't it be odd if…", minutes: 3 },
    cards: [card("ideas", "What problem are we solving?"), card("ideas", "What would we try with twice the time?"), card("ideas", "What would we try with half?")],
    steps: [
      step("Ideas on your own", 8, "ideas", "Everyone writes ideas quietly, one per card. No judging yet."),
      step("Build on each other", 10, "ideas", "Read the ideas together and add to the ones you like."),
      step("Shortlist", 6, "shortlist", "Move the ideas worth keeping to the shortlist."),
      step("Decide", 3, "decided", "Agree on what to take forward."),
    ],
  },
  {
    id: "wild", name: "Wild ideas", line: "No idea is too odd for twenty minutes.", kind: "brainstorm", moment: "ideas",
    warmup: { name: "Worst idea first", say: "Everyone says the worst possible idea out loud. Laugh, then begin.", minutes: 2 },
    cards: [card("ideas", "The boldest thing we could try"), card("ideas", "An idea for almost no money"), card("ideas", "What would surprise people most")],
    steps: [
      step("Eight in eight", 8, "ideas", "Eight ideas each in eight minutes. Quantity wins."),
      step("Steal and remix", 6, "ideas", "Take someone else's idea and make it stranger or better."),
      step("Keep the brave ones", 4, "shortlist", "Move the boldest ideas to the shortlist."),
    ],
  },
  {
    id: "name", name: "Name it", line: "Find a name everyone can live with.", kind: "brainstorm", moment: "ideas",
    warmup: { name: "Names we envy", say: "Say a name you wish you had thought of.", minutes: 2 },
    cards: [card("ideas", "A name that says what it does"), card("ideas", "A name that's fun to say"), card("ideas", "A name from a story or a place")],
    steps: [
      step("Write names", 6, "ideas", "Everyone writes names, one per card."),
      step("Say them out loud", 5, "ideas", "Read each name out. Notice which ones make people smile."),
      step("Shortlist", 4, "shortlist", "Keep the three names the room likes most."),
      step("Pick one", 3, "decided", "Choose the name, or the two to test."),
    ],
  },
  {
    id: "crit", name: "Design crit", line: "Show work in progress and get feedback you can use.", kind: "review", moment: "feedback",
    warmup: { name: "Five words", say: "The maker describes what they are showing in five words.", minutes: 2 },
    cards: [card("good", "What works and should stay"), card("question", "What did you expect to happen?"), card("change", "One change that would help most")],
    steps: [
      step("Show the work", 5, undefined, "The maker shows the work. Everyone else watches and listens."),
      step("What works", 5, "good", "Write what works, so it stays."),
      step("Questions", 6, "question", "Ask about anything that was not clear."),
      step("Suggestions", 7, "change", "Suggest changes, each with a reason."),
      step("Maker picks next steps", 5, "change", "The maker says which changes they will make."),
    ],
  },
  {
    id: "show", name: "Show and tell", line: "Share what you made and ask for a hand.", kind: "review", moment: "feedback",
    warmup: { name: "Small win", say: "Something small you made this week that made you smile.", minutes: 2 },
    cards: [card("good", "Something I made this week"), card("question", "Where I could use a hand"), card("change", "One thing I'd change")],
    steps: [
      step("Everyone shows", 12, "good", "Each person shows one thing they made, two minutes each."),
      step("Ask for help", 6, "question", "Write where you are stuck or could use a hand."),
      step("Offer a hand", 5, "change", "Answer an ask, or offer to pair on it."),
    ],
  },
  {
    id: "planning", name: "Planning", line: "Agree what comes next and who does it.", kind: "meeting", moment: "plan",
    warmup: { name: "One word", say: "One word for how the coming weeks feel.", minutes: 2 },
    cards: [card("agenda", "What we want by the end"), card("agenda", "What could get in the way"), card("actions", "Who does what, by when")],
    steps: [
      step("Goals", 8, "agenda", "Agree what we want to have by the end."),
      step("Ways to get there", 12, "notes", "Write ideas for how to get there."),
      step("Agree the plan", 10, "notes", "Choose the plan and note what we decided."),
      step("Owners and dates", 8, "actions", "Each action gets one owner and a date."),
    ],
  },
  {
    id: "kickoff", name: "Kickoff", line: "Start a project with everyone on the same page.", kind: "meeting", moment: "plan",
    warmup: { name: "Hopes and worries", say: "One hope and one worry about this project.", minutes: 4 },
    cards: [card("agenda", "Why we are doing this"), card("agenda", "What done looks like"), card("notes", "Who to ask about what"), card("actions", "First steps this week")],
    steps: [
      step("Why and what", 10, "agenda", "Say why the project matters and what done looks like."),
      step("How we'll work", 10, "notes", "Agree how we talk, decide and share progress."),
      step("First steps", 6, "actions", "Write the first steps for this week, with owners."),
    ],
  },
  {
    id: "checkin", name: "Weekly check-in", line: "Wins, what's stuck, who does what.", kind: "meeting", moment: "plan",
    warmup: { name: "Highlight", say: "The best thing that happened since last week.", minutes: 3 },
    cards: [card("agenda", "Wins since last week"), card("agenda", "What's stuck"), card("actions", "Who does what, by Friday")],
    steps: [
      step("Wins", 5, "agenda", "Everyone shares a win, however small."),
      step("What's stuck", 8, "notes", "Name what's stuck and who could help."),
      step("Who does what", 4, "actions", "Write the actions for the week."),
    ],
  },
  {
    id: "decide", name: "Pick one", line: "Choose between a few options, fairly.", kind: "brainstorm", moment: "plan",
    warmup: { name: "Gut feeling", say: "Without thinking, which way do you lean? Keep it to yourself for now.", minutes: 2 },
    cards: [card("ideas", "Option A"), card("ideas", "Option B"), card("shortlist", "What matters most in this choice")],
    steps: [
      step("Write the options", 5, "ideas", "Write every option worth weighing, one per card."),
      step("What matters", 5, "shortlist", "Agree what a good choice must do."),
      step("Weigh them", 8, "shortlist", "Hold each option up against what matters."),
      step("Decide", 5, "decided", "Choose, and write down why."),
    ],
  },
  {
    id: "hackday", name: "Hack day", line: "A day to build something small together.", kind: "build", moment: "build",
    warmup: { name: "Two-minute pitch", say: "Pitch the thing you'd build if today had no rules.", minutes: 15 },
    cards: [card("todo", "The smallest version people would use"), card("todo", "Something that would delight the team"), card("todo", "A fix we've wanted for ages")],
    steps: [
      step("Form teams", 10, "todo", "Join the idea you want to work on."),
      step("Build", 180, "doing", "Build. Move cards to Building as you start them."),
      step("Wrap up", 15, "done", "Stop adding. Make what you have work."),
      step("Demos", 30, "done", "Each team shows what they made."),
    ],
  },
  {
    id: "next", name: "Pick what to build", line: "Choose the next small thing to make.", kind: "build", moment: "build",
    warmup: { name: "Wish list", say: "Name one thing you wish the app did today.", minutes: 3 },
    cards: [card("todo", "The smallest version people would use"), card("todo", "What is blocking us"), card("todo", "Something we can finish today")],
    steps: [
      step("What we could build", 7, "todo", "Write what we could build next, one per card."),
      step("What's blocking us", 5, "todo", "Name what stands in the way."),
      step("Pick one for today", 5, "doing", "Move the one we start now to Building."),
    ],
  },
  {
    id: "bugbash", name: "Bug bash", line: "Hunt bugs together, then fix the quick ones.", kind: "build", moment: "build",
    warmup: { name: "Strangest bug", say: "Tell the strangest bug you have ever seen, in one sentence.", minutes: 3 },
    cards: [card("todo", "Where to look first"), card("todo", "Something that broke last time"), card("done", "Fixed and checked")],
    steps: [
      step("Hunt", 25, "todo", "Try everything. Write each bug on a card in To build."),
      step("Fix the quick ones", 22, "doing", "Take a card, move it to Building and fix it."),
      step("Show what's fixed", 10, "done", "Show each fix and move its card to Done."),
    ],
  },
];

/** The template with this id, or undefined. */
export const templateById = (id: string): SessionTemplate | undefined => TEMPLATES.find((t) => t.id === id);

/** A template's cards that belong to a lane of its kind, so a template can never place a card where the board has no lane. */
export function placedCards(t: Pick<SessionTemplate, "kind" | "cards" | "lanes">): StarterCard[] {
  const lanes = new Set(shapeLanes(t.kind, t.lanes).map((l) => l.id));
  return t.cards.filter((c) => lanes.has(c.lane) && c.text.trim() !== "");
}

/** All the steps of a session from this template: the warm-up first, then the work. */
export function stepsOf(t: Pick<SessionTemplate, "warmup" | "steps">): Step[] {
  return [{ name: t.warmup.name, minutes: t.warmup.minutes, say: t.warmup.say, warm: true }, ...t.steps.map((s) => ({ ...s }))];
}

/** How many minutes the steps take together. */
export const totalMinutes = (steps: readonly Pick<Step, "minutes">[]): number => steps.reduce((n, s) => n + s.minutes, 0);

/**
 * The steps refitted to `total` minutes, each keeping its share of the time and at least one minute; the whole adds up to
 * exactly `total` (largest remainder first). A total no larger than the number of steps gives each step one minute.
 */
export function fitSteps<S extends Pick<Step, "minutes">>(steps: readonly S[], total: number): S[] {
  const was = totalMinutes(steps);
  const want = Math.max(Math.round(total), steps.length);
  if (steps.length === 0 || was <= 0 || want === was) return steps.map((s) => ({ ...s }));
  const exact = steps.map((s) => (s.minutes / was) * want);
  const mins = exact.map((x) => Math.max(1, Math.floor(x)));
  let left = want - mins.reduce((a, b) => a + b, 0);
  const order = exact.map((x, i) => ({ i, r: x - Math.floor(x) })).sort((a, b) => b.r - a.r || a.i - b.i);
  for (let k = 0; left > 0; k++) { const o = order[k % order.length]; if (o) mins[o.i] = (mins[o.i] ?? 1) + 1; left--; }
  // Floors of 1 can overshoot on very short totals: take the extra minutes back from the longest steps.
  while (left < 0) {
    let at = -1;
    for (let i = 0; i < mins.length; i++) if ((mins[i] ?? 0) > 1 && (at < 0 || (mins[i] ?? 0) > (mins[at] ?? 0))) at = i;
    if (at < 0) break;
    mins[at] = (mins[at] ?? 2) - 1; left++;
  }
  return steps.map((s, i) => ({ ...s, minutes: mins[i] ?? 1 }));
}

/** A tidy number of minutes: to 5 under two hours, to 15 under a day's work, to 30 beyond. */
function tidy(m: number): number {
  const step = m < 120 ? 5 : m < 8 * 60 ? 15 : 30;
  return Math.max(step, Math.round(m / step) * step);
}

/** The lengths offered for a template: about half, as planned, and about double. */
export interface Length { id: "short" | "planned" | "long"; label: string; minutes: number }
export function lengthsOf(planned: number): Length[] {
  const short = Math.min(tidy(planned / 2), planned - 1), long = Math.max(tidy(planned * 2), planned + 1);
  return [
    { id: "short", label: "Shorter", minutes: Math.max(1, short) },
    { id: "planned", label: "As planned", minutes: planned },
    { id: "long", label: "Longer", minutes: Math.min(long, LIMITS_TPL.minutes * 2) },
  ];
}

/** Minutes in words: "45 min", "1 hr", "1 hr 30 min", "4 hr". */
export function minutesText(m: number): string {
  const n = Math.max(0, Math.round(m));
  if (n < 60) return `${n} min`;
  const h = Math.floor(n / 60), r = n % 60;
  return r === 0 ? `${h} hr` : `${h} hr ${r} min`;
}

/** "Review · 30 min · 5 steps" */
export function templateFacts(t: SessionTemplate): string {
  const steps = stepsOf(t);
  return `${KIND_LABEL[t.kind]} · ${minutesText(totalMinutes(steps))} · ${steps.length} steps`;
}

/** A template's title for a new session: its name and the short date, as a plain new session is named. */
export function templateTitle(t: Pick<SessionTemplate, "name">, now: number, locale?: string): string {
  return `${t.name} · ${dateText(now, { month: "short", day: "numeric" }, locale)}`;
}

/** The templates for one moment, or all of them when none is chosen. */
export function templatesFor(moment: Moment | null, list: readonly SessionTemplate[] = TEMPLATES): SessionTemplate[] {
  return moment === null ? [...list] : list.filter((t) => t.moment === moment);
}

/** Where each step sits on the ribbon, as fractions of the whole: its start and its width. */
export function ribbonOf(steps: readonly Pick<Step, "minutes">[]): { at: number; width: number }[] {
  const total = totalMinutes(steps);
  let at = 0;
  return steps.map((s) => {
    const width = total > 0 ? s.minutes / total : 1 / steps.length;
    const out = { at, width };
    at += width;
    return out;
  });
}

/** The index of the lane a step works in, among the lanes on the board, or -1 for a step with no lane. */
export function laneIndex(kind: Kind, lane: string | undefined, shape?: readonly ShapeLane[]): number {
  return lane === undefined ? -1 : shapeLanes(kind, shape).findIndex((l) => l.id === lane);
}

/** A random template, other than `not` when there is another to pick. `random` is in [0, 1). */
export function surprise(list: readonly SessionTemplate[], random: number, not?: string): SessionTemplate | undefined {
  const pool = list.length > 1 && not !== undefined ? list.filter((t) => t.id !== not) : list;
  return pool[Math.min(pool.length - 1, Math.floor(random * pool.length))];
}

// ---------------------------------------------------------------- starting a session from a template

/** What the person chose in the gallery: the template, the title, the steps refitted to their time and the cards kept. */
export interface TemplateChoice {
  template: Pick<SessionTemplate, "id" | "name" | "kind" | "lanes">;
  title: string;
  steps: readonly Step[];
  cards: readonly StarterCard[];
}

/** Said in a new session whose room did not take what the template brings. */
export const NOT_PLANTED = "This session is new, but the template's lanes, cards and steps could not be added. To try again, go back to all sessions and start from the template once more.";

/**
 * Lists a new session, then writes its lanes, starting cards and steps into its room. The session is listed first, so a room
 * that cannot be written still leaves a session to open: `planted` says whether the cards and steps went in.
 */
export async function startTemplate(list: Room<SessionInfo>, collab: MiniCollab, c: TemplateChoice, self: Person, now: number, random: number,
  newId: () => string): Promise<{ opening: Opening; planted: boolean }> {
  const session = newSessionId(now, random);
  const title = c.title.trim();
  await list.update(session, { title, kind: c.template.kind, by: self, at: now });
  const opening: Opening = { session, title, kind: c.template.kind };
  const ops = [...shapeWrites(c.template.kind, c.template.lanes, self, now), ...plantOps(c.cards, newGuide(c.template.name, c.steps, self, now), self, now, newId)];
  try {
    const room = await collab.room<Item, unknown>(roomOf(session), { validate: validItem, presenceMs: 0 });
    try {
      if (room.readOnly) return { opening, planted: false };
      await room.batch(ops.map((o) => ({ op: "set" as const, id: o.id, value: o.value })));
    } finally {
      room.close();
    }
    return { opening, planted: true };
  } catch {
    return { opening, planted: false };
  }
}
