// Library › Installed, several apps at once: the chips over the list, Select beside Sort, the box in each row, and the bar that says
// what is selected and what can be done with it. Turn off and Turn on have Undo; Uninstall… asks first (UninstallSeveral.tsx).
import type { ComponentChildren } from "preact";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Empty, Icon, IconButton } from "@mini/kit";
import { OVERLAY_COORD_MAX, type ContextsTree } from "@mini/types";
import type { ShellApp } from "../../api/client";
import { setKeepClear } from "../../state/keepClear";
import type { PageProps } from "../common/shell";
import { AppIcon } from "../common/ui";
import { EMPTY_WORDS, appCount, failureLines, names, pickedWords, runWords, tidyChips, turnPlan, whyNotPicked, type TidyFacts, type TidyFilter, type TidyRow, type TidyRun } from "./installedTidy";
import { oneByOne, placeNow, turn } from "./tidyRun";
import { UninstallSeveral } from "./UninstallSeveral";
import type { InstalledTidy } from "./useInstalledTidy";
import "./installedTidy.css";

/** Left and Right (Home, End) move between the chips, as in the Apps tab. */
export function InstalledChips({ tidy, rows, facts }: { tidy: InstalledTidy; rows: readonly TidyRow[]; facts: TidyFacts }) {
  const chips = tidyChips(rows, facts, tidy.filter);
  if (!chips.length) return null;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a row of filter chips like the one in the Apps tab, not a form's fields
    <div class="kind-chips" role="group" aria-label="Which installed apps to show" onKeyDown={(ev) => {
      const all = [...ev.currentTarget.querySelectorAll<HTMLButtonElement>(".kind-chip")];
      const at = all.indexOf(ev.target as HTMLButtonElement);
      const rtl = getComputedStyle(ev.currentTarget).direction === "rtl";
      const to = ev.key === "Home" ? 0 : ev.key === "End" ? all.length - 1 : ev.key === (rtl ? "ArrowLeft" : "ArrowRight") ? at + 1 : ev.key === (rtl ? "ArrowRight" : "ArrowLeft") ? at - 1 : -1;
      if (at < 0 || !all[to]) return;
      ev.preventDefault();
      all[to].focus();
    }}>
      {chips.map((c) => <button key={c.value} type="button" class="kind-chip" disabled={tidy.busy} aria-pressed={tidy.filter === c.value} onClick={() => tidy.setFilter(c.value)}>{c.label}<span class="num"> {c.count}</span></button>)}
    </div>
  );
}

/** The list under a pressed chip that has nothing to show. */
export function TidyEmpty({ filter, query, onAll }: { filter: Exclude<TidyFilter, "all">; query: string; onAll: () => void }) {
  const short = query.length > 40 ? `${query.slice(0, 39)}…` : query;
  return query
    ? <Empty icon="search" title={`No apps here match “${short}”`} sub="Another app you have may match it." action={<Button onClick={onAll}>Search all installed apps</Button>} />
    : <Empty icon="check" title={EMPTY_WORDS[filter]} action={<Button onClick={onAll}>Show all apps</Button>} />;
}

/** The box at the start of a row. The row itself takes the press, so the whole of it is the target; the box says the state. */
export function TidyBox({ app, picked }: { app: ShellApp; picked: boolean }) {
  return (
    <span class="lib-pick">
      <Checkbox checked={picked} disabled={!!whyNotPicked(app)} inputRef={(el) => { if (el) el.tabIndex = -1; }} label={<span class="sr-only">Select {app.manifest.name}</span>} />
    </span>
  );
}

export function TidyWhy({ app }: { app: ShellApp }) {
  const why = whyNotPicked(app);
  return why ? <span class="muted lib-pick-why">{why}</span> : null;
}

const ICONS = 4;

