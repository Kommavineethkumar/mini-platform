// The records that apps made in Builder share with their workspace, for one of Mini's own apps that shows several of them together
// (`mini.appRecords`; CONTRACT § 5, "Records of the team's own apps"): what the window answers, and how it is checked. The records stay
// in their apps' rooms. An app's name, its fields and every value were written by somebody else, so both sides read them strictly.

/** Only what a list can show and change in place. A field of any other type is named, and its value stays in the app. */
export type AppFieldType = "text" | "long" | "number" | "date" | "datetime" | "yesno" | "choice" | "other";
export interface AppField {
  name: string;
  /** "next contact" */
  words: string;
  type: AppFieldType;
  options?: readonly string[];
  /** What its options were called before, each with the word it is now. */
  was?: Readonly<Record<string, string>>;
  /** It has to have a value. */
  required?: boolean;
  /** The app works it out itself: nobody sets it. */
  fixed?: boolean;
}
/** One kind of record that an app of the team shares: one of its tables. */
export interface AppRecordKind { app: string; appName: string; table: string; /** "repair", "repairs" */ one: string; many: string; /** The field that names a record. */ title: string; fields: readonly AppField[] }
export interface AppRecord { id: string; fields: Readonly<Record<string, string | number | boolean>>; /** This person may add records here and change their own, and this is somebody else's. */ locked?: true }

/** `none`: that app is not in this Mini, or keeps no such records. `unshared`: they are not shared, or not with this person. `offline`: what was read last. */
export const APP_RECORD_STATES = ["ready", "offline", "none", "unshared", "failed"] as const;
export type AppRecordState = (typeof APP_RECORD_STATES)[number];
export interface AppRecordsRead {
  state: AppRecordState;
  records: readonly AppRecord[];
  /** This person may change them, but for the ones that are `locked`. */
  mayWrite: boolean;
  /** The names of those who use them, as the app itself offers them. */
  people: readonly string[];
}
export type AppRecordChanged = { ok: true } | { ok: false; /** A sentence for the person. */ says: string };
export type AppFieldValue = string | number | boolean;

export const APP_RECORDS = { kinds: 60, fields: 60, options: 24, records: 2_000, text: 400, words: 60, people: 200, change: 8 } as const;
const APP = /^[a-z0-9][\w.-]{0,199}$/i, NAME = /^[A-Za-z]\w{0,39}$/, FORBIDDEN = new Set(["__proto__", "constructor", "prototype"]);
const TYPES: ReadonlySet<string> = new Set<AppFieldType>(["text", "long", "number", "date", "datetime", "yesno", "choice", "other"]);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** One short line of somebody else's words. */
export const appWords = (v: unknown, max: number = APP_RECORDS.words): string =>
  (typeof v === "string" ? v.replace(/[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, max).replace(/[\ud800-\udbff]$/, "") : "");
export const isAppId = (v: unknown): v is string => typeof v === "string" && APP.test(v) && !FORBIDDEN.has(v);
export const isFieldName = (v: unknown): v is string => typeof v === "string" && NAME.test(v) && !FORBIDDEN.has(v);
export const isRecordId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 200 && !/\p{Cc}/u.test(v) && !FORBIDDEN.has(v);

export function parseAppRecordKind(raw: unknown): AppRecordKind | null {
  if (!isObj(raw) || !isAppId(raw.app) || !isFieldName(raw.table) || !isFieldName(raw.title) || !Array.isArray(raw.fields)) return null;
  const appName = appWords(raw.appName), one = appWords(raw.one), many = appWords(raw.many);
  const fields = raw.fields.slice(0, APP_RECORDS.fields).flatMap((f): AppField[] => {
    if (!isObj(f) || !isFieldName(f.name) || typeof f.type !== "string" || !TYPES.has(f.type)) return [];
    const options = Array.isArray(f.options) ? f.options.filter((o): o is string => typeof o === "string" && !!o.trim() && o.length <= APP_RECORDS.text).slice(0, APP_RECORDS.options) : [];
    return [{ name: f.name, words: appWords(f.words) || f.name, type: f.type as AppFieldType, ...(options.length ? { options } : {}), ...(f.required === true ? { required: true } : {}), ...(f.fixed === true ? { fixed: true } : {}) }];
  });
  return appName && one && many && fields.some((f) => f.name === raw.title) ? { app: raw.app, appName, table: raw.table, one, many, title: raw.title, fields } : null;
}
export const parseAppRecordKinds = (raw: unknown): AppRecordKind[] | null => (Array.isArray(raw) ? raw.slice(0, APP_RECORDS.kinds).flatMap((k) => parseAppRecordKind(k) ?? []) : null);

/** A value as it travels: a line of text, a number or a yes. Undefined for anything else. */
export const appValue = (v: unknown): AppFieldValue | undefined => (typeof v === "string" ? v.slice(0, APP_RECORDS.text) : typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v)) ? v : undefined);
/** The fields of a change, or what they were before it. Null when one of them is no field or no value. */
export function parseAppFields(raw: unknown): Record<string, AppFieldValue> | null {
  if (!isObj(raw)) return null;
  const all = Object.entries(raw), out: Record<string, AppFieldValue> = {};
  if (!all.length || all.length > APP_RECORDS.change) return null;
  for (const [name, v] of all) {
    const value = appValue(v);
    if (!isFieldName(name) || value === undefined || (typeof v === "string" && v.length > APP_RECORDS.text)) return null;
    out[name] = value;
  }
  return out;
}
export const NO_APP_RECORDS: AppRecordsRead = { state: "failed", records: [], mayWrite: false, people: [] };
export function parseAppRecordsRead(raw: unknown): AppRecordsRead {
  const state = isObj(raw) ? APP_RECORD_STATES.find((s) => s === raw.state) : undefined;
  if (!isObj(raw) || !state) return NO_APP_RECORDS;
  const records = (Array.isArray(raw.records) ? raw.records : []).slice(0, APP_RECORDS.records).flatMap((r): AppRecord[] => {
    if (!isObj(r) || !isRecordId(r.id) || !isObj(r.fields)) return [];
    const fields: Record<string, AppFieldValue> = {};
    for (const [name, v] of Object.entries(r.fields)) { const value = appValue(v); if (isFieldName(name) && value !== undefined) fields[name] = value; }
    return [{ id: r.id, fields, ...(r.locked === true ? { locked: true } : {}) }];
  });
  return { state, records, mayWrite: raw.mayWrite === true, people: (Array.isArray(raw.people) ? raw.people : []).map((p) => appWords(p, 80)).filter(Boolean).slice(0, APP_RECORDS.people) };
}
export function parseAppRecordChanged(raw: unknown): AppRecordChanged {
  if (isObj(raw) && raw.ok === true) return { ok: true };
  return { ok: false, says: (isObj(raw) && appWords(raw.says, 300)) || "Mini could not change it. Try again." };
}
