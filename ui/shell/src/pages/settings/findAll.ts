// Settings search over everything at once: Mini's own settings (search.ts), what each app keeps in its own settings, and the switches in
// Labs, with the words people use for a problem (everyday.ts). It sorts them into the places they live in, so the results can be read as
// a page (FoundPane.tsx) and not only as a short list. Pure: the page gives it the apps, and it reads nothing by itself.
import type { SettingDef } from "@mini/types";
import type { TypedSetting } from "../../frame/palette/settingWords";
import type { Lab } from "../../state/labs";
import { labShort } from "../../state/labShort";
import { everydayFor, meant } from "./everyday";
import { labRowId, labWords } from "./labsGroups";
import { navItemOf, navTabOf } from "./nav";
import { ROW_ABOUT } from "./rowAbout";
import { hitName, ROW_NAMES } from "./rowNames";
import { closeness, listSettings, nearSettings, noSettingFor, type SearchableSection, type SettingsHit } from "./search";

/** An app that is here, with the settings its own page in the Library lists. */
export interface AppToSearch { id: string; name: string; defs: readonly SettingDef[] }

/** Where a result leads: a page of Settings and a row on it, or a row of an app's own settings. */
export type FoundAt = { section: string; row?: string } | { appId: string; key: string };

export interface Found {
  /** One of a kind in the list, and fit for an element's id. */
  id: string;
  at: FoundAt;
  name: string;
  /** What it does, in a line. */
  about?: string;
  /** The page it is on, where its place has several ("Shortcuts" in General). */
  page?: string;
  /** The words that found it, when neither the name nor the line has what was typed. */
  why?: string;
  lab?: Lab;
  def?: SettingDef;
  /** How it was found, best first: see `TIER`. */
  tier: number;
}

export interface FoundPlace { id: string; label: string; icon: string; appId?: string; found: Found[] }

export interface FoundAll {
  places: FoundPlace[];
  total: number;
  /** Nothing has the words typed: these come closest. */
  near: boolean;
  /** Mini has no such setting: the line that says so. */
  say?: string;
}

/** Mini's own settings first, then what an app calls by that name, then experiments; a guess comes last, and only when it is alone. An app
 *  named in full leads, unless Mini has a page of that name. */
export const TIER = { asked: -2, thatApp: -1, name: 0, alias: 1, app: 2, lab: 3, about: 4, appAbout: 5, labAbout: 6, wholeApp: 7, loose: 8 } as const;

const wordsOf = (s: string): string[] => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** Every word typed starts a word of `text`. */
const has = (text: string, typed: readonly string[]): boolean => { const w = wordsOf(text); return typed.every((t) => w.some((x) => x.startsWith(t))); };
const idOf = (...parts: readonly (string | undefined)[]): string => `set-found-${parts.filter(Boolean).join("-").replace(/[^\w-]/g, "_")}`;
/** Fewer letters than this are looked for in names only: two letters are in every sentence. */
const LINE_LETTERS = 4;

const LABS = "labs";
const NO_PAGES: ReadonlySet<string> = new Set();
export const appPlace = (appId: string): string => `app:${appId}`;

/** An app's settings that have the words: by their own name, by their line and choices, or all of them for the app's name. */
function inApp(app: AppToSearch, typed: readonly string[], taken: ReadonlySet<string>, pages: ReadonlySet<string> = NO_PAGES): Found[] {
  const long = typed.join("").length >= LINE_LETTERS;
  const whole = has(app.name, typed), asked = wordsOf(app.name).join(" ") === typed.join(" ") && !pages.has(app.name.toLowerCase());
  return app.defs.flatMap((def): Found[] => {
    // Voice's settings are a page of Settings too: said once, where it is.
    if (taken.has(def.title.toLowerCase())) return [];
    const choices = (def.options ?? []).join(" ");
    const tier = asked ? TIER.thatApp : has(def.title, typed) || (!whole && has(`${app.name} ${def.title}`, typed)) ? TIER.app
      : long && has(`${app.name} ${def.title} ${def.description ?? ""} ${choices}`, typed) && !whole ? TIER.appAbout
        : whole ? TIER.wholeApp : undefined;
    return tier === undefined ? [] : [{ id: idOf("app", app.id, def.key), at: { appId: app.id, key: def.key }, name: def.title, about: def.description, def, tier }];
  });
}