export function InstalledTidyBar({ tidy, all, shown, tree, toast, refresh, also }: {
  tidy: InstalledTidy; all: readonly TidyRow[]; shown: readonly TidyRow[]; tree?: ContextsTree; toast: PageProps["toast"]; refresh: () => void;
  /** One more thing to do with the selected apps: put them in a collection. */
  also?: (ids: string[]) => ComponentChildren;
}) {
  const [step, setStep] = useState<{ on: boolean; at: number; of: number }>();
  const [asking, setAsking] = useState<ShellApp[]>();
  const [missed, setMissed] = useState<TidyRun["failed"]>([]);
  const running = useRef(false);
  const seen = new Set(shown.map((r) => r.app.id));
  // In the order of the list, then the ones a search or a chip hides now.
  const chosen = [...shown, ...all.filter((r) => !seen.has(r.app.id))].map((r) => r.app).filter((a) => tidy.picked.has(a.id) && !whyNotPicked(a));
  const canPick = shown.filter((r) => !whyNotPicked(r.app)).map((r) => r.app.id);
  const allPicked = canPick.length > 0 && canPick.every((id) => tidy.picked.has(id));
  const plan = turnPlan(chosen);
  const hidden = chosen.filter((a) => !seen.has(a.id)).length;

  // Esc leaves, wherever the keyboard is on this page: not from another pane, nor from a menu or dialog that is open.
  const leave = useRef(() => {});
  leave.current = () => { if (!tidy.busy && !asking) tidy.stop(); };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
      const at = document.activeElement, page = tidy.list.current?.closest("[data-page-scroll]") ?? tidy.list.current;
      if (at && at !== document.body && !at.contains(page ?? null) && !page?.contains(at)) return;
      if (document.querySelector('[aria-modal="true"], .mini-menu')) return;
      e.preventDefault();
      leave.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // A notice rests over the bar and not on its buttons, wherever the end of the list leaves it.
  const bar = useRef<HTMLDivElement>(null);
  const own = useId();
  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    const box = () => { const b = el.getBoundingClientRect(); return b.width > 0 ? { left: b.left, top: b.top, width: b.width, height: b.height, scale: 1 } : null; };
    setKeepClear(`library:${own}`, { rects: [{ x: 0, y: 0, w: OVERLAY_COORD_MAX, h: OVERLAY_COORD_MAX }], frame: el, box, shown: () => el.isConnected, part: true });
  }, [shown.length, chosen.length > 0, missed]);
  useEffect(() => () => setKeepClear(`library:${own}`, null), []);

  /** What went well is let go of; what did not stays selected, with its reason in the bar. */
  const settle = (run: TidyRun) => {
    const done = new Set(run.done.map((a) => a.id));
    tidy.pick([...tidy.picked].filter((id) => !done.has(id)));
    setMissed(run.failed);
    refresh();
  };
  const switchTo = async (apps: ShellApp[], on: boolean) => {
    if (running.current || !apps.length) return;
    running.current = true;
    const place = placeNow();
    setMissed([]); tidy.setBusy(true);
    const run = await oneByOne(apps, turn(on), { onStep: (at) => setStep({ on, at: at + 1, of: apps.length }) });
    running.current = false;
    setStep(undefined); tidy.setBusy(false);
    settle(run);
    const undo = async () => {
      if (placeNow() !== place) { toast("Nothing was changed. Go back to the workspace these apps are in first.", undefined, "error"); return; }
      const back = await oneByOne(run.done, turn(!on));
      refresh();
      toast(runWords(on ? "turned off" : "turned on", back), undefined, back.failed.length ? "error" : undefined);
    };
    toast(runWords(on ? "turned on" : "turned off", run), run.done.length && !run.left ? { label: "Undo", run: () => void undo() } : undefined, run.failed.length ? "error" : undefined);
  };

  const mixed = plan.off.length > 0 && plan.on.length > 0;
  const act = (apps: ShellApp[], on: boolean) => apps.length > 0 && (
    <Button size="sm" disabled={tidy.busy} label={`Turn ${on ? "on" : "off"} ${apps.length === 1 ? names(apps) : appCount(apps.length)}`} onClick={() => void switchTo(apps, on)}>
      Turn {on ? "on" : "off"}{mixed ? ` ${apps.length}` : ""}
    </Button>
  );
  return <>
    {/* biome-ignore lint/a11y/useSemanticElements: buttons for the selected rows, not a form's fields */}
    <div ref={bar} class="lib-tidy" role="group" aria-label="Selected apps" data-busy={tidy.busy ? "" : undefined}>
      {missed.length > 0 && <div class="lib-tidy-missed">
        <Icon name="warn" size={14} />
        <ul>{failureLines(missed).map((l) => <li key={l.why}><b>{l.who}:</b> {l.why}</li>)}</ul>
        <IconButton icon="x" label="Hide the reasons" onClick={() => setMissed([])} />
      </div>}
      <div class="lib-tidy-row">
        <span class="lib-tidy-what">
          {chosen.length > 0 && <span class="lib-tidy-icons" aria-hidden="true">{chosen.slice(0, ICONS).map((a) => <span key={a.id}><AppIcon appId={a.id} name={a.manifest.name} category={a.manifest.category} size={20} /></span>)}</span>}
          <span class="lib-tidy-words">
            {step ? `Turning ${step.on ? "on" : "off"} ${step.at} of ${step.of}…` : chosen.length ? <b>{pickedWords(chosen.length, hidden)}</b> : "Choose the apps to turn off or uninstall"}
            {!step && plan.stuck.length > 0 && <span class="muted lib-tidy-stuck">{names(plan.stuck)} cannot be turned on here</span>}
          </span>
        </span>
        <span class="lib-tidy-acts">
          {canPick.length > 0 && (allPicked
            ? <Button size="sm" kind="ghost" disabled={tidy.busy} onClick={() => tidy.pick([])}>Clear selection</Button>
            : <Button size="sm" kind="ghost" disabled={tidy.busy} onClick={() => tidy.pick([...tidy.picked, ...canPick])}>Select all shown</Button>)}
          {chosen.length > 0 && !tidy.busy && also?.(chosen.map((a) => a.id))}
          {act(plan.off, false)}
          {act(plan.on, true)}
          {chosen.length > 0 && <Button size="sm" icon="trash" haspopup="dialog" disabled={tidy.busy} onClick={() => { setMissed([]); setAsking(chosen); }}>Uninstall…</Button>}
          <Button size="sm" kind="primary" disabled={tidy.busy} onClick={tidy.stop}>Done</Button>
        </span>
      </div>
    </div>
    {asking && <UninstallSeveral apps={asking} tree={tree} onBusy={tidy.setBusy} onClose={() => setAsking(undefined)} onDone={(run, purged) => {
      setAsking(undefined);
      settle(run);
      toast(runWords("uninstalled", run, purged), undefined, run.failed.length ? "error" : undefined);
    }} />}
  </>;
}
