// System Monitor as a pond (Labs, `labsPond`). The parts of Mini the page already measures, drawn as creatures: size is
// memory, ripples are processor use, and a part that uses more than Mini expects sinks and glows warm. When anything is
// heavy the sentence comes first, with the culprit named and a button to it. Pointing at or focusing a creature says in a
// plain sentence what it is using and why it might be heavy; pressing it opens its numbers (the same process rows as the
// Processes table) with a way to every other number. The List view is the same pond as text. No new actions: the only
// action buttons stay where they were (Refresh and Copy diagnostics above, the cache buttons under Numbers).
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { SETTLE_SM, useSettle } from "@mini/kit";
import { bytes, cpu as pct, plural } from "../core/format";
import { pondOf, type Creature, type Pond } from "../core/pond";
import type { MetricsGroup, MetricsSnapshot } from "../core/types";
import type { Point } from "../core/model";
import { Spark } from "./Spark";

export type PondView = "pond" | "list" | "numbers";

/** Pixel width of a creature, from its size (0.3 to 1). */
export const creaturePx = (size: number) => Math.round(28 + size * 52);

function Body({ c }: { c: Creature }) {
  // The drift is the box's, not the drawing's: a browser moves a box by itself, but draws a moving <svg> again for every frame.
  return <span class="body">{c.form === "fish" ? (
    <svg viewBox="0 0 48 28" aria-hidden="true">
      <path d="M33 14 L46 4 L44 14 L46 24 Z" fill="currentColor" opacity=".8" />
      <ellipse cx="19" cy="14" rx="16" ry="10" fill="currentColor" />
      <circle cx="10" cy="11" r="2" class="eye" />
    </svg>
  ) : (
    <svg viewBox="0 0 48 28" aria-hidden="true">
      <ellipse cx="24" cy="17" rx="21" ry="10" fill="currentColor" />
      <ellipse cx="18" cy="13" rx="8" ry="3" class="shine" />
    </svg>
  )}</span>;
}

function PondPicture({ pond, open, onOpen, onPoint }: { pond: Pond; open: string | null; onOpen: (id: string) => void; onPoint: (id: string | null) => void }) {
  return (
    <div class="pond">
      {pond.drawn.map((c) => {
        const px = creaturePx(c.size);
        return (
          <button
            key={c.id}
            type="button"
            class={`creature ${c.form}${c.heavy ? " heavy" : ""}${c.x > 0.5 ? " flip" : ""}`}
            data-id={c.id}
            data-ripple={c.ripple}
            aria-label={`${c.name}. ${c.sentence}`}
            aria-expanded={open === c.id}
            aria-controls="pond-detail"
            style={{ left: `${(c.x * 100).toFixed(1)}%`, top: `${(c.depth * 100).toFixed(1)}%`, width: `${px}px`, height: `${Math.round(px * 0.6)}px` }}
            onClick={() => onOpen(c.id)}
            onMouseEnter={() => onPoint(c.id)}
            onMouseLeave={() => onPoint(null)}
            onFocus={() => onPoint(c.id)}
            onBlur={() => onPoint(null)}
          >
            {Array.from({ length: c.ripple }, (_, i) => <span key={i} class={`ring r${i + 1}`} aria-hidden="true" />)}
            <Body c={c} />
            <span class="creature-name" aria-hidden="true">{c.name}{c.heavy ? " · heavy" : ""}</span>
          </button>
        );
      })}
    </div>
  );
}

function PondList({ pond, open, onOpen }: { pond: Pond; open: string | null; onOpen: (id: string) => void }) {
  return (
    <ul class="pond-list" aria-label="Every part of Mini, heaviest first">
      {pond.creatures.map((c) => (
        <li key={c.id} class={c.heavy ? "heavy" : undefined}>
          <div class="pond-list-h">
            <b>{c.name}</b>
            {c.heavy && <span class="pond-flag">Heavy</span>}
            <button type="button" class="btn sm ghost" data-id={c.id} aria-expanded={open === c.id} aria-controls="pond-detail" aria-label={`Numbers for ${c.name}`} onClick={() => onOpen(c.id)}>Numbers</button>
          </div>
          <p class="pond-list-s">{c.sentence}</p>
        </li>
      ))}
    </ul>
  );
}