function inLabs(labs: readonly Lab[], typed: readonly string[]): Found[] {
  const long = typed.join("").length >= LINE_LETTERS;
  return labs.flatMap((lab): Found[] => {
    const about = labShort(lab);
    const named = has(lab.name, typed), known = !named && has(labWords(lab.id), typed);
    if (!named && !known && !(long && has(`${lab.name} ${about}`, typed))) return [];
    return [{ id: idOf(LABS, lab.id), at: { section: LABS, row: labRowId(lab.id) }, name: lab.name, about, lab, tier: named ? TIER.lab : known ? TIER.lab + 0.5 : TIER.labAbout }];
  });
}

const A_PAGE = "Opens this page of Settings.";
/** A row of Mini's own settings as a result. */
function fromHit(hit: SettingsHit, typed: readonly string[]): Found {
  const tab = navTabOf(hit.value), own = tab?.label ?? hit.label;
  const name = (hit.row && ROW_NAMES[hit.row]) || (hit.row || hit.match ? hitName(hit) : undefined) || own;
  const about = hit.row ? ROW_ABOUT[hit.row] : hit.match ? undefined : A_PAGE;
  const named = has(name, typed), byWord = !!hit.match && has(hit.match, typed), byLine = !!hit.row && !!about && has(about, typed);
  // A page found by its own name, or by a word its tab lists, names no row.
  const byPage = !hit.row && !hit.match && has(`${hit.label} ${own} ${(tab?.keywords ?? []).join(" ")}`, typed);
  return {
    id: idOf(hit.value, hit.row ?? (hit.match ? `w-${hit.match}` : undefined)), at: { section: hit.value, ...(hit.row ? { row: hit.row } : {}) }, name, about,
    ...(byWord && !named && !byLine ? { why: hit.match } : {}),
    tier: named ? TIER.name : byWord || byPage ? TIER.alias : byLine ? TIER.about : TIER.loose,
  };
}

/** Which place a page of Settings belongs to: its item in the side list; Labs and an app's page are places of their own. */
function placeOf(section: string, sections: readonly SearchableSection[], apps: readonly AppToSearch[]): Omit<FoundPlace, "found"> {
  if (section.startsWith("page:")) {
    const appId = section.slice(5).split("/")[0] ?? "";
    return { id: appPlace(appId), label: apps.find((a) => a.id === appId)?.name ?? sections.find((s) => s.value === section)?.label ?? "App", icon: "grid", appId };
  }
  if (section === LABS) return { id: LABS, label: "Labs", icon: "wand" };
  const item = navItemOf(section);
  return { id: item?.id ?? section, label: item?.label ?? "Settings", icon: item?.icon ?? "gear" };
}

export interface ToSearch {
  sections: readonly SearchableSection[];
  apps: readonly AppToSearch[];
  labs: readonly Lab[];
  /** The words name a setting and a value for it ("text size large"): that setting leads. */
  direct?: TypedSetting | null;
}

