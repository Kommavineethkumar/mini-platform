// The records of apps made in Builder as things the launcher finds (docs/design/builder-app-surfaces.md, "Everywhere in Mini"): what a row
// says of one, which rows the words typed find, and how they stand beside what an app answered itself. Mini's window looks in them here, so
// what a person types goes to no app they did not choose. Pure; recordFindLive.ts reads them.
import type { LauncherFact, LauncherItem } from "@mini/types/launcher";
import { plainLong } from "@mini/types/plainLong";
import { recordKeyOf } from "@mini/types/recordLinks";
import { appLine, recordName, upper, type MadeField, type MadeTable } from "@mini/sdk/madeRecords";
import { titleMatch } from "./rank";
import { findKindly } from "./words";

/** A record as it was read: what it holds, when it last changed. */
export interface FoundRecord { id: string; value: Record<string, unknown>; at: number }
/** Where a record is: the person's own, shared by the workspace, or shared and known only from the app's copy on this computer. */
export type RecordHome = "own" | "team" | "copy";
/** One list, ready to be looked in. */
export interface RecordRow { t: MadeTable; id: string; home: RecordHome; at: number; item: LauncherItem; /** Everything it says, for the search. */ words: string[] }

const TAGS = 3, SECOND = 3, FACTS = 20, LONG = 4000, WORD = 400;
/** Slips are looked for among this many, the ones changed last. */
export const SLIP_ROWS = 2000;
const long = (v: unknown): string => (typeof v === "string" ? v.replace(/[\u2028\u2029]/g, "\n").replace(/[^\P{C}\n\t]/gu, "").trim().slice(0, LONG).replace(/[\ud800-\udbff]$/, "") : "");

/** "30 Dec 2026", "30 Dec 2026, 9:30 AM". */
function dayWords(v: unknown, time: boolean): string {
  const m = typeof v === "string" ? /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(v) : null;
  if (!m) return "";
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0));
  if (Number.isNaN(d.getTime())) return "";
  const day = d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  return time && m[4] ? `${day}, ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}` : day;
}
/** A field in words, "" for one that says nothing. `linked`: the name of the record a link goes to, never its id. */
export function fieldWords(f: MadeField, value: Record<string, unknown>, linked: (id: string) => string | undefined): string {
  const v = value[f.name];
  switch (f.type) {
    case "link": return appLine(value[`${f.name}Name`], 120) || (typeof v === "string" && v ? (linked(v) ?? "") : "");
    case "yesno": return v === true ? "Yes" : "";
    case "number": return typeof v === "number" && Number.isFinite(v) ? v.toLocaleString() : "";
    case "date": case "datetime": return dayWords(v, f.type === "datetime");
    case "list": return Array.isArray(v) ? appLine(v.filter((x) => typeof x === "string").join(", "), 300) : "";
    case "long": return plainLong(long(v));
    default: return appLine(v, 300);
  }
}

/** What the launcher shows of one record. `view`: the app's, which opens it. */
export function recordRow(t: MadeTable, r: FoundRecord, home: RecordHome, view: string, linked: (id: string) => string | undefined): RecordRow {
  const title = recordName(t, r.value), label = (f: MadeField) => upper(f.words);
  const filled = t.fields.flatMap((f) => { const v = fieldWords(f, r.value, linked); return v ? [{ f, v }] : []; });
  const rest = filled.filter(({ f }) => f.name !== t.title && f.type !== "choice" && f.type !== "yesno" && f.type !== "long");
  // What it belongs to first. A bare number or day needs its name.
  const second = [...rest.filter((x) => x.f.type === "link"), ...rest.filter((x) => x.f.type !== "link")].slice(0, SECOND)
    .map(({ f, v }) => appLine(f.type === "number" || f.type === "date" || f.type === "datetime" ? `${label(f)} ${v}` : v, 90));
  const tags = [...filled.filter(({ f }) => f.type === "choice" && f.name !== t.title).map(({ v }) => v), ...filled.filter(({ f }) => f.type === "yesno").map(({ f }) => label(f))].slice(0, TAGS).map((text) => ({ text: appLine(text) }));
  const notes = filled.filter(({ f }) => f.type === "long" && f.name !== t.title), text = notes.map(({ f, v }) => (notes.length > 1 ? `${label(f)}\n${v}` : v)).join("\n\n").slice(0, LONG);
  const by = home === "team" && !t.fields.some((f) => f.name === "addedBy") ? appLine(r.value.addedBy, 80) : "";
  const facts: LauncherFact[] = [...filled.filter(({ f }) => f.type !== "long" && f.name !== t.title).map(({ f, v }) => ({ label: label(f), value: v })), ...(by ? [{ label: "Added by", value: by }] : [])].slice(0, FACTS - 1);
  if (home === "copy") facts.push({ label: "Shared", value: `As it was when ${t.app} was last open here` });
  return {
    t, id: r.id, home, at: r.at,
    words: [title, t.one, ...filled.map(({ f, v }) => (f.type === "yesno" ? f.words : (f.type === "long" ? plainLong(long(r.value[f.name]), true) : v).slice(0, WORD))), ...filled.flatMap(({ f }) => (f.type === "number" || f.type === "date" ? [String(r.value[f.name])] : []))],
    item: {
      id: `${t.table}:${r.id}`.slice(0, 200), title, subtitle: [upper(t.one), ...second].join(" · "), ...(tags.length ? { tags } : {}), detail: { ...(text ? { text } : {}), facts },
      // A shared one is brought up from the workspace also for someone who still keeps records of their own.
      actions: [{ do: "open", title: `Open ${t.one}`.slice(0, 60), icon: "right", view, params: home === "team" ? { sharedItem: recordKeyOf({ table: t.table, id: r.id }) } : { table: t.table, record: r.id } }],
    },
  };
}

export interface Hit { row: RecordRow; close?: string }
/** The records `query` finds, the best named first and then the ones changed last. Those that are close to it but for a slip only when none has its words. */
export function findRecords(rows: readonly RecordRow[], query: string, most: number): Hit[] {
  const exact = findKindly(rows, query, (r) => r.words, () => "").filter((x) => !x.close);
  const hits = exact.length || query.trim().length < 4 ? exact : findKindly([...rows].sort((a, b) => b.at - a.at).slice(0, SLIP_ROWS), query, () => [], (r) => r.item.title);
  return hits.map((h) => ({ h, n: titleMatch(query, h.x.item.title) })).sort((a, b) => b.n - a.n || b.h.x.at - a.h.x.at).slice(0, most).map(({ h }) => ({ row: h.x, ...(h.close ? { close: h.close } : {}) }));
}

/** How far the reading of a list is. `closed`: not shared, or not with this person. `away`: it could not be read. */
export type ListState = "reading" | "ready" | "closed" | "away";
export interface RecordList { t: MadeTable; own: ListState; /** This person uses the shared records here, so what the app itself has of them is a copy. */ usesTeam: boolean; team: ListState }

/**
 * Whether what the app itself answered about a record stands. Of records the workspace shares, only what the workspace gives this person
 * now counts: the app may answer from a copy on this computer. `live`: the ids of the team's records that were read.
 */
export function standsBy(list: RecordList | undefined, id: string, live: ReadonlySet<string>): boolean {
  if (!list?.t.team || list.own === "away") return true;
  if (list.own === "reading") return false;
  if (!list.usesTeam) return true;
  return list.team === "away" || (list.team === "ready" && live.has(id));
}
