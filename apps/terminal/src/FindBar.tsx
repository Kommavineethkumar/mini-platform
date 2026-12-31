import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon, IconButton, Kbd, useExit } from "@mini/kit";
import { invalidFindRegex } from "./live";

export interface FindState { open: boolean; query: string; caseSensitive: boolean; regex: boolean; index: number; count: number }
export const FIND_CLOSED: FindState = { open: false, query: "", caseSensitive: false, regex: false, index: -1, count: 0 };

/** "3 of 17", "2000+" (only that many are counted, and the one shown is a later one), "No results", or "" while nothing is typed. */
export function findLabel(f: Pick<FindState, "query" | "index" | "count">): string {
  if (!f.query) return "";
  if (f.count === 0) return "No results";
  const all = `${f.count}${f.count >= 2000 ? "+" : ""}`;
  return f.index >= 0 ? `${f.index + 1} of ${all}` : all;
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
  const composing = useRef(false);
  const bar = useRef<HTMLDivElement>(null);
  useExit(bar);
  const closed = useRef(false);
  const close = () => {
    if (closed.current) return;
    closed.current = true;
    props.onClose();
  };
  const options = useRef({ caseSensitive: f.caseSensitive, regex: f.regex });
  useEffect(() => { options.current = { caseSensitive: f.caseSensitive, regex: f.regex }; }, [f.caseSensitive, f.regex]);
  const step = (dir: 1 | -1) => {
    if (closed.current || composing.current || invalidFindRegex(options.current.regex, input.current?.value ?? f.query)) return;
    props.onStep(dir);
  };
  const toggle = (option: "caseSensitive" | "regex") => {
    if (closed.current) return;
    const next = !options.current[option];
    options.current[option] = next;
    props.onChange({ [option]: next });
  };
  const [composition, setComposition] = useState<string | null>(null);
  const sent = useRef(f.query);
  useEffect(() => { sent.current = f.query; }, [f.query]);
  const changeQuery = (query: string) => {
    if (closed.current || query === sent.current) return;
    sent.current = query;
    props.onChange({ query });
  };
  useLayoutEffect(() => { input.current?.focus(); input.current?.select(); }, [props.focusTick]);
  const invalid = invalidFindRegex(f.regex, f.query);
  const label = invalid ? "Invalid regular expression" : findLabel(f);
  return (
    <div ref={bar} class="findbar" role="search" aria-label="Find in terminal output" onKeyDown={(e) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.repeat || closed.current ||
          composing.current || e.isComposing || e.keyCode === 229 ||
          e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      e.stopPropagation();
      close();
    }}>
      <span class="findfield">
      <span class="findicon" aria-hidden="true"><Icon name="search" size={13} /></span>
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
          // Enter goes up, to older output: the search begins at the newest match, as in other terminals.
          if (closed.current || composing.current || e.isComposing || e.keyCode === 229) return;
          if (e.key === "Enter") { e.preventDefault(); if (!e.repeat) step(e.shiftKey ? 1 : -1); }
        }}
      />
      {/* A quiet keycap says how to leave (empty) or how to step through matches (typed). */}
      <span class="findkey" aria-hidden="true">{(composition ?? f.query) ? <Kbd>Enter</Kbd> : <Kbd>Esc</Kbd>}</span>
      </span>
      <span class="findn" aria-live="polite" data-empty={f.count === 0 && !!f.query}>{label}</span>
      <button type="button" class="fbtn" aria-pressed={f.caseSensitive} aria-label="Match case" title="Match case" onClick={() => toggle("caseSensitive")}>Aa</button>
      <button type="button" class="fbtn" aria-pressed={f.regex} aria-label="Regular expression" title="Regular expression" onClick={() => toggle("regex")}>.*</button>
      <IconButton icon="up" label="Previous match" shortcut="Enter" onClick={() => step(-1)} disabled={!f.query || invalid} />
      <IconButton icon="down" label="Next match" shortcut="Shift+Enter" onClick={() => step(1)} disabled={!f.query || invalid} />
      <IconButton icon="x" label="Close find" onClick={close} />
    </div>
  );
}
