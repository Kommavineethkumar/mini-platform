// The kept searches in the launcher: their rows, what is new in them since the person last looked, and what is done with one.
// Mini's own apps and the search's one place are asked, with the same read-only searches a person's typing asks, a moment after the
// launcher has been drawn, one search at a time and only for the rows in sight. Nothing is asked or shown while Mini is locked.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ActionInfo, Context } from "@mini/types";
import { api } from "../../api/client";
import { searchWorkspace, type CrossHit, type CrossKind } from "../../state/crossSearch";
import { forgetSearch, keepSearch, keptAs, keptIn, keptSearches, keptTitle, marksOf, nameSearch, newOnes, reloadKept, sawSearch, KEPT_NAME_MAX, type Found, type KeptSearch } from "../../state/keptSearches";
import { takesBack } from "../../state/launcherUndo";
import { lettingGo } from "../../state/letGo";
import type { PaletteItem } from "../../state/rank";
import { toast } from "../../state/store";
import type { RowAction } from "../picker/Actions";
import { askApp, type AppSearch } from "../picker/appThings";
import { keyIs } from "../picker/keys";
import type { Place } from "../picker/Place";
import type { PaletteGroup } from "./bar";
import { placeFor, placeName } from "./foundIn";
import { asksForKept, keptFor, keptOf, keptRow, placeKept } from "./keptRows";
import { withoutPrivate } from "./onlyYours";
import { onlyIn, PLACE_ROWS, type TypedPlace } from "./typedPlace";

export const KEEP_KEY = "Mod+S";
/** After the first paint, and after what the launcher itself needs. */
const ASK_AFTER_MS = 250;
/** What a search found is as good as new for this long. */
const FRESH_MS = 30_000;
/** Everywhere, for news: what a person or their team makes, not the pages and tabs that come and go. */
const NEWS: ReadonlySet<CrossKind> = new Set<CrossKind>(["note", "file", "task", "event", "chat", "teampage", "document", "notebook", "capital", "routine", "recipe", "live"]);

/** What a kept search finds now, and which of it is new. `failed`: apps that did not answer. */
export interface KeptAnswer { at: number; items: PaletteItem[]; fresh: ReadonlySet<string>; failed: readonly string[] }
const found = (items: readonly PaletteItem[]): Found[] => items.map((i) => ({ id: i.id, kind: i.kind as Found["kind"] }));

export interface KeptOptions {
  on: boolean; q: string; place: TypedPlace | null; places: readonly TypedPlace[]; searches: readonly AppSearch[]; actions: readonly ActionInfo[];
  workspace: string; context?: Context; opening: number;
  /** Somebody else may see the screen (othersLook.ts). */
  hide: boolean;
  /** The sidebar's rows, which Creative's sessions are found among. */
  rows: () => NonNullable<Parameters<typeof searchWorkspace>[7]>;
  make: (hits: readonly CrossHit[]) => PaletteItem[];
  say: (text: string) => void; push: (p: Place) => void; /** Back out of what was pushed last. */ pop: () => void;
  /** Put the search in the field again, in its place. */
  fill: (q: string, place: TypedPlace | null) => void;
}

