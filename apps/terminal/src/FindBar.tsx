import { useEffect, useRef } from "preact/hooks";
import { IconButton } from "@mini/kit";

export interface FindState { open: boolean; query: string; caseSensitive: boolean; regex: boolean; index: number; count: number }
export const FIND_CLOSED: FindState = { open: false, query: "", caseSensitive: false, regex: false, index: -1, count: 0 };

/** "3 of 17", "No results", or "" while nothing is typed. */
export function findLabel(f: Pick<FindState, "query" | "index" | "count">): string {
  if (!f.query) return "";
  if (f.count === 0) return "No results";
  return f.index >= 0 ? `${f.index + 1} of ${f.count}${f.count >= 2000 ? "+" : ""}` : `${f.count}`;
}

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
  useEffect(() => { input.current?.focus(); input.current?.select(); }, [props.focusTick]);
  const label = findLabel(f);
  return (
    <div class="findbar" role="search" aria-label="Find in terminal output">
      <input
        ref={input}
        class="inp findq"
        type="text"
        value={f.query}
        placeholder="Find"
        aria-label="Find in terminal output"
        spellcheck={false}
        autocomplete="off"
        onInput={(e) => props.onChange({ query: (e.target as HTMLInputElement).value })}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); props.onStep(e.shiftKey ? -1 : 1); }
          else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); props.onClose(); }
        }}
      />
      <span class="findn" aria-live="polite" data-empty={f.count === 0 && !!f.query}>{label}</span>
      <button type="button" class="fbtn" aria-pressed={f.caseSensitive} title="Match case" onClick={() => props.onChange({ caseSensitive: !f.caseSensitive })}>Aa</button>
      <button type="button" class="fbtn" aria-pressed={f.regex} title="Regular expression" onClick={() => props.onChange({ regex: !f.regex })}>.*</button>
      <IconButton icon="up" label="Previous match" onClick={() => props.onStep(-1)} disabled={!f.query} />
      <IconButton icon="down" label="Next match" onClick={() => props.onStep(1)} disabled={!f.query} />
      <IconButton icon="x" label="Close find" onClick={props.onClose} />
    </div>
  );
}
