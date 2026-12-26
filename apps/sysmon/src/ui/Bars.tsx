// Ranked horizontal bars: one hue, largest first, the value at the tip, 4 px rounded data end, square at the baseline, no more
// than 10 px thick. A bar only draws the number written beside it: it is not a control, so it takes no focus and has no
// focus ring or hit target, and assistive technology reads the row's name, value and note as text instead of an image.
// A row that has `about` offers "What is this?": what it is, how to make it smaller and where, one row at a time.
import type { ComponentChildren } from "preact";
import { useId, useState } from "preact/hooks";
import { LinkButton, RollingTally } from "@mini/kit";
import type { Advice, MiniPage } from "../core/advice";
import { type OpenPart, PartLink } from "../part/PartLink";
import { useHeld, useSteady } from "./useHeld";

export interface BarRow { id: string; label: string; /** Its name in the record, when it has a page of its own. */ part?: string; value: number; display: string; note?: string; /** A part of the note that leads somewhere, first in it. */ way?: { text: string; label: string; go: () => void }; actions?: ComponentChildren; tone?: "accent" | "faint"; about?: Advice | null }

/** `rolls`: after a press that changed the sizes (caches cleared) the numbers roll. Off for readings that come by themselves. */
export function Bars({ rows, label, max, rolls = false, openPage, openPart }: { rows: BarRow[]; label: string; max?: number; rolls?: boolean; openPage?: (page: MiniPage) => void; openPart?: OpenPart }) {
  const [asked, setAsked] = useState<string | null>(null);
  const uid = useId();
  // Largest first, but not under a person's hand: two parts of about the same size trade places all the time.
  const held = useHeld(), shown = useSteady(rows, (r) => r.id, held);
  const top = Math.max(max ?? 0, ...rows.map((r) => r.value), 1);
  return (
    // biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets.
    <ul class="bars" role="list" aria-label={label} {...held.on}>
      {shown.map((r) => (
        <li key={r.id} class="bar-row">
          <div class="bar-head">
            <span class="bar-name">{r.part && openPart ? <PartLink part={r.part} open={openPart}>{r.label}</PartLink> : r.label}</span>
            <span class="bar-val num">{rolls ? <RollingTally value={r.display} /> : r.display}</span>
          </div>
          <div class="bar-track" aria-hidden="true" title={`${r.label}: ${r.display}${r.note || r.way ? `\n${[r.way?.text, r.note].filter(Boolean).join(" · ")}` : ""}`}>
            <div class={`bar-fill${r.tone === "faint" ? " faint" : ""}`} style={{ width: `${Math.max(r.value > 0 ? 0.8 : 0, (r.value / top) * 100)}%` }} />
          </div>
          {(r.note || r.way || r.actions || r.about) && (
            <div class="bar-foot">
              {(r.note || r.way) && <span class="muted">{r.way && <><LinkButton tone="muted" underline="always" size="inline" label={r.way.label} onClick={r.way.go}>{r.way.text}</LinkButton>{r.note ? " · " : ""}</>}{r.note}</span>}
              {(r.actions || r.about) && (
                <span class="bar-actions">
                  {r.actions}
                  {r.about && <button type="button" class="btn sm ghost bar-ask" aria-expanded={asked === r.id} aria-controls={asked === r.id ? `${uid}-about` : undefined} aria-label={`What is this? ${r.label}`} onClick={() => setAsked(asked === r.id ? null : r.id)}>What is this?</button>}
                </span>
              )}
            </div>
          )}
          {r.about && asked === r.id && <About id={`${uid}-about`} about={r.about} openPage={openPage} />}
        </li>
      ))}
    </ul>
  );
}

function About({ id, about: { what, help, go }, openPage }: { id: string; about: Advice; openPage?: (page: MiniPage) => void }) {
  return (
    <div id={id} class="bar-about mini-settle-sm">
      <p>{what}</p>
      <p class="bar-about-help">{help}</p>
      {go && openPage && <button type="button" class="btn sm" onClick={() => openPage(go.page)}>{go.label}</button>}
    </div>
  );
}
