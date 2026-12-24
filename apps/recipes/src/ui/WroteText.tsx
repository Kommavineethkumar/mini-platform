// What a run wrote in a note, under its line in "What this run did" (../wrote.ts). Plain text: a link in it is not one here.
import { Icon, LinkButton } from "@mini/kit";
import { useState } from "preact/hooks";
import { type Wrote, atRest } from "../wrote";

const SAID = { todo: "To do: ", done: "Done: " } as const;

export function WroteText({ wrote, name }: { wrote: Wrote; name: string }) {
  const [all, setAll] = useState(false);
  const rest = atRest(wrote);
  const more = rest.left > 0 && <LinkButton size="sm" expanded={all} label={`${all ? "Show less" : "Show all"} of ${name}`} onClick={() => setAll(!all)}>{all ? "Show less" : `Show all ${wrote.lines.length} lines`}</LinkButton>;
  return (
    <section class="pv-paper wrote" aria-label={wrote.added ? `${name} now` : `What it wrote in ${name}`}>
      {/* What was added is at the end, so what is left out is above it. */}
      {wrote.added && more}
      {(all ? wrote.lines : rest.lines).map((l, i) => (
        <div key={i} data-line={l.kind} data-deep={l.deep}>
          {(l.kind === "todo" || l.kind === "done") && <><span class="sr-only">{SAID[l.kind]}</span><span class="wrote-box" aria-hidden="true">{l.kind === "done" && <Icon name="check" size={12} />}</span></>}
          <span>{l.text}</span>
        </div>
      ))}
      {!wrote.added && more}
    </section>
  );
}
