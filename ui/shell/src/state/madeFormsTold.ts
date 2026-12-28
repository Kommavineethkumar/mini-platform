// Telling whoever asked for something with a form how it goes: their own Mini follows the record it became, on this computer, and says
// when its status moves, somebody takes it, it is approved, it is written on or it is removed. The Board tells of its tasks through the
// inbox; the records of a made app have no such thing, and nobody else needs to be told.
import type { CollabScope, MiniEvent } from "@mini/types";
import { commentsRoom, linksRoom, recordsRoom } from "@mini/types/recordLinks";
import { oneLine } from "@mini/types/oneLine";
import { appLine } from "@mini/sdk/madeRecords";
import { readTeamRoom, roomClosed } from "./coreRooms";
import { activeTeamScope, bareId, teamOfRow } from "./itemDiscussions";
import { standing, standingMark, toldWords, type MadeRequest, type Standing } from "./madeFormsModel";
import { FOLLOWED, openForms } from "./madeFormsOpen";
import { itemLinkContext } from "./openLink";
import { asNow, type SharedTable } from "./madeRecords";
import { activeContext, switchContext, toast } from "./store";

/** This many are followed at once, the newest. */
const KEPT = 30;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
export interface Followed { account: string; org: string; workspace: string; me: string; app: string; key: string; into: SharedTable; record: string; title: string; now: Standing; /** The last thing somebody else said on it. */ said: number }
const same = (a: Followed, b: Followed): boolean => a.account === b.account && a.workspace === b.workspace && a.app === b.app && a.record === b.record;

/** Read each time: another window may have sent something. */
export function followed(): Followed[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(FOLLOWED) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is Followed => isObj(x) && isObj(x.into) && isObj(x.now) && typeof x.record === "string" && typeof x.app === "string" && typeof x.key === "string") : [];
  } catch { return []; }
}
function keep(list: readonly Followed[]): void { try { localStorage.setItem(FOLLOWED, JSON.stringify(list.slice(0, KEPT))); } catch { /* not followed on this computer */ } }
export function follow(scope: CollabScope, r: { app: string; key: string; request: MadeRequest; table?: SharedTable; now?: Standing }): void {
  if (!scope.account || !scope.orgId || !scope.workspaceId || !scope.self || !r.table || !r.now) return;
  const f: Followed = { account: scope.account, org: bareId(scope.orgId), workspace: bareId(scope.workspaceId), me: scope.self.id, app: r.app, key: r.key, into: r.table, record: r.request.record, title: r.request.title, now: r.now, said: Date.now() };
  keep([f, ...followed().filter((x) => !same(x, f))]);
}

const timers = new Map<string, ReturnType<typeof setTimeout>>(), quiet = new Set<string>();
const placeOf = (f: Followed): string => `${f.account} ${f.workspace} ${f.app}`;
/** Something was written in an app. Looked at a moment later, once for all that is written together. */
export function heard(ev: MiniEvent, app: string, key: string): void {
  const at = isObj(ev.scope) ? ev.scope : {}, of = followed().find((f) => f.app === app && f.key === key && f.account === ev.account && f.workspace === bareId(String(at.workspaceId ?? "")));
  if (!of || at.kind !== "workspace") return;
  const place = placeOf(of);
  // What this person did themselves is no news to them.
  if (ev.mine === true) quiet.add(place);
  clearTimeout(timers.get(place));
  timers.set(place, setTimeout(() => { timers.delete(place); const own = quiet.delete(place); void look(place, own); }, 900));
}
export async function lookAll(): Promise<void> { for (const place of new Set(followed().map(placeOf))) await look(place, false); }

/** How the requests in one app stand now, and what is new said in one line each. Out of reach: next time. */
export async function look(place: string, own: boolean): Promise<void> {
  const mine = followed().filter((f) => placeOf(f) === place), [f] = mine;
  const scope = f && teamOfRow({ account: f.account, org: f.org, note: { workspaceId: f.workspace, projectId: null } } as Parameters<typeof teamOfRow>[0]);
  if (!f || !scope?.self || scope.self.id !== f.me) return;
  const read = (room: string) => readTeamRoom(scope, f.app, room);
  let changed: { was: Followed; now: Followed; words: string }[], gone: Followed[] = [];
  try {
    const tables = [...new Set(mine.map((x) => x.into.table))], [links, talk, ...rows] = await Promise.all([read(linksRoom(f.key)), read(commentsRoom(f.key)), ...tables.map((t) => read(recordsRoom(f.key, t)))]);
    const link = new Map((links ?? []).map((e) => [e.id, e.value]));
    changed = mine.flatMap((was) => {
      const e = rows[tables.indexOf(was.into.table)]?.find((x) => x.id === was.record), v = e && asNow(was.into, e).value;
      const now = standing(was.into, isObj(v) ? v : null, (id) => link.get(id), { table: was.into.table, id: was.record });
      const said = (talk ?? []).filter((c) => isObj(c.value) && c.value.t === was.into.table && c.value.r === was.record && c.by !== f.me && c.at > was.said).sort((a, b) => b.at - a.at)[0];
      const moved = standingMark(now) !== standingMark(was.now);
      if (!moved && !said) return [];
      const text = said && isObj(said.value) ? oneLine(said.value.text, 120) : "", by = said && isObj(said.value) ? appLine(said.value.by, 80) || "Somebody" : "";
      // One who is named with "@" hears of it in the inbox.
      const words = moved ? toldWords(was.title, was.now, now, was.into.app) : text.includes(`@${scope.self?.name}`) ? "" : `${by} wrote on “${oneLine(was.title, 60)}”: ${text}`;
      return [{ was, now: { ...was, now, said: Math.max(was.said, said?.at ?? 0) }, words }];
    });
    gone = changed.filter((c) => c.now.now.gone).map((c) => c.was);
  } catch (e) {
    // No longer theirs to see: nothing is said of it, and nothing more is asked.
    if (roomClosed(e)) keep(followed().filter((x) => placeOf(x) !== place));
    return;
  }
  if (!changed.length) return;
  keep(followed().flatMap((x) => { const c = changed.find((y) => same(y.was, x)); return !c ? [x] : gone.some((g) => same(g, x)) ? [] : [c.now]; }));
  if (own) return;
  for (const { was, words } of changed.slice(0, 3)) if (words) toast(words, { icon: "hand", private: true, action: "Show", onAction: () => void show(scope, was) });
  if (changed.length > 3) toast(`${changed.length - 3} more of your requests in ${f.into.app} changed`, { icon: "hand", private: true, action: "Show", onAction: () => void show(scope, f) });
}
async function show(scope: CollabScope, f: Followed): Promise<void> {
  const go = () => openForms({ asked: `r:${f.into.table}:${f.record}`, app: f.app }, scope);
  const at = activeTeamScope.peek();
  if (at?.account === scope.account && at?.workspaceId === scope.workspaceId) { go(); return; }
  await switchContext((tree) => itemLinkContext(tree, activeContext.peek(), { workspace: f.workspace }) ?? undefined);
  go();
}
/** For tests. */
export function forgetTold(): void { for (const t of timers.values()) clearTimeout(t); timers.clear(); quiet.clear(); }
