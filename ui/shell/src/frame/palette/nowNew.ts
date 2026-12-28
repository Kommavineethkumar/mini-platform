// "Open now" (openNow.ts) and "New…" (make.ts) as the palette uses them: their groups in its list, and what a press on one of
// their rows does. Palette.tsx holds the state; everything about these two is here.
import { useCallback, useEffect, useMemo } from "preact/hooks";
import { signal } from "@preact/signals";
import type { ActionInfo } from "@mini/types";
import { needsComputer } from "@mini/types/needsComputer";
import { titleMatch, type PaletteItem } from "../../state/rank";
import { activeWorkspaceId, apps, appById, contexts, isRuntimeWindow, phoneMode } from "../../state/store";
import type { RowAction } from "../picker/Actions";
import type { Place } from "../picker/Place";
import type { PaletteGroup } from "./bar";
import { mayMake, newLabel } from "../../state/teamWrites";
import { openAdd, placesNow, placesTurn, wantPlaces } from "../../state/addOpen";
import { activeTeamScope } from "../../state/itemDiscussions";
import { MAKE_MORE_ID, NOTES, makeItems, makeOf, makeVerb, newPath, placeMake, wantsPlaces, type MakePick } from "./make";
import { isAddRow, rowKept, whereLine } from "../../state/addPlacesModel";
import { goTo, openRowActions, openViews } from "./openNowLive";
import { openNowItems, openOf, placeOpenNow, type OpenView } from "./openNow";
import { quickOf } from "./quickAdd";

const NONE: OpenView[] = [];
/** The words "More to make" was pressed for: other words fold the list again. */
const moreFor = signal<string | null>(null);

const app = (appId: string): string | null => {
  const a = appById.value.get(appId);
  return a?.enabled && !(phoneMode.value && needsComputer(a.manifest)) ? a.manifest.name : null;
};

/** Puts both groups in the palette's list. `on` is off while Mini is locked or the list is about one place only. */
export function useNowNew(o: { on: boolean; standalone: boolean; q: string; actions: readonly ActionInfo[]; all: readonly PaletteItem[]; usage: ReadonlyMap<string, number>; quick: readonly PaletteItem[] }): (groups: PaletteGroup[]) => PaletteGroup[] {
  // The floating launcher is a window of its own and sees none of the main one's views, so it offers no way to them.
  const views = o.on && !o.standalone ? openViews.value : NONE;
  const open = useMemo(() => openNowItems(views, o.q), [views, o.q]);
  // Only a personal workspace says here whether it has a folder.
  const mine = contexts.value?.local.find((w) => w.id === activeWorkspaceId.value), folder = !mine || !!mine.folder;
  const all = moreFor.value === o.q, here = apps.value, phone = phoneMode.value;
  // Where the person may add to the list of an app somebody made: asked for once the line could be about one.
  const wants = o.on && (wantsPlaces(o.q) || (o.q.trim().length > 1 && o.all.some((i) => isAddRow(i.id) && titleMatch(o.q, i.title) > 1))), turn = placesTurn.value, places = placesNow(), team = activeTeamScope.value?.label.workspace;
  useEffect(() => { if (wants) void wantPlaces(); }, [wants, turn]);
  const made = useMemo(() => makeItems(o.on ? o.q : "", {
    actions: o.actions, app, now: Date.now(), usage: o.usage, folder, workspace: !isRuntimeWindow, newNote: mayMake(NOTES),
    places: places?.places.map((p) => ({ appId: p.table.appId, app: p.table.app, table: p.table.table, one: p.table.one, where: whereLine(p, team) })),
    row: (id) => o.all.find((i) => i.id === id),
    others: here.flatMap((a) => { const label = app(a.id) ? newLabel(a) : null; return label ? [{ appId: a.id, app: a.manifest.name, label }] : []; }),
  }, o.quick.map((i) => quickOf(i)?.quick.kind ?? ""), all), [o.on, o.q, o.actions, o.all, o.usage, o.quick, all, here, phone, folder, places, team]);
  // An app's own "Add a loan" is no offer to somebody who may not add there.
  const kept = places?.kept, addable = useCallback((groups: PaletteGroup[]) => (kept?.size ? groups.map((g) => ({ ...g, items: g.items.filter((i) => !rowKept(kept, i.id)) })).filter((g) => g.items.length) : groups), [kept]);
  return useCallback((groups) => placeMake(placeOpenNow(addable(groups), made.items.length ? [] : open, o.q), made, o.q), [open, made, o.q, addable]);
}

/** What Return does with one of these rows, for the foot; null for any other row. */
export function nowNewVerb(it: PaletteItem | undefined): string | null {
  if (openOf(it)) return "go to it";
  if (it?.id === MAKE_MORE_ID) return "show them";
  const m = makeOf(it);
  return m && makeVerb(m);
}

export interface NowNewDeps {
  standalone: boolean;
  q: string;
  close: () => void;
  push: (p: Place) => void;
  /** Hands a pick to the main window; false when it is too long to be sent. */
  send: (payload: Record<string, unknown>) => boolean;
  /** Ask the agent, as the palette's own row does. */
  ask: (text: string) => void;
  /** The palette's own form for a snippet. */
  snippet: (name: string) => void;
  /** A view was opened: the workspace comes back when only the sidebar shows. */
  onStage: () => void;
}
/** Return on one of these rows. False when it is another kind of row. */
export function runNowNew(it: PaletteItem, d: NowNewDeps): boolean {
  const v = openOf(it);
  if (v) { d.close(); goTo(v); d.onStage(); return true; }
  if (it.id === MAKE_MORE_ID) { moreFor.value = d.q; return true; }
  const m = makeOf(it);
  if (!m) return false;
  const make = (pick: MakePick) => {
    if (d.standalone) { if (d.send({ kind: "make", ...pick })) d.close(); return; }
    d.close();
    void import("./makeRun").then((x) => { d.onStage(); return x.runMake(pick); });
  };
  if (m.make === "snippet") { d.snippet(m.name ?? ""); return true; }
  if (m.make === "chat" && m.name) { d.ask(m.name); return true; }
  const { ask, ...pick } = m;
  if (!ask) { make(pick); return true; }
  const folder = m.make === "folder";
  d.push({
    kind: "form", title: it.title, icon: it.icon, submit: folder ? "Make the folder" : "Make the file",
    fields: [{ key: "name", label: folder ? "Name, such as plans" : "Name, such as notes/todo.md", type: "string", required: true }], values: { name: m.name ?? "" },
    done: (given) => { const at = newPath(String(given.name ?? "")); if ("problem" in at) return at.problem; make({ ...pick, name: at.path }); },
  });
  return true;
}
/** The Actions menu of an open row; null for any other row. */
export const nowNewActions = (it: PaletteItem, d: Pick<NowNewDeps, "close" | "push">, after: readonly RowAction[]): RowAction[] | null => openRowActions(it, d, after);
/** An app's own "Add a loan" row where the workspace keeps the list: Mini's form, which writes it there. False where the app's own form does it. `send`: the floating launcher hands it to the main window. */
export async function addShared(o: { appId: string; table: string; name: string; close: () => void; send?: (payload: Record<string, unknown>) => void }): Promise<boolean> {
  const { appId, table, name, close, send } = o;
  if (!(await import("../../state/addPlaces").then((m) => m.keptByTeam(appId, table)).catch(() => false))) return false;
  close();
  if (send) send({ kind: "make", make: "record", appId, table, ...(name ? { name } : {}) });
  else openAdd({ app: appId, table, ...(name ? { name } : {}) });
  return true;
}
