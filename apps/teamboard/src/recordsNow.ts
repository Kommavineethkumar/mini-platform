// The shared records of made apps that are on a task: what Board asks their app (`<ns>.linked.items.v1`, developer/linked-items.md), and
// how it reads the answer. A link keeps the name a record had when it was added; what is shown is what its app calls it now, and how it
// stands. The two follow each other through Mini's window (docs/design/made-app-links.md), so here nothing is ever set. Pure;
// useRecords.ts asks, WorkLinks.tsx draws.
import { LINKED_LIMITS, type LinkedItem, type LinkedProvider, findLinkedProviders, parseLinkedAnswer } from "@mini/sdk/linked";
import { isAppId, isTitle, rec } from "./linkedWork";
import { recordOf } from "./privateWork";
import type { AnyLink, WorkFace } from "./privateWork";

export interface RecordNow { title: string; /** "Talking" */ stands?: string; done: boolean }
/** `closed`: this person may not see it, and the link says no more than what everyone reads. */
export type RecordSays = RecordNow | "gone" | "closed";
/** By the link's key. A link that is not in it: its app did not say, so it shows as it was added. */
export type RecordsNow = ReadonlyMap<string, RecordSays>;
export const NO_RECORDS: RecordsNow = new Map();

/** The made apps here that can name their shared records. */
export const madeProviders = (actions: unknown): LinkedProvider[] => findLinkedProviders(actions).filter((p) => isAppId(p.appId) && !p.appId.startsWith("dev.mini."));

/** What to ask, one call for each app. A task holds 20 links, so one call is enough. */
export function recordAsks(links: readonly AnyLink[]): { app: string; keys: string[] }[] {
  const out = new Map<string, Set<string>>();
  for (const l of links) { const r = recordOf(l); if (r) out.set(r.app, (out.get(r.app) ?? new Set()).add(r.key)); }
  return [...out].map(([app, keys]) => ({ app, keys: [...keys].slice(0, LINKED_LIMITS.keys) }));
}

/**
 * The answers by app, for these links. A record is only called gone when its app read the workspace itself (`live`): this device's
 * own copy may be older than the record.
 */
export function readRecords(answers: ReadonlyMap<string, unknown>, links: readonly AnyLink[]): RecordsNow {
  const out = new Map<string, RecordSays>(), read = new Map<string, { items: Map<string, LinkedItem>; live: boolean; closed: boolean }>();
  for (const [app, answer] of answers) {
    const items = parseLinkedAnswer(answer);
    if (items) read.set(app, { items: new Map(items.map((i) => [i.key, i])), live: rec(answer)?.live === true, closed: rec(answer)?.closed === true });
  }
  for (const l of links) {
    const at = recordOf(l), said = at && read.get(at.app), item = said?.items.get(at?.key ?? "");
    if (item) out.set(l.key, { title: isTitle(item.title) ? item.title : l.title, ...(item.state ? { stands: item.state.label } : {}), done: item.state?.tone === "ok" });
    else if (said?.closed) out.set(l.key, "closed");
    else if (said?.live) out.set(l.key, "gone");
  }
  return out;
}

/** What stands beside a record's name: how it stands and in which app, that it is gone, or that it is not for this person. */
export function recordSaid(now: RecordSays, face: Pick<WorkFace, "name">): string {
  if (now === "gone") return `No longer in ${face.name}`;
  if (now === "closed") return `You can't see it in ${face.name}`;
  return now.stands ? `${now.stands} · ${face.name}` : face.name;
}
