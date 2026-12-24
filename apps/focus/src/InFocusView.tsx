// "In focus now" and the choice to be on it: a quiet part under the timer, only in a team workspace or project (inFocus.ts).
import { Chip, LinkButton } from "@mini/kit";
import { useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { timeOfDay } from "./BarDryRun";
import { people, peopleWords, type FocusRow } from "./inFocus";
import type { InFocus } from "./useInFocus";

/** How many lines show before "Show 3 more". */
export const ROWS = 5;

function People({ row }: { row: FocusRow }) {
  return <span class="in-focus-who">{people(row).map((p, i) => (p.name ? <bdi key={i}>{p.text}</bdi> : p.text))}</span>;
}

export function InFocusView({ focus, canJoin, onJoin, onLost }: {
  focus: InFocus;
  /** No block is on here, so one that ends with theirs can start. */
  canJoin: boolean;
  onJoin: (row: FocusRow) => void;
  /** The Join the person was on is gone, and nothing here can take the keyboard: the timer should. */
  onLost: () => void;
}) {
  const { rows, place, mayShare, sharing } = focus;
  const id = useId();
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, ROWS), more = rows.length - shown.length;

  // Someone else's block can end while the keyboard is on its Join: the next stop here takes over. When it left because the
  // person's own block began, the timer card takes it (App).
  const section = useRef<HTMLElement>(null), held = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const was = held.current;
    if (!was || was.isConnected) return;
    held.current = null;
    if (!canJoin || !document.hasFocus() || (document.activeElement && document.activeElement !== document.body)) return;
    const next = section.current?.querySelector<HTMLElement>("button:not(:disabled)");
    if (next) next.focus(); else onLost();
  });

  if (!rows.length && !mayShare) return null;
  return <section ref={section} class="in-focus" aria-label="Focus together" data-mini-region="in-focus" data-mini-region-label="Focus together"
    onFocusIn={(e) => { held.current = e.target as HTMLElement; }}
    onFocusOut={(e) => { const el = e.target as HTMLElement; queueMicrotask(() => { if (held.current === el && el.isConnected) held.current = null; }); }}>
    {rows.length > 0 && <>
      <h2 id={`${id}-h`}>In focus now</h2>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
      <ul role="list" aria-labelledby={`${id}-h`}>
        {shown.map((r) => <li key={r.key} title={r.names.length > 2 ? r.names.join(", ") : undefined}>
          <span class="in-focus-line"><People row={r} /> <span class="in-focus-until">until {timeOfDay(r.until)}</span></span>
          {canJoin && r.join !== null && <Chip size="sm" icon="play" label={`Join ${peopleWords({ me: false, names: r.names })} until ${timeOfDay(r.until)}`} title={`Start your own block that ends at ${timeOfDay(r.until)}`} onClick={() => onJoin(r)}>Join</Chip>}
        </li>)}
      </ul>
      {more > 0 && <LinkButton tone="muted" onClick={() => setAll(true)}>Show {more} more</LinkButton>}
    </>}
    {mayShare && <div class="in-focus-share">
      <label id={`${id}-l`} for={`${id}-s`}>Let others see when I’m focusing</label>
      <button id={`${id}-s`} type="button" role="switch" class="mini-switch" aria-checked={sharing === true} aria-labelledby={`${id}-l`} aria-describedby={`${id}-d`} disabled={sharing === undefined} onClick={() => focus.share(!sharing)}><span class="thumb" /></button>
      <p id={`${id}-d`}>Shows everyone in <bdi>{place}</bdi> your name and when your block ends, never what it is about. Kept up to date while Focus is open.</p>
    </div>}
    {focus.unsaved && <p role="alert" class="in-focus-note">Your choice could not be saved. Try again.</p>}
    {focus.behind && <p role="status" class="in-focus-note">Mini cannot reach <bdi>{place}</bdi> right now, so this may be out of date.</p>}
  </section>;
}
