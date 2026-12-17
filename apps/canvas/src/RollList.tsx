// Roll call (Labs, rollcall.ts): the faces at the top of the board become a button; it opens a short list of who is
// here, what each person is doing and where, with Go and, when Follow along is on, Follow. Escape or a press outside
// closes it, and focus returns to the button.
import type { JSX } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, frameHidden, peerHue, peerInitials, peerShape } from "@mini/kit";
import { lineOf, type RollRow } from "./rollcall";

export function RollCall(p: { rows: RollRow[]; go(row: RollRow): void; follow?: ((row: RollRow) => void) | null }): JSX.Element | null {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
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
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); button.current?.focus(); } };
    document.addEventListener("pointerdown", away, true);
    wrap.current?.addEventListener("keydown", key);
    const el = wrap.current;
    return () => { document.removeEventListener("pointerdown", away, true); el?.removeEventListener("keydown", key); };
  }, [open]);
  if (!p.rows.length) return null;
  const n = p.rows.length;
  const act = (fn: (row: RollRow) => void, row: RollRow) => () => { setOpen(false); fn(row); };
  return (
    <div class="rollcall" ref={wrap}>
      <button ref={button} type="button" class="rollcall-open" aria-expanded={open} aria-haspopup="true"
        aria-label={`${n === 1 ? "1 person" : `${n} people`} here, show who and where`} onClick={() => setOpen((o) => !o)}>
        {p.rows.slice(0, 3).map((r) => (
          <span key={r.key} class="peer-chip" data-peer-hue={peerHue(r.hue)} aria-hidden="true">
            <span class="peer-glyph">{peerShape(r.hue)}</span>{peerInitials(r.name)}
          </span>
        ))}
        <span class="rollcall-count" aria-hidden="true">{n > 3 ? `+${n - 3}` : `${n} here`}</span>
      </button>
      {open && (
        <div class="rollcall-list" ref={list}>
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
                {r.at && <Button size="sm" kind="ghost" onClick={act(p.go, r)} label={`Go to ${r.name}`}>Go</Button>}
                {r.at && p.follow && <Button size="sm" kind="ghost" onClick={act(p.follow, r)} label={`Follow ${r.name}`}>Follow</Button>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
