// Copy a project to another workspace (Labs, docs/design/projects.md), the pure part: what goes, what stays, and the words for both.
// The window is frame/CarryProject.tsx. A project only points at things, and a pointer into another workspace opens nothing there, so
// only what can be worked with there goes: pages by their address, apps made in Builder as copies, and the project's own words.
import * as MINI from "@mini/types/appIds";
import type { ProjectEnv } from "@mini/types/projectEnv";
import { type CarryPlace, listed } from "./carryApp";
import { hasItem, MAX_APPS, NOUN, pageLink, type Project, type ProjectItem } from "./projects";

/** The Builder app's id, as in builderHook.ts, which this pure part does not load. */
const BUILDER_APP = MINI.builder;
/** Builder's own id of the app that a thing in a project stands for, or null. Its rows are `app:<id>`. */
export const madeId = (i: Pick<ProjectItem, "appId" | "id">): string | null => (i.appId === BUILDER_APP && i.id.startsWith("app:") && i.id.length > 4 ? i.id.slice(4) : null);
export const madeIn = (p: Pick<Project, "items">): ProjectItem[] => p.items.filter((i) => madeId(i) !== null);

/** What is known when the window is drawn. */
export interface CarryFacts {
  /** The apps made in Builder that can be copied: the lab is on here, and there is an app to copy. */
  made: readonly ProjectItem[];
  /** Builder is on in the other workspace. */
  builder: boolean;
  /** The apps that are on there. */
  on: ReadonlySet<string>;
  /** The project there that this goes in; none for a new one. */
  into?: Pick<Project, "about" | "apps" | "items" | "env">;
}
/** What goes, before the person unticks any of it. */
export interface CarryPlan {
  pages: ProjectItem[];
  made: ProjectItem[];
  /** What it is for is said there. */
  about: boolean;
  /** Apps that are on there, by id. */
  apps: string[];
  /** Apps of the project that are off or not there. */
  appsLeft: string[];
  /** The environment: how the Agent should work. */
  guide: boolean;
  /** The folder, variables and commands, those it has. */
  parts: EnvPart[];
  /** The project there has an environment of its own, which is not touched. */
  envThere: boolean;
  stays: ProjectItem[];
}
export type EnvPart = "folder" | "variables" | "setup commands";

export function carryPlan(p: Pick<Project, "about" | "apps" | "items" | "env">, f: CarryFacts): CarryPlan {
  const { into } = f, made = f.builder ? [...f.made] : [], goes = new Set<ProjectItem>(made), pages: ProjectItem[] = [];
  for (const i of p.items) {
    const link = pageLink(i, i.addedAt);
    if (!link) continue;
    goes.add(i);
    if (!hasItem({ items: [...(into?.items ?? []), ...pages] }, link)) pages.push(link);
  }
  const wanted = p.apps.filter((a) => !into?.apps.includes(a)), env = into?.env ? undefined : p.env;
  return {
    pages, made, about: !!p.about && !into?.about, apps: wanted.filter((a) => f.on.has(a)).slice(0, MAX_APPS), appsLeft: wanted.filter((a) => !f.on.has(a)),
    guide: !!env, parts: env ? partsOf(env) : [], envThere: !!p.env && !!into?.env, stays: p.items.filter((i) => !goes.has(i)),
  };
}
const partsOf = (e: ProjectEnv): EnvPart[] => [...(e.folder ? ["folder" as const] : []), ...(e.vars.length ? ["variables" as const] : []), ...(e.setup.length ? ["setup commands" as const] : [])];
/** Nothing is missing in the project there. A new one always has its name and colour. */
export const nothingGoes = (p: Pick<CarryPlan, "pages" | "made" | "about" | "apps" | "guide">): boolean => !p.pages.length && !p.made.length && !p.about && !p.apps.length && !p.guide;

/** The environment as it goes: how the Agent should work, and what belongs to the work on this computer, each only when it is ticked. */
export function envToCarry(env: ProjectEnv | undefined, guide: boolean, parts: boolean): ProjectEnv | undefined {
  if (!env || (!guide && !(parts && partsOf(env).length))) return undefined;
  return { kind: env.kind, ...(guide && env.guide ? { guide: env.guide } : {}), ...(parts && env.folder ? { folder: env.folder } : {}), vars: parts ? env.vars : [], setup: parts ? env.setup : [] };
}

// ---------------------------------------------------------------- words

/** Mini's own apps whose things have a plain name; the rest are named by their app. */
const THINGS: Readonly<Record<string, readonly [string, string]>> = {
  [MINI.notes]: ["note", "notes"], [MINI.canvas]: ["board", "boards"], [MINI.editor]: ["file", "files"], [BUILDER_APP]: ["app in Builder", "apps in Builder"],
};
const counted = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** "4 notes, 2 chats and 1 board", in the order they first came in. */
export function thingsWords(items: readonly Pick<ProjectItem, "appId" | "kind">[], appName: (id: string) => string): string {
  const by = new Map<string, { n: number; w: readonly [string, string] }>();
  for (const i of items) {
    const w = NOUN[i.kind] ?? THINGS[i.appId] ?? [`in ${appName(i.appId)}`, `in ${appName(i.appId)}`], at = by.get(w[1]);
    if (at) at.n++; else by.set(w[1], { n: 1, w });
  }
  return listed([...by.values()].map(({ n, w }) => counted(n, w[0], w[1])));
}
export const staysSentence = (items: readonly Pick<ProjectItem, "appId" | "kind">[], here: string, appName: (id: string) => string): string =>
  items.length === 0 ? "" : `${thingsWords(items, appName)} ${items.length === 1 ? "stays" : "stay"} in ${here}. ${items.length === 1 ? "It belongs" : "They belong"} to that workspace.`;