/** Everything in Settings that the words find, by the place it lives in; the place with the best match first. */
export function findAll({ sections, apps, labs, direct }: ToSearch, q: string): FoundAll {
  const none: FoundAll = { places: [], total: 0, near: false };
  if (!q.trim()) return none;
  const places = new Map<string, FoundPlace>(), seen = new Set<string>();
  const add = (place: Omit<FoundPlace, "found">, found: readonly Found[]) => {
    for (const f of found) {
      if (seen.has(f.id)) continue;
      seen.add(f.id);
      const at = places.get(place.id) ?? { ...place, found: [] };
      const tab = "section" in f.at && place.id !== LABS ? navTabOf(f.at.section) : undefined;
      at.found.push(tab && tab.label !== place.label && f.name !== tab.label ? { ...f, page: tab.label } : f);
      places.set(place.id, at);
    }
  };
  const addRows = (rows: readonly (readonly [string, string])[], tier: number, why?: string) => {
    for (const [section, row] of rows) {
      const s = sections.find((x) => x.value === section);
      if (s) add(placeOf(section, sections, apps), [{ ...fromHit({ value: section, label: s.label, icon: s.icon, row, score: 0 }, []), tier, ...(why ? { why } : {}) }]);
    }
  };

  const lookFor = (text: string) => {
    const typed = wordsOf(text);
    if (!typed.length) return;
    const own = sections.filter((s) => s.value !== LABS), pages = new Set(own.flatMap((s) => [navItemOf(s.value)?.label, navTabOf(s.value)?.label].flatMap((l) => (l ? [l.toLowerCase()] : []))));
    for (const hit of listSettings(own, text, Number.POSITIVE_INFINITY)) add(placeOf(hit.value, sections, apps), [fromHit(hit, typed)]);
    const names = new Set([...places.values()].flatMap((p) => p.found.map((f) => f.name.toLowerCase())));
    for (const app of apps) add({ id: appPlace(app.id), label: app.name, icon: "grid", appId: app.id }, inApp(app, typed, names, pages));
    if (sections.some((s) => s.value === LABS)) add(placeOf(LABS, sections, apps), inLabs(labs, typed));
  };

  if (direct) addRows([[direct.entry.at.section, direct.entry.at.row]], TIER.asked);
  const missing = noSettingFor(sections, q);
  const everyday = everydayFor(q);
  lookFor(q);
  const good = () => [...places.values()].some((p) => p.found.some((f) => f.tier < TIER.loose));
  // "make the text bigger": without the words around the problem.
  const core = meant(q);
  if (!good() && core !== q.trim().toLowerCase()) lookFor(core);
  if (everyday) addRows(everyday.rows, TIER.alias, everyday.says);

  // What an app has under that very name answers better than a line that Mini has none.
  const inAnApp = [...places.values()].some((p) => p.appId && p.found.some((f) => f.tier <= TIER.app));
  if (missing && !inAnApp) {
    places.clear(); seen.clear();
    addRows(missing.hits.flatMap((h) => (h.row ? [[h.value, h.row] as const] : [])).filter(([s]) => s !== LABS), TIER.alias);
    const rows = new Set(missing.hits.filter((h) => h.value === LABS).map((h) => h.row));
    add(placeOf(LABS, sections, apps), labs.filter((l) => rows.has(labRowId(l.id))).map((lab) => ({ id: idOf(LABS, lab.id), at: { section: LABS, row: labRowId(lab.id) }, name: lab.name, about: labShort(lab), lab, tier: TIER.lab })));
    return done(places, false, missing.say);
  }
  if (!good()) {
    places.clear(); seen.clear();
    for (const hit of nearSettings(sections, q, 8)) add(placeOf(hit.value, sections, apps), [near(hit, labs)]);
    const typed = wordsOf(core);
    for (const app of apps) add({ id: appPlace(app.id), label: app.name, icon: "grid", appId: app.id }, app.defs.filter((d) => isClose(d.title, typed)).slice(0, 3)
      .map((def) => ({ id: idOf("app", app.id, def.key), at: { appId: app.id, key: def.key }, name: def.title, about: def.description, def, tier: TIER.app })));
    return places.size ? done(places, true) : none;
  }
  // A loose guess says nothing once something has the words.
  for (const [id, p] of places) {
    p.found = p.found.filter((f) => f.tier < TIER.loose);
    if (!p.found.length) places.delete(id);
  }
  return done(places, false);
}

