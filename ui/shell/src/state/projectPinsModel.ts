// What a list or a number from an app the team made shows on a project's page (state/projectPins.ts keeps and reads them;
// docs/design/made-app-pins.md). A pin says what to show, in the app's own names for its table, field and choice, and is worked out from
// the records when somebody looks. The app's words and values were written by somebody else. Pure.
import { dueFieldsOf } from "@mini/sdk/recordDue";
import { APP_PINS, parsePinWhat, type AppPin, type PinOffer, type PinRow, type PinWhat } from "@mini/types/appPins";
import type { AppField, AppFieldValue, AppRecord, AppRecordKind } from "@mini/types/appRecords";
import { doneIn, statusFieldOf } from "@mini/types/recordLinks";
import type { Declared } from "./appRecordsModel";
import type { CoreEntry } from "./coreRooms";

/** Fields that say how to reach or pay a person, or what only they should tell: not for a page that a whole project looks at. */
const PERSONAL = /(?:^|[^a-z])(?:e-?mail|phone|mobile|tel|whatsapp|address|birth(?:day|date)?|dob|salary|wage|pay|iban|bank|account|card|passport|ssn|tax|password|passcode|pin|secret|token|health|medical|diagnosis|allerg(?:y|ies)|private)(?![a-z])/i;
/** A date that something has to be done by: past it, the record is late. Any other date just went by. */
const DEADLINE = /\b(?:due|deadline|by|until|expires?|expiry|renew(?:s|al)?|returns?|ends?|follow up)\b/i;
export const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const spaced = (name: string): string => name.replace(/_+/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
const personal = (f: AppField): boolean => PERSONAL.test(spaced(f.name)) || PERSONAL.test(f.words);

interface Read { status: ReturnType<typeof statusFieldOf>; dates: readonly { name: string; late: boolean }[]; by: AppField | null; sums: readonly AppField[] }
function readKind(kind: AppRecordKind): Read {
  const own = kind.fields.filter((f) => !f.fixed && f.type !== "other"), status = statusFieldOf(own);
  const counted = (f: AppField) => f.type === "choice" && (f.options?.length ?? 0) >= 2 && (f.options?.length ?? 0) <= APP_PINS.stages;
  return {
    status,
    dates: own.filter((f) => (f.type === "date" || f.type === "datetime") && !personal(f)).map((f) => ({ name: f.name, late: DEADLINE.test(`${spaced(f.name)} ${f.words}`) || dueFieldsOf({ fields: [f] }).some((d) => d.sure) })),
    by: own.find((f) => f.name === status?.name && counted(f)) ?? own.find((f) => counted(f) && !personal(f)) ?? null,
    sums: own.filter((f) => f.type === "number" && !personal(f)),
  };
}

/** In the app's own words, so a pin is called what the app calls it today. */
export function pinLabel({ show, field, choice }: Pick<PinWhat, "show" | "field" | "choice">, kind: AppRecordKind): string {
  const many = kind.many, words = kind.fields.find((f) => f.name === field)?.words ?? "";
  switch (show) {
    case "open": case "left": return `Open ${many}`;
    case "next": return `Upcoming ${many}`;
    case "new": return `Newest ${many}`;
    case "by": return `${capital(many)} by ${words}`;
    case "all": return `All ${many}`;
    case "is": return `${capital(many)}: ${choice ?? ""}`;
    case "sum": return /^total\b/i.test(words) ? capital(words) : `Total ${words}`;
  }
}

/** Everything that one kind of record can show on a page: the lists, then the numbers. */
export function pinOffers(kind: AppRecordKind): PinOffer[] {
  const { status, dates, by, sums } = readKind(kind), base = { app: kind.app, table: kind.table };
  const all: PinWhat[] = [
    ...(status ? [{ ...base, show: "open" as const }] : []), ...(dates.length ? [{ ...base, show: "next" as const }] : []),
    ...(by ? [{ ...base, show: "by" as const, field: by.name }] : []), { ...base, show: "new" },
    ...(status ? [{ ...base, show: "left" as const }] : []), { ...base, show: "all" },
    ...(by?.options ?? []).map((choice) => ({ ...base, show: "is" as const, field: by?.name ?? "", choice })), ...sums.map((f) => ({ ...base, show: "sum" as const, field: f.name })),
  ];
  return all.map((w) => ({ ...w, label: pinLabel(w, kind) }));
}

/** The same pin under the names its field has today. Null when the app has nothing like it any more. */
export function pinNow(what: PinWhat, { kind, moved }: Pick<Declared, "kind" | "moved">): PinWhat | null {
  const field = what.field === undefined || kind.fields.some((f) => f.name === what.field) ? what.field : Object.entries(moved ?? {}).find(([, olds]) => olds.includes(what.field ?? ""))?.[0];
  const now: PinWhat = { ...what, ...(field === undefined ? {} : { field }) }, id = same(now);
  return pinOffers(kind).some((o) => same(o) === id) ? now : null;
}
const same = (w: PinWhat): string => JSON.stringify([w.app, w.table, w.show, w.field ?? "", w.choice ?? ""]);
export const samePin = (a: PinWhat, b: PinWhat): boolean => same(a) === same(b);

// ---------------------------------------------------------------- how it is kept
/** A project's own id, without the account before it. */
export const plainId = (id: string): string => id.slice(id.lastIndexOf("/") + 1);
const sum = (s: string): string => { let n = 7; for (let i = 0; i < s.length; i++) n = (Math.imul(n, 31) + s.charCodeAt(i)) | 0; return (n >>> 0).toString(36); };
/** The same thing on the same page has one id, whoever puts it there. */
export const pinId = (project: string, w: PinWhat): string => ["pin", plainId(project).slice(0, 80), w.table, w.show, w.field ?? "", w.choice === undefined ? "" : sum(w.choice)].join("~");
/** Kept in the app's own room: what to show and for which project, by id. */
export const pinValue = (project: string, { app: _app, ...what }: PinWhat): Record<string, unknown> => ({ v: 1, project: plainId(project), ...what });
export function readPin(app: string, project: string, e: CoreEntry): PinWhat | null {
  const v = e.value;
  if (!v || typeof v !== "object" || Array.isArray(v) || (v as { project?: unknown }).project !== plainId(project)) return null;
  const what = parsePinWhat({ ...v, app });
  return what && e.id === pinId(project, what) ? what : null;
}

// ---------------------------------------------------------------- what it says
export interface PinRecord extends AppRecord { /** When it was added. */ at: number }
type Said = Pick<AppPin, "value" | "late" | "rows" | "stages">;
const two = (n: number): string => String(n).padStart(2, "0");
/** This person's day and time, as a field of an app writes them. */
export const clockOf = (now: Date): string => `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}T${two(now.getHours())}:${two(now.getMinutes())}`;
const MOMENT = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2})?/;

