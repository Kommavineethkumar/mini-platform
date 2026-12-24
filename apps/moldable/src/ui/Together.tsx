// A view that people use together, drawn from what the team put in it and drawn again when that changes. The script answers with data;
// the buttons are the app's, so nothing changes without a press, and only what the press asked for is sent (core/together.ts).
import { mini } from "@mini/sdk";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Banner, Button, Field, Icon, IconButton, Spinner, LinkButton } from "@mini/kit";
import { cleanLine } from "../core/teamPages";
import { draw, lookedAt, pressed, WORDS_MOST, type Drawing, type Choice, type Place, type Running } from "../core/together";
import { errorText } from "../core/lang/errors";
import type { TeamAccess } from "../services";
import type { Inspect } from "./BasicViews";
import { ConfirmDialog } from "./ConfirmDialog";
import { focusLost, useKeptText } from "./hooks";
import { useTeamValue } from "./useTeam";
import { ViewHost } from "./ViewHost";

/** The least time between two drawings, and longer for a script that takes long: a teammate's flood of changes leaves the window usable. */
const REDRAW_MS = 100;
/** Starts the script. Each place it is opened over has a run of its own, which ends with it (core/session.ts). */
type Script = () => Running;
/** An error can hold as much as its script likes. */
const why = (e: unknown): string => cleanLine(errorText(e).slice(0, 1200), 300);

/** `where`: names the place, so that words typed for one are not found in the field of another. */
export function Together({ script, place, where, title, onInspect }: { script: Script; place: Place; where: string; title: string; onInspect: Inspect }) {
  const [shown, setShown] = useState<{ drawing: Drawing } | { error: string }>();
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [words, setWords] = useKeptText(script, `words:${where}`);
  const root = useRef<HTMLElement>(null), typing = useRef(words);
  typing.current = words;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined, run: Running | undefined, last = 0, took = 0;
    const now = () => {
      timer = undefined;
      const start = Date.now();
      try { run ??= script(); setShown({ drawing: draw(run, place) }); } catch (e) { setShown({ error: why(e) }); }
      last = Date.now();
      took = last - start;
    };
    const soon = () => { timer ??= setTimeout(now, Math.max(0, last + Math.max(REDRAW_MS, took * 4) - Date.now())); };
    now();
    const off = place.onChange(soon);
    return () => { off(); clearTimeout(timer); run?.end(); };
  }, [script, place]);

  /** True once it is kept. What failed changes nothing, and the words stay in their field. */
  const act = async (press: NonNullable<Choice["press"]>, typed?: string): Promise<boolean> => {
    setProblem("");
    try { await place.change(pressed(press, place, typed)); return true; } catch (e) { setProblem(why(e)); return false; }
  };
  const remove = async (p: Choice, i: number) => {
    if (!p.remove || !(await act(p.remove))) return;
    // Its row goes with the button that was pressed: the keyboard goes to the one in its place, or to the field.
    setTimeout(() => { if (focusLost()) { const rows = root.current?.querySelectorAll<HTMLElement>(".sf-pick"); (rows?.[Math.min(i, rows.length - 1)] ?? root.current?.querySelector("input"))?.focus(); } }, REDRAW_MS * 2);
  };
  if (!shown) return <Spinner />;
  if ("error" in shown) return <p role="alert" class="sf-error">This view failed: {shown.error}.</p>;
  const { say, picks, ask, view, cut } = shown.drawing, can = place.canWrite, typed = cleanLine(words, WORDS_MOST).trim();
  const add = async () => {
    if (!ask || !typed || busy) return;
    setBusy(true);
    // Words written meanwhile are the next ones.
    if ((await act(ask.press, typed)) && typing.current === words) setWords("");
    setBusy(false);
  };
  const waiting = place.rows.some((r) => r.waiting) && place.status !== "live", refused = problem || place.problem;
  const seen = new Map<string, number>();
  return (
    <section ref={root} class="sf-together" aria-label={title}>
      {refused && <Banner tone="danger" role="alert" onDismiss={() => { setProblem(""); place.dismiss(); }}>{refused}</Banner>}
      {waiting ? <p class="sf-muted" role="status">You are offline. Your changes wait for a connection.</p>
        : place.status === "offline" && <p class="sf-muted" role="status">{can ? "You are offline. What you do here goes to the team when you are back." : "You are offline. This is how it was last."}</p>}
      {!can && <p class="sf-muted">You can see this, but not change it. Your access is view only. <LinkButton onClick={() => mini.collab.who?.({ ask: true })}>Ask for access…</LinkButton></p>}
      {say && <p class="sf-p" dir="auto">{say}</p>}
      {picks.length > 0 && (
        <ul class="sf-picks">
          {picks.map((p, i) => {
            const n = seen.get(p.label) ?? 0;
            seen.set(p.label, n + 1);
            const inside = <><span class="sf-pick-mark" aria-hidden="true">{p.on && <Icon name="check" size={14} />}</span><span class="sf-pick-label" dir="auto">{p.label}</span>{p.detail && <span class="sf-pick-detail" dir="auto">{p.detail}</span>}</>;
            return (
              <li key={`${n} ${p.label}`}>
                {can && p.press ? <button type="button" class="sf-pick" aria-pressed={p.on} onClick={() => { if (p.press) void act(p.press); }}>{inside}</button>
                  : <div class="sf-pick" data-on={p.on || undefined}>{inside}{p.on && <span class="sf-sr">Chosen</span>}</div>}
                {can && p.remove && <IconButton icon="x" label={`Remove ${p.label}`} onClick={() => void remove(p, i)} />}
              </li>
            );
          })}
        </ul>
      )}
      {!picks.length && !view && <p class="sf-muted">Nothing here yet.</p>}
      {ask && can && (
        <form class="sf-pick-ask" onSubmit={(e) => { e.preventDefault(); void add(); }}>
          <div class="sf-grow"><Field label={ask.label} value={words} onInput={(v) => setWords(Array.from(v).slice(0, WORDS_MOST).join(""))} /></div>
          <Button type="submit" busy={busy} disabled={!typed}>{ask.button}</Button>
        </form>
      )}
      {view && <ViewHost spec={view} onInspect={(v, label) => onInspect(lookedAt(v), label)} />}
      {cut && <p class="sf-muted">This is more than can be drawn here, so some of it is left out.</p>}
    </section>
  );
}

