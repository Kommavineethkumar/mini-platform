// The parts of one made app's page, beside the app itself, and the one line its card can say. Each part belongs to one feature: add a component
// and a line here. A part draws nothing when it has nothing to say; the page keeps the order of `at`.
import type { ComponentType } from "preact";
import type { CollabScope } from "@mini/types";
import type { MadeApp } from "./model";
import { About } from "./About";
import { Asks } from "./Asks";
import { AtAGlance } from "./AtAGlance";
import { InProjects } from "./ByProject";
import { Keeper } from "./Keeper";
import { News } from "./News";

export interface PartProps {
  app: MadeApp;
  /** The workspace or project on screen, with the person's own role in it. */
  scope: CollabScope;
  /** The whole listing: what it may do, its versions and its settings. */
  onDetails: () => void;
}
export interface MadePart { id: string; at: number; Part: ComponentType<PartProps> }

/** 10 what it is, 20 what is new in it, 25 its small live view, 30 who may do what, 40 who uses it and what they ask for, 45 which projects it is in, 50 whose it is. */
export const PARTS: readonly MadePart[] = ([
  // sorted:begin
  { id: "about", at: 10, Part: About },
  { id: "asks", at: 40, Part: Asks },
  { id: "glance", at: 25, Part: AtAGlance },
  { id: "keeper", at: 50, Part: Keeper },
  { id: "news", at: 20, Part: News },
  { id: "projects", at: 45, Part: InProjects },
  // sorted:end
] satisfies MadePart[]).sort((a, b) => a.at - b.at);

export interface CardLine { text: string; tone?: "accent" | "warn" }
/** What a card says under what the app is for: the first of these that has something to say, and nothing else. */
export const LINES: readonly ((app: MadeApp) => CardLine | null)[] = [
  (a) => (a.member.note ? { text: a.member.note, tone: "warn" } : null),
  (a) => (a.member.state === "update" ? { text: `Version ${a.version} is ready.`, tone: "accent" } : null),
];
export function cardLine(app: MadeApp): CardLine | null {
  for (const say of LINES) { const l = say(app); if (l) return l; }
  return null;
}
