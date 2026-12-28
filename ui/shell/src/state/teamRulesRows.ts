// Rules for a row that is written in one of a team's tables (docs/design/team-rules.md). A table says who wrote a row last and when, not
// whether it is new, so each Mini that may change things there remembers which rows it has seen, where a rule waits for that table. A row
// is written cell by cell: rules see to it once it has been left alone for a minute, first the Mini of whoever wrote it, then any other.
import type { CollabScope, MiniEvent } from "@mini/types";
import * as MINI from "@mini/types/appIds";
import { parseCoreDoc, type CoreEntry } from "@mini/types/coreRoom";
import { itemLink } from "@mini/types/itemLink";
import { LATE_DAYS, ROWS_MAX, offFor, ruleLine, runId, runsOf, seenTo, type Rule, type Says, type Table } from "@mini/types/teamRules";
import { api, req } from "../api/client";
import { readCoreRoom, readTeamRoom, teamRoomPath } from "./coreRooms";
import { eventIn } from "./itemDiscussions";
import { placeOf, tablesOf } from "./ruleDraft";
import { placePath } from "./starters";
import { ROWS_KEY, TABLE_ROOM } from "./teamRulesOpen";
import { rulesFor, runRule } from "./teamRulesRun";
import { rulesIn } from "./teamRulesStore";
import { places } from "./teamRulesTime";

/** As for what is late: a busy table has its rows seen to over a few looks. */
const AT_ONCE = 10;
/** More rows than this that one person wrote in one moment were brought in, from a file or another table: nobody wants a task for each. */
const BROUGHT = 10, MOMENT_MS = 5000;
/** A row that nobody has touched for this long is written. Others wait a little longer: whoever wrote it has their own Mini see to it. */
export const ROW_REST_MS = 60_000;
export const ROW_OTHERS_MS = 90_000;
const SPREAD_MS = Math.random() * 30_000, LEARN_MS = 2000;
/** A device keeps this many rules in mind, and of each the rows it saw last. A table holds 1,900. */
const RULES = 30, ROWS = 2500;

type WhenRow = Extract<Rule["when"], { on: "row" }>;
type RowRule = Rule & { when: WhenRow };
/** What this device has seen of a table for one rule: the rows that fit it, up to which change, and which wording of the rule that was for. */
interface Seen { at: number; rule: number; table: string; rows: string; upTo: number }
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
function known(): Record<string, Seen> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(ROWS_KEY) ?? "null");
    return Object.fromEntries(Object.entries(isObj(v) ? v : {}).filter((e): e is [string, Seen] => { const s = e[1]; return isObj(s) && [s.at, s.rule, s.upTo].every((n) => typeof n === "number") && typeof s.rows === "string" && typeof s.table === "string"; }));
  } catch { return {}; }
}
function keep(all: Record<string, Seen>): void {
  try {
    const some = Object.entries(all).slice(-RULES);
    if (some.length) localStorage.setItem(ROWS_KEY, JSON.stringify(Object.fromEntries(some))); else localStorage.removeItem(ROWS_KEY);
  } catch { /* the next look only learns which rows there are */ }
}
const placeKey = (s: CollabScope): string => `${s.key} ${s.self?.id ?? ""}`;
const seenKey = (s: CollabScope, r: Rule): string => `${placeKey(s)} ${r.id}`;
function remember(key: string, was: string, more: readonly string[], rest: Omit<Seen, "rows">): void {
  const { [key]: _old, ...others } = known(), rows = [...new Set([...was.split(" "), ...more])].filter(Boolean).slice(-ROWS).join(" ");
  keep({ ...others, [key]: { ...rest, rows } });
}
/** Leave out what is kept for rules of this place that are no longer on. */
function drop(scope: CollabScope, rules: readonly Rule[]): void {
  const all = known(), mine = `${placeKey(scope)} `, on = new Set(rules.map((r) => seenKey(scope, r))), left = Object.entries(all).filter(([k]) => !k.startsWith(mine) || on.has(k));
  if (left.length < Object.keys(all).length) keep(Object.fromEntries(left));
}

