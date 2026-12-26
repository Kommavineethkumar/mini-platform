// An earlier version of a shared note: what changed since, each passage with its own way back, or the version whole.
// Bringing one passage back leaves everything a teammate wrote elsewhere in the note as it is.
import { useMemo, useRef, useState } from "preact/hooks";
import { Button, Segmented } from "@mini/kit";
import type { RevisionView } from "../core";
import { Markdown } from "../markdown";
import { passagesSince, takeBack, type Passage } from "./model";
import "../since/since.css";
import "./past.css";

const SAID = { added: "Written since: ", removed: "Was here: ", same: "" } as const;
const DOES: Record<Passage["does"], string> = { back: "Bring back", swap: "Put back", out: "Take out" };
const SHOWS = [{ value: "changes" as const, label: "Changes since" }, { value: "whole" as const, label: "Whole version" }];
const lines = (n: number) => `${n} unchanged ${n === 1 ? "line" : "lines"}`;

export function SharedVersion({ version, draft, drawn, fixed, onInput, announce }: {
  version: RevisionView; draft: string;
  /** Preview: the version is drawn as a page. */
  drawn: boolean;
  /** The note can't be written in now: only look. */
  fixed: boolean;
  onInput: (text: string) => void; announce: (text: string) => void;
}) {
  const box = useRef<HTMLElement>(null);
  const [show, setShow] = useState<"changes" | "whole">("changes");
  const { passages, rest } = useMemo(() => passagesSince(version.text, draft), [version.text, draft]);
  const take = (p: Passage) => {
    onInput(takeBack(draft, p.back));
    announce(p.does === "out" ? "Taken out. Undo in the note puts it back." : "Brought back. Undo in the note takes it out again.");
    // The passage goes with its button: on to the version it was in.
    box.current?.focus({ preventScroll: true });
  };
  return (
    <div class="past-version">
      <div class="past-shows"><Segmented items={SHOWS} value={show} onChange={setShow} kind="choice" label="What to show of this version" /></div>
      {show === "whole"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the version scrolls, so keyboard users need to be able to reach it
        ? <div class={`body rev-preview${drawn ? " drawn" : ""}`} role="document" aria-label={`Earlier version: ${version.title}`} tabIndex={0}>{drawn ? <Markdown note text={version.text} readOnly /> : version.text}</div>
        : (
          // biome-ignore lint/a11y/noNoninteractiveTabindex: the changes scroll, so keyboard users need to be able to reach them
          <section ref={box} class="body past-passages" aria-label={`What changed since this version: ${passages.length} ${passages.length === 1 ? "passage" : "passages"}`} tabIndex={0}>
            {passages.length === 0 && <p class="muted">The note reads the same as this version.</p>}
            {passages.map((p) => (
              <div key={p.key} class="past-passage">
                {p.skipped > 0 && <span class="since-fold">{lines(p.skipped)}</span>}
                <div class="past-change">
                  <div class="past-lines">{p.rows.map((r, i) => (
                    <span key={i} class={`since-row ${r.kind}`}>
                      <span class="since-sign" aria-hidden="true">{r.kind === "added" ? "+" : r.kind === "removed" ? "−" : ""}</span>
                      <span class="since-text">{SAID[r.kind] && <span class="sr-only">{SAID[r.kind]}</span>}{r.kind === "removed" && r.text ? <del>{r.text}</del> : r.text || "\u00a0"}</span>
                    </span>
                  ))}</div>
                  {!fixed && <Button size="sm" label={`${DOES[p.does]}: ${firstWords(p)}`} onClick={() => take(p)}>{DOES[p.does]}</Button>}
                </div>
              </div>
            ))}
            {passages.length > 0 && rest > 0 && <span class="since-fold">{lines(rest)}</span>}
          </section>
        )}
    </div>
  );
}

const firstWords = (p: Passage): string => {
  const text = p.rows.find((r) => r.kind === (p.does === "out" ? "added" : "removed") && r.text.trim())?.text.trim() ?? "an empty line";
  return text.length > 60 ? `${text.slice(0, 59).trimEnd()}…` : text;
};
