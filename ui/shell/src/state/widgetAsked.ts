// The one widget that everyday words ask for ("bills due", "what's next", "water"), for the command bar's card beside the results
// (frame/palette/WidgetFound.tsx). Whole words only, over what the apps' manifests say and the plain words of the Widget Gallery's
// search (widgetsFind.ts), and only when one widget is clearly meant. Runs no app. No signals, no DOM (widgetAsked.test.ts).
import * as MINI from "@mini/types/appIds";
import { placementsOf, type WidgetDef, type WidgetPlacement } from "@mini/types";
import type { ShellApp } from "../api/client";
import { plainWordsFor } from "./widgetsFind";

/** Fewer letters than this ask for no widget. */
export const ASKED_MIN_CHARS = 3;
/** More words than this are a sentence, not a widget's name. */
const WORDS_MAX = 5;
/** A widget is meant when it is this far ahead of the next one: one word of its description alone is not enough. */
const AHEAD = 2;

/** What people say for a widget whose own words are shared with others. */
const SAID: Record<string, string> = {
  "what next": `${MINI.schedule}/next`, "what is next": `${MINI.schedule}/next`, "whats next": `${MINI.schedule}/next`, "whats up next": `${MINI.schedule}/next`, "next meeting": `${MINI.schedule}/next`, "next event": `${MINI.schedule}/next`,
  stopwatch: `${MINI.platform}/timers`, countdown: `${MINI.platform}/timers`,
  groceries: `${MINI.cookbook}/shopping`, grocery: `${MINI.cookbook}/shopping`,
};
const FILLER = new Set(["a", "an", "the", "my", "for", "of", "to", "and", "with", "widget", "widgets", "show", "me", "what", "whats", "is", "are"]);
const wordsOf = (s: string): string[] => s.toLowerCase().replace(/['’]/g, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** One form for "bill" and "bills", "grocery" and "groceries". */
const single = (w: string): string => (w.length > 4 && w.endsWith("ies") ? `${w.slice(0, -3)}y` : w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);
const setOf = (s: string): Set<string> => new Set(wordsOf(s).map(single));

export interface AskedWidget { app: string; appName: string; def: WidgetDef; placements: WidgetPlacement[] }
const needsInput = (d: WidgetDef): boolean => { const r = (d.input as { required?: unknown } | null | undefined)?.required; return Array.isArray(r) && r.length > 0; };

/** The widget `q` asks for among the apps that are here and on, or null: too few letters, no whole-word match, or more than one that fits. */
export function widgetAskedFor(q: string, apps: Iterable<ShellApp>): AskedWidget | null {
  if (q.trim().length < ASKED_MIN_CHARS) return null;
  const typed = wordsOf(q), said = typed.join(" ");
  const words = typed.filter((w) => !FILLER.has(w)).map(single);
  if (typed.length > WORDS_MAX || (!words.some((w) => w.length >= ASKED_MIN_CHARS) && !SAID[said])) return null;
  const all: AskedWidget[] = [...apps].filter((a) => a.enabled).flatMap((a) => (a.manifest.widgets ?? []).flatMap((def) => {
    const placements = placementsOf(def);
    // One made for the Dashboard alone, or waiting for its settings, has nothing to say by itself.
    return placements.some((p) => p !== "dashboard") && !needsInput(def) ? [{ app: a.id, appName: a.manifest.name, def, placements }] : [];
  }));
  const meant = SAID[said], known = meant && all.find((w) => `${w.app}/${w.def.id}` === meant);
  if (known) return known;
  if (!words.length) return null;
  const named = all.filter((w) => wordsOf(w.def.title).join(" ") === said);
  if (named.length) return named.length === 1 ? named[0] ?? null : null;
  let best: AskedWidget | null = null, top = 0, second = 0;
  for (const w of all) {
    const s = score(w, words);
    if (s > top) { second = top; top = s; best = w; } else if (s > second) second = s;
  }
  return top - second >= AHEAD ? best : null;
}

/** 0 unless every word is there: its title counts most, then its app, the plain words for it, and its description. */
function score(w: AskedWidget, words: string[]): number {
  const from: [Set<string>, number][] = [[setOf(w.def.title), 4], [setOf(w.appName), 3], [setOf(plainWordsFor(`${w.app}/${w.def.id}`)), 2], [setOf(w.def.description ?? ""), 1]];
  let sum = 0;
  for (const q of words) {
    const s = from.reduce((n, [set, worth]) => (set.has(q) ? n + worth : n), 0);
    if (!s) return 0;
    sum += s;
  }
  return sum;
}