/** One part's numbers: what the Processes table and the charts already show for it, in one place. */
export function CreatureDetail({ c, group, onNumbers, onClose }: { c: Creature; group: MetricsGroup | undefined; onNumbers: () => void; onClose: () => void }) {
  const peak = Math.max(1, ...c.trend) * 1.15;
  return (
    <section class="card pond-detail mini-settle-sm" id="pond-detail" aria-label={`${c.name}: numbers`}>
      <header class="card-h">
        <div><h2>{c.name}</h2><p class="muted">{c.about}</p></div>
        <button type="button" class="btn sm ghost" onClick={onClose}>Close</button>
      </header>
      <p>{c.sentence}</p>
      <dl class="kv">
        <dt>Memory</dt><dd class="num">{bytes(c.rssBytes)}</dd>
        <dt>Processor now</dt><dd class="num">{pct(c.cpu)} of one core</dd>
        <dt>Processor, last half minute</dt><dd class="num">{pct(c.cpuRecent)} of one core on average</dd>
        <dt>Processes</dt><dd class="num">{c.processes}</dd>
      </dl>
      {c.trend.length >= 2 && (
        <div class="pond-trend"><span class="muted t-meta">Memory over the last minutes</span><Spark values={c.trend} max={peak} width={220} height={36} /></div>
      )}
      {group && group.procs.length > 0 && (
        <div class="tbl-wrap">
          <table class="tbl">
            <thead><tr><th scope="col">Process</th><th scope="col" class="r">Processor</th><th scope="col" class="r">Memory</th></tr></thead>
            <tbody>
              {group.procs.map((p, i) => <tr key={`${p.pid}/${i}`}><td>{p.name}<span class="muted"> · {p.role}</span></td><td class="r num">{pct(p.cpu)}</td><td class="r num">{bytes(p.rssBytes)}</td></tr>)}
            </tbody>
          </table>
        </div>
      )}
      <div class="row-gap"><button type="button" class="btn" onClick={onNumbers}>Show all numbers</button></div>
    </section>
  );
}

export function PondSection({ snap, hist, view, nameOf, onNumbers }: { snap: MetricsSnapshot; hist: readonly Point[]; view: "pond" | "list"; nameOf: (g: MetricsGroup) => string; onNumbers: (groupId: string | null) => void }) {
  const pond = useMemo(() => pondOf(snap, hist, nameOf), [snap, hist, nameOf]);
  const [open, setOpen] = useState<string | null>(null);
  const [pointed, setPointed] = useState<string | null>(null);
  const opened = open ? pond.creatures.find((c) => c.id === open) ?? null : null;
  const disappeared = open !== null && opened === null;
  useLayoutEffect(() => {
    // A part that returns after disappearing is not a fresh selection.
    if (disappeared) setOpen(null);
  }, [disappeared]);
  const said = pointed ? pond.creatures.find((c) => c.id === pointed) ?? null : null;
  const culprit = pond.heavy[0] ?? null;
  // Show and Close go once pressed: focus goes to the part they are about, whose button opens and closes its numbers.
  const toPart = (id: string) => document.querySelector<HTMLElement>(`.pond-card button[data-id="${CSS.escape(id)}"], .pond-list button[data-id="${CSS.escape(id)}"]`)?.focus();
  // Pond or List, picked in the header: the one that takes the other's place settles there.
  const picture = useRef<HTMLElement>(null);
  useSettle(picture, view, SETTLE_SM);
  const toggle = (id: string) => setOpen((o) => (o === id ? null : id));

  return (
    <>
      <section class={`pond-lead${culprit ? " warn" : ""}`} aria-label="In a sentence">
        <p class="pond-lead-t">{pond.lead}</p>
        {pond.basis && <p class="muted t-meta">{pond.basis}</p>}
        {culprit && opened?.id !== culprit.id && (
          <div class="row-gap"><button type="button" class="btn sm" onClick={() => { setOpen(culprit.id); toPart(culprit.id); }}>Show {culprit.name}</button></div>
        )}
        {/* Announced only when which parts are heavy changes, not on every reading. */}
        <span class="sr-only" role="status">{pond.heavy.length ? `Heavy: ${pond.heavy.map((c) => c.name).join(", ")}.` : ""}</span>
      </section>

      {view === "pond" ? (
        <section ref={picture} class="card pond-card" aria-label="Picture of what is heavy: one shape for each part of Mini. Bigger means more memory, ripples mean processor use, and a part that is heavy sinks and glows.">
          <PondPicture pond={pond} open={open} onOpen={toggle} onPoint={setPointed} />
          <p class="pond-say" aria-hidden="true">
            {said ? <><b>{said.name}.</b> {said.sentence} <span class="muted">{said.about}</span></> : <span class="muted">Point at or focus a shape to hear what it is using. Press it for its numbers.</span>}
          </p>
          {pond.creatures.length > pond.drawn.length && <p class="muted t-meta">{plural(pond.creatures.length - pond.drawn.length, "small part")} not drawn; List has every part.</p>}
        </section>
      ) : (
        <section ref={picture} class="card" aria-label="List"><PondList pond={pond} open={open} onOpen={toggle} /></section>
      )}

      {opened && <CreatureDetail key={opened.id} c={opened} group={snap.groups.find((g) => g.id === opened.id)} onNumbers={() => onNumbers(opened.id)} onClose={() => { setOpen(null); toPart(opened.id); }} />}
    </>
  );
}
