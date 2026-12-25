// The one line under a folded sidebar widget's name: what it says at rest, then how old that is. Where both have no room, the less
// needed end of what it says leaves whole ("3 open, 1 overdue" → "3 open"); the tooltip and a screen reader keep all of it.
import { useRef } from "preact/hooks";
import { Said, useSaid } from "@mini/kit";

/** The size of `.sw-subtitle` (widgetView.css), `--fs-meta`. */
const PX = 11;

/** `whole`: the card is open, and the line wraps. */
export function RestWords({ words, line, tone, whole }: { words?: string; line?: string; tone?: string; whole: boolean }) {
  const box = useRef<HTMLSpanElement>(null);
  const said = useSaid(box, PX), after = words && line ? ` · ${line}` : "";
  const text = words ?? line ?? "", short = whole ? text : said(text, after);
  const cut = short !== text;
  return (
    <span ref={box} class="sw-subtitle" {...(cut ? { title: `${text}${after}` } : { "data-cut-tip": "" })}>
      {words && <Said text={words} said={short} />}{after && <span aria-hidden="true"> · </span>}
      {/* Heard once, from the status under the card. */}
      {line && <span class={`sw-line ${tone}`} aria-hidden="true">{words ? line : short}</span>}
    </span>
  );
}
