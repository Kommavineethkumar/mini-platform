// Parking lot (Labs, park.ts): the tray under the lanes that holds the cards parked for later, as numbered tickets.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { Lane } from "./model";
import { lastCall, lastCallText, laneTitle, parkedText, parkLab, ticketNo, type Ticket } from "./park";

/** Creative's `labsPark` setting, followed live; off when Creative is not hosted. */
export function useParkLab(): boolean {
  const [on, setOn] = useState(() => { try { return parkLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(parkLab(s))); } catch { return undefined; } }, []);
  return on;
}

/** How often the lot looks at the clock for the session's last minutes. */
const CLOCK_MS = 15_000;

export function ParkLot({ tickets, lanes, canWrite, ends, onBack, onSurprise, opened }: {
  tickets: readonly Ticket[]; lanes: readonly Lane[]; canWrite: boolean;
  /** The session's end time, when it has one: in its last minutes the lot opens once and says what is still parked. */
  ends?: number;
  onBack: (t: Ticket) => void; onSurprise: () => void;
  /** Changes each time a card is parked, so the lot opens to show where it went. */
  opened?: number;
}) {
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const called = useRef(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLOListElement>(null);
  // Where focus goes once a ticket has left: the ticket that took its place, or the lot's own button.
  const refocus = useRef<number | null>(null);
  useEffect(() => { if (opened) setOpen(true); }, [opened]);
  useEffect(() => {
    if (ends === undefined || Date.now() >= ends) return;
    const t = setInterval(() => setNow(Date.now()), CLOCK_MS);
    return () => clearInterval(t);
  }, [ends]);
  const calling = tickets.length > 0 && lastCall(ends, now);
  // The last call opens the lot once; closing it again is this person's choice.
  useEffect(() => { if (calling && !called.current) { called.current = true; setOpen(true); } }, [calling]);
  const n = tickets.length;
  // With the last ticket back, the lot closes and focus goes to its own button, which stays to say the lot is empty.
  useEffect(() => { if (n === 0) setOpen(false); }, [n]);
  useEffect(() => {
    const i = refocus.current;
    if (i === null) return;
    const el = document.activeElement;
    if (el && el !== document.body && el.isConnected) return;
    refocus.current = null;
    const rows = list.current?.querySelectorAll<HTMLButtonElement>(".park-ticket button") ?? [];
    (rows[Math.min(i, rows.length - 1)] ?? toggle.current)?.focus();
  }, [tickets]);
  return (
    <section class={`park-lot${open ? " open" : ""}${calling ? " calling" : ""}`} aria-label="Parking lot">
      <div class="park-head">
        <button ref={toggle} type="button" class="park-toggle" aria-expanded={open} disabled={n === 0} onClick={() => setOpen((o) => !o)}>
          <span class="park-icon" aria-hidden="true"><Icon name="box" size={14} /></span>
          <span class="park-title">Parking lot</span>
          <span class="park-count">{n === 0 ? "Empty" : parkedText(n)}</span>
          {n > 0 && <span class="park-chev" aria-hidden="true"><Icon name={open ? "up" : "down"} size={12} /></span>}
        </button>
        {open && canWrite && n > 1 && (
          <Button size="sm" kind="ghost" icon="wand" onClick={() => { refocus.current = 0; onSurprise(); }}>Surprise me</Button>
        )}
      </div>
      {calling && <p class="park-call">{lastCallText(n)}</p>}
      {open && n > 0 && (
        <ol class="park-tickets" ref={list}>
          {tickets.map((t, i) => (
            <li key={t.id} class="park-ticket" style={`--i:${i}`}>
              <span class="park-no">{ticketNo(t.no)}</span>
              <span class="park-lane">{laneTitle(lanes, t.card.lane)}</span>
              <p class="park-text">{t.card.text}</p>
              <span class="park-by muted">{t.card.by ? `By ${t.card.by.name} · ` : ""}Parked by {t.by}</span>
              {canWrite && (
                <Button size="sm" kind="ghost" icon="left" label={`Bring back ${ticketNo(t.no)}`} onClick={() => { refocus.current = i; onBack(t); }}>Bring back</Button>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