/** A close match keeps its place in the order it was found in. */
function near(hit: SettingsHit, labs: readonly Lab[]): Found {
  const lab = hit.value === LABS ? labs.find((l) => labRowId(l.id) === hit.row) : undefined;
  if (lab) return { id: idOf(LABS, lab.id), at: { section: LABS, row: labRowId(lab.id) }, name: lab.name, about: labShort(lab), lab, tier: TIER.lab };
  return { ...fromHit(hit, []), tier: TIER.alias };
}
/** Every word typed is, but for a slip, a word of the name. */
const isClose = (title: string, typed: readonly string[]): boolean => typed.length > 0 && typed.every((t) => wordsOf(title).some((w) => closeness(t, w) >= 0.6));

function done(places: ReadonlyMap<string, FoundPlace>, isNear: boolean, say?: string): FoundAll {
  const list = [...places.values()];
  for (const p of list) p.found.sort((a, b) => a.tier - b.tier);
  const best = (p: FoundPlace) => p.found[0]?.tier ?? TIER.loose;
  list.sort((a, b) => best(a) - best(b));
  return { places: list, total: list.reduce((n, p) => n + p.found.length, 0), near: isNear, ...(say ? { say } : {}) };
}

/** An app's own setting as a row of the short list (a narrow Settings) and of Opened lately. */
export const appHit = (app: Pick<AppToSearch, "id" | "name">, def: Pick<SettingDef, "key" | "title">): SettingsHit => ({ value: appPlace(app.id), label: app.name, icon: "grid", row: def.key, match: def.title, score: 0 });
/** The app a result's place names, for an app's own setting. */
export const appOf = (value: string): string | undefined => (value.startsWith("app:") ? value.slice(4) : undefined);

/** `text` has every word of `q`, as the start of a word. */
export const says = (text: string, q: string): boolean => has(text, wordsOf(q));

/** The parts of `text`, with the words that start as a typed one does marked. */
export function markWords(text: string, q: string): { text: string; hit: boolean }[] {
  const typed = [...new Set(wordsOf(q))].sort((a, b) => b.length - a.length);
  if (!typed.length) return [{ text, hit: false }];
  const out: { text: string; hit: boolean }[] = [];
  let from = 0;
  for (const m of text.matchAll(/[\p{L}\p{N}]+/gu)) {
    const t = typed.find((x) => m[0].toLowerCase().startsWith(x));
    if (!t) continue;
    if (m.index > from) out.push({ text: text.slice(from, m.index), hit: false });
    out.push({ text: text.slice(m.index, m.index + t.length), hit: true });
    from = m.index + t.length;
  }
  if (from < text.length) out.push({ text: text.slice(from), hit: false });
  return out;
}

/**
 * For the short list under the field, where the results have no page of their own: what `listSettings` does not have. The settings for a
 * problem somebody typed, and what apps call by those words, a few of them.
 */
export function shortExtra({ sections, apps }: Pick<ToSearch, "sections" | "apps">, q: string, have: readonly SettingsHit[]): { first: SettingsHit[]; apps: SettingsHit[] } {
  const typed = wordsOf(q), names = new Set(have.map((h) => hitName(h)?.toLowerCase()).filter((n): n is string => !!n));
  if (!typed.length) return { first: [], apps: [] };
  const first = have.length ? [] : (everydayFor(q)?.rows ?? []).flatMap(([section, row]): SettingsHit[] => {
    const s = sections.find((x) => x.value === section);
    return s ? [{ value: section, label: s.label, icon: s.icon, row, match: ROW_NAMES[row] ?? row, score: 0 }] : [];
  });
  const own = apps.flatMap((app) => inApp(app, typed, names).filter((f) => f.tier <= TIER.app).slice(0, 2).flatMap((f) => (f.def ? [appHit(app, f.def)] : [])));
  return { first, apps: own.slice(0, SHORT_APPS) };
}
const SHORT_APPS = 4;