export function useKeptSearches({ on, q, place, places, searches, actions, workspace, context, opening, hide, rows, make, say, push, pop, fill }: KeptOptions) {
  useMemo(reloadKept, [opening]);
  const all = keptSearches.value;
  const mine = useMemo(() => (on ? keptIn(all, workspace) : []), [on, all, workspace]);
  const listed = useMemo(() => keptFor(mine, q, place?.word), [mine, q, place]);
  const [answers, setAnswers] = useState<ReadonlyMap<string, KeptAnswer>>(new Map());
  const now = useRef(answers);
  now.current = answers;
  // New things are marked in the list for as long as the search they are new in stays in the field.
  const [shownNew, setShownNew] = useState<{ q: string; fresh: ReadonlySet<string> } | null>(null);
  useEffect(() => { if (shownNew && shownNew.q !== q.trim()) setShownNew(null); }, [q, shownNew]);
  useEffect(() => { setAnswers(new Map()); setShownNew(null); }, [workspace, opening, on]);

  const look = async (k: KeptSearch, invoke: typeof api.invoke): Promise<KeptAnswer | null> => {
    const at = k.place ? placeFor(k.place, places, searches) : undefined;
    if (k.place && !at) return null;
    const app = at?.things ? searches.find((s) => s.appId === at.things) : undefined;
    if (app) {
      try { const items = (await askApp(app, k.q, context, invoke, false, PLACE_ROWS)).filter((i) => !(i.data as { changes?: true }).changes); return { at: Date.now(), items, fresh: newOnes(k.seen, found(items), PLACE_ROWS), failed: [] }; }
      catch { return { at: Date.now(), items: [], fresh: new Set(), failed: [app.label] }; }
    }
    const r = await searchWorkspace(k.q, actions, invoke, context, at?.kinds ? new Set(at.kinds) : NEWS, undefined, PLACE_ROWS, rows());
    const items = make((hide ? withoutPrivate(r) : r).hits);
    return { at: Date.now(), items, fresh: newOnes(k.seen, found(items), PLACE_ROWS), failed: r.failed };
  };
  /** The first answer is what the next ones are held against. An app that did not answer would make its things look new the next time. */
  const base = (k: KeptSearch, a: KeptAnswer) => { if (!k.seen && !a.failed.length && !hide) sawSearch(k.id, marksOf(found(a.items))); };

  const wanted = listed.map((k) => k.id).join(" ");
  useEffect(() => {
    if (!on || !wanted || !actions.length) return;
    let live = true;
    const out = lettingGo(api.invoke);
    const t = setTimeout(() => void (async () => {
      for (const id of wanted.split(" ")) {
        const k = keptSearches.peek().find((x) => x.id === id);
        if (!live) return;
        if (!k || Date.now() - (now.current.get(id)?.at ?? 0) < FRESH_MS) continue;
        const a = await look(k, out.invoke as typeof api.invoke).catch(() => null);
        if (!live) return;
        if (!a) continue;
        base(k, a);
        setAnswers((m) => new Map(m).set(id, a));
      }
    })(), ASK_AFTER_MS);
    return () => { live = false; clearTimeout(t); out.stop(); };
  }, [on, wanted, actions, workspace, opening, hide]);

  const newsOf = (k: KeptSearch): number => answers.get(k.id)?.fresh.size ?? 0;
  const items = useMemo(() => listed.map((k) => keptRow(k, k.place ? placeName(k.place, searches) : null, newsOf(k))), [listed, answers, searches]);
  const words = q.trim(), here = on ? keptAs(mine, workspace, words, place?.word) : undefined;

  const remove = (k: KeptSearch) => {
    const back = forgetSearch(k.id), title = keptTitle(k), line = `Removed “${title}” from your searches`;
    if (!back) { toast("Mini could not save that.", { icon: "warn" }); return; }
    toast(`${line}.`, { icon: "star", action: "Undo", onAction: takesBack(line, () => Promise.resolve(back()), { done: `“${title}” is in your searches again.` }) });
  };
  const rename = (k: KeptSearch) => push({
    kind: "form", title: "Rename search", icon: "star", submit: "Save", note: "Leave it empty to go by the words you typed.",
    fields: [{ key: "name", label: "Name", type: "string", required: false }], values: { name: keptTitle(k) },
    done: (given) => { const no = nameSearch(k.id, String(given.name ?? "").slice(0, KEPT_NAME_MAX)); if (!no) { say("Saved the new name."); pop(); } return no; },
  });
  const run = (it: PaletteItem | undefined): boolean => {
    const k = keptOf(it);
    if (!k) return false;
    const at = k.place ? placeFor(k.place, places, searches) : undefined, a = now.current.get(k.id);
    if (k.place && !at) { toast(`“${keptTitle(k)}” looks in an app that is not in Mini now. Turn the app on, or remove the search.`, { icon: "warn" }); return true; }
    setShownNew(a?.fresh.size ? { q: k.q, fresh: a.fresh } : null);
    // What is on screen now has been seen. With no answer yet, what was seen before stands.
    sawSearch(k.id, a && !a.failed.length && !hide ? marksOf(found(a.items)) : null, Date.now());
    fill(k.q, at ?? null);
    say(`${keptTitle(k)}. ${at ? `${onlyIn(at)}.` : "Everywhere."}`);
    return true;
  };
  /** Keep what is in the field, or stop keeping it. */
  const toggle = () => {
    if (!on) return;
    if (here) { remove(here); return; }
    const k = keepSearch(workspace, words, place?.word);
    if (typeof k === "string") { toast(k, { icon: "warn" }); return; }
    toast(`Kept “${k.q}”${place ? `, ${onlyIn(place).toLowerCase().replace(place.label.toLowerCase(), place.label)}` : ""}. It is under “Your searches” when nothing is typed.`, { icon: "star", action: "Rename", onAction: () => rename(k) });
  };
  return {
    items, kept: !!here, toggle, run,
    asked: on && asksForKept(q) && !place,
    /** What it finds now; undefined while its apps are still asked. */
    answer: (k: KeptSearch): KeptAnswer | undefined => answers.get(k.id),
    isNew: (it: PaletteItem): boolean => !!shownNew && shownNew.q === words && shownNew.fresh.has(it.id),
    verb: (it: PaletteItem | undefined): string | null => (keptOf(it) ? "search" : null),
    menu: (it: PaletteItem, start: () => void): RowAction[] | null => {
      const k = keptOf(it);
      return k && [
        { id: "main", title: "Search again", icon: "search", run: start },
        { id: "kept-rename", title: "Rename…", icon: "edit", run: () => rename(k) },
        { id: "kept-remove", title: "Remove from your searches", icon: "trash", danger: true, run: () => remove(k) },
      ];
    },
    /** For the Actions menu of any other row, while something is typed. */
    row: (): RowAction[] => (on && words ? [{ id: "keep-search", title: here ? "Stop keeping this search" : "Keep this search", icon: "star", key: KEEP_KEY, run: toggle }] : []),
    key: (e: KeyboardEvent): boolean => {
      if (!on || !keyIs(KEEP_KEY, e)) return false;
      e.preventDefault(); e.stopPropagation();
      if (!e.repeat) toggle();
      return true;
    },
    rename, remove,
    place: (groups: PaletteGroup[]): PaletteGroup[] => placeKept(groups, items, q),
  };
}
export type KeptSearches = ReturnType<typeof useKeptSearches>;