/** What goes without a tick: the project's own words, and the apps that are on there. */
export function alwaysWords(plan: Pick<CarryPlan, "about" | "apps">, adding: boolean, appName: (id: string) => string): string[] {
  return [...(adding ? (plan.about ? ["What it is for"] : []) : [plan.about ? "Its name, colour and what it is for" : "Its name and colour"]),
    ...(plan.apps.length ? [`${plan.apps.length === 1 ? "Its app" : "Its apps"} ${listed(plan.apps.map(appName))}`] : [])];
}
export const pagesWords = (n: number): string => (n === 1 ? "1 page, as a link" : `${n} pages, as links`);
export const madeWords = (n: number): string => counted(n, "app made in Builder", "apps made in Builder");
export const madeSub = (n: number): string => `What people put in ${n === 1 ? "it" : "them"} stays. A copy that is there already gets this version, unless it was changed there.`;
export const partsWords = (parts: readonly EnvPart[]): string => `Its ${listed(parts)}`;

/** What is said before the press, the ones that apply. */
export function projectNotes(o: { project: string; place: Pick<CarryPlace, "name" | "team">; plan: Pick<CarryPlan, "appsLeft" | "envThere">; /** Apps that could be copied if Builder were on there. */ builderOff: number; /** Apps that may not be taken out of this workspace, and why. */ held?: { count: number; why: string }; /** Apps that started from a teammate's. */ fromTeam: readonly string[]; appName: (id: string) => string }): string[] {
  const { place: { name, team }, plan } = o, left = plan.appsLeft.map(o.appName), one = left.length === 1;
  return [
    ...(team ? [`Only you see it in ${name}. The team sees only what you press Share on.`] : []),
    ...(o.builderOff ? [`Builder is off in ${name}, so ${o.builderOff === 1 ? "the app made in Builder stays" : "the apps made in Builder stay"} here. Turn it on there to copy ${o.builderOff === 1 ? "it" : "them"} too.`] : []),
    ...(o.held?.count ? [`${o.held.why} The ${o.held.count === 1 ? "app made in Builder stays" : "apps made in Builder stay"} here.`] : []),
    ...(left.length ? [`${listed(left)} ${one ? "is" : "are"} not on in ${name}, so ${one ? "it is" : "they are"} left out.`] : []),
    ...(plan.envThere ? [`${o.project} has an environment in ${name} already. That one stays as it is.`] : []),
    ...(o.fromTeam.length ? [`${listed(o.fromTeam)} started from a teammate’s app, and what they wrote in it goes along.`] : []),
  ];
}

/** How one app went. `made` and `raised` changed something there; `same` had this version; `kept` was changed there and is left alone. */
export type CarriedApp = { title: string; how: "made" | "same" | "kept" | "loose" } | { title: string; how: "raised"; number: number } | { title: string; how: "failed"; why: string };
/** What came of it, in rows: what is there now, what is not, and what the person should know. */
export function resultWords(o: { place: string; project: string; pages: number; full: number; apps: readonly CarriedApp[] }): { there: string[]; not: string[]; notes: string[] } {
  const kept = o.apps.filter((a) => a.how === "kept").map((a) => a.title), loose = o.apps.filter((a) => a.how === "loose").map((a) => a.title);
  return {
    there: [...(o.pages ? [pagesWords(o.pages)] : []), ...o.apps.flatMap((a) => (a.how === "failed" ? [] : [a.how === "raised" ? `${a.title}, brought to version ${a.number}` : a.title]))],
    not: [...(o.full ? [`${counted(o.full, "page", "pages")}, because the project is full there`] : []), ...o.apps.flatMap((a) => (a.how === "failed" ? [`${a.title}. ${a.why}`] : []))],
    notes: [
      ...(kept.length ? [`${listed(kept)} ${kept.length === 1 ? "was" : "were"} changed in ${o.place} since an earlier copy. ${kept.length === 1 ? "That copy stays" : "Those copies stay"} as ${kept.length === 1 ? "it is" : "they are"}, and ${kept.length === 1 ? "is" : "are"} in ${o.project} there.`] : []),
      ...(loose.length ? [`${listed(loose)} ${loose.length === 1 ? "is" : "are"} in Builder in ${o.place}, but could not be put in ${o.project}.`] : []),
    ],
  };
}
/** Whether there is more to say than that it worked. */
export const worthSaying = (o: { full: number; apps: readonly CarriedApp[] }): boolean => o.full > 0 || o.apps.some((a) => a.how === "failed" || a.how === "kept" || a.how === "loose");
/** The same in one line, for when the window is gone. */
export function resultLine(o: { place: string; project: string; full: number; apps: readonly CarriedApp[] }): string {
  const failed = o.apps.filter((a) => a.how === "failed").map((a) => a.title), kept = o.apps.filter((a) => a.how === "kept").map((a) => a.title);
  return `${o.project} is in ${o.place} too.${failed.length ? ` ${listed(failed)} ${failed.length === 1 ? "was" : "were"} not copied.` : ""}${kept.length ? ` ${listed(kept)} ${kept.length === 1 ? "was" : "were"} changed there and ${kept.length === 1 ? "stays as it is" : "stay as they are"}.` : ""}${o.full ? ` ${counted(o.full, "page", "pages")} did not go in, because it is full there.` : ""}`;
}
