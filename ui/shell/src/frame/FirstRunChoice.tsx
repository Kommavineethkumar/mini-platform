// The true first run, for someone who skipped setup or whose Mini has no Agent to open: instead of a blank page or whichever
// app sorts first, what they may want to get done ("Plan my week"; @mini/types startGoals.ts) as numbered rows. Real buttons,
// the first focused; a row starts by click, Enter or its number, and the goals past the first few wait behind "More things to
// do". A goal whose app is not installed yet adds it first. Where no goal can start, the rows are Browser, Editor and Agent,
// for whichever is installed (`firstRunOffer`).
import { GOALS_IN_SIGHT, goalGroups, type StartGoal } from "@mini/types";
import { Button, ErrorNote, Icon, Kbd, Spinner, formatShortcut } from "@mini/kit";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { finishFirstRunChoice, firstRunGoals, firstRunOffer, firstRunShown, layout, openView, ownViewOpen } from "../state/store";
import { goalAdds, goalSub, startGoalNow } from "../state/startGoals";
import { focusFrontView } from "./focusReturn";
import { WhereLine } from "./WhereLine";

export function FirstRunChoice() {
  const goals = firstRunGoals.value;
  const choices = firstRunOffer.value;
  const first = useRef<HTMLButtonElement>(null);
  const [more, setMore] = useState(false);
  const rest = goals.slice(GOALS_IN_SIGHT);
  const restRef = useRef<HTMLDivElement>(null);
  const id = useId();
  /** Opened or folded by a press: the keyboard goes along, to the first of what opened or back to the button that opens it. */
  const pressed = useRef(false);
  const foldRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!pressed.current) return;
    pressed.current = false;
    (more ? restRef.current?.querySelector<HTMLElement>("[data-goal]") : foldRef.current?.querySelector<HTMLElement>("button"))?.focus();
  }, [more]);
  const fold = <div ref={foldRef}><Button kind="ghost" size="sm" icon={more ? "up" : "down"} expanded={more} onClick={() => { pressed.current = true; setMore(!more); }}>{more ? "Show fewer" : "More things to do"}</Button></div>;
  const empty = layout.value.items.length === 0;
  const [starting, setStarting] = useState<{ id: string; adds: string } | null>(null);
  const [stopped, setStopped] = useState<string | null>(null);
  // Focus goes to the first row when the rows arrive, never off something the person has moved to since.
  useEffect(() => {
    const a = document.activeElement;
    if (empty && (!a || a === document.body || !a.isConnected || !!a.closest(".first-run"))) first.current?.focus();
  }, [empty, goals[0]?.id]);
  // An app opened another way (command bar, Library): the choice has been made. One of Mini's own pages only covers it.
  const begun = ownViewOpen(layout.value);
  useEffect(() => { if (begun) finishFirstRunChoice(); }, [begun]);
  const pick = (appId: string) => { finishFirstRunChoice(); openView({ appId }); focusFrontView(); };
  const start = async (g: StartGoal) => {
    if (starting) return;
    setStopped(null);
    setStarting({ id: g.id, adds: goalAdds(g) });
    const problem = await startGoalNow(g);
    setStarting(null);
    if (problem) setStopped(problem); else focusFrontView();
  };
  const run = (i: number): boolean => {
    const g = firstRunGoals.value.slice(0, GOALS_IN_SIGHT)[i];
    if (g) { void start(g); return true; }
    const c = firstRunGoals.value.length ? undefined : firstRunOffer.value[i];
    if (c) pick(c.appId);
    return !!c;
  };
  // A bare number picks that row. Typing in a field, or a chord with a modifier, is never a pick.
  useEffect(() => {
    if (!firstRunShown.value) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.defaultPrevented || !/^[1-9]$/.test(e.key)) return;
      const t = e.target;
      if (t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      // A dialog, menu or result list owns its keys: a digit there belongs to it, not to the first-run rows.
      if (t instanceof Element && t.closest("[role=dialog],[role=listbox],[role=menu]")) return;
      if (run(Number(e.key) - 1)) e.preventDefault();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [firstRunShown.value, starting]);
  // On screen it stands in for the empty pane (Panes.tsx reads the same signal and draws none).
  if (!firstRunShown.value) return null;
  const count = Math.min(goals.length, GOALS_IN_SIGHT) || choices.length;
  const range = count > 1 ? `1 to ${count}` : "1";
  const row = (g: StartGoal, n?: number) => {
    const busy = starting?.id === g.id;
    return (
      <li key={g.id}>
        <button type="button" class="first-run-btn" ref={n === 1 ? first : undefined} data-goal={g.id} aria-busy={busy || undefined} aria-keyshortcuts={n ? String(n) : undefined} onClick={() => void start(g)}>
          <span class="first-run-icon" aria-hidden="true">{busy ? <Spinner size={16} /> : <Icon name={g.icon} size={18} />}</span>
          <span class="first-run-name"><b>{g.title}</b><small>{busy && starting?.adds ? `Adding ${starting.adds}…` : goalSub(g)}</small></span>
          {n && <Kbd>{n}</Kbd>}
        </button>
      </li>
    );
  };
  return (
    <section class="first-run" data-goals={goals.length ? "" : undefined} aria-labelledby="first-run-title">
      <h2 id="first-run-title">{goals.length ? "What do you want to do first?" : "What would you like to start with?"}</h2>
      <ol class="first-run-choices">
        {goals.slice(0, GOALS_IN_SIGHT).map((g, i) => row(g, i + 1))}
        {!goals.length && choices.map((c, i) => (
          <li key={c.appId}>
            <button type="button" class="first-run-btn" ref={i === 0 ? first : undefined} aria-label={`Start with ${c.name}`} aria-keyshortcuts={String(i + 1)} onClick={() => pick(c.appId)}>
              <Kbd>{i + 1}</Kbd><span class="first-run-name">{c.name}</span>
            </button>
          </li>
        ))}
      </ol>
      {rest.length > 0 && !more && fold}
      {more && rest.length > 0 && (
        <div class="first-run-more" ref={restRef}>
          {goalGroups(rest, (g) => g).map((x, i) => (
            <section key={x.title ?? "all"} aria-labelledby={x.title ? `${id}-${i}` : undefined}>
              {x.title && <h3 id={`${id}-${i}`}>{x.title}</h3>}
              <ul class="first-run-choices">{x.goals.map((g) => row(g))}</ul>
            </section>
          ))}
          {fold}
        </div>
      )}
      <ErrorNote error={stopped} />
      <p class="first-run-hint">Press {range} to choose, or <Kbd>{formatShortcut("Mod+K")}</Kbd> to search everything.</p>
      {goals.length > 0 && <Button kind="ghost" size="sm" icon="grid" onClick={() => openView({ appId: "core", viewId: "library" })}>See every app in the Library</Button>}
      {goals.length > 0 && <WhereLine />}
    </section>
  );
}
