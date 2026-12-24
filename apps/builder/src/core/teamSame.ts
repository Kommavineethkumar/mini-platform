// While someone describes an app: does the team already have one like it, or has a teammate asked for one (docs/design/
// builder-team-apps.md, "Before two people make the same app")? Plain word matching on what the person can read on Start anyway. Nothing
// is sent anywhere for it. It would rather say nothing than name an app that has little to do with the words.
import type { TeamApp } from "./teamApps";
import { made, type TeamAsk } from "./teamAsks";

export type Same = { app: TeamApp } | { ask: TeamAsk };
export const sameId = (s: Same): string => ("app" in s ? s.app.key : s.ask.id);

/** Words that nearly every description of an app has, so sharing them means nothing. */
const COMMON = new Set(`a about add all also an and any app application are as at be because been button by can change create day do does done each easily easy every
  everybody everyone everything for from get give go has have help helps her his how i if in into is it item its keep kept let like list log make many me more my name need new no not of on
  one open or other our out over page people person place put quick quickly screen see set should show simple so some someone something start team teammate that the their them then there these they thing this
  time to today track tracker up use used user want was we week what when where whether which who whose will with work workspace would you your`.split(/\s+/).map(stem));

/** "Keys" and "key", "entries" and "entry": one word. */
function stem(w: string): string {
  if (w.length > 4 && w.endsWith("ies")) return `${w.slice(0, -3)}y`;
  if (w.length > 4 && /(?:s|x|z|ch|sh)es$/.test(w)) return w.slice(0, -2);
  return w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w;
}
/** The words that say what an app is about. */
export function telling(text: string): Set<string> {
  const all = text.slice(0, 2000).normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return new Set(all.map(stem).filter((w) => w.length > 1 && !COMMON.has(w)));
}

/** How alike two descriptions are, from 0 to 1. One word in common is enough only when it is all that both say. */
export function alike(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  let both = 0;
  for (const w of a) if (b.has(w)) both++;
  const least = Math.min(a.size, b.size), most = Math.max(a.size, b.size);
  if (!both || (both === 1 && most > 2)) return 0;
  return both / least >= 0.5 ? (both / least + both / most) / 2 : 0;
}

/**
 * The one that is most like the words, or undefined: an app that a teammate shows, before an ask for one. Not the person's own, not a
 * version suggested for another app, and not an ask whose app is there to try, because that app is the better answer.
 */
export function sameAs(text: string, apps: readonly TeamApp[], asks: readonly TeamAsk[], not: ReadonlySet<string> = new Set()): Same | undefined {
  const said = telling(text);
  if (!said.size) return undefined;
  const best = <T>(all: readonly T[], id: (x: T) => string, of: (x: T) => readonly string[]): T | undefined => all.filter((x) => !not.has(id(x)))
    .map((x) => ({ x, how: Math.max(...of(x).map((t) => alike(said, telling(t)))) })).filter((x) => x.how > 0).sort((a, b) => b.how - a.how)[0]?.x;
  // What was asked for says more about an app made for it than its name does.
  const askedFor = (key: string) => asks.filter((a) => a.makers.some((m) => m.app?.key === key)).map((a) => a.text);
  const app = best(apps.filter((a) => !a.mine && !a.of), (a) => a.key, (a) => [a.name, `${a.name} ${a.about}`, a.about, ...askedFor(a.key)]);
  if (app) return { app };
  const ask = best(asks.filter((a) => !a.mine && !made(a) && !a.makers.some((m) => m.mine)), (a) => a.id, (a) => [a.text]);
  return ask && { ask };
}
