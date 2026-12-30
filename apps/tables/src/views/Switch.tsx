// The button in the bar that says how the table is being looked at, and the menu of the other ways: a small picture and a name each,
// and under them the views the person saved (SavedMenu.tsx).
import { Icon, Popover } from "@mini/kit";
import type { RefObject, VNode } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Desk, OpenFile } from "../desk";
import { TABLE } from "./look";
import { VIEWS, type ViewKind, viewOf } from "./registry";
import { NameView, SavedPage } from "../later";
import { type Naming, SavedList } from "./SavedMenu";
import { tileStep } from "./tiles";
import "./views.css";

const tableSketch = (): VNode => (
  <svg viewBox="0 0 56 36" aria-hidden="true">
    <rect x="4" y="4" width="48" height="7" rx="2" fill="var(--accent)" opacity=".75" />
    {[14, 21, 28].map((y) => <g key={y} fill="currentColor" opacity=".32"><rect x="4" y={y} width="18" height="4" rx="1.5" /><rect x="25" y={y} width="12" height="4" rx="1.5" /><rect x="40" y={y} width="12" height="4" rx="1.5" /></g>)}
  </svg>
);
const TABLE_KIND: Omit<ViewKind, "View"> = { id: TABLE, name: "Table", says: "Rows and columns", icon: "grid", place: 0, sketch: tableSketch };

