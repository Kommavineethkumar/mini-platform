// CodeInput: segmented entry for a pairing or invite code. One cell per character, one group label for the whole.
// Typing moves forward, Backspace clears and moves back, the arrows, Home and End move, and a paste (or an
// autofilled one-time code) of the whole code, spaces and dashes included, fills every cell. `onComplete` fires when the
// last empty cell is filled. Colour is not the only error signal: the message is written and the cells are aria-invalid.
// CSS in flow.css (.code-*).
import { useEffect, useId, useRef, useState } from "preact/hooks";
import type { ComponentChildren, JSX } from "preact";
import { Icon } from "./components";
import "./flow.css";

export type CodeAlphabet = "digits" | "alphanumeric";

const PATTERN: Record<CodeAlphabet, RegExp> = { digits: /[0-9]/, alphanumeric: /[A-Za-z0-9]/ };

/** Keep only the characters the alphabet allows (so spaces and dashes drop out), upper-cased, at most `length` of them. */
export function normalizeCode(raw: string, alphabet: CodeAlphabet = "digits", length = Number.POSITIVE_INFINITY): string {
  const ok = PATTERN[alphabet];
  let out = "";
  for (const ch of raw) {
    if (ok.test(ch)) out += ch.toUpperCase();
    if (out.length >= length) break;
  }
  return out;
}

function toCells(value: string, alphabet: CodeAlphabet, length: number): string[] {
  const clean = normalizeCode(value, alphabet, length);
  return Array.from({ length }, (_, i) => clean[i] ?? "");
}

export interface CodeInputProps {
  /** The one accessible name of the whole input, e.g. "Pairing code". */
  label: string;
  length?: number;
  alphabet?: CodeAlphabet;
  /** Controlled value; leave out for an uncontrolled input. */
  value?: string;
  onChange?: (value: string) => void;
  /** Called once each time every cell becomes filled. */
  onComplete?: (value: string) => void;
  /** A message (shown and read out) or `true` for the invalid look alone. */
  error?: string | boolean;
  /** Every cell is filled and the code is accepted: a green outline and a written confirmation. Ignored while `error` is set. */
  valid?: string | boolean;
  /** A helper line under the cells, e.g. a "Get a new code" button; it is the caller's own element. */
  help?: ComponentChildren;
  disabled?: boolean;
  autoFocus?: boolean;
}

export function CodeInput({ label, length = 6, alphabet = "digits", value, onChange, onComplete, error, valid, help, disabled, autoFocus }: CodeInputProps) {
  const [cells, setCells] = useState(() => toCells(value ?? "", alphabet, length));
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const errId = useId();
  const [shake, setShake] = useState(false);
  const joined = cells.join("");

  // Follow a controlled value, a changed length or a changed alphabet.
  useEffect(() => {
    if (value === undefined && cells.length === length) return;
    const next = toCells(value ?? joined, alphabet, length);
    if (next.join("") !== joined || next.length !== cells.length) setCells(next);
  }, [value, length, alphabet]);

  // A new error replays the shake (CSS drops it under reduced motion).
  useEffect(() => {
    if (!error) return;
    setShake(true);
    const t = setTimeout(() => setShake(false), 400);
    return () => clearTimeout(t);
  }, [error]);

  useEffect(() => {
    if (autoFocus) refs.current[0]?.focus();
  }, [autoFocus]);

  const focusCell = (i: number) => {
    const el = refs.current[Math.max(0, Math.min(length - 1, i))];
    el?.focus();
    el?.select();
  };

  const commit = (next: string[]) => {
    const was = cells.every(Boolean);
    setCells(next);
    const v = next.join("");
    if (v !== joined) onChange?.(v);
    if (!was && next.every(Boolean)) onComplete?.(v);
  };

  /** Write `chars` into the cells from `at`, then focus the next empty cell (or the last one). */
  const fill = (at: number, chars: string) => {
    if (!chars) return;
    const start = chars.length >= length ? 0 : at;
    const next = cells.slice();
    for (let k = 0; k < chars.length && start + k < length; k++) next[start + k] = chars[k] as string;
    commit(next);
    focusCell(Math.min(start + chars.length, length - 1));
  };

  const onInput = (i: number, e: JSX.TargetedEvent<HTMLInputElement, Event>) => {
    const el = e.currentTarget;
    const chars = normalizeCode(el.value, alphabet);
    el.value = cells[i] ?? "";
    if (!chars) return;
    // A single typed character replaces the cell's; more than one (autofill) spreads out like a paste.
    fill(i, chars.length > 1 ? chars : chars.slice(-1));
  };

  const onPaste = (i: number, e: ClipboardEvent) => {
    e.preventDefault();
    fill(i, normalizeCode(e.clipboardData?.getData("text") ?? "", alphabet, length));
  };

  const onKeyDown = (i: number, e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const go = (to: number) => {
      e.preventDefault();
      focusCell(to);
    };
    if (e.key === "ArrowLeft") go(i - 1);
    else if (e.key === "ArrowRight") go(i + 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(length - 1);
    else if (e.key === "Backspace") {
      e.preventDefault();
      if (cells[i]) {
        const next = cells.slice();
        next[i] = "";
        commit(next);
      } else if (i > 0) {
        const next = cells.slice();
        next[i - 1] = "";
        commit(next);
        focusCell(i - 1);
      }
    } else if (e.key === "Delete") {
      e.preventDefault();
      if (cells[i]) {
        const next = cells.slice();
        next[i] = "";
        commit(next);
      }
    }
  };

  const message = typeof error === "string" ? error : "";
  const invalid = Boolean(error);
  const ok = !invalid && Boolean(valid);
  const okText = typeof valid === "string" ? valid : "";
  return (
    <div class="code-input" data-valid={ok ? "" : undefined} data-shake={shake && invalid ? "" : undefined}>
      <fieldset class="code-cells" dir="ltr" aria-describedby={message ? errId : undefined}>
        <legend class="sr-only">{label}</legend>
        {cells.map((ch, i) => (
          <input
            key={i}
            ref={(el) => {
              refs.current[i] = el;
            }}
            class="code-cell"
            type="text"
            value={ch}
            inputMode={alphabet === "digits" ? "numeric" : "text"}
            autoComplete={i === 0 ? "one-time-code" : "off"}
            autoCapitalize={alphabet === "digits" ? "off" : "characters"}
            spellcheck={false}
            aria-label={`Character ${i + 1} of ${length}`}
            aria-invalid={invalid ? "true" : undefined}
            data-valid={ok ? "" : undefined}
            disabled={disabled}
            onInput={(e) => onInput(i, e)}
            onPaste={(e) => onPaste(i, e)}
            onKeyDown={(e) => onKeyDown(i, e)}
            onFocus={(e) => e.currentTarget.select()}
          />
        ))}
      </fieldset>
      {message && (
        <div class="code-err" id={errId} role="alert">
          <Icon name="warn" size={14} />
          <span>{message}</span>
        </div>
      )}
      {ok && okText && (
        <div class="code-ok" role="status">
          <Icon name="check" size={14} />
          <span>{okText}</span>
        </div>
      )}
      {help && <div class="code-help">{help}</div>}
    </div>
  );
}
