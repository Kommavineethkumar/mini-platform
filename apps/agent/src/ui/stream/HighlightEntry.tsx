// Labs · Stream: a note of highlights sent from the Browser's rail (core/stream/highlights.ts), drawn as what it is: the page
// it came from (its title, and a link that opens only when pressed), then each marked passage as a quote in its colour, with
// the thought written beside it. Nothing is fetched: it is the note's own text. The colour is also said in words, so it is not
// carried by colour alone.
import { Icon } from "@mini/kit";
import { colorWords, type HighlightNote, type HighlightPage, type Passage } from "../../core/stream/highlights";
import { hostOf } from "../../core/stream/links";

/** The note's first line, unless it only repeats the one page's title ("Highlights: Walden" over Walden). */
function headingOf(note: HighlightNote): string | undefined {
  const h = note.heading;
  if (!h) return undefined;
  const only = note.pages.length === 1 ? note.pages[0] : undefined;
  if (only?.title && h.replace(/^highlights:\s*/i, "").trim() === only.title.trim()) return undefined;
  return h;
}

export function HighlightEntry({ note }: { note: HighlightNote }) {
  const heading = headingOf(note);
  const count = note.pages.reduce((n, p) => n + p.passages.length, 0) + note.more;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a note in the stream, not a set of form fields; a fieldset would misname it to a screen reader.
    <div class="st-hl-note" aria-label={count === 1 ? "1 highlight" : `${count} highlights`} role="group">
      {heading && <p class="st-hl-heading">{heading}</p>}
      {note.pages.map((p, i) => <Page key={`${p.url ?? p.title}:${i}`} p={p} />)}
      {note.more > 0 && <p class="st-hl-more">{note.more === 1 ? "1 more highlight in Notes" : `${note.more} more highlights in Notes`}</p>}
    </div>
  );
}

function Page({ p }: { p: HighlightPage }) {
  const host = p.url ? hostOf(p.url) : "";
  const title = p.title || host;
  return (
    <section class="st-hl-page">
      {title && (
        <div class="st-hl-source">
          {p.url ? (
            <a class="st-hl-link" href={p.url} target="_blank" rel="noopener noreferrer" title={p.url}>
              <Icon name="link" size={14} />
              <span class="st-hl-title">{title}</span>
            </a>
          ) : <span class="st-hl-title">{title}</span>}
          {p.url && p.title && host && <span class="st-hl-host">{host}</span>}
        </div>
      )}
      <ul class="st-hl-list">
        {p.passages.map((ps, i) => <li key={i}><Quote ps={ps} /></li>)}
      </ul>
    </section>
  );
}

function Quote({ ps }: { ps: Passage }) {
  const paragraphs = ps.text.split(/\n{2,}/);
  return (
    <>
      <blockquote class="st-hl" data-color={ps.color ?? "none"}>
        <span class="visually-hidden">{`${colorWords(ps.color)}: `}</span>
        {paragraphs.map((t, i) => <p key={i}>{t}</p>)}
      </blockquote>
      {ps.thought && <p class="st-hl-thought">{ps.thought}</p>}
    </>
  );
}