/** The same with the team, over a room that is open for as long as this is on screen. `clears`: may take away what everyone put in. */
export function TeamTogether({ access, viewKey, script, team, title, clears, onInspect }: { access: TeamAccess | undefined; viewKey: string; script: Script; team: string; title: string; clears: boolean; onInspect: Inspect }) {
  const room = useTeamValue(access, viewKey), value = room?.book;
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState("");
  const say = (words: ComponentChildren) => <p class="sf-muted" role="status">{words}</p>;
  if (room?.state === "failed") return <div class="sf-together" role="alert"><p class="sf-muted">What the team put in this view could not be opened.</p><Button size="sm" onClick={room.retry}>Try again</Button></div>;
  if (!value || value.status === "loading") return <div class="sf-together">{say(<><Spinner size={12} /> Opening…</>)}</div>;
  if (value.status === "access-removed" || value.status === "closed") return <div class="sf-together">{say("You no longer have access to this view.")}</div>;
  const n = value.size;
  return (
    <>
      <Together script={script} place={value} where={`${access?.where()?.key} ${viewKey}`} title={title} onInspect={onInspect} />
      {clears && value.canWrite && n > 0 && <div class="sf-together"><Button onClick={() => { setProblem(""); setAsking(true); }}>Clear what the team put in…</Button></div>}
      {problem && <p role="alert" class="sf-error">{problem}</p>}
      {asking && (
        <ConfirmDialog title="Clear what the team put in?" message={`${n === 1 ? "The one entry" : `All ${n} entries`} in “${title}” will be gone for everyone in ${team}, and cannot be brought back. The view itself stays shared.`}
          confirm="Clear for everyone" onCancel={() => setAsking(false)} onConfirm={() => { setAsking(false); value.clear().catch((e: unknown) => setProblem(errorText(e))); }} />
      )}
    </>
  );
}
