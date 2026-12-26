// The window with the person's event templates (templates.ts): each with a small preview of the event it makes, to start one from, add,
// change, rename, put in another order and delete, each with an Undo in the window. A template is also held and dragged: inside the
// window it goes to another place of the list, and out of it the window steps aside and it lands on the Week (templateDrag.ts).
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, EmptyPanel, Field, Icon, IconButton, MenuItem, MenuSep, Popover, Spinner, formatShortcut, useListMotion } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { KIND_ICON, KIND_LABEL, rangeLabel, type Person, type WeekStart } from "./model";
import { TemplateEdit } from "./TemplateEdit";
import { useTemplateDrag, type Landing } from "./templateDrag";
import { NOT_READ, blankTemplate, changed, freeName, isStarter, kept, moved, nameOf, pointsWord, renamed, saidOf, startersLeft, type EventTemplate } from "./templates";
import type { Templates } from "./useTemplates";

export interface TemplatesDialogProps {
  templates: Templates;
  me: Person;
  known: Person[];
  hour12: boolean;
  weekStart: WeekStart;
  /** There is a choice of who sees an event here. */
  chooseVisibility: boolean;
  /** Days with hours are behind the window, so one can be dropped there. */
  onWeek: boolean;
  /** Opens the New event form filled in from it. */
  onUse: (t: EventTemplate) => void;
  /** Puts one on the schedule at once, where it was dropped. */
  onPlace: (t: EventTemplate, start: number) => void;
  onClose: () => void;
}

const MENU_WIDTH = 220;
const explain = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** The event as the Week would draw it, small: its colour, its name and as tall as it is long. */
export function TemplatePreview({ t }: { t: EventTemplate }) {
  const tall = t.days ? 100 : Math.round(Math.max(26, Math.min(100, (t.minutes / 120) * 100)));
  return (
    <span class="tpl-prev" aria-hidden="true">
      <span class={`tpl-block ${t.fields.kind}`} style={{ height: `${tall}%` }}>
        <span class="tpl-block-t"><Icon name={KIND_ICON[t.fields.kind]} size={11} /><span>{t.fields.title}</span></span>
      </span>
    </span>
  );
}

/** What else it brings, in words and not in icons alone. */
function Brings({ t }: { t: EventTemplate }) {
  const all: { icon: string; text: string }[] = [
    ...(t.own ? [{ icon: "lock", text: "Only me" }] : []),
    ...(t.points.length ? [{ icon: "list", text: pointsWord(t.points.length) }] : []),
    ...(t.fields.notes ? [{ icon: "note", text: "Notes" }] : []),
    ...(t.fields.link ? [{ icon: "link", text: "Join link" }] : []),
    ...(t.fields.live ? [{ icon: "play", text: "Live in Mini" }] : []),
  ];
  return all.length === 0 ? null : <span class="tpl-brings">{all.map((b) => <span key={b.text}><Icon name={b.icon} size={12} />{b.text}</span>)}</span>;
}

function Words({ t }: { t: EventTemplate }) {
  return (
    <span class="tpl-words">
      <span class="tpl-name">{t.name}</span>
      <span class="tpl-sub">{t.fields.title !== t.name && <>“{t.fields.title}” · </>}<span class="sr-only">{KIND_LABEL[t.fields.kind]}, </span>{saidOf(t)}</span>
      <Brings t={t} />
    </span>
  );
}

function Rename({ t, onDone, onCancel }: { t: EventTemplate; onDone: (name: string) => void; onCancel: () => void }) {
  const [name, setName] = useState(t.name), box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { const i = box.current?.querySelector("input"); i?.focus(); i?.select(); }, []);
  const save = () => (nameOf(name) ? onDone(name) : undefined);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: hears the Escape of the box in it
    <div ref={box} class="tpl-rename" onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); onCancel(); } }}>
      <Field ariaLabel={`New name for ${t.name}`} value={name} onInput={setName} onEnter={save} error={nameOf(name) ? undefined : "Give the template a name."} />
      <div class="tpl-rename-acts"><Button size="sm" onClick={onCancel}>Cancel</Button><Button size="sm" kind="primary" disabled={!nameOf(name)} onClick={save}>Rename</Button></div>
    </div>
  );
}

/** What is held, where it would land on the Week, or beside the pointer while it is over no day. */
function Held({ t, at, landing, hour12 }: { t: EventTemplate; at: { x: number; y: number }; landing: Landing | null; hour12: boolean }) {
  return landing
    ? <div class={`tpl-ghost ${t.fields.kind}`} style={{ left: landing.box.left, top: landing.box.top, width: landing.box.width, height: landing.box.height }}>
        <span class="tpl-ghost-t">{t.fields.title}</span><span class="tpl-ghost-when">{t.days ? saidOf(t) : rangeLabel(landing.start, landing.start + t.minutes * 60_000, hour12)}</span>
      </div>
    : <div class={`tpl-ghost loose ${t.fields.kind}`} style={{ left: at.x + 8, top: at.y + 8 }}><span class="tpl-ghost-t">{t.fields.title}</span><span class="tpl-ghost-when">Drop it on a day</span></div>;
}

