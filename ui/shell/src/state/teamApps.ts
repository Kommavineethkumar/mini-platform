// The apps a team works in here that this person does not have yet, as rules: what teammates keep on the shelf, what the first steps
// lead to and what they changed lately says which. No state and no UI (teamApps.test.ts); state/teamAppsStore.ts has the live half.

/** Something of the team's that opens in an app. */
export interface Used { app: string; key: string; title: string }
export interface TeamApp { id: string; name: string; /** What needs it, by title: what is kept first. */ things: string[] }
export interface Uses {
  /** Kept for the team, or named in its first steps: one is enough. */
  kept: Iterable<Used>;
  /** What teammates changed, with who and when. */
  changed: Iterable<Used & { by: { id: string }; at: number }>;
  me: string;
  now: number;
}
const MONTH_MS = 30 * 864e5;
/** Teammates have to have worked on this many things lately before an app counts: one may have been a try. */
export const ENOUGH = 2;

/** Every app the team uses here, by id, with what is in it. */
export function usedApps({ kept, changed, me, now }: Uses): Map<string, Used[]> {
  const all = new Map<string, Map<string, Used>>(), sure = new Set<string>();
  const put = (u: Used) => { const of = all.get(u.app) ?? new Map<string, Used>(); if (!of.has(u.key)) of.set(u.key, u); all.set(u.app, of); };
  for (const u of kept) { put(u); sure.add(u.app); }
  for (const u of changed) if (u.by.id !== me && now - u.at < MONTH_MS) put(u);
  return new Map([...all].filter(([app, of]) => sure.has(app) || of.size >= ENOUGH).map(([app, of]) => [app, [...of.values()]]));
}

/** Those the person can be offered: they come with Mini and are not here. One that is here and turned off was turned off by the person. */
export function missingApps(used: ReadonlyMap<string, readonly Used[]>, here: ReadonlySet<string>, bundled: ReadonlyMap<string, { name: string }>): TeamApp[] {
  return [...used].flatMap(([id, of]) => { const name = bundled.get(id)?.name; return name && !here.has(id) ? [{ id, name, things: of.map((u) => u.title) }] : []; })
    .sort((a, b) => b.things.length - a.things.length || a.name.localeCompare(b.name));
}

const list = (names: readonly string[]): string => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
/** "Canvas and Cookbook"; "Canvas, Cookbook and 2 more" from four on. */
export const appsWords = (apps: readonly TeamApp[]): string => (apps.length > 3 ? `${apps[0].name}, ${apps[1].name} and ${apps.length - 2} more` : list(apps.map((a) => a.name)));
export const addWords = (apps: readonly TeamApp[]): string => (apps.length === 1 ? `Add ${apps[0].name}` : `Add ${apps.length} apps`);
/** The same where nothing beside it says why. */
export const addAllWords = (apps: readonly TeamApp[]): string => (apps.length === 1 ? `Add ${apps[0].name}, which your team uses` : `Add the ${apps.length} apps your team uses`);

/** Why: what cannot be opened without it. */
export function whyWords(apps: readonly TeamApp[]): string {
  const things = apps.flatMap((a) => a.things), one = apps.length === 1, more = things.length - 1;
  const what = more === 0 ? `“${things[0]}” opens` : more === 1 ? `“${things[0]}” and 1 more thing open` : `“${things[0]}” and ${more} more things open`;
  return `${what} in ${one ? "it" : "them"}. ${one ? "It comes" : "They come"} with Mini and ${one ? "is" : "are"} not on this computer yet.`;
}