/** A row's cells, by the ids of their columns. One that says nothing yet has none. */
const cellsOf = (e: CoreEntry): [string, string][] => (e.id.startsWith("r:") && isObj(e.value) ? Object.entries(e.value).filter((c): c is [string, string] => /^c\d{1,3}$/.test(c[0]) && typeof c[1] === "string" && !!c[1].trim()) : []);
const bare = (v: string): string => ruleLine(v, 200).toLowerCase();
const says = (cells: readonly [string, string][], where: Says | undefined): boolean => (where ? cells.some(([id, v]) => id === where.id && bare(v) === bare(where.is)) : cells.length > 0);

type About = Parameters<typeof runRule>[3];
/** What a rule makes of a row: named after its first cells, with all of them in its notes and the way back to the table. */
function aboutRow(scope: CollabScope, e: CoreEntry, table: Table, by: { id: string; name: string }): About {
  const cells = new Map(cellsOf(e)), said = table.columns.flatMap((c) => { const v = ruleLine(cells.get(c.id), 300); return v ? [{ name: c.name, v }] : []; });
  const title = ruleLine(said.slice(0, 3).map((c) => c.v).join(", "), 80) || "A row";
  const link = itemLink({ app: MINI.tables, key: table.id, ...(scope.workspaceId ? { workspace: scope.workspaceId } : {}), ...(scope.projectId ? { project: scope.projectId } : {}) });
  return { item: { app: MINI.tables, key: table.id, title }, words: title, tell: [`A row in ${table.name}${link ? `: ${link}` : ""}`, ...said.slice(0, 20).map((c) => `${c.name}: ${c.v}`)].join("\n"), holder: by, now: null, day: "row" };
}

/** One look at a time, so that a table is not looked at twice at once. */
let turn: Promise<void> = Promise.resolve();
/** See to what was written in tables, in this place or in every one this person may change things in. */
export function lookForRows(only?: CollabScope): Promise<void> {
  turn = turn.then(async () => {
    const more = { left: AT_ONCE };
    // A place that cannot be reached does not keep the others waiting.
    for (const s of only ? [only] : places()) await inPlace(s, more).catch(() => undefined);
  });
  return turn;
}
async function inPlace(scope: CollabScope, more: { left: number }): Promise<void> {
  const rules = (await rulesFor(scope)).filter((r): r is RowRule => r.when.on === "row"), tables = new Set(rules.map((r) => r.when.table.id));
  drop(scope, rules);
  for (const id of tables) await inTable(scope, id, rules.filter((r) => r.when.table.id === id), more).catch(() => undefined);
}