const WIDTH = 328;
/** The keys of the menu, heard before the kit's own, which knows one line of rows: tiles go in two directions, and a saved view has its "More" beside it. */
function useMenuKeys(box: RefObject<HTMLDivElement>, on: boolean, onBack: (() => void) | undefined) {
  const back = useRef(onBack);
  back.current = onBack;
  useEffect(() => {
    if (!on) return;
    const key = (e: KeyboardEvent) => {
      const el = box.current, at = document.activeElement as HTMLElement | null;
      if (!el || !at || !el.contains(at) || e.ctrlKey || e.metaKey || e.altKey || !/^Arrow/.test(e.key)) return;
      const tiles = [...el.querySelectorAll<HTMLElement>(".view-tile")], lines = [...el.querySelectorAll<HTMLElement>("[data-line]")], tile = tiles.indexOf(at);
      let to: HTMLElement | undefined;
      if (tile >= 0) {
        const step = tileStep(tiles.map((t) => t.getBoundingClientRect()), tile, e.key as "ArrowUp");
        to = step === "down" ? lines[0] ?? tiles[0] : step === "up" ? lines.at(-1) ?? tiles.at(-1) : tiles[step];
      } else {
        const row = at.closest(".sv-row"), line = lines.indexOf(row?.querySelector<HTMLElement>("[data-line]") ?? at);
        if (back.current && e.key === "ArrowLeft") { e.preventDefault(); e.stopPropagation(); back.current(); return; }
        if (!tiles.length) return;
        if (e.key === "ArrowRight") { if (at.matches(".sv-more")) at.click(); else to = row?.querySelector<HTMLElement>(".sv-more") ?? undefined; }
        else if (e.key === "ArrowLeft") to = lines[line];
        else to = e.key === "ArrowDown" ? lines[line + 1] ?? tiles[0] : lines[line - 1] ?? tiles.find((t) => t.getAttribute("aria-checked") === "true") ?? tiles[0];
      }
      e.preventDefault(); e.stopPropagation();
      // The row of the keyboard is lit, not the one under a resting pointer (Popover).
      el.closest(".mini-menu")?.setAttribute("data-keys", "");
      to?.focus();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [on]);
}

export interface SwitchProps {
  kind: string; onKind: (kind: string) => void; views?: readonly ViewKind[];
  /** The file whose saved views are in the menu. */
  desk?: Desk; file?: OpenFile;
  /** Before the sheet is put another way: a question that is still being worked out is let go. */
  onPut?: () => void;
}
/** Nothing while there is only the table: a choice of one is no choice. */
export function ViewSwitch({ kind, onKind, views = VIEWS, desk, file, onPut }: SwitchProps) {
  const [at, setAt] = useState<{ x: number; y: number }>(), [page, setPage] = useState<string>(), [came, setCame] = useState<string>(), [naming, setNaming] = useState<Naming>();
  const box = useRef<HTMLDivElement>(null), mounted = useRef(true), sheet = file?.sheet;
  const owner = useRef({ desk, file, sheet });
  const changed = owner.current.desk !== desk || owner.current.file !== file || owner.current.sheet !== sheet;
  if (changed) owner.current = { desk, file, sheet };
  const mine = owner.current;
  const current = () => mounted.current && owner.current === mine && (!desk || !file || (desk.front === file && file.sheet === sheet));
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // A menu or naming draft belongs to the file and sheet that offered it, not whichever table takes its place.
  useLayoutEffect(() => { setAt(undefined); setPage(undefined); setCame(undefined); setNaming(undefined); }, [desk, file, sheet]);
  const toList = (id?: string) => { if (current()) { setCame(id ?? page); setPage(undefined); } };
  useMenuKeys(box, !changed && !!at, page ? () => toList() : undefined);
  if (!views.length) return null;
  const kindOf = (id: string) => viewOf(id, views) ?? TABLE_KIND, now = kindOf(kind), close = () => { if (current()) { setAt(undefined); setPage(undefined); setCame(undefined); } };
  const view = desk && file ? desk.view(file) : undefined, on = desk && file && view ? desk.saved.on(file, view) : undefined, moved = !!on && !!view && !!desk?.saved.moved(view, on);
  const one = page && desk && file ? desk.saved.of(file).views.find((v) => v.id === page) : undefined;
  const pick = (go: () => void) => () => { if (current()) { close(); go(); } };
  return <>
    <button type="button" class="view-on" data-saved={on ? "" : undefined} aria-haspopup="menu" aria-expanded={!changed && !!at} aria-label={`View: ${on ? `${on.name}${moved ? ", changed since you saved it" : ""}` : now.name}`} title={on ? `${on.name}${moved ? " (changed since you saved it)" : ""}` : "See the table another way"}
      onClick={(e) => { if (!current()) return; const r = e.currentTarget.getBoundingClientRect(); setAt(at ? undefined : { x: Math.max(8, Math.min(r.left, window.innerWidth - WIDTH - 8)), y: r.bottom + 4 }); if (!at && desk && file) void desk.saved.look(file); }}>
      <Icon name={now.icon} size={14} /><span class="view-on-name">{on?.name ?? now.name}</span>{moved && <span class="view-dot" aria-hidden="true" />}<Icon name="down" size={12} />
    </button>
    {!changed && at && <Popover x={at.x} y={at.y} width={WIDTH} label="Views" onClose={close}>
      <div ref={box} class="view-menu" role="none">
        {one && desk && file ? <SavedPage key={one.id} desk={desk} file={file} one={one} kindOf={kindOf} canAct={current} onBack={() => toList()} onRename={pick(() => setNaming({ is: "rename", id: one.id }))} onCopy={() => { if (current()) toList(desk.saved.duplicate(file, one.id)); }} onDelete={pick(() => desk.saved.remove(file, one.id))} /> : <>
          {/* biome-ignore lint/a11y/useSemanticElements: a group of menu rows, which no element of HTML is */}
          <div class="view-tiles" role="group" aria-label="See the table as">
            {[TABLE_KIND, ...views].map((v) => (
              <button key={v.id} type="button" role="menuitemradio" aria-checked={v.id === now.id} class="view-tile" onClick={() => { if (current()) { close(); if (v.id !== now.id) onKind(v.id); } }}>
                <span class="view-sketch">{v.sketch()}</span>
                <span class="view-tile-name">{v.name}</span>
                <span class="view-tile-says">{v.says}</span>
              </button>
            ))}
          </div>
          {desk && file && view && <SavedList desk={desk} file={file} view={view} kindOf={kindOf} back={came} onOpen={(id) => { if (current()) { close(); onPut?.(); void desk.saved.open(id); } }} onPlain={pick(() => { onPut?.(); desk.saved.plain(); })} onUpdate={pick(() => desk.saved.update())} onNew={pick(() => setNaming({ is: "new" }))} onMore={(id) => { if (current()) setPage(id); }} />}
        </>}
      </div>
    </Popover>}
    {!changed && naming && desk && file && view && <NameView desk={desk} file={file} view={view} naming={naming} kindOf={kindOf} canAct={current} onClose={() => { if (current()) setNaming(undefined); }} />}
  </>;
}
