// A list or a number from an app the team made, on a project's page (`mini.appPins`; CONTRACT § 5, "Lists and numbers on a project's
// page"): what the window answers, and how it is checked. A pin says what to show, never a record or a number: those are read from the
// app's own shared records when somebody looks, with that person's own access. An app's words and values were written by somebody else,
// so both sides read them strictly.
import { appWords, isAppId, isFieldName, isRecordId } from "./appRecords";

/** Lists: what is open, what comes next, what is newest, how many stand where. Numbers: all, the open ones, those with one choice, a field added up. */
export const PIN_SHOWS = ["open", "next", "new", "by", "all", "left", "is", "sum"] as const;
export type PinShow = (typeof PIN_SHOWS)[number];
export type PinLook = "list" | "stages" | "number";
export const pinLook = (show: PinShow): PinLook => (show === "by" ? "stages" : show === "open" || show === "next" || show === "new" ? "list" : "number");

/** What to show of one app. `field` and `choice` for the ones that need them. */
export interface PinWhat { app: string; table: string; show: PinShow; field?: string; choice?: string }
export interface PinOffer extends PinWhat { /** "Open repairs" */ label: string; /** It is on the page. */ on?: true }
/** One of the team's apps that this person may show something of here. */
export interface PinApp { app: string; appName: string; offers: readonly PinOffer[] }

export interface PinRow { id: string; title: string; /** YYYY-MM-DD, with THH:MM where the app keeps a time. */ when?: string; late?: true; /** Where it stands. */ at?: string }
export interface AppPin extends PinWhat {
  id: string;
  appName: string;
  label: string;
  /** "repairs" */
  many: string;
  /** `offline`: what was read last. `failed`: it could not be read. `gone`: the app has nothing like it any more. */
  state: "ready" | "offline" | "failed" | "gone";
  /** A number, or how many a list has in all. */
  value: number;
  /** How many of a list are late. */
  late?: number;
  /** The first ones of a list. */
  rows?: readonly PinRow[];
  stages?: readonly { name: string; count: number }[];
  /** This person may take it off. */
  mine?: true;
}
/** `failed`: nobody could be asked. `none`: there is nothing to ask about here. */
export interface AppPinsRead { state: "ready" | "failed" | "none"; pins: readonly AppPin[]; apps: readonly PinApp[] }
export type AppPinChanged = { ok: true } | { ok: false; /** A sentence for the person. */ says: string };

/** `pins`: on one project's page. */
export const APP_PINS = { pins: 8, rows: 5, stages: 12, apps: 60, offers: 60, choice: 400, id: 220 } as const;
export const NO_APP_PINS: AppPinsRead = { state: "failed", pins: [], apps: [] };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const count = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
export function parsePinWhat(raw: unknown): PinWhat | null {
  if (!isObj(raw) || !isAppId(raw.app) || !isFieldName(raw.table)) return null;
  const show = PIN_SHOWS.find((s) => s === raw.show), { field, choice } = raw;
  if (!show || (field !== undefined && !isFieldName(field)) || (choice !== undefined && (typeof choice !== "string" || !choice.trim() || choice.length > APP_PINS.choice))) return null;
  if (((show === "is" || show === "sum" || show === "by") && field === undefined) || (show === "is") !== (choice !== undefined)) return null;
  return { app: raw.app, table: raw.table, show, ...(field !== undefined ? { field } : {}), ...(choice !== undefined ? { choice } : {}) };
}
export const isPinId = (v: unknown): v is string => isRecordId(v) && v.length <= APP_PINS.id;
const DAY = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2})?$/;

function parseRow(raw: unknown): PinRow | null {
  if (!isObj(raw) || !isRecordId(raw.id)) return null;
  const title = appWords(raw.title, 200), at = appWords(raw.at, 80);
  return title ? { id: raw.id, title, ...(typeof raw.when === "string" && DAY.test(raw.when) ? { when: raw.when } : {}), ...(raw.late === true ? { late: true } : {}), ...(at ? { at } : {}) } : null;
}
function parsePin(raw: unknown): AppPin | null {
  const what = parsePinWhat(raw);
  if (!what || !isObj(raw) || !isPinId(raw.id)) return null;
  const appName = appWords(raw.appName), label = appWords(raw.label, 200), many = appWords(raw.many), state = raw.state === "offline" || raw.state === "gone" || raw.state === "failed" ? raw.state : "ready";
  if (!appName || !label) return null;
  return {
    ...what, id: raw.id, appName, label, many, state, value: count(raw.value), ...(count(raw.late) > 0 ? { late: count(raw.late) } : {}),
    ...(Array.isArray(raw.rows) ? { rows: raw.rows.slice(0, APP_PINS.rows).flatMap((r) => parseRow(r) ?? []) } : {}),
    ...(Array.isArray(raw.stages) ? { stages: raw.stages.slice(0, APP_PINS.stages).flatMap((s) => { const name = isObj(s) ? appWords(s.name, 80) : ""; return isObj(s) && name ? [{ name, count: count(s.count) }] : []; }) } : {}),
    ...(raw.mine === true ? { mine: true } : {}),
  };
}
export function parseAppPins(raw: unknown): AppPinsRead {
  if (!isObj(raw) || (raw.state !== "ready" && raw.state !== "none")) return NO_APP_PINS;
  const list = <T,>(v: unknown, most: number, read: (x: unknown) => T | null): T[] => (Array.isArray(v) ? v : []).slice(0, most).flatMap((x) => read(x) ?? []);
  return {
    state: raw.state, pins: list(raw.pins, APP_PINS.pins, parsePin),
    apps: list(raw.apps, APP_PINS.apps, (a): PinApp | null => {
      if (!isObj(a) || !isAppId(a.app)) return null;
      const appName = appWords(a.appName), offers = list(a.offers, APP_PINS.offers, (o): PinOffer | null => { const what = parsePinWhat(o), label = isObj(o) ? appWords(o.label, 200) : ""; return what && what.app === a.app && label && isObj(o) ? { ...what, label, ...(o.on === true ? { on: true } : {}) } : null; });
      return appName && offers.length ? { app: a.app, appName, offers } : null;
    }),
  };
}
export const parseAppPinChanged = (raw: unknown): AppPinChanged => (isObj(raw) && raw.ok === true ? { ok: true } : { ok: false, says: (isObj(raw) && appWords(raw.says, 300)) || "Mini could not change it. Try again." });
