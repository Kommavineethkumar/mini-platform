// The parts of the home page (frame/Home.tsx): the one list of what can stand there, in the order Mini sets it up. "Arrange Home"
// (state/homeArrange.ts) shows, hides and moves them by it.
//
// To add a part: put a line here where it belongs by default and draw it under the same id in Home.tsx (`parts`). Give its section that
// id too (`HomeSection name`). Nothing else is needed: a person who arranged Home before the part existed finds it after the part that
// stands before it here. Never reuse or rename an id: it is what is saved.

export interface HomePartInfo {
  /** What is saved, and the section's `data-home`. */
  id: string;
  /** Its name in "Arrange Home": the title the section has on the page. */
  name: string;
  /** What it shows, in one short line. */
  line: string;
  /** A list stands beside "Pick up" in a wide pane; everything else takes the page's width. */
  wide?: true;
  /** Why it can't be hidden. */
  stays?: string;
}

export const HOME_PARTS = [
  { id: "ideas", name: "Ideas for the Agent", line: "Three things to ask, while you are new to it.", wide: true },
  { id: "next", name: "Suggestions", line: "One card with something you could do next.", wide: true },
  { id: "across", name: "Your work across workspaces", line: "Your day, tasks and requests in every workspace.", wide: true },
  { id: "kept", name: "Kept on Home", line: "The things and widgets you keep here." },
  { id: "now", name: "Right now", line: "What waits on you, and what is at work.", stays: "Always here, because it holds what waits for your answer." },
  { id: "team", name: "With your team", line: "What teammates did since you last looked." },
  { id: "polls", name: "Polls", line: "Questions a teammate asked everybody." },
  { id: "looks", name: "Look back", line: "How a piece of work went, in your team's words." },
  { id: "goals", name: "Goals", line: "What you are working toward, and how far it is." },
  { id: "projects", name: "Your projects", line: "Projects with something new for you." },
  { id: "shelf", name: "Team shelf", line: "The first things your team keeps at hand." },
  { id: "today", name: "Today", line: "Your list for the day." },
  { id: "recent", name: "Pick up where you left off", line: "What you used last." },
  { id: "apps", name: "Apps", line: "Your apps, one press away.", wide: true },
] as const satisfies readonly HomePartInfo[];

export type HomePartId = (typeof HOME_PARTS)[number]["id"];

const BY_ID: ReadonlyMap<string, HomePartInfo> = new Map(HOME_PARTS.map((p) => [p.id, p]));
export const homePart = (id: string): HomePartInfo | undefined => BY_ID.get(id);
export const isHomePart = (id: string): id is HomePartId => BY_ID.has(id);
export const DEFAULT_ORDER: readonly HomePartId[] = HOME_PARTS.map((p) => p.id);
