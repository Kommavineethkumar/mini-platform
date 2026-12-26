// About this file (Labs): the panel beside the preview. What uses the file, what happened to it and where it came from hang on one
// thin line, and under them stands the answer to "does anything need this".
import type { ComponentChildren } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { Button, Icon, IconButton, Spinner } from "@mini/kit";
import { leaf, type Go, type Line, type Part, type Verdict } from "./words";
import "./story.css";

export interface PanelState { path: string; lines: Line[]; /** Missing while it still looks. */ verdict?: Verdict; failed?: string }
const words = (parts: readonly Part[]): ComponentChildren => parts.map((part, i) => (typeof part === "string" ? part : <strong key={i}>{part.strong}</strong>));

export function StoryPanel({ state, onGo, onRetry, onClose, takeFocus }: { state: PanelState; onGo: (go: Go) => void; onRetry: () => void; onClose: () => void; /** The person opened it just now, so the keyboard goes there. */ takeFocus: boolean }) {
  const root = useRef<HTMLElement>(null), { path, lines, verdict, failed } = state;
  useEffect(() => { if (takeFocus) root.current?.focus({ preventScroll: true }); }, []);
  return <aside ref={root} class="story" tabIndex={-1} aria-label={`About ${leaf(path)}`} data-mini-region="preview/about" data-mini-region-label="About this file"
    onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
    <header class="story-head"><h3>About this file</h3><IconButton icon="x" label="Close" onClick={onClose} /></header>
    <div class="story-body mini-scroll-fade">
      {lines.length > 0 && <ul class="story-lines">{lines.map((line) => {
        const { go } = line, said = <><span class="story-dot" aria-hidden="true"><Icon name={line.icon} size={13} /></span>
          <span class="story-words"><span>{words(line.parts)}</span>{line.sub && <small>{line.sub}</small>}</span></>;
        return <li key={line.key}>{go ? <button type="button" class="story-row" title={line.act} onClick={() => onGo(go)}>{said}<Icon name="right" size={12} /></button> : <div class="story-row">{said}</div>}</li>;
      })}</ul>}
      {!lines.length && verdict && <p class="story-none">Mini does not know where this file came from.</p>}
    </div>
    <footer class="story-foot" role="status">
      {failed ? <><p>{failed}</p><Button size="sm" onClick={onRetry}>Try again</Button></> : verdict ? <><p class="story-verdict">{verdict.said}</p>{verdict.sub && <small>{verdict.sub}</small>}</>
        : <p class="story-wait"><Spinner size={12} label="" /> Looking for what uses it…</p>}
    </footer>
  </aside>;
}
