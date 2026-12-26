// Opening what was brought to a meeting (bring.ts): pages as one group of tabs in Browser, everything else in its own app, side by
// side as far as Mini shows views beside each other. Each app decides for itself what it shows. Never throws.
import { WORKSPACE } from "@mini/kit/src/workspacePath";
import { appWords, fileWay, isPdf, openPlan, openedSaid, type Brought, type Thing } from "./bring";
import { MEETING_LINKS_MAX } from "./meetingLinks";
import type { OpenedLinks } from "./openLinks";

const APPS_PATH = "/api/v1/apps?context=current";
const READER = "dev.mini.reader";

export interface BringHost {
  request(method: string, path: string): Promise<unknown>;
  openView(o: { app: string; view: string; slot?: "pane"; params: Record<string, unknown>; newInstance?: boolean; arrive?: "glow" }): void;
  send(o: { intent: string; data: Record<string, unknown> }): Promise<{ ok: boolean; status?: string }>;
  openPages(urls: string[], name: string, current: () => boolean): Promise<OpenedLinks>;
}

const rec = (x: unknown): Record<string, unknown> | null => (typeof x === "object" && x !== null ? (x as Record<string, unknown>) : null);
/** The installed apps that are on, or null when that cannot be read, which stops nothing. */
async function appsHere(host: BringHost): Promise<Map<string, boolean> | null> {
  const apps = await host.request("GET", APPS_PATH).catch(() => null);
  return Array.isArray(apps) ? new Map(apps.flatMap((a) => { const r = rec(a); return typeof r?.id === "string" ? [[r.id, r.enabled !== false] as const] : []; })) : null;
}

/** `beside`: it comes next to what is open, instead of in its place; `again`: a second view of an app that is open already. */
async function openOne(what: Exclude<Thing, { kind: "page" }>, host: BringHost, here: Map<string, boolean> | null, beside: boolean, again: boolean): Promise<string | null> {
  const placed = { ...(beside ? { slot: "pane" as const, arrive: "glow" as const } : {}), ...(again ? { newInstance: true } : {}) };
  if (what.kind === "file") {
    if (isPdf(what.path) && (!here || here.get(READER))) { host.openView({ app: READER, view: "main", params: { path: what.path }, ...placed }); return null; }
    const way = fileWay(what.path);
    // What went wrong there, or that no app takes it, Mini has said itself.
    await host.send({ intent: way.intent, data: { path: `${WORKSPACE}/${what.path}`, ...(way.mime ? { mime: way.mime } : {}) } });
    return null;
  }
  const { name } = appWords(what.app), Name = name[0]?.toUpperCase() + name.slice(1);
  if (here && !here.has(what.app)) return `${Name} is not installed here. Install it from the Library, then try again.`;
  if (here?.get(what.app) === false) return `${Name} is turned off. Turn it on in the Library, then try again.`;
  host.openView({ app: what.app, view: what.view, params: what.params, ...placed });
  return null;
}

/** Null when it opened, else why not, in words. */
export async function openThing(item: Brought, group: string, host: BringHost, current: () => boolean): Promise<string | null> {
  try {
    if (item.what.kind === "page") {
      const r = await host.openPages([item.what.url], group, current);
      return r.stale || r.opened > 0 ? null : "Browser could not open that page. Try again.";
    }
    const here = await appsHere(host);
    return current() ? await openOne(item.what, host, here, false, false) : null;
  } catch { return `“${item.title}” could not be opened. Try again.`; }
}

export interface OpenedAll { /** Why some did not open, in words. */ problem: string | null; /** That more are in the event than fit. */ said: string | null }
/** `current`: the person is still where they pressed. Once the first thing is open they are not, and the rest still opens. */
export async function openAll(items: readonly Brought[], group: string, host: BringHost, current: () => boolean): Promise<OpenedAll> {
  const plan = openPlan(items), problems: string[] = [], shown = new Map<string, number>();
  const here = plan.others.length > 0 ? await appsHere(host) : null;
  if (!current()) return { problem: null, said: null };
  let open = 0;
  if (plan.pages.length > 0) {
    let missed = 0, tabs = 0;
    // As many at a time as one press opens; Browser puts a second lot in the group of the same name.
    for (let i = 0; i < plan.pages.length; i += MEETING_LINKS_MAX) {
      const some = plan.pages.slice(i, i + MEETING_LINKS_MAX), r = await host.openPages(some, group, () => true).catch(() => null);
      tabs += r?.opened ?? 0;
      missed += r ? r.failed : some.length;
      if (!r?.opened) { missed += plan.pages.length - i - some.length; break; }
    }
    if (tabs > 0) open++;
    if (missed > 0) problems.push(missed === 1 ? "One page could not be opened." : `${missed} pages could not be opened.`);
  }
  for (const what of plan.others) {
    const app = what.kind === "view" ? what.app : isPdf(what.path) ? READER : "";
    const times = shown.get(app) ?? 0;
    try {
      const problem = await openOne(what, host, here, open > 0, !!app && times > 0);
      if (problem) { if (!problems.includes(problem)) problems.push(problem); continue; }
      open++;
      if (app) shown.set(app, times + 1);
    } catch { problems.push("One of them could not be opened. Try again."); }
  }
  return { problem: problems.length > 0 ? problems.join(" ") : null, said: openedSaid(plan) };
}
