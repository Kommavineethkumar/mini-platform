// "Look for “invoice” in your other workspaces", the last row of a search (labs.pagesacross; docs/design/pages-across-workspaces.md).
// Typing never asks another workspace anything (P8): only a press on this row does, once, for the words as they stand. What it finds
// takes the row's place, under each workspace's name, and goes when the words or the workspace change. The asking and the check
// before a page opens are state/elsewhereSearch.ts; nothing found here is kept, not even as something opened lately.
import { headOf } from "../../state/headOf";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { sameContext } from "../../state/contextSwitch";
import { api } from "../../api/client";
import { CROSS_MIN_CHARS } from "../../state/crossSearch";
import { addressForHere, checkElsewhere, lookElsewhere, type FoundThere, type PageHit } from "../../state/elsewhereSearch";
import { BROWSER_APP } from "../../state/labs";
import { lookPlaces, pagesMayLeave, readMayLeave, refreshAcross } from "../../state/pagesAcross";
import { placeWords } from "../../state/pagesAcrossWords";
import { onlyYou } from "../../state/projectsStore";
import type { PaletteItem } from "../../state/rank";
import { activeContext, appById, openView, switchContext, toast } from "../../state/store";
import { focusFrontView } from "../focusReturn";
import type { RowAction } from "../picker/Actions";
import type { PaletteGroup } from "./bar";

export const LOOK_ID = "elsewhere:look";
const HIT_PREFIX = "elsewhere:page:", GROUP_PREFIX = "elsewhere:in:", LOOK_GROUP_KEY = "elsewhere";
export interface ElsewhereGroup extends PaletteGroup { workspace: string }
interface Found { hit: PageHit; label: string }

/** A row of this kind: the one that looks, or a page it found. */
export const isElsewhere = (it: PaletteItem | undefined): boolean => !!it && (it.id === LOOK_ID || it.id.startsWith(HIT_PREFIX));
export const isElsewhereGroup = (g: PaletteGroup): g is ElsewhereGroup => !!g.key?.startsWith(GROUP_PREFIX);
const foundIn = (it: PaletteItem | undefined): Found | null => (it?.id.startsWith(HIT_PREFIX) ? (it.data as Found) : null);

