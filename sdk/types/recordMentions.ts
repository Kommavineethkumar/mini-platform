// Which notes mention which records of the team's own apps (docs/design/made-app-links.md): what Notes answers Mini's window, which shows
// a record's notes beside it. The window reads the team's notes as the person and hands them over, so nobody hears of a note they may not
// open. The answer is for the window alone: the app the record is in is told nothing of it.
import * as MINI from "./appIds.ts";
import { itemLink, itemLinkParts } from "./itemLink";
import { recordOfKey } from "./recordLinks";
import { parseSharedKey } from "./sharedItem";

export const NOTES_APP = MINI.notes;
export const RECORD_MENTIONS = "notes.record.mentions.v1";
/** The room of the team's notes, in a workspace and in a project. */
export const NOTES_ROOM = "notes";
export const MENTION_LIMITS = { /** Notes in one answer. */ notes: 1000, /** Records of one note. */ records: 100, title: 120 } as const;

/** A note that mentions records. */
export interface NoteMention {
  /** What Mini opens it by: `mine:<id>` for one of the person's own, else the id of a team's note. */
  key: string;
  title: string;
  updatedAt: number;
  /** The team can read it too. */
  team?: true;
  records: { app: string; key: string; /** The Portal's own id of the workspace, as the link has it. */ workspace?: string }[];
}
export interface RecordMentions { notes: NoteMention[]; /** Older ones were left out. */ more?: true }
/** `team`: the notes of the team's room as they are now, when the window could read them. Without it, the copy this device keeps counts. */
export interface RecordMentionsAsk { team?: { value: unknown }[] }

const text = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim().slice(0, max) : "");
/** The answer, read as something from outside: a row that is not one is left out. Never throws. */
export function parseMentions(raw: unknown): NoteMention[] {
  const all = raw && typeof raw === "object" ? (raw as { notes?: unknown }).notes : null;
  return (Array.isArray(all) ? all.slice(0, MENTION_LIMITS.notes) : []).flatMap((v): NoteMention[] => {
    const r = (v && typeof v === "object" ? v : {}) as Record<string, unknown>, key = parseSharedKey(r.key), records = Array.isArray(r.records) ? r.records.slice(0, MENTION_LIMITS.records) : [];
    if (!key) return [];
    const named = records.flatMap((x): NoteMention["records"] => {
      const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>, app = text(o.app, 128), at = parseSharedKey(o.key), workspace = text(o.workspace, 120);
      return app && at && recordOfKey(at) ? [{ app, key: at, ...(workspace ? { workspace } : {}) }] : [];
    });
    return named.length ? [{ key, title: text(r.title, MENTION_LIMITS.title) || "Untitled", updatedAt: typeof r.updatedAt === "number" && Number.isFinite(r.updatedAt) ? r.updatedAt : 0, ...(r.team === true ? { team: true as const } : {}), records: named }] : [];
  });
}

const FENCE = /^\s*(`{3,}|~{3,})/;
/** The address of a named link, set apart from the marks around it. */
const TARGET = /\]\((mini:\/\/[^)\s]+)\)/g;
const CODE = /(`+)(?!`).*?[^`]\1(?!`)/g;

/** The records a note's text links to: each once, wherever in the text, and not in code. */
export function mentionsIn(text: string): NoteMention["records"] {
  const out = new Map<string, NoteMention["records"][number]>();
  let fence = "";
  if (!text.includes("mini://")) return [];
  for (const line of text.split(/\r?\n/)) {
    const mark = FENCE.exec(line)?.[1]?.[0];
    if (mark) { fence = !fence ? mark : mark === fence ? "" : fence; continue; }
    if (fence || !line.includes("mini://")) continue;
    for (const p of itemLinkParts(line.replace(CODE, " ").replace(TARGET, "] $1 "))) {
      if (!("link" in p) || !recordOfKey(p.link.key)) continue;
      const { app, key, workspace } = p.link;
      out.set(JSON.stringify([app, key, workspace]), { app, key, ...(workspace ? { workspace } : {}) });
      if (out.size >= MENTION_LIMITS.records) return [...out.values()];
    }
  }
  return [...out.values()];
}

const HEAD = 600;
/** An entry of the team's room as the window hands it over: what the note is called and what it mentions, and nothing else it says. Null for a note that mentions no record. */
export function mentionEntry(id: string, value: unknown): { value: unknown } | null {
  const n = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  if (typeof n.text !== "string" || !n.text.includes("mini://")) return null;
  const links = mentionsIn(n.text).flatMap((r) => itemLink(r) ?? []);
  if (!links.length) return null;
  // Down to the first line that says something: a line of marks alone is no name, so Notes takes the next one.
  const top = n.text.slice(0, HEAD).split(/\r?\n/), named = top.findIndex((l) => /[^\s#>*+\-[\]\d.]/.test(l) && !FENCE.test(l));
  const head = top.slice(0, named + 1).filter((l) => l.trim() && !FENCE.test(l)).join("\n");
  return { value: { id, text: `${head}\n\n${links.join("\n")}`, pinned: false, createdAt: n.createdAt, updatedAt: n.updatedAt, ...(n.trashedAt === undefined ? {} : { trashedAt: n.trashedAt }) } };
}
