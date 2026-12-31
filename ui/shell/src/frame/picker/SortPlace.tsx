// Where each part of a sorted text went ("Sort into your apps"): one row for each, with one press to move it to the likeliest
// other place and one to undo it. The work is in palette/sortRun.ts and goes on when the launcher closes.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, IconButton } from "@mini/kit";
import { protection, showsLock } from "../../state/lock";
import type { QuickAdd } from "../../state/quickAdd";
import { isRisky } from "../palette/barRows";
import { quickForm, quickFromForm } from "../palette/quickAdd";
import { nextHour } from "@mini/kit/src/quickAdd";
import { PLACES, offers, type SortKind, type SortPart } from "../palette/sortRead";
import { movesFor, type SortRow } from "../palette/sortRun";
import { EXCERPT } from "../palette/sortWords";
import { ActionsMenu, type RowAction } from "./Actions";
import { composing, keyIs, moveBy } from "./keys";
import { Crumb, Foot, type Place, type PlaceHost } from "./Place";
import "./sort.css";

const MOVE_KEY = "Mod+Enter", UNDO_KEY = "Mod+Z", HOUR = 3_600_000;
const moveWord = (k: SortKind): string => `Move to ${PLACES[k].name}`;

export function SortPlace({ place, top, host, push, pop }: { place: Extract<Place, { kind: "sort" }>; top: boolean; host: PlaceHost; push: (p: Place) => void; pop: () => void }) {
  const { session, find } = place, rows = session.rows.value, busy = session.busy.value, note = session.note.value;
  const [sel, setSel] = useState(0);
  const [menu, setMenu] = useState<{ title: string; actions: RowAction[] } | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const at = Math.max(0, Math.min(sel, rows.length - 1)), cur = rows[at];
  const row = (i: number) => list.current?.querySelectorAll<HTMLElement>("li")[i];
  useLayoutEffect(() => { if (top && !menu) row(at)?.focus({ preventScroll: true }); }, [top, menu]);
  const shut = showsLock(protection.value);
  useLayoutEffect(() => { if (shut) pop(); }, [shut]);
  if (shut) return null;

  // ------------------------------------------------ what one can do
  const settled = (r: SortRow): boolean => r.state === "there" || r.state === "back" || r.state === "failed";
  const stays = (r: SortRow): boolean => r.state === "there" && !!r.fixed;
  const go = (r: SortRow, to: SortKind, changed?: SortPart): void => {
    const a = find(PLACES[to].action);
    // The Board is for others to see, so that one asks.
    if (a && isRisky(a)) push({ kind: "ask", title: moveWord(to), icon: PLACES[to].icon, appId: a.appId, sentence: `Everyone who shares this ${PLACES[to].name} can see it there.`, submit: "Move it", done: () => { pop(); void session.move(r.part.id, to, changed); } });
    else void session.move(r.part.id, to, changed);
  };
  /** A place that needs what the words did not say: when, or how much. */
  const askFor = (r: SortRow, to: "event" | "reminder" | "spending"): void => {
    const p = r.part, appId = find(PLACES[to].action)?.appId, base = { kind: "form" as const, title: moveWord(to), icon: PLACES[to].icon, appId, submit: "Move it" };
    const move = (changed: SortPart) => { pop(); void session.move(p.id, to, changed); };
    if (to === "spending") {
      push({ ...base, fields: [{ key: "amount", label: "How much", type: "string", required: true }, { key: "what", label: "What for", type: "string", required: true }], values: { amount: "", what: EXCERPT(p.title, 80) },
        done: (v) => { const amount = String(v.amount).trim(); if (!/^\D{0,4}\d[\d.,\s]*\D{0,4}$/.test(amount)) return "Write the amount in figures, like 12.50."; move({ ...p, title: String(v.what), money: `${amount} ${String(v.what)}` }); } });
      return;
    }
    const start = p.day !== undefined ? p.day + 9 * HOUR : nextHour(Date.now()), title = EXCERPT(p.title, 100);
    const q: QuickAdd = to === "event" ? { kind: "event", title, start, end: start + HOUR, needsTime: true, said: true, place: "", link: "", notes: [] } : { kind: "reminder", title, at: start, needsTime: true, repeat: null, notes: [] };
    const { fields, values } = quickForm(q);
    push({ ...base, fields, values, done: (v) => {
      const next = quickFromForm(q, v, Date.now());
      if (typeof next === "string") return next;
      if (next.kind === "event") move({ ...p, title: next.title, at: next.start, end: next.end, place: next.place || undefined });
      else if (next.kind === "reminder") move({ ...p, title: next.title, at: next.at });
    } });
  };
  const open = (r: SortRow) => { const o = r.open; if (!o) return; const view = ((host.manifest(o.appId) as { views?: { id?: string }[] } | undefined)?.views ?? [])[0]?.id ?? "main"; host.close(); host.open(o.appId, view, o.params); };
  const back = (r: SortRow) => void (r.state === "there" ? session.undo(r.part.id) : session.redo(r.part.id));
  const backWord = (r: SortRow): string => (r.state === "there" ? "Undo" : r.state === "failed" ? "Try again" : "Put it back");
  const actionsOf = (r: SortRow | undefined): RowAction[] => {
    if (!r || !settled(r)) return [];
    if (stays(r)) return r.open ? [{ id: "open", title: "Open it", icon: PLACES[r.kind].icon, run: () => open(r) }] : [];
    const to = movesFor(r, find), asks = (["event", "reminder", "spending"] as const).filter((k) => k !== r.kind && !to.includes(k) && offers(k, find));
    return [
      ...(r.state === "there" && r.open ? [{ id: "open", title: "Open it", icon: PLACES[r.kind].icon, run: () => open(r) }] : []),
      { id: "undo", title: backWord(r), icon: r.state === "there" ? "undo" : "redo", key: UNDO_KEY, run: () => back(r) },
      ...to.map((k, i) => ({ id: `move-${k}`, title: `${moveWord(k)}${k === "task" ? "…" : ""}`, icon: PLACES[k].icon, section: "move", ...(i ? {} : { key: MOVE_KEY }), run: () => go(r, k) })),
      ...asks.map((k) => ({ id: `move-${k}`, title: `${moveWord(k)}…`, icon: PLACES[k].icon, section: "move", run: () => askFor(r, k) })),
      ...(rows.filter((x) => x.state === "there").length > 1 ? [{ id: "undo-all", title: "Undo all of them", icon: "undo", section: "all", run: () => void session.undoAll() }] : []),
    ];
  };
  const openMenu = (r: SortRow | undefined) => { const actions = actionsOf(r); if (r && actions.length) setMenu({ title: EXCERPT(r.part.title, 40), actions }); };

  const onKey = (e: KeyboardEvent) => {
    if (composing(e) || menu) return;
    const stop = () => { e.preventDefault(); e.stopPropagation(); }, own = (e.target as Element).closest("button");
    if (keyIs("Mod+K", e)) { stop(); openMenu(cur); return; }
    const act = cur && actionsOf(cur).find((a) => a.key && keyIs(a.key, e));
    if (act) { stop(); if (!e.repeat) act.run(); return; }
    if (e.key === "Enter" && !own && !e.metaKey && !e.ctrlKey) { stop(); if (!e.repeat) host.close(); return; }
    const to = moveBy(e.key, at, rows.length);
    if (to !== null) { stop(); setSel(to); row(to)?.focus(); row(to)?.scrollIntoView?.({ block: "nearest" }); }
  };

  // ------------------------------------------------ in words
  const where = (r: SortRow): string => {
    switch (r.state) {
      case "reading": return "Reading it…";
      case "going": return `Going to ${PLACES[r.kind].name}…`;
      case "there": return [PLACES[r.kind].name, r.says].filter(Boolean).join(" · ");
      case "back": return `Taken out of ${PLACES[r.kind].name}`;
      case "waiting": return `${PLACES[r.kind].name} waits for your approval`;
      case "failed": return "Not kept anywhere";
    }
  };
  const reading = rows.some((r) => r.state === "reading");
  const said = busy ? "Sorting…" : rows.map((r) => `${EXCERPT(r.part.title, 60)}: ${where(r)}.`).join(" ");
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the view's own keys, wherever in it the focus is
    <div class="lsort" onKeyDown={onKey}>
      <div class="pal-head"><Crumb place={place} pop={pop} />{reading && <span class="lsort-wait"><span class="pal-reel-spin" aria-hidden="true" /><Button size="sm" onClick={session.skip}>Don’t wait</Button></span>}</div>
      <div class="lp-body">
        <ul class="lsort-list" ref={list} aria-label="Where each part went" aria-busy={busy}>
          {rows.map((r, i) => {
            const best = settled(r) ? movesFor(r, find).find((k) => k !== "task") : undefined;
            return (
              // The rows are walked with the arrow keys, and each has its own actions.
              <li key={r.part.id} class="lsort-row" data-state={r.state} data-kind={r.kind} tabIndex={i === at ? 0 : -1} aria-current={i === at ? "true" : undefined} onFocus={() => { if (i !== at) setSel(i); }} onContextMenu={(e) => { e.preventDefault(); setSel(i); openMenu(r); }}>
                <span class="lsort-icon"><Icon name={r.state === "reading" ? "agent" : PLACES[r.kind].icon} size={16} /></span>
                <span class="lsort-words">
                  <span class="lsort-title" dir="auto">{EXCERPT(r.kind === "note" || r.state === "reading" ? r.part.text : r.part.title, 160)}</span>
                  <span class="lsort-where">{where(r)}</span>
                  {r.why && <span class="lsort-why">{r.why}</span>}
                </span>
                {stays(r) && r.open && <span class="lsort-acts"><Button size="sm" onClick={() => open(r)}>Open</Button></span>}
                {settled(r) && !stays(r) && (
                  <span class="lsort-acts">
                    {best && <Button size="sm" onClick={() => go(r, best)}>{moveWord(best)}</Button>}
                    <Button size="sm" onClick={() => back(r)}>{backWord(r)}</Button>
                    <IconButton icon="more" label={`More places for ${EXCERPT(r.part.title, 40)}`} onClick={() => { setSel(i); openMenu(r); }} />
                  </span>
                )}
              </li>
            );
          })}
        </ul>
        {menu && <ActionsMenu title={menu.title} actions={menu.actions} onClose={() => setMenu(null)} />}
      </div>
      {note && <p class="lsort-note">{note}</p>}
      <span class="sr-only" role="status" aria-live="polite">{top ? said : ""}</span>
      <Foot name={place.title} main={{ label: "Done", key: "Enter", run: host.close }} actions={cur && settled(cur) ? () => openMenu(cur) : undefined} />
    </div>
  );
}
