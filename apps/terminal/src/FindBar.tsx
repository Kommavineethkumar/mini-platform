import { useEffect, useRef, useState } from "preact/hooks";
import { IconButton } from "@mini/kit";

export interface FindState { open: boolean; query: string; caseSensitive: boolean; regex: boolean; index: number; count: number }
export const FIND_CLOSED: FindState = { open: false, query: "", caseSensitive: false, regex: false, index: -1, count: 0 };

/** "3 of 17", "No results", or "" while nothing is typed. */
export function findLabel(f: Pick<FindState, "query" | "index" | "count">): string {
  if (!f.query) return "";
  if (f.count === 0) return "No results";
  return f.index >= 0 ? `${f.index + 1} of ${f.count}${f.count >= 2000 ? "+" : ""}` : `${f.count}`;
}

const invalidRegex = (regex: boolean, query: string) => {
  if (!regex || !query) return false;
  try { new RegExp(query); return false; } catch { return true; }
};

export function FindBar(props: {
  state: FindState;
  /** Bumped each time ⌘F is pressed, so an already open bar takes focus again. */
  focusTick: number;
  onChange(next: Partial<FindState>): void;
  onStep(dir: 1 | -1): void;
  onClose(): void;
}) {
  const { state: f } = props;
  const input = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const closed = useRef(false);
  const close = () => {
    if (closed.current) return;
    closed.current = true;
    props.onClose();
  };
  const step = (dir: 1 | -1) => { if (!closed.current) props.onStep(dir); };
  const change = (patch: Partial<FindState>) => { if (!closed.current) props.onChange(patch); };
  const [composition, setComposition] = useState<string | null>(null);
  const sent = useRef(f.query);
  useEffect(() => { sent.current = f.query; }, [f.query]);
  const changeQuery = (query: string) => {
    if (closed.current || query === sent.current) return;
    sent.current = query;
    props.onChange({ query });
  };
  useEffect(() => { input.current?.focus(); input.current?.select(); }, [props.focusTick]);
  const invalid = invalidRegex(f.regex, f.query);
  const label = invalid ? "Invalid regular expression" : findLabel(f);
  return (
    <div class="findbar" role="search" aria-label="Find in terminal output">
      <input
        ref={input}
        class="inp findq"
        type="text"
        value={composition ?? f.query}
        placeholder="Find"
        aria-label="Find in terminal output"
        aria-invalid={invalid || undefined}
        spellcheck={false}
        autocomplete="off"
        onCompositionStart={(e) => { composing.current = true; setComposition(e.currentTarget.value); }}
        onCompositionEnd={(e) => {
          composing.current = false;
          setComposition(null);
          changeQuery(e.currentTarget.value);
        }}
        onInput={(e) => {
          const value = e.currentTarget.value;
          if (composing.current) setComposition(value);
          else changeQuery(value);
        }}
        onKeyDown={(e) => {
          if (closed.current || composing.current || e.isComposing || e.keyCode === 229) return;
          if (e.key === "Enter") { e.preventDefault(); if (!e.repeat && !invalidRegex(f.regex, e.currentTarget.value)) step(e.shiftKey ? -1 : 1); }
          else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
        }}
      />
      <span class="findn" aria-live="polite" data-empty={f.count === 0 && !!f.query}>{label}</span>
      <button type="button" class="fbtn" aria-pressed={f.caseSensitive} title="Match case" onClick={() => change({ caseSensitive: !f.caseSensitive })}>Aa</button>
      <button type="button" class="fbtn" aria-pressed={f.regex} title="Regular expression" onClick={() => change({ regex: !f.regex })}>.*</button>
      <IconButton icon="up" label="Previous match" onClick={() => step(-1)} disabled={!f.query || invalid} />
      <IconButton icon="down" label="Next match" onClick={() => step(1)} disabled={!f.query || invalid} />
      <IconButton icon="x" label="Close find" onClick={close} />
    </div>
  );
}
