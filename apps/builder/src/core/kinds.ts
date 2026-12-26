// BLD-01: the four kinds a person can start (App / Add-on / Theme / Widget), then a name, then Create. App and Widget are made
// here, from the starter blueprints, the way "Draft with Agent" makes a draft (`applyPlan`). An add-on and a theme are not made in
// Builder: an add-on starts from the terminal (`mini app new --kind plugin`) and a theme is a theme.json added in Settings ›
// Appearance. The start says so and names the step; it makes nothing for those two. Pure: no I/O, no clock.
import { BLUEPRINTS, blueprint } from "./blueprints";
import { applyPlan, nsFromName, widgetTitlesFor, type Plan } from "./scaffold";
import { slugify } from "./generate";
import type { Draft, SurfaceId } from "./types";

export type MakeKind = "app" | "addon" | "theme" | "widget" | "agentsetup" | "boardkit" | "livecard";

export interface KindInfo {
  id: MakeKind;
  title: string;
  sub: string;
  /** Where it is made: in Builder, from the terminal, or in Settings. */
  made: "builder" | "terminal" | "settings";
}

/** The four kinds, in the vision's order. */
export const KINDS: readonly KindInfo[] = [
  { id: "app", title: "App", sub: "Something people open and use", made: "builder" },
  { id: "addon", title: "Add-on", sub: "Adds commands to Mini or another app", made: "builder" },
  { id: "theme", title: "Theme", sub: "Colours for Mini", made: "settings" },
  { id: "widget", title: "Widget", sub: "A tile for the Dashboard", made: "builder" },
];

/** A custom setup for Mini's Agent, with Canvas stages, live controls and a board kit look. */
export const AGENT_SETUP: KindInfo = { id: "agentsetup", title: "Agent setup", sub: "Custom workflow, controls and Canvas look", made: "builder" };

/** Labs (`labsBoardKits`): the look, objects and scenes of the boards that agents draw. It makes a kit, not a project. */
export const BOARD_KIT: KindInfo = { id: "boardkit", title: "Board kit", sub: "Objects and scenes for boards", made: "settings" };

/** Labs (`labs.sitecards`): a part of a website, at hand in the sidebar. It is made in the Browser (liveCard.ts). */
export const LIVE_CARD: KindInfo = { id: "livecard", title: "Live card", sub: "A part of a website, at hand", made: "settings" };

export const kindInfo = (k: MakeKind): KindInfo => [...KINDS, AGENT_SETUP, BOARD_KIT, LIVE_CARD].find((x) => x.id === k) ?? { id: k, title: k, sub: "", made: "builder" };
export const MAX_NAME = 40;

/** The name as it will be used, or a reason it cannot be. */
export function checkName(raw: string): { name: string; error?: string } {
  const name = raw.replace(/\s+/g, " ").trim();
  if (!name) return { name, error: "Give it a name." };
  if (name.length > MAX_NAME) return { name, error: `Keep the name under ${MAX_NAME + 1} characters.` };
  return { name };
}

const offers = (bp: string, s: SurfaceId) => blueprint(bp).offers.includes(s);

/**
 * The starter an App or a Widget begins from: the blueprint open now when it fits (so a starter picked in Compose is kept), else
 * Focus for an app and Pulse (live) for a widget. Every starter stays in the Blueprint list in Compose.
 */
export function starterFor(kind: "app" | "widget", current: string): string {
  const need: SurfaceId = kind === "app" ? "main" : "widget";
  if (BLUEPRINTS.some((b) => b.id === current) && offers(current, need)) return current;
  return kind === "app" ? "focus" : "live";
}

/** The templates an App or a Widget can begin from, in the order Set up your app lists them. */
export const startersFor = (kind: "app" | "widget") => BLUEPRINTS.filter((b) => b.offers.includes(kind === "app" ? "main" : "widget"));

/** Builder's plan for a kind and a name: an app keeps its starter's surfaces (with a view); a widget is the widget alone. */
export function kindPlan(kind: "app" | "widget", name: string, current: string): Plan {
  const b = blueprint(starterFor(kind, current));
  const surfaces: SurfaceId[] = kind === "widget" ? ["widget"] : b.offers.filter((s) => s === "main" || b.surfaces.includes(s));
  return {
    blueprint: b.id, name, description: b.draft.description, ns: nsFromName(name, b.ns), surfaces,
    widgetTitles: surfaces.includes("widget") ? widgetTitlesFor(b.id, name) : {}, hosts: [],
    why: kind === "widget" ? "a widget on its own" : "an app with a view", source: "template",
  };
}

/** The new draft: a project of its own (so the one open now is kept as it is), named and ready in the preview. */
export function draftForKind(kind: "app" | "widget", rawName: string, current: Draft, projectId: string): Draft {
  const { name, error } = checkName(rawName);
  if (error) throw new Error(error);
  return { ...applyPlan(kindPlan(kind, name, current.blueprint), current), projectId };
}

/** The terminal command that starts an add-on with this name, attached to the Editor (the host app most add-ons extend). */
export function addonCommand(rawName: string): string {
  return `mini app new ${slugify(checkName(rawName).name || "my-add-on")} --kind plugin --for dev.mini.editor`;
}
