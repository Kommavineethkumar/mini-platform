// A list somebody sent (picker/shown.ts), drawn as an app's screen is: Mini filters it, and the keys and the Actions menu are the
// same. What a row does is asked for by its place in the list when it is pressed.
import { useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { LauncherItem } from "@mini/types/launcher";
import { protection, showsLock } from "../../state/lock";
import { ActionsMenu, type RowAction } from "./Actions";
import { composing, keyIs, moveBy } from "./keys";
import { groupStarts, listJump } from "./listKeys";
import { Crumb, domId, filtered, Foot, Row, type Place } from "./Place";
import { Detail, scrollDetail } from "./ScreenParts";
import "./list.css";

/** The list comes up when it is sent, perhaps while the person types somewhere else: a Return meant for there presses nothing here. */
const SETTLE_MS = 500;

export function ListPlace({ place, top, pop }: { place: Extract<Place, { kind: "list" }>; top: boolean; pop: () => void }) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const [menu, setMenu] = useState<{ title: string; actions: RowAction[] } | null>(null);
  const uid = useId();
  const field = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const came = useRef(performance.now());
  useLayoutEffect(() => { if (top && !menu) field.current?.focus(); }, [top, menu]);
  const sections = useMemo(() => (q.trim() ? filtered(place.screen, q) : place.screen.sections), [place, q]);
  const items = useMemo(() => sections.flatMap((s) => s.items), [sections]);
  const at = Math.max(0, Math.min(sel, items.length - 1)), cur = items[at];
  const itemId = (it: LauncherItem) => domId(uid, it.id);
  const actionsOf = (it: LauncherItem | undefined): RowAction[] => (it ? place.actions(Number(it.id)) : []);
  const openMenu = (it: LauncherItem | undefined) => { if (it) setMenu({ title: it.title, actions: actionsOf(it) }); };
  const go = (i: number) => { setSel(i); if (items[i]) document.getElementById(itemId(items[i]!))?.scrollIntoView?.({ block: "nearest" }); };
  // Locked while it is up: what was sent is not drawn, and nothing in it can be pressed.
  if (showsLock(protection.value)) return null;

  const onKey = (e: KeyboardEvent) => {
    if (composing(e)) return;
    const stop = () => { e.preventDefault(); e.stopPropagation(); };
    if (scrollDetail(e, body.current, false)) { stop(); return; }
    const early = performance.now() - came.current < SETTLE_MS;
    if (keyIs("Mod+K", e)) { stop(); openMenu(cur); return; }
    if (e.key === "Backspace" && !q) { stop(); pop(); return; }
    if (keyIs("Mod+Enter", e)) { stop(); if (!early) actionsOf(cur)[1]?.run(); return; }
    if (e.key === "Enter") { stop(); if (!early) actionsOf(cur)[0]?.run(); return; }
    const digit = /^[1-9]$/.test(e.key) && keyIs(`Mod+${e.key}`, e) ? Number(e.key) - 1 : -1;
    if (digit >= 0) { stop(); if (items[digit]) { setSel(digit); if (!early) actionsOf(items[digit])[0]?.run(); } return; }
    const to = listJump(e, { at, count: items.length, starts: groupStarts(sections.map((s) => s.items.length)), list: body.current?.querySelector<HTMLElement>(".pal-list") }) ?? moveBy(e.key, at, items.length);
    if (to !== null) { stop(); go(to); }
  };
  const main = actionsOf(cur)[0];
  return (
    <>
      <div class="pal-head">
        <Crumb place={place} pop={pop} />
        <input ref={field} value={q} placeholder="Search" aria-label={place.title} autocomplete="off" spellcheck={false}
          role="combobox" aria-expanded={items.length > 0} aria-controls={`${uid}-list`} aria-activedescendant={cur ? itemId(cur) : undefined}
          onInput={(e) => { setQ(e.currentTarget.value); setSel(0); }} onKeyDown={onKey} />
        {place.from && <span class="lp-from" title={`From ${place.from}`}>From {place.from}</span>}
      </div>
      {place.note && <p class="muted lp-list-note">{place.note}</p>}
      <div class="lp-body" ref={body}>
        <div class="pal-list" id={`${uid}-list`} role="listbox" aria-label={place.title}>
          {sections.map((s, i) => (
            // biome-ignore lint/a11y/useSemanticElements: a group of options in a listbox
            <div key={i} role="group" aria-label={s.title ?? place.title} class="lp-sec">
              {s.title && <div class="pal-sec" aria-hidden="true">{s.title}</div>}
              {s.items.map((it) => <Row key={it.id} id={itemId(it)} it={it} grid={false} selected={it === cur} onHover={() => { if (it !== cur) setSel(items.indexOf(it)); }} onPress={() => { setSel(items.indexOf(it)); actionsOf(it)[0]?.run(); }} onMenu={() => { setSel(items.indexOf(it)); openMenu(it); }} />)}
            </div>
          ))}
          {!items.length && <div class="pal-empty"><b>Nothing matches “{q.trim()}”.</b></div>}
        </div>
        {cur?.detail && <Detail key={cur.id} d={cur.detail} />}
        {menu && <ActionsMenu title={menu.title} actions={menu.actions} onClose={() => setMenu(null)} />}
      </div>
      <span class="sr-only" role="status" aria-live="polite">{top ? (items.length ? `${items.length} result${items.length === 1 ? "" : "s"}${place.from ? ` from ${place.from}` : ""}` : "No results") : ""}</span>
      <Foot name={place.title} main={main ? { label: main.title, key: "Enter", run: main.run } : undefined} actions={cur ? () => openMenu(cur) : undefined} />
    </>
  );
}
