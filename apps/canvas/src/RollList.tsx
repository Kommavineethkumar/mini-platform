// Roll call (Labs, rollcall.ts): the faces at the top of the board become a button; it opens a short list of who is
// here, what each person is doing and where, with Go and, when Follow along is on, Follow. Escape or a press outside
// closes it, and focus returns to the button.
import type { ComponentChildren, JSX } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, frameHidden, Icon, peerHue, peerInitials, peerShape, useLeaving } from "@mini/kit";
import { lineOf, peopleOf, type RollRow } from "./rollcall";

// Distinguish reachable names using the place already printed on the row. People in the same place
// keep the list's order for their spoken ordinal; rows with no actions do not take an ordinal.
function actionNames(rows: readonly RollRow[]): Map<string, string> {
  const byName = new Map<string, RollRow[]>();
  const labels = new Map<string, string>();
  for (const row of rows) {
    if (!row.at) continue;
    const named = byName.get(row.name);
    if (named) named.push(row); else byName.set(row.name, [row]);
  }
  for (const named of byName.values()) {
    if (named.length < 2) continue;
    const byPlace = new Map<string | null, RollRow[]>();
    for (const row of named) {
      const group = byPlace.get(row.where);
      if (group) group.push(row); else byPlace.set(row.where, [row]);
    }
    for (const [where, group] of byPlace) {
      const place = where === "the board" ? "on the board" : where ? `in ${where}` : undefined;
      for (const [i, row] of group.entries()) {
        const ordinal = group.length > 1 ? `${i + 1} of ${group.length}` : undefined;
        labels.set(row.key, [row.name, place, ordinal].filter(Boolean).join(", "));
      }
    }
  }
  return labels;
}

/** The same count where there is no roll call: it opens the board's own list of who is here. */
export const HereCount = ({ n, expanded, onClick }: { n: number; expanded: boolean; onClick(): void }): JSX.Element => (
  <button type="button" class="rollcall-open" aria-haspopup="dialog" aria-expanded={expanded} aria-label={`${n === 1 ? "1 other person" : `${n} other people`} here, show who`} onClick={onClick}>
    <Icon name="users" /><span class="rollcall-count" aria-hidden="true">{n}</span>
  </button>
);

export function RollCall(p: { rows: RollRow[]; go(row: RollRow): void; follow?: ((row: RollRow) => void) | null; /** How many faces the button shows before it counts; with none it is an icon and how many are here. */ faces?: number; /** The faces as People arriving and leaving draws them (Labs), in place of the button's own: a press on them, or on their count, opens the list. */ door?: ((open: () => void) => ComponentChildren) | null }): JSX.Element | null {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null), leaves = useLeaving(list);
  const before = list.current, opener = button.current, doc = before?.ownerDocument;
  // A departing teammate (or a stopped location signal) can remove the active action without closing Roll Call.
  const focused = open && doc?.hasFocus() && !frameHidden(doc) ? doc.activeElement : null;
  const retiring = focused?.matches("button") && before?.contains(focused) ? focused : null;
  useLayoutEffect(() => {
    if (!retiring || retiring.isConnected || !before?.isConnected || list.current !== before ||
        !opener?.isConnected || button.current !== opener || !doc?.hasFocus() || frameHidden(doc) ||
        doc.activeElement !== doc.body) return;
    opener.focus({ preventScroll: true });
  });
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    // From the board too: a press on the faces leaves the keyboard there (keymap.ts keepBoardKeys).
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing) return;
      e.stopPropagation(); setOpen(false);
      const has = document.activeElement;
      if (!has || has === document.body || wrap.current?.contains(has)) button.current?.focus();
    };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("pointerdown", away, true); document.removeEventListener("keydown", key, true); };
  }, [open]);
  if (!p.rows.length) return p.door ? <div class="rollcall">{p.door(() => {})}</div> : null;
  const who = peopleOf(p.rows), n = who.length, faces = p.faces ?? 3;
  const names = open ? actionNames(p.rows) : undefined;
  const act = (fn: (row: RollRow) => void, row: RollRow) => () => { setOpen(false); fn(row); };
  return (
    <div class="rollcall" ref={wrap}>
      {p.door?.(() => setOpen(true))}
      <button ref={button} type="button" class={p.door ? "rollcall-open rollcall-over" : "rollcall-open"} aria-expanded={open} aria-haspopup="true"
        aria-label={`${n === 1 ? "1 person" : `${n} people`} here, show who and where`} onClick={() => setOpen((o) => !o)}>
        {!p.door && who.slice(0, faces).map((r) => (
          <span key={r.key} class="peer-chip" data-peer-hue={peerHue(r.hue)} aria-hidden="true">
            <span class="peer-glyph">{peerShape(r.hue)}</span>{peerInitials(r.name)}
          </span>
        ))}
        {!p.door && faces === 0 && <Icon name="users" />}
        {!p.door && (n > faces || faces > 1) && <span class="rollcall-count" aria-hidden="true">{faces === 0 ? n : n > faces ? `+${n - faces}` : `${n} here`}</span>}
      </button>
      {open && (
        <div class="rollcall-list" ref={leaves}>
          <ul aria-label="Who is here">
            {p.rows.map((r) => (
              <li key={r.key} class="rollcall-row" data-leading={r.leading ? "" : undefined}>
                <span class="peer-chip" data-peer-hue={peerHue(r.hue)} aria-hidden="true">
                  <span class="peer-glyph">{peerShape(r.hue)}</span>{peerInitials(r.name)}
                </span>
                <span class="rollcall-who">
                  <strong>{r.name}</strong>
                  <span class="rollcall-line">{lineOf(r)}</span>
                </span>
                {r.at && <Button size="sm" kind="ghost" onClick={act(p.go, r)} label={`Go to ${names?.get(r.key) ?? r.name}`}>Go</Button>}
                {r.at && p.follow && <Button size="sm" kind="ghost" onClick={act(p.follow, r)} label={`Follow ${names?.get(r.key) ?? r.name}`}>Follow</Button>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
