// The Actions menu of the launcher (⌘K while it is open, or the button in its foot): everything that can be done with the
// selected row, with a field to find one. The first is what Return does on the row itself.
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon, Kbd, formatShortcut, useLeaving } from "@mini/kit";
import { SaidWhenSettled } from "../../pages/common/said";
import { findActions } from "./findIn";
import { composing, keyIs, moveBy, useLayer } from "./keys";
import { listJump } from "./listKeys";

export interface RowAction { id: string; title: string; icon?: string; key?: string; danger?: boolean; section?: string; /** Other words that find it. */ keywords?: string[]; /** One of a list of values: whether it is the one in use now. */ on?: boolean; run: () => void }

/** `find`: the menu is one step of an action (which column to move a task to), so its field and its name say that instead. */
export function ActionsMenu({ title, find, top, actions, onClose }: { title: string; find?: string; /** It belongs to something in the head, so it opens under it. */ top?: boolean; actions: readonly RowAction[]; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(() => Math.max(0, actions.findIndex((a) => a.on)));
  const list = useRef<HTMLDivElement>(null);
  const leaving = useLeaving<HTMLDivElement>();
  useLayer(onClose);
  const found = useMemo(() => (q.trim() ? findActions(actions, q) : [...actions]), [actions, q]);
  const cur = found[Math.min(sel, found.length - 1)];
  const none = find ? "Nothing matches." : "No action matches.";
  const pick = (a: RowAction | undefined) => { if (!a) return; onClose(); a.run(); };
  const show = (i: number) => list.current?.querySelectorAll('[role="option"]')[i]?.scrollIntoView?.({ block: "nearest" });
  const go = (i: number) => { setSel(i); show(i); };
  useLayoutEffect(() => { if (sel) show(sel); }, []);
  const onKey = (e: KeyboardEvent) => {
    if (composing(e)) return;
    if (keyIs("Mod+K", e)) { e.preventDefault(); e.stopPropagation(); onClose(); return; }
    const at = Math.min(sel, found.length - 1);
    // While something is typed the sections are not drawn apart, so the list is one group.
    const starts = q ? undefined : found.flatMap((a, i) => (i === 0 || a.section !== found[i - 1]?.section ? [i] : []));
    const to = listJump(e, { at, count: found.length, starts, list: list.current }) ?? moveBy(e.key, at, found.length);
    if (to !== null) { e.preventDefault(); go(to); return; }
    if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); if (!e.repeat) pick(cur); return; }
    const own = actions.find((a) => a.key && keyIs(a.key, e));
    if (own) { e.preventDefault(); e.stopPropagation(); pick(own); }
  };
  return (
    <>
      <div class="lp-actions-away" aria-hidden="true" onClick={onClose} />
      <div ref={leaving} class={`lp-actions${top ? " top" : ""}`} role="dialog" aria-label={find ? title : `Actions for ${title}`}>
        <div class="lp-actions-head">
          <Icon name="search" size={13} color="var(--muted)" />
          <input ref={(el) => { if (el && !el.dataset.seen) { el.dataset.seen = "1"; el.focus(); } }} value={q} placeholder={find ?? "Find an action"} aria-label={find ?? `Find an action for ${title}`} autocomplete="off" spellcheck={false}
            role="combobox" aria-expanded="true" aria-controls="lp-actions-list" aria-activedescendant={cur ? `lp-act-${cur.id}` : undefined}
            onInput={(e) => { setQ(e.currentTarget.value); setSel(0); }} onKeyDown={onKey} />
        </div>
        {/* Said here, because the line in the list below is only seen. */}
        <SaidWhenSettled text={found.length ? "" : none} />
        <div class="lp-actions-list" id="lp-actions-list" ref={list} role="listbox" aria-label={find ? title : "Actions"}>
          {found.map((a, i) => (
            <button type="button" key={a.id} id={`lp-act-${a.id}`} role="option" aria-selected={a === cur} tabIndex={-1}
              class={`lp-act${a.danger ? " danger" : ""}${!q && i > 0 && a.section !== found[i - 1].section ? " apart" : ""}`}
              onMouseMove={() => { if (i !== sel) setSel(i); }} onClick={() => pick(a)}>
              {a.on === undefined ? <Icon name={a.icon ?? "zap"} size={14} /> : <span class="lp-act-on" aria-hidden="true">{a.on && <Icon name="check" size={14} />}</span>}<span class="t">{a.title}{a.on && <span class="sr-only">, in use now</span>}</span>
              {i === 0 && !q && !a.key && a.on === undefined ? <Kbd>{formatShortcut("Enter")}</Kbd> : a.key && <Kbd>{formatShortcut(a.key)}</Kbd>}
            </button>
          ))}
          {!found.length && <div class="lp-actions-none">{none}</div>}
        </div>
      </div>
    </>
  );
}