const cut = (s: string) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > 40 ? `${headOf(t, 39).trimEnd()}…` : t; };
const HOW: Record<PageHit["kind"], { word: string; icon: string }> = { tab: { word: "Open", icon: "globe" }, bookmark: { word: "Bookmarked", icon: "bookmark" }, history: { word: "Visited", icon: "history" } };
const list = (names: readonly string[]) => (names.length < 2 ? names[0] ?? "" : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/** Workspaces that did not answer in time, in one sentence, or "". */
const missedWords = (found: readonly FoundThere[]): string => {
  const names = found.filter((f) => f.missed).map((f) => placeWords(f.label));
  return names.length ? `${list(names)} did not answer in full, so there may be more.` : "";
};
/** What a screen reader hears when the pages come in. */
export function foundWords(found: readonly FoundThere[]): string {
  const some = found.filter((f) => f.hits.length);
  const what = some.length ? `Found ${list(some.map((f, i) => `${f.hits.length}${i ? "" : f.hits.length === 1 ? " page" : " pages"} in ${placeWords(f.label)}`))}.` : "Nothing found in your other workspaces.";
  return [what, missedWords(found)].filter(Boolean).join(" ");
}

export type LookState = { q: string; found?: readonly FoundThere[] } | null;
/** The rows for what is typed now: the one that looks, or in its place what it found. Pure. */
export function elsewhereGroups(q: string, now: LookState): PaletteGroup[] {
  const row = (title: string, sub?: string): PaletteGroup[] => [{ kind: "view", key: LOOK_GROUP_KEY, title: "Other workspaces", items: [{ id: LOOK_ID, kind: "view", title, ...(sub ? { sub } : {}), icon: "layers", data: {} }] }];
  if (!now) return row(`Look for “${cut(q)}” in your other workspaces`, "Open tabs, bookmarks and visited pages");
  if (!now.found) return row("Looking in your other workspaces…");
  const missed = missedWords(now.found);
  const some = now.found.filter((f) => f.hits.length);
  if (!some.length) return row(`Nothing for “${cut(q)}” in your other workspaces`, missed || "Private tabs are never looked in");
  return some.map((f): ElsewhereGroup => ({
    kind: "view", key: `${GROUP_PREFIX}${f.context.workspace}`, title: f.label, workspace: f.context.workspace,
    items: f.hits.map((hit) => ({ id: `${HIT_PREFIX}${f.context.workspace}:${hit.id}`, kind: "view", title: hit.title, sub: [HOW[hit.kind].word, hit.sub].filter(Boolean).join(" · "), icon: HOW[hit.kind].icon, data: { hit, label: f.label } satisfies Found })),
  }));
}

/** Go to the page's own workspace and show it there. */
async function goThere({ hit }: Found): Promise<void> {
  const there = lookPlaces.peek().find((p) => p.context.workspace === hit.workspace);
  const r = await checkElsewhere(hit, there, api.invoke);
  if (!r.ok) { toast(r.message, { icon: "warn" }); return; }
  // The check took a moment: nobody else may be looking now either, and the workspace is still one of theirs.
  const now = lookPlaces.peek().find((p) => p.context.workspace === hit.workspace);
  if (!now || !onlyYou.peek()) return;
  await switchContext(now.context);
  if (!sameContext(activeContext.peek(), now.context)) return; // the switch was refused, and said so
  openView({ ...r.target, context: now.context });
  focusFrontView();
}

/** Open a bookmark or a visit here, in the personal profile, leaving the other workspace as it is. */
async function openHere({ hit }: Found, onStage: () => void): Promise<void> {
  const url = addressForHere(hit), from = lookPlaces.peek().find((p) => p.context.workspace === hit.workspace);
  if (!url || !from) return;
  if (!(await readMayLeave(from.context))) { toast("That page's organisation keeps its pages in its own workspaces.", { icon: "warn" }); return; }
  openView({ appId: BROWSER_APP, params: { url, historyProfile: null } });
  onStage(); focusFrontView();
}

export interface ElsewhereDeps {
  /** A plain search of everything, or of this workspace, in the main window, with nothing else in the field to act on. */
  on: boolean;
  /** The apps here have answered for what is typed: until then the row would be under Return before anything was looked for here. */
  answered: boolean;
  q: string;
  workspace: string;
  say: (text: string) => void;
  /** The pages are about to take the row's place: the first of them, or null when there is none. */
  arrived: (firstId: string | null) => void;
}

export function useElsewhere({ on, answered, q, workspace, say, arrived }: ElsewhereDeps) {
  const query = q.trim();
  const offered = on && onlyYou.value && query.length >= CROSS_MIN_CHARS && lookPlaces.value.length > 0;
  const [state, setState] = useState<LookState & { workspace: string } | null>(null);
  // Which workspaces have the Browser, read again as the launcher opens.
  useEffect(() => { if (on) refreshAcross(); }, [on]);
  // Other words, another workspace, or someone beside the person: what was found goes, and an answer on its way is dropped.
  const turn = useRef(0);
  const spoke = useRef(false);
  useEffect(() => () => {
    turn.current++; setState(null);
    if (spoke.current) { spoke.current = false; say(""); }
  }, [query, workspace, offered]);
  const now = offered && state?.q === query && state.workspace === workspace ? state : null;
  const groups = useMemo(() => (offered && (answered || now) ? elsewhereGroups(query, now) : []), [offered, answered, query, now]);

  const look = () => {
    if (!offered || (now && !now.found)) return; // already looking
    const mine = ++turn.current;
    setState({ q: query, workspace });
    spoke.current = true;
    say("Looking in your other workspaces.");
    const places = lookPlaces.peek();
    for (const p of places) void readMayLeave(p.context); // whether "Open here" can be offered
    void lookElsewhere(places, query, api.invoke).then((found) => {
      if (turn.current !== mine) return;
      const first = found.find((f) => f.hits.length);
      arrived(first ? `${HIT_PREFIX}${first.context.workspace}:${first.hits[0]?.id}` : null);
      setState({ q: query, workspace, found });
      say(foundWords(found));
    });
  };
  return {
    /** Who did not answer in full, for a line under the pages others had. With no pages at all the row itself says it. */
    missed: now?.found?.some((f) => f.hits.length) ? missedWords(now.found) : "",
    /** Last of all, after what this workspace has. */
    place: useCallback((gs: PaletteGroup[]): PaletteGroup[] => (groups.length ? [...gs, ...groups] : gs), [groups]),
    /** Return or a press on one of these rows. False for any other row. */
    press: (it: PaletteItem, close: () => void): boolean => {
      if (it.id === LOOK_ID) { look(); return true; }
      const f = foundIn(it);
      if (!f) return false;
      close(); void goThere(f);
      return true;
    },
    /** What Return does with one, for the foot; null for any other row. */
    verb: (it: PaletteItem | undefined): string | null => (it?.id === LOOK_ID ? "look" : isElsewhere(it) ? "go there" : null),
    actions: (it: PaletteItem, close: () => void, onStage: () => void): RowAction[] => {
      const f = foundIn(it);
      const from = f && lookPlaces.peek().find((p) => p.context.workspace === f.hit.workspace);
      return f && from && addressForHere(f.hit) && pagesMayLeave(from.context) && appById.peek().get(BROWSER_APP)?.enabled
        ? [{ id: "open-here", title: "Open here", icon: "globe", run: () => { close(); void openHere(f, onStage); } }] : [];
    },
  };
}
