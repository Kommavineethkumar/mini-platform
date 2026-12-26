import { Chip } from "@mini/kit";
import type { JSX } from "preact";
import { useMemo } from "preact/hooks";
import type { Deck, Slide, SlidePart } from "./slides";

const partOf = (part: SlidePart, i: number): JSX.Element => part.t === "table"
  ? <div key={i} class="pv-table"><table><tbody>{part.rows.map((row, r) => <tr key={r}>{row.map((cell, c) => part.head && !r ? <th key={c} scope="col">{cell}</th> : <td key={c}>{cell}</td>)}</tr>)}</tbody></table></div>
  : part.lines.length === 1 ? <p key={i} dir="auto">{part.lines[0]?.text}</p>
    : <ul key={i}>{part.lines.map((line, l) => <li key={l} dir="auto" style={line.level ? { marginInlineStart: `calc(${line.level} * var(--sp-5))` } : undefined}>{line.text}</li>)}</ul>;

function SlideCard({ slide }: { slide: Slide }) {
  const { n, title, parts, notes, pictures } = slide, bare = !title && !parts.length;
  const drawn = pictures === 1 ? "1 picture or chart is not shown." : `${pictures} pictures or charts are not shown.`;
  return <li class="kd-slide">
    <header><span class="kd-slide-n"><span class="sr-only">Slide </span>{n}</span><h3 class={title ? undefined : "kd-quiet"} dir="auto">{title || (slide.damaged ? "This slide can't be read" : "No title")}</h3>{slide.hidden && <Chip size="sm" icon="eyeoff">Hidden</Chip>}</header>
    {(parts.length > 0 || pictures > 0 || (bare && !slide.damaged)) && <div class="kd-slide-body">
      {parts.map(partOf)}
      {bare && <p class="kd-quiet">There are no words on this slide.</p>}
      {pictures > 0 && <p class="kd-quiet">{drawn}</p>}
    </div>}
    {notes.length > 0 && <div class="kd-said"><h4>Notes</h4>{notes.map((note, i) => <p key={i} dir="auto">{note}</p>)}</div>}
  </li>;
}

export function SlidesView({ name, deck }: { name: string; deck: Deck }): JSX.Element {
  const cards = useMemo(() => deck.slides.map((slide) => <SlideCard key={slide.n} slide={slide} />), [deck]);
  // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it.
  return <section class="pv-scroll" aria-label={`Slides of ${name}`} tabIndex={0}><ol class="kd-slides">{cards}</ol></section>;
}
