// A record that a made app shares with the workspace, as a card in one of Mini's own apps: on a Canvas board, in a note
// (docs/design/made-app-links.md). Mini's window reads the record as the person and says what the card shows (`mini.shared.look`,
// ui/shell/src/state/recordCards.ts), so the app needs no way into the other app, and hears when somebody changed it. What a record says
// is a teammate's words: one short line each, and checked again on this side. Pure.
import { isAppId } from "./pageDrop";
import { oneLine } from "./oneLine";
import { recordOfKey, type StatusValue } from "./recordLinks";
import { SHARED_KEY_MAX } from "./sharedItem";

export interface RecordRef { app: string; key: string }
/** One thing its status can be, in the app's own word for it. */
export interface RecordChoice { label: string; value: StatusValue; done: boolean }
export interface RecordStatus {
  /** The field that holds it, for `mini.shared.set`. */
  field: string;
  /** What the record holds now, null for nothing. */
  value: StatusValue | null;
  /** In words, or "" while it has none. */
  label: string;
  done: boolean;
  /** What this person may change it to, in the app's order; none for someone who may only look. */
  choices: RecordChoice[];
}
/** One of its dates: "Call", a day, and a time where it has one. */
export interface RecordDate { label: string; day: string; time?: string }
export interface RecordCard extends RecordRef { appName: string; title: string; /** What it is, in the app's word: "Lead". */ kind: string; status?: RecordStatus; dates: RecordDate[]; /** Not everyone in the workspace may see it: what everyone reads keeps its app, and not its title. */ limited?: true }

/**
 * `gone`: it was deleted, or taken back. `closed`: its table is not shared here (any more), or not with this person. `noApp`: its app is off or
 * not installed. `away`: the team could not be reached, with what was known of it before, if anything.
 */
export type Looked = RecordRef & ({ is: "here"; record: RecordCard } | { is: "gone" | "closed" | "noApp" } | { is: "away"; record?: RecordCard });

export const RECORD_LIMITS = { look: 60, found: 20, dates: 2, choices: 24, query: 200 } as const;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const line = (v: unknown, max: number): string => (typeof v === "string" ? oneLine(v, max) : "");
const status = (v: unknown): v is StatusValue => typeof v === "boolean" || (typeof v === "string" && v.length <= 500);

/** The records an app asks about: at most `RECORD_LIMITS.look`, each once. Null when one of them is no record. */
export function parseRecordRefs(raw: unknown): RecordRef[] | null {
  if (!Array.isArray(raw) || !raw.length || raw.length > RECORD_LIMITS.look) return null;
  const out = new Map<string, RecordRef>();
  for (const v of raw) {
    if (!isObj(v) || !isAppId(v.app) || typeof v.key !== "string" || v.key.length > SHARED_KEY_MAX || !recordOfKey(v.key)) return null;
    out.set(JSON.stringify([v.app, v.key]), { app: v.app, key: v.key });
  }
  return [...out.values()];
}

export function parseRecordCard(raw: unknown): RecordCard | null {
  const [ref] = parseRecordRefs([raw]) ?? [];
  if (!ref || !isObj(raw)) return null;
  const title = line(raw.title, 120), kind = line(raw.kind, 40), appName = line(raw.appName, 60), s = isObj(raw.status) ? raw.status : null;
  if (!title || !kind || !appName) return null;
  const choices = (s && Array.isArray(s.choices) ? s.choices : []).slice(0, RECORD_LIMITS.choices).flatMap((c): RecordChoice[] => {
    const label = isObj(c) ? line(c.label, 60) : "";
    return isObj(c) && label && status(c.value) ? [{ label, value: c.value, done: c.done === true }] : [];
  });
  const dates = (Array.isArray(raw.dates) ? raw.dates : []).flatMap((d): RecordDate[] => {
    if (!isObj(d) || typeof d.day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(d.day)) return [];
    const label = line(d.label, 40);
    return label ? [{ label, day: d.day, ...(typeof d.time === "string" && /^\d{2}:\d{2}$/.test(d.time) ? { time: d.time } : {}) }] : [];
  }).slice(0, RECORD_LIMITS.dates);
  return {
    ...ref, title, kind, appName, dates, ...(raw.limited === true ? { limited: true as const } : {}),
    ...(s && typeof s.field === "string" && /^[A-Za-z]\w{0,39}$/.test(s.field) ? { status: { field: s.field, value: status(s.value) ? s.value : null, label: line(s.label, 60), done: s.done === true, choices } } : {}),
  };
}

/** What Mini answered about them; anything that does not read is left out. Null when it is no answer. */
export function parseLooked(raw: unknown): Looked[] | null {
  if (!Array.isArray(raw)) return null;
  return raw.slice(0, RECORD_LIMITS.look).flatMap((v): Looked[] => {
    const [ref] = parseRecordRefs([v]) ?? [];
    if (!ref || !isObj(v)) return [];
    const record = v.record === undefined ? null : parseRecordCard(v.record);
    if (v.is === "here") return record ? [{ ...ref, is: "here", record }] : [];
    if (v.is === "away") return [{ ...ref, is: "away", ...(record ? { record } : {}) }];
    return v.is === "gone" || v.is === "closed" || v.is === "noApp" ? [{ ...ref, is: v.is }] : [];
  });
}

/** The card once its status is this, until the record is read again. */
export const withChoice = (r: RecordCard, to: RecordChoice): RecordCard => (r.status ? { ...r, status: { ...r.status, value: to.value, label: to.label, done: to.done } } : r);
/** The choice its status is now, or null when it is none of them. */
export const choiceOf = (r: RecordCard): RecordChoice | null => r.status?.choices.find((c) => c.value === r.status?.value) ?? null;

// ---------------------------------------------------------------- in words, the same on every card

const dayAt = (day: string): Date => new Date(`${day}T00:00`);
/** "Call today 9:30 AM", "Call 30 Dec", "Renewal 4 Jan 2028": the year only when it is another one. */
export function recordDateWords(d: RecordDate, now: number): string {
  const day = dayAt(d.day), today = new Date(now), off = Math.round((day.getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / 86_400_000);
  if (Number.isNaN(day.getTime())) return "";
  const on = off === 0 ? "today" : off === 1 ? "tomorrow" : off === -1 ? "yesterday" : day.toLocaleDateString(undefined, { day: "numeric", month: "short", ...(day.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }) });
  return `${d.label} ${on}${d.time ? ` ${new Date(`${d.day}T${d.time}`).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}` : ""}`;
}
/** What it is and its dates, in one line: "Lead · Call 30 Dec". */
export const recordLine = (r: RecordCard, now: number): string => [r.kind, ...r.dates.map((d) => recordDateWords(d, now))].filter(Boolean).join(" · ");
/** Why a card can't say how its record is now. `app`: what the app is called. "" while it can. */
export function lookedWhy(l: Looked, app: string): string {
  if (l.is === "gone") return `No longer in ${app}`;
  if (l.is === "closed") return "Not shared with you now";
  if (l.is === "noApp") return `${app} is off or not installed`;
  const was = l.is === "away" && l.record?.status?.label;
  return l.is !== "away" ? "" : was ? `Was ${was}. Can't be read now` : "Can't be read now";
}
