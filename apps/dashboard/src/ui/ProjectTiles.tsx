// Widgets kept for the project the person is in (Labs: Projects; docs/design/projects.md): the line over a project's own, the choice in a
// tile's menu, in Edit widget and after adding one, and the shell's word on its way to the Store. Outside a project, and in one that has
// no widgets of its own, nothing here is drawn. Which tiles show is decided in projectTilesState.ts.
import { effect } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { Button, MenuItem, onProjectHere } from "@mini/kit";
import { alwaysShown } from "../core/dayparts";
import type { Instance } from "../core/types";
import type { Store } from "../store";
import { editing as editSignal, toBar } from "./ctx";
import { pinShown } from "./PinTiles";

export const onlyInWords = (name: string): string => `Only in ${name}`;

/** Tells the Store which project the person is in, and when someone else may be looking. */
export function useProjectTiles(store: Store): void {
  useEffect(() => {
    const p = store.projectTiles;
    const stopLook = effect(() => { p.hushed.value = !pinShown(); });
    const stopHere = onProjectHere((here) => p.enter(here));
    // Edit widget closes with a tile that steps aside, and does not open by itself when the tile is back.
    const stopEdit = effect(() => { if (editSignal.value && store.aside.value.has(editSignal.value.id)) editSignal.value = null; });
    return () => { stopLook(); stopHere(); stopEdit(); };
  }, [store]);
}

/** The line over the project's own widgets, with the one choice. */
export function ProjectHead({ store }: { store: Store }) {
  const p = store.projectTiles, here = p.offered.value, only = p.only.value;
  if (!here || !p.own.value.size) return null;
  const turn = () => {
    p.setOnly(!only);
    store.announce.value = only ? "Every widget shows again." : `Only the widgets for ${here.name} show.`;
  };
  return (
    <div class="pj-head" data-testid="project-tiles">
      <i class="pj-tile" style={here.color ? { background: here.color } : undefined} aria-hidden="true" />
      <h2>{here.name}</h2>
      {p.general.value.size > 0 && <Button size="sm" kind="ghost" onClick={turn}>{only ? "Show the rest" : "Only these"}</Button>}
    </div>
  );
}

/** Keep a tile for a project, or null for everywhere, and say so with a way back. */
function keep(store: Store, inst: Instance, title: string, to: { key: string; name: string } | null): void {
  const p = store.projectTiles, was = p.keptOf(inst);
  void p.keep(inst.id, to);
  store.say(to ? `${title} shows only in ${to.name}.` : `${title} shows everywhere.`, "check", undefined, () => {
    void p.keep(inst.id, was);
    store.say(was ? `${title} shows only in ${was.name}.` : `${title} shows everywhere.`);
  });
}

/** In a tile's menu, while in a project. */
export function ProjectItems({ store, inst, title, done }: { store: Store; inst: Instance; title: string; done: () => void }) {
  const p = store.projectTiles, here = p.offered.value, on = !!p.keptOf(inst);
  if (!here || alwaysShown(inst.ref)) return null;
  return (
    <>
      <MenuItem icon="folder" check={on} onClick={() => { done(); if (!on) keep(store, inst, title, here); }}>{onlyInWords(here.name)}</MenuItem>
      {on && <MenuItem icon="grid" onClick={() => { done(); keep(store, inst, title, null); }}>Show everywhere</MenuItem>}
    </>
  );
}

/** In Edit widget: where the tile shows. The way back for one kept for a project the person is not in, or that is gone. */
export function ProjectField({ store, inst, title }: { store: Store; inst: Instance; title: string }) {
  const p = store.projectTiles, here = p.offered.value, kept = p.keptOf(inst);
  if ((!here && !kept) || alwaysShown(inst.ref)) return null;
  return (
    <div class="ew-f">
      <span class="ew-l">Project</span>
      <span class="dp-hours">{kept ? `${onlyInWords(kept.name)}.` : "Shows everywhere."}</span>
      <div class="ew-row">
        {here && kept?.key !== here.key && <Button size="sm" onClick={() => keep(store, inst, title, here)}>{onlyInWords(here.name)}</Button>}
        {kept && <Button size="sm" onClick={() => keep(store, inst, title, null)}>Show everywhere</Button>}
      </div>
    </div>
  );
}

/** Under the toast that says a widget was added, while in a project. */
export function KeepAdded({ store }: { store: Store }) {
  const p = store.projectTiles, here = p.offered.value, id = store.toastAdded.value;
  const inst = here && id ? store.doc.value?.items.find((i) => i.id === id) : undefined;
  if (!here || !inst || alwaysShown(inst.ref) || p.keptOf(inst)) return null;
  return <div class="toast-keep"><Button size="sm" onClick={() => { toBar(); keep(store, inst, store.titleOf(inst), here); }}>{`Only show it in ${here.name}`}</Button></div>;
}

/** Everything here is kept for some project, so nothing is drawn: said without naming one. */
export function NoneHere({ store }: { store: Store }) {
  const p = store.projectTiles, items = store.doc.value?.items ?? [], aside = p.aside.value;
  if (!items.length || !items.every((i) => aside.has(i.id))) return null;
  return <p class="pj-none" role="status">{`No widgets to show here now.${p.hushed.value ? "" : " Press Edit to see them all."}`}</p>;
}
