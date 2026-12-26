// A failed run, inline: the message, the frames it died in, the locals of the selected frame, the source with the line
// marked, and what the script printed before it stopped: last, as that can be any number of lines.
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { Icon, MenuItem } from "@mini/kit";
import type { ScriptError } from "@mini/moldscript";
import { namedValues, type Inspect } from "./BasicViews";
import { MenuButton } from "./MenuButton";
import { ViewHost } from "./ViewHost";

interface Props { error: ScriptError; source: string; printed: readonly string[]; onInspect: Inspect; onCopy(text: string): void; /** What to do about it, when that is known. */ help?: ComponentChildren }

export function Debugger({ error, source, printed, onInspect, onCopy, help }: Props) {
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
      <div class="mo-debug-head">
        <p role="alert" class="mo-error"><Icon name="warn" size={14} /> Script stopped: {error.message}. Line {error.line}.</p>
        <MenuButton iconOnly icon="more" label="More">
          {(close) => (
            <>
              <MenuItem icon="copy" onClick={() => { close(); onCopy(summary); }}>Copy error</MenuItem>
              <MenuItem icon="eye" onClick={() => { close(); onInspect(error.value, error.name); }}>Inspect error</MenuItem>
            </>
          )}
        </MenuButton>
      </div>
      {help}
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
      {printed.length > 0 && (
        <div>
          <h3 class="mo-sub">Printed before it stopped</h3>
          <pre class="mo-printed">{printed.join("\n")}</pre>
        </div>
      )}
    </section>
  );
}
