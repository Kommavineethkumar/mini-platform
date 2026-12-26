// A file with Mini's settings, to keep or to take to another computer: what is written, what must never be, and how one is read back
// without trusting it. Pure; settingsMove.ts gathers the settings that are here and sets them, SettingsFileRows.tsx shows it.
//
// The file is plain JSON, so a person can look inside. It is never a way in: nothing in it is run, a setting is set only by its own setter
// and only to a value that setting can have, and what lets an agent or an app do more, locks Mini or holds a secret is not in the list at all.

/** Raised when what an older Mini does not know about is added to the file. */
export const FILE_VERSION = 1;
/** The oldest Mini that can read what this one writes: raised only when an older one would get it wrong. */
const READS = 1;
const KIND = "mini-settings";
/** All of Mini's settings are far below this; a larger file is something else. */
export const FILE_MOST_BYTES = 2 * 1024 * 1024;
const MOST_SETTINGS = 5000, MOST_WORDS = 120, MOST_VALUE = 200_000;

export type Kept = string | number | boolean | readonly unknown[] | Readonly<Record<string, unknown>>;
export interface FileSetting { id: string; /** The part of the list it is shown in. */ part: string; title: string; value: Kept }
export interface SettingsFile { made: string; by: string; settings: FileSetting[]; /** The words of the file are not the ones Mini wrote. */ changed: boolean; /** Written by a newer Mini, which this one can still read. */ newer: boolean }

export const fileName = (now: Date): string => `mini-settings-${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}.json`;

const SECRET_KEY = /(?:^|[^a-z])(?:pass(?:word|phrase|code)?|secret|token|credentials?|api[-_ ]?key|private[-_ ]?key|auth(?:orization)?|cookie|session[-_ ]?id|recovery[-_ ]?key)(?:$|[^a-z])/i;
const SECRET_PARAM = /[?&#;](?:[\w-]*(?:token|secret|password|passwd|pwd|signature|credential|session|auth)[\w-]*|(?:api|access|private)?[-_]?key|sig|code|pat)=[^&#{}]+/i;
const SECRET_VALUE = [
  /\b(?:sk|pk|rk|ghp|gho|ghs|ghu|glpat|xox[abpors]|npm|pypi|AKIA|ASIA|AIza|ya29|hf|whsec)[-_]?[A-Za-z0-9][\w.-]{14,}/,
  /\beyJ[\w-]{6,}\.[\w-]{6,}/, /-----BEGIN [A-Z ]*PRIVATE KEY/, /\bBearer\s+\S{8,}/i, /^[a-z][a-z0-9+.-]*:\/\/[^/\s@]*:[^/\s@]+@/i,
];
/** One long run of mixed letters and digits, as keys are; words and web addresses have breaks in them. */
const looksRandom = (s: string): boolean => s.split(/[^A-Za-z0-9+_-]+/).some((w) => w.length >= 28 && /\d/.test(w) && /[a-z]/i.test(w) && new Set(w).size >= 12);
/** `value` looks like it holds a password, a key or a token, anywhere inside. Better one address too many left out than one key in a file. */
export function looksSecret(value: unknown, name = ""): boolean {
  if (SECRET_KEY.test(name.replace(/([a-z])([A-Z])/g, "$1 $2"))) return true;
  if (typeof value === "string") return SECRET_VALUE.some((re) => re.test(value)) || SECRET_PARAM.test(value) || looksRandom(value);
  if (Array.isArray(value)) return value.some((v) => looksSecret(v));
  return !!value && typeof value === "object" && Object.entries(value).some(([k, v]) => looksSecret(v, k));
}

/** A short sum of the words of the file (cyrb53). It tells a broken or edited file from a whole one; it is not a signature. */
function sum(text: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/** The words of the file. What looks like a secret is left out here too, whoever gathered it. */
export function writeSettings(settings: readonly FileSetting[], by: string, now: Date): string {
  const list = settings.filter((s) => !looksSecret(s.value)).map(({ id, part, title, value }) => ({ id, part, title, value }));
  return `${JSON.stringify({ kind: KIND, version: FILE_VERSION, reads: READS, made: now.toISOString(), by, note: "Settings from Mini. No passwords, keys or sign-ins are in this file. Bring it back in Settings, General.", check: sum(JSON.stringify(list)), settings: list }, null, 1)}\n`;
}

const words = (v: unknown): string => (typeof v === "string" ? v.replace(/[\p{C}\s]+/gu, " ").trim().slice(0, MOST_WORDS) : "");
const isValue = (v: unknown): v is Kept => typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v)) || (typeof v === "string" && v.length <= MOST_VALUE) || (!!v && typeof v === "object" && JSON.stringify(v).length <= MOST_VALUE);