async function inTable(scope: CollabScope, id: string, rules: readonly RowRule[], more: { left: number }): Promise<void> {
  const me = scope.self?.id, had = known(), now = Date.now();
  // A rule is for what is written after it was set, or changed, and this device can tell what that is only when it has seen the table since, and not long ago.
  const seen = new Map(rules.flatMap((r) => { const s = had[seenKey(scope, r)]; return s && s.table === id && s.rule === r.at && now - s.at < LATE_DAYS * 864e5 ? [[r, s] as const] : []; }));
  const since = seen.size === rules.length ? Math.min(...[...seen.values()].map((s) => s.upTo)) : 0;
  const path = teamRoomPath(scope, MINI.tables, `table-${id}`, "", since > 0 ? { since: String(since) } : {});
  if (!me || !path) return;
  const doc = parseCoreDoc(await req<unknown>("GET", path)), rows = doc.entries.map((e) => ({ e, id: e.id.slice(2), cells: cellsOf(e) }));
  let ran: { ids: Set<string>; from: number } | undefined, table: Table | null | undefined, people: { id: string; name: string }[] = [], next = Number.POSITIVE_INFINITY;
  look: for (const rule of rules) {
    const key = seenKey(scope, rule), s = seen.get(rule), fit = rows.filter((r) => says(r.cells, rule.when.where)), rest = { at: now, rule: rule.at, table: id };
    if (!s) { remember(key, had[key]?.table === id ? had[key].rows : "", fit.map((r) => r.id), { ...rest, upTo: doc.head }); continue; }
    const old = new Set(s.rows.split(" ")), fresh = fit.filter((r) => !old.has(r.id)), done: string[] = [];
    let open = false;
    if (fresh.length) {
      if (!ran) {
        // In a table this busy the oldest runs are taken out: a row from before the ones that are left was seen to, or is let go.
        const all = (await readCoreRoom(scope, "ruleruns"))?.entries ?? [], had = runsOf(all).filter((r) => r.day === "row").map((r) => r.at);
        ran = { ids: seenTo(all, now), from: had.length < ROWS_MAX ? 0 : Math.min(...had) };
      }
      const { ids, from } = ran;
      const entries = await rulesIn(scope), what = (row: string) => `row\u0000${id}\u0000${row}`;
      const brought = (r: (typeof fresh)[number]) => fresh.filter((x) => x.e.by === r.e.by && Math.abs(x.e.at - r.e.at) <= MOMENT_MS).length > BROUGHT;
      for (const r of fresh) {
        // Whoever has rules off for what they do has them off for this too, in anybody's Mini.
        if (r.e.at < Math.max(rule.at, from) || now - r.e.at > LATE_DAYS * 864e5 || ids.has(runId(rule.id, what(r.id))) || offFor(entries, r.e.by) || brought(r)) { done.push(r.id); continue; }
        const due = r.e.at + (r.e.by === me ? ROW_REST_MS : ROW_OTHERS_MS + SPREAD_MS);
        if (due > now) { open = true; next = Math.min(next, due - now); continue; }
        if (more.left > 0) {
          if (table === undefined) {
            const [list, board] = await Promise.all([readTeamRoom(scope, MINI.tables, TABLE_ROOM), api.portal<unknown>(scope.account ?? "", "GET", `${placePath(scope)}/board?assignee=me`)]);
            table = tablesOf(list).find((t) => t.id === id) ?? null; people = placeOf(board).people;
          }
          // Taken off for the team meanwhile. The form says that the rule does nothing.
          if (!table) return;
          if (rule.when.where && !table.columns.some((c) => c.id === rule.when.where?.id)) continue look;
          // Another Mini does nothing for a row that whoever wrote it may no longer do here: they have left, or may only look now.
          const by = people.find((p) => p.id === r.e.by);
          if (!by) { done.push(r.id); continue; }
          if (await runRule(scope, rule, what(r.id), aboutRow(scope, r.e, table, by), true)) { more.left--; done.push(r.id); continue; }
        }
        // Not done now: another Mini was quicker, or too much is going on. The next look tells which.
        open = true; next = Math.min(next, ROW_REST_MS);
      }
    }
    remember(key, s.rows, done, { ...rest, upTo: open ? s.upTo : doc.head });
  }
  if (Number.isFinite(next)) lookAgain(scope, next + 500);
}

const waiting = new Map<string, { at: number; timer: ReturnType<typeof setTimeout> }>();
/** Look at a place once more in a while. The soonest counts: that look finds the next. */
function lookAgain(scope: CollabScope, ms: number): void {
  const was = waiting.get(scope.key), at = Date.now() + ms;
  if (was && was.at <= at) return;
  clearTimeout(was?.timer);
  waiting.set(scope.key, { at, timer: setTimeout(() => { waiting.delete(scope.key); void lookForRows(scope); }, ms) });
}
/** Somebody wrote in a table a rule waits for, or set such a rule: then each Mini learns right away which rows are there. When it could not hear
 *  the team for a while, it looks where a rule waits. */
export function rowsHeard(ev: MiniEvent): void {
  const wrote = ev.type === "portal.collab.ops", rules = isObj(ev.target) && ev.target.id === "core/rules", waits = wrote ? [] : Object.keys(known());
  const meant = (s: CollabScope): boolean => (wrote ? eventIn(ev, s) : (!ev.account || ev.account === s.account) && waits.some((k) => k.startsWith(`${placeKey(s)} `)));
  for (const s of places()) if (meant(s)) lookAgain(s, wrote && !rules ? ROW_REST_MS + 500 : LEARN_MS + SPREAD_MS / 10);
}
/** This person switched rules on or off for what they do here: what was written meanwhile is no longer new. */
export function rowsAnew(scope: CollabScope): void { drop(scope, []); lookAgain(scope, LEARN_MS); }
/** For tests: forget what is waited for. */
export function resetRowsForTests(): void { for (const w of waiting.values()) clearTimeout(w.timer); waiting.clear(); turn = Promise.resolve(); }
