// A failed run, inline: the message, the frames it died in, the locals of the selected frame and the source with the line marked.
import { useState } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import type { ScriptError } from "../core/lang/errors";
import { namedValues, type Inspect } from "./BasicViews";
import { ViewHost } from "./ViewHost";

interface Props { error: ScriptError; source: string; onInspect: Inspect; onRunAgain(): void; onCopy(text: string): void }

export function Debugger({ error, source, onInspect, onRunAgain, onCopy }: Props) {
  const [at, setAt] = useState(0);
  const frame = error.frames[Math.min(at, error.frames.length - 1)];
  const summary = [`${error.name}: ${error.message} (line ${error.line})`, ...error.frames.map((f) => `  at ${f.name} (line ${f.line})`)].join("\n");

  const onKeyDown = (e: KeyboardEvent) => {
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: error.frames.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = Math.max(0, Math.min(error.frames.length - 1, to));
    setAt(next);
    (e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[role="option"]')[next]?.focus();
  };

  return (
    <section class="mo-debugger" aria-label="Debugger">
      <p role="alert" class="mo-error"><Icon name="warn" size={14} /> Script stopped: {error.message}. Line {error.line}.</p>
      <div class="mo-row-gap">
        <Button size="sm" icon="play" onClick={onRunAgain}>Run again</Button>
        <Button size="sm" icon="copy" onClick={() => onCopy(summary)}>Copy error</Button>
        <Button size="sm" icon="eye" onClick={() => onInspect(error.value, error.name)}>Inspect error</Button>
      </div>
      {frame && (
        <div class="mo-debug-cols">
          <div role="listbox" aria-label="Frames" class="mo-list" onKeyDown={onKeyDown}>
            {error.frames.map((f, i) => (
              <div role="option" aria-selected={i === at} aria-current={i === at ? "true" : undefined} tabIndex={i === at ? 0 : -1} class="mo-row"
                onClick={() => setAt(i)} onFocus={() => setAt(i)}>
                <span class="mo-cell">{f.name}</span><span class="mo-detail">line {f.line}</span>
              </div>
            ))}
          </div>
          <div>
            <h3 class="mo-sub">Locals</h3>
            {Object.keys(frame.locals).length
              ? <ViewHost spec={namedValues(frame.locals)} onInspect={onInspect} />
              : <p class="mo-note">No locals in {frame.name}.</p>}
          </div>
        </div>
      )}
      <ViewHost spec={{ kind: "code", source, line: frame?.line ?? error.line }} onInspect={onInspect} />
    </section>
  );
}