/** Reads a file somebody picked: the settings in it, or in one line why it cannot be used. */
export function readSettings(text: string): SettingsFile | string {
  const start = text.replace(/^\uFEFF/, "").trimStart();
  if (!start) return "This file is empty.";
  let raw: unknown;
  try { raw = JSON.parse(start); } catch {
    return start.startsWith("{") && start.slice(0, 400).includes(KIND) ? "This file is damaged: the end of it is missing or was changed. Nothing was brought back. Save it again on the other computer." : "This is not a file with Mini's settings.";
  }
  const o = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  if (o.kind !== KIND) return "quicklinks" in o ? "This is a file of quicklinks. Bring it in under Quicklinks." : "This is not a file with Mini's settings.";
  if (typeof o.version !== "number" || typeof o.reads !== "number" || !Array.isArray(o.settings)) return "This file is damaged, so nothing was brought back. Save it again on the other computer.";
  if (o.reads > FILE_VERSION) return "This file was made by a newer Mini than this one. Update Mini here, then try again.";
  const seen = new Set<string>(), settings: FileSetting[] = [];
  for (const one of o.settings.slice(0, MOST_SETTINGS)) {
    const s = (one && typeof one === "object" ? one : {}) as Record<string, unknown>;
    if (typeof s.id !== "string" || !s.id || s.id.length > 300 || seen.has(s.id) || !isValue(s.value)) continue;
    seen.add(s.id);
    settings.push({ id: s.id, part: words(s.part) || "Other", title: words(s.title) || "A setting with no name", value: s.value });
  }
  if (!settings.length) return "There are no settings in this file.";
  const made = typeof o.made === "string" && !Number.isNaN(Date.parse(o.made)) ? o.made : "";
  return { made, by: words(o.by), settings, changed: o.check !== sum(JSON.stringify(o.settings)), newer: o.version > FILE_VERSION };
}

/** A setting of this Mini: what it is now, and how to say, check and set another value. */
export interface HereSetting {
  id: string; part: string; title: string; value: Kept;
  text: (v: Kept) => string;
  takes: (v: Kept) => boolean;
  set: (v: Kept) => Promise<boolean>;
  /** Turning it on lets something more happen than before, so nobody ticks it for the person. */
  ask?: (v: Kept) => boolean;
  /** What setting it to `v` would delete here, in a sentence. Undo cannot bring that back, so nobody ticks it for the person either. */
  loses?: (v: Kept) => string | undefined;
}
export interface Change { id: string; part: string; title: string; now: string; next: string; was: Kept; to: Kept; /** Starts without its tick. */ ask: boolean; /** What it deletes here. */ loses?: string }
export interface PartChanges { name: string; changes: Change[] }
export interface Compared { parts: PartChanges[]; total: number; /** The same here as in the file. */ same: number; /** Cannot come back here, and why. */ out: { title: string; part: string; why: string }[] }

export const sameValue = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

/** What would change here, in the order the settings have here. Nothing is set. `why` says why one that is not here is missing. */
export function compareSettings(file: Pick<SettingsFile, "settings">, here: ReadonlyMap<string, HereSetting>, why: (s: FileSetting) => string): Compared {
  const out: Compared["out"] = [], parts = new Map<string, Change[]>(), from = new Map(file.settings.map((s) => [s.id, s]));
  let same = 0, total = 0;
  for (const s of file.settings) if (!here.has(s.id)) out.push({ title: s.title, part: s.part, why: why(s) });
  for (const h of here.values()) {
    if (!parts.has(h.part)) parts.set(h.part, []); // the order of Settings, whichever parts change
    const s = from.get(h.id);
    if (!s) continue;
    if (looksSecret(s.value)) out.push({ title: h.title, part: h.part, why: "It looks like it holds a password or a key." });
    else if (!h.takes(s.value)) out.push({ title: h.title, part: h.part, why: "This Mini cannot use what the file says for it." });
    else if (sameValue(s.value, h.value)) same++;
    else if (looksSecret(h.value)) out.push({ title: h.title, part: h.part, why: "What is here looks like it holds a password or a key, so it stays." });
    else {
      const list = parts.get(h.part) ?? [], loses = h.loses?.(s.value);
      list.push({ id: h.id, part: h.part, title: h.title, now: h.text(h.value), next: h.text(s.value), was: h.value, to: s.value, ask: !!loses || h.ask?.(s.value) === true, ...(loses ? { loses } : {}) });
      parts.set(h.part, list);
      total++;
    }
  }
  return { parts: [...parts].flatMap(([name, changes]) => (changes.length ? [{ name, changes }] : [])), total, same, out };
}