export function TemplatesDialog({ templates, me, known, hour12, weekStart, chooseVisibility, onWeek, onUse, onPlace, onClose }: TemplatesDialogProps) {
  const { list, state, look, change } = templates;
  const [editing, setEditing] = useState<{ t: EventTemplate; fresh: boolean } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [said, setSaid] = useState<{ text: string; undo?: () => Promise<void>; wrong?: true } | null>(null);
  const rows = useRef<HTMLUListElement>(null), alive = useRef(true);
  useEffect(() => { alive.current = true; look(); return () => { alive.current = false; }; }, []);
  /** Where the keyboard goes once the list is drawn again: the row's More button, or the window's own first button. */
  const focusTo = useRef<string | null>(null);
  useLayoutEffect(() => {
    const id = focusTo.current;
    if (id === null || editing || renaming) return;
    focusTo.current = null;
    const row = rows.current?.querySelector<HTMLElement>(`[data-flip-key="${CSS.escape(id)}"] .tpl-acts button:last-of-type`);
    (row ?? document.querySelector<HTMLElement>(".tpl-window .df button"))?.focus({ preventScroll: true });
    row?.closest("li")?.scrollIntoView?.({ block: "nearest" });
  });

  const run = async (to: Parameters<Templates["change"]>[0], focus?: string) => {
    if (focus !== undefined) focusTo.current = focus;
    try {
      const did = await change(to);
      if (alive.current && did) setSaid({ text: did.said, undo: did.undo });
      return !!did;
    } catch (e) { if (alive.current) setSaid({ text: explain(e), wrong: true }); return false; }
  };
  const undo = async () => {
    const back = said?.undo;
    if (!back) return;
    setSaid(null);
    focusTo.current = "";
    try { await back(); if (alive.current) setSaid({ text: "Taken back." }); } catch (e) { if (alive.current) setSaid({ text: explain(e), wrong: true }); }
  };
  const step = (t: EventTemplate, by: number) => {
    const at = list.findIndex((x) => x.id === t.id), to = at + by;
    if (at < 0 || to < 0 || to >= list.length) return;
    void run((now) => ({ list: moved(now, t.id, now.findIndex((x) => x.id === t.id) + by), said: `“${t.name}” is number ${to + 1} of ${list.length} now.` }), t.id);
  };
  const remove = (t: EventTemplate) => {
    const at = list.findIndex((x) => x.id === t.id), next = list[at + 1] ?? list[at - 1];
    void run((now) => (now.some((x) => x.id === t.id) ? { list: now.filter((x) => x.id !== t.id), said: `Deleted “${t.name}”.` } : null), next?.id ?? "");
  };
  const copy = (t: EventTemplate) => {
    const id = crypto.randomUUID();
    void run((now) => {
      const at = now.findIndex((x) => x.id === t.id), made = { ...t, id, name: freeName(t.name, now) };
      return { list: [...now.slice(0, at + 1), made, ...now.slice(at + 1)], said: `Copied as “${made.name}”.` };
    }, id);
  };
  const keep = (t: EventTemplate) => {
    const id = crypto.randomUUID();
    void run((now) => { const k = kept(now, { ...t, id }); return "made" in k ? { list: k.list, said: `Kept “${k.made.name}”.` } : null; }, id);
  };

  const drag = useTemplateDrag({
    list: rows, onWeek,
    onMove: (id, to) => { const t = list.find((x) => x.id === id); if (t && list.findIndex((x) => x.id === id) !== to) void run((now) => ({ list: moved(now, id, to), said: `“${t.name}” is number ${to + 1} of ${list.length} now.` })); },
    onLand: (id, start) => { const t = list.find((x) => x.id === id) ?? starters.find((x) => x.id === id); if (t) { onClose(); onPlace(t, start); } },
  });
  const starters = startersLeft(list), empty = state === "ready" && list.length === 0;
  const shown = drag.held && drag.held.to !== null ? moved(list, drag.held.id, drag.held.to) : list;
  useListMotion(rows, shown.map((t) => t.id), { layout: `${renaming ?? ""}/${shown.map((t) => t.id).join()}` });
  const heldOne = drag.held && [...list, ...starters].find((t) => t.id === drag.held?.id);
  const menuOn = menu && list.find((t) => t.id === menu.id), menuAt = menuOn ? list.indexOf(menuOn) : -1;
  const closeMenu = (id: string) => { setMenu(null); focusTo.current = id; };

  if (editing) {
    return <TemplateEdit key={editing.t.id} template={editing.t} fresh={editing.fresh} me={me} known={known} weekStart={weekStart} chooseVisibility={chooseVisibility}
      onCancel={() => { focusTo.current = editing.fresh ? "" : editing.t.id; setEditing(null); }}
      onSave={async (t) => {
        const did = await change((now) => {
          if (now.some((x) => x.id === t.id)) return { list: changed(now, t), said: `Changed “${t.name}”.` };
          const made = { ...t, name: freeName(t.name, now) };
          return { list: [made, ...now], said: `Kept “${made.name}”.` };
        });
        if (!alive.current) return;
        if (did) setSaid({ text: did.said, undo: did.undo });
        focusTo.current = t.id;
        setEditing(null);
      }} />;
  }

  const card = (t: EventTemplate, acts: ComponentChildren) => (
    <li key={t.id} data-flip-key={t.id} data-kind={t.fields.kind} class={`tpl-card${drag.held?.id === t.id ? " held" : ""}`} onPointerDown={(e) => drag.begin(e, t)}
      onKeyDown={(e) => {
        const by = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
        if (!by || !e.altKey || e.ctrlKey || e.metaKey || e.isComposing || isStarter(t) || renaming) return;
        e.preventDefault(); step(t, by);
      }}>
      <span class="tpl-grip" data-grip aria-hidden="true" />
      <TemplatePreview t={t} />
      {renaming === t.id ? <Rename t={t} onCancel={() => { focusTo.current = t.id; setRenaming(null); }} onDone={(name) => {
        setRenaming(null);
        void run((now) => { const it = now.find((x) => x.id === t.id); return it && nameOf(name) !== it.name ? { list: changed(now, renamed(it, name)), said: `“${it.name}” is called “${freeName(name, now, it.id)}” now.` } : null; }, t.id);
      }} /> : <><Words t={t} /><span class="tpl-acts">{acts}</span></>}
    </li>
  );
  const startersList = <ul class="tpl-list" aria-label="To start with">
    {starters.map((t) => card(t, <>
      <Button size="sm" label={`New event from ${t.name}`} onClick={() => onUse(t)}>Use</Button>
      <Button size="sm" kind="ghost" label={`Keep ${t.name} as a template`} onClick={() => keep(t)}>Keep</Button>
    </>))}
  </ul>;

  return (
    <>
      <Dialog class="tpl-window" title="Event templates" sub="Only you have these, on this device" width={600} onClose={onClose} canEscape={() => !renaming && !drag.held}
        footer={<>
          <span class={`tpl-said${said?.wrong ? " wrong" : ""}`} role="status">{said && <span>{said.text}</span>}{said?.undo && <Button size="sm" kind="ghost" icon="undo" onClick={() => void undo()}>Undo</Button>}</span>
          <Button onClick={onClose}>Close</Button>
          <Button kind="primary" icon="plus" disabled={state !== "ready"} onClick={() => setEditing({ t: blankTemplate(crypto.randomUUID()), fresh: true })}>New template</Button>
        </>}>
        {state === "loading" ? <p class="tpl-wait"><Spinner /> Opening your templates…</p>
          : state === "failed" ? <EmptyPanel kind="error" title="Your templates could not be opened" body={NOT_READ} action={{ label: "Try again", onClick: look }} />
          : <div class="tpl-body">
            <p class="tpl-hint">{empty ? "Keep an event you make often, and start the next one from it. Here are some to start with." : onWeek ? "Drag one onto the days behind this window to put it there." : "Start an event from one, or drag them into the order you like."}</p>
            {!empty && <ul class="tpl-list" ref={rows} aria-label="Your templates">
              {shown.map((t) => card(t, <>
                <Button size="sm" label={`New event from ${t.name}`} onClick={() => onUse(t)}>Use</Button>
                <IconButton icon="more" label={`More for ${t.name}`} haspopup="menu" expanded={menu?.id === t.id} onClick={(e) => {
                  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  setMenu(menu ? null : { id: t.id, x: Math.max(8, r.right - MENU_WIDTH), y: r.bottom + 4 });
                }} />
              </>))}
            </ul>}
            {empty ? startersList : starters.length > 0 && <details class="tpl-more"><summary>More to start with</summary>{startersList}</details>}
          </div>}
      </Dialog>
      {menu && menuOn && (
        <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label={`More for ${menuOn.name}`} onClose={() => closeMenu(menuOn.id)}>
          <MenuItem icon="edit" onClick={() => { setMenu(null); setEditing({ t: menuOn, fresh: false }); }}>Change…</MenuItem>
          <MenuItem icon="tag" onClick={() => { setMenu(null); setSaid(null); setRenaming(menuOn.id); }}>Rename</MenuItem>
          <MenuItem icon="copy" onClick={() => { setMenu(null); copy(menuOn); }}>Duplicate</MenuItem>
          {list.length > 1 && <><MenuSep />
            <MenuItem icon="up" shortcut={formatShortcut("Alt+ArrowUp")} disabled={menuAt === 0} onClick={() => { setMenu(null); step(menuOn, -1); }}>Move up</MenuItem>
            <MenuItem icon="down" shortcut={formatShortcut("Alt+ArrowDown")} disabled={menuAt === list.length - 1} onClick={() => { setMenu(null); step(menuOn, 1); }}>Move down</MenuItem></>}
          <MenuSep />
          <MenuItem icon="trash" danger onClick={() => { setMenu(null); remove(menuOn); }}>Delete</MenuItem>
        </Popover>
      )}
      {drag.held?.out && heldOne && <Held t={heldOne} at={drag.held} landing={drag.held.landing} hour12={hour12} />}
    </>
  );
}