export function pinSays(what: PinWhat, kind: AppRecordKind, records: readonly PinRecord[], now: Date): Said {
  const { status, dates } = readKind(kind), clock = clockOf(now), text = (v: AppFieldValue | undefined) => (v === undefined ? "" : String(v));
  const finished = (r: AppRecord) => !!status && (status.kind === "yesno" ? r.fields[status.name] === true : doneIn(status, r.fields[status.name]));
  /** The date that counts now: a deadline that went by, else the first one that is still to come. */
  const when = (r: AppRecord): { at: string; late: boolean } | null => {
    let next = "", past = "";
    for (const d of dates) {
      const at = MOMENT.exec(text(r.fields[d.name]))?.[0] ?? "";
      if (!at) continue;
      // A day is over when the next one starts, a time when it has been.
      if (at < clock.slice(0, at.length)) { if (d.late && at > past) past = at; } else if (!next || at < next) next = at;
    }
    return past && !finished(r) ? { at: past, late: true } : next ? { at: next, late: false } : null;
  };
  const row = (r: AppRecord, w: ReturnType<typeof when>): PinRow => ({
    id: r.id, title: text(r.fields[kind.title]).trim() || `${capital(kind.one)} without a name`, ...(w ? { when: w.at, ...(w.late ? { late: true as const } : {}) } : {}),
    ...(status?.kind === "choice" && text(r.fields[status.name]) ? { at: text(r.fields[status.name]) } : {}),
  });
  const list = (all: { r: PinRecord; w: ReturnType<typeof when> }[]): Said => { const late = all.filter((x) => x.w?.late).length; return { value: all.length, ...(late ? { late } : {}), rows: all.slice(0, APP_PINS.rows).map((x) => row(x.r, x.w)) }; };
  const dated = () => records.map((r) => ({ r, w: when(r) }));
  const early = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0), newest = (a: PinRecord, b: PinRecord) => b.at - a.at || early(b.id, a.id);
  switch (what.show) {
    case "open":
      // Late ones first, then by date, then the newest.
      return list(dated().filter((x) => !finished(x.r)).sort((a, b) => Number(b.w?.late ?? false) - Number(a.w?.late ?? false) || (a.w && b.w ? early(a.w.at, b.w.at) : Number(!!b.w) - Number(!!a.w)) || newest(a.r, b.r)));
    case "next": return list(dated().filter((x) => x.w && !x.w.late && !finished(x.r)).sort((a, b) => early(a.w?.at ?? "", b.w?.at ?? "") || newest(a.r, b.r)));
    case "new": return { value: records.length, rows: [...records].sort(newest).slice(0, APP_PINS.rows).map((r) => row(r, null)) };
    case "by": {
      const options = kind.fields.find((f) => f.name === what.field)?.options ?? [], many = new Map(options.map((o) => [o, 0]));
      for (const r of records) { const v = text(r.fields[what.field ?? ""]), n = many.get(v); if (n !== undefined) many.set(v, n + 1); }
      return { value: records.length, stages: [...many].map(([name, count]) => ({ name, count })) };
    }
    case "all": return { value: records.length };
    case "left": return { value: records.filter((r) => !finished(r)).length };
    case "is": return { value: records.filter((r) => text(r.fields[what.field ?? ""]) === what.choice).length };
    case "sum": {
      const total = records.reduce((n, r) => { const v = r.fields[what.field ?? ""]; return typeof v === "number" ? n + v : n; }, 0);
      // 0.1 and 0.2 are 0.3 to whoever reads it.
      return { value: Number(total.toPrecision(12)) };
    }
  }
}
