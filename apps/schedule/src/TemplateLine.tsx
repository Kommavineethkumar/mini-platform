// "Start from a template" in the New event form (templates.ts), under its title: the person's own templates, one press each, fewer as a
// name is typed. Someone who has kept none sees one quiet button. Once one is chosen its line says so, with what it adds to talk about
// and a way out of it. The form does the saving; nothing is written from here.
import { useRef, useState } from "preact/hooks";
import { Button, Checkbox, Icon, IconButton, MenuItem, MenuSep, Popover } from "@mini/kit";
import type { Draft } from "./form";
import { STARTERS, found, pointsWord, saidOf, type EventTemplate } from "./templates";
import { KIND_ICON } from "./model";

/** How many stand in the form itself; the rest are one press further. */
const IN_SIGHT = 3;
const MENU_WIDTH = 288;

/** The rows of a menu with templates in it, in the form and beside New event. */
export function TemplateRows({ list, onPick }: { list: readonly EventTemplate[]; onPick: (t: EventTemplate) => void }) {
  return <>{list.map((t) => <MenuItem key={t.id} icon={KIND_ICON[t.fields.kind]} sub={saidOf(t)} onClick={() => onPick(t)}>{t.name}</MenuItem>)}</>;
}

export interface Chosen { t: EventTemplate; /** Its points go along. */ points: boolean }
export interface TemplateLineProps {
  list: readonly EventTemplate[];
  draft: Draft;
  chosen: Chosen | null;
  /** The points go in the notes: nobody else is on this event, so it has no list of its own. */
  pointsInNotes: boolean;
  /** The window with all of them; left out once something is filled in, which leaving the form would lose. */
  onAll?: (() => void) | undefined;
  onPick: (t: EventTemplate) => void;
  onClear: () => void;
  onPoints: (on: boolean) => void;
}

export function TemplateLine({ list, draft, chosen, pointsInNotes, onAll, onPick, onClear, onPoints }: TemplateLineProps) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const toTitle = () => requestAnimationFrame(() => box.current?.closest("form")?.querySelector("input")?.focus());
  const pick = (t: EventTemplate) => { setAt(null); onPick(t); toTitle(); };
  if (chosen) {
    const { t, points } = chosen;
    return (
      <div ref={box} class="tpl-line chosen">
        <p class="tpl-from" role="status"><Icon name="layers" size={13} /><span>From your template <strong>{t.name}</strong></span>
          <IconButton icon="x" size={13} label={`Do not use the template ${t.name}`} onClick={() => { onClear(); toTitle(); }} /></p>
        {t.points.length > 0 && <Checkbox size="sm" checked={points} onChange={onPoints} label={`Add ${pointsWord(t.points.length)}${pointsInNotes ? " to the notes" : ""}`} sub={t.points.join(" · ")} />}
      </div>
    );
  }
  const typed = draft.title.trim(), own = list.length > 0, all = own ? list : STARTERS;
  // While another name is typed the line steps back; it is there again when the box is empty.
  const hits = typed.length >= 2 ? found(all, typed).filter((t) => own || t.name.toLocaleLowerCase().startsWith(typed.toLocaleLowerCase())) : [];
  const shown = typed.length >= 2 ? hits.slice(0, IN_SIGHT) : own ? list.slice(0, IN_SIGHT) : [];
  if (typed.length >= 2 && shown.length === 0) return <div ref={box} class="tpl-line" hidden />;
  const more = typed.length < 2 && (!own || list.length > shown.length || !!onAll);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset draws its own frame and legend, and these stand in one row
    <div ref={box} class="tpl-line" role="group" aria-label="Start from a template">
      {shown.length > 0 && <span class="tpl-lead">{typed.length >= 2 ? "Use the template" : "Start from"}</span>}
      {shown.map((t) => <Button key={t.id} size="sm" class="tpl-chip" title={saidOf(t)} label={`Fill in from the template ${t.name}, ${saidOf(t)}`} icon={KIND_ICON[t.fields.kind]} onClick={() => pick(t)}><span class="tpl-chip-t">{t.name}</span></Button>)}
      {more && <Button size="sm" kind="ghost" icon={own ? undefined : "layers"} haspopup="menu" expanded={!!at} onClick={(e) => {
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        setAt(at ? null : { x: Math.max(8, r.left), y: r.bottom + 4 });
      }}>{own ? "More…" : "Start from a template"}</Button>}
      {at && <Popover x={at.x} y={at.y} width={MENU_WIDTH} label="Start from a template" onClose={() => setAt(null)}>
        <TemplateRows list={own ? list.slice(shown.length) : STARTERS} onPick={pick} />
        {onAll && <>{(!own || list.length > shown.length) && <MenuSep />}<MenuItem icon="layers" onClick={() => { setAt(null); onAll(); }}>All templates…</MenuItem></>}
      </Popover>}
    </div>
  );
}

/** The menu beside New event: one press more than the button itself, and the way to the window. */
export function TemplateMenu({ at, list, onPick, onAll, onClose }: { at: { x: number; y: number }; list: readonly EventTemplate[]; onPick: (t: EventTemplate) => void; onAll: () => void; onClose: () => void }) {
  return (
    <Popover x={at.x} y={at.y} width={MENU_WIDTH} label="New event from a template" onClose={onClose}>
      <TemplateRows list={list.slice(0, 8)} onPick={(t) => { onClose(); onPick(t); }} />
      <MenuSep />
      <MenuItem icon="layers" onClick={() => { onClose(); onAll(); }}>All templates…</MenuItem>
    </Popover>
  );
}
