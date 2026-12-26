// The Connections page (labs): around one note, all of them on a map, or what is worth tidying. Escape goes back a step, then out of the page.
import { useEffect, useRef, useState } from "preact/hooks";
import { IconButton, Segmented, Skeleton } from "@mini/kit";
import type { Known } from "../related/model";
import { useSwapped } from "../ui/motion";
import { AroundNote } from "./AroundNote";
import { NotesMap } from "./NotesMap";
import { NoteSearch } from "./NoteSearch";
import { TidyUp } from "./TidyUp";
import type { Library, Link, Missing, Twins } from "./model";
import type { Fixes, PageView, Stop } from "./useConnections";

export interface PageProps {
  lib: Library | null; about: readonly Known[] | null;
  missing: readonly Missing[]; twins: readonly Twins[]; left: ReadonlySet<string>; toTidy: number;
  /** There are older notes than could be read. */
  more: boolean;
  compact: boolean; busy: boolean; fixes: Fixes | undefined;
  view: PageView; setView: (view: PageView) => void;
  trail: readonly Stop[]; setTrail: (trail: Stop[]) => void;
  /** The control a note was opened from, to come back to. */
  landing: string | undefined;
  /** The page was opened from a note: closing it goes back there. */
  fromNote: boolean;
  onShowLeft: (() => void) | undefined;
  openAt: (id: string, landing: string, place?: Link | "title") => void; onClose: () => void;
}

export function ConnectionsPage(p: PageProps) {
  const { lib, compact, fixes, view, setView, trail, setTrail, landing, fromNote, toTidy, onClose } = p;
  const root = useRef<HTMLElement>(null);
  useSwapped(root, view, ":scope > .links-scroll", ":not(.links-tidy)");
  const [said, setSaid] = useState("");
  const [found, setFound] = useState<{ id: string; times: number } | null>(null);
  const go = (stop: Stop) => {
    const note = lib?.byId.get(stop.id), last = trail[trail.length - 1];
    if (!note) return;
    if (last?.id !== stop.id || view === "map") setTrail([...trail, view === "tidy" ? { ...stop, tidy: true as const } : view === "map" ? { ...stop, map: true as const } : stop].slice(-30));
    if (view !== "around") setView("around");
    const n = lib?.into.get(stop.id)?.length ?? 0, m = lib?.out.get(stop.id)?.length ?? 0;
    setSaid(`${note.title} is in the middle. Links to it: ${n}. It links to: ${m}.`);
  };
  const back = () => {
    if (view === "around" && trail[trail.length - 1]?.tidy) { setTrail(trail.slice(0, -1)); setView("tidy"); }
    else if (view === "around" && trail[trail.length - 1]?.map) { setTrail(trail.slice(0, -1)); setView("map"); }
    else if (view === "around" && trail.length > 1) setTrail(trail.slice(0, -1));
    else onClose();
  };
  const ready = !!lib;
  // Back from a note opened here: the same control has the keyboard. Opened from a control that is gone (a note's menu, or
  // the list in a narrow pane), the page takes it.
  useEffect(() => {
    if (!ready) return;
    const at = landing ? [...(root.current?.querySelectorAll<HTMLElement>("[data-land]") ?? [])].find((e) => e.dataset.land === landing) : undefined;
    if (at) { at.scrollIntoView?.({ block: "center" }); at.focus({ preventScroll: true }); }
    else if ((compact || fromNote) && !root.current?.contains(document.activeElement)) root.current?.focus();
  }, [ready]);
  const keys = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing) return;
    const typing = (e.target as HTMLElement).tagName === "INPUT";
    if (e.key === "Escape") { e.preventDefault(); back(); }
    else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "z" && !typing && fixes) { e.preventDefault(); void fixes.undo(); }
  };
  return (
    <section ref={root} class="editor links-page" aria-label="Connections" tabIndex={-1} onKeyDown={keys} data-mini-region="connections" data-mini-region-label="Connections">
      <div class="bar" data-mini-region="connections/header" data-mini-region-label="Connections header">
        {compact && <IconButton icon="left" label={fromNote ? "Back to the note" : "Back to notes"} onClick={onClose} />}
        <h2 class="grow">Connections</h2>
        <Segmented label="What to show" value={view} onChange={setView} items={[
          { value: "around", label: "Around a note" },
          { value: "map", label: "Map" },
          { value: "tidy", label: <>To tidy{toTidy > 0 && <span class="links-n">{toTidy}</span>}</> },
        ]} />
        {view !== "tidy" && lib && lib.notes.length > 1 && <NoteSearch lib={lib} onPick={(id) => { if (view === "map") setFound((f) => ({ id, times: (f?.times ?? 0) + 1 })); else go({ id }); }} />}
      </div>
      <div class="sr-only" role="status">{said}</div>
      {!lib ? (
        <div class="links-scroll" role="status" aria-busy="true" aria-label="Reading your notes">
          {["45%", "60%", "50%"].map((w) => <div key={w} class="links-skel"><Skeleton width={w} height={12} /><Skeleton width="80%" height={9} /></div>)}
        </div>
      ) : view === "around" ? <AroundNote {...p} lib={lib} go={go} back={back} /> : view === "map" ? <NotesMap {...p} lib={lib} go={go} find={found} /> : <TidyUp {...p} lib={lib} go={go} />}
    </section>
  );
}
