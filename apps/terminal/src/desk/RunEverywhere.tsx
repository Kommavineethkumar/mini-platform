// The panel of "Run in several projects" (everywhere.ts holds the rules, useEverywhere.tsx drives it): the command and the projects, then,
// in the same place, how it went in each. It stands where the other pickers do.
import { Button, Checkbox, Icon, IconButton, LinkButton, ProjectSwatch, deskName, listStep, useExit, useFocusScope, type DeskProject } from "@mini/kit";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { detail, projectsWord, stateWords, wentWrong, type Row } from "./everywhere";
import "./everywhere.css";

export interface ChooseProps {
  /** What the field starts with. */
  command: string;
  projects: readonly DeskProject[];
  /** The ones whose folder is not there. */
  gone: ReadonlySet<string>;
  ready(command: string): boolean;
  /** What to know before running it, "" for nothing. */
  risk(command: string): string;
  onRun(command: string, ids: readonly string[]): void;
}
export interface ResultsProps {
  command: string;
  over: boolean;
  rows: readonly Row[];
  project(id: string): { name: string; color: string };
  onVisit(id: string): void;
  onStop(): void;
  onAgain(): void;
  onAnother?: () => void;
  /** Take it off the row of tabs. Absent where closing does that. */
  onDismiss?: () => void;
}

export function RunEverywhere({ title, choose, run, onClose }: { title: string; choose?: ChooseProps; run?: ResultsProps; onClose: () => void }) {
  const root = useRef<HTMLDivElement>(null), head = useRef<HTMLHeadingElement>(null);
  useExit(root);
  useFocusScope(root, { trap: true, restore: false, autofocus: false });
  // The list takes the place of the form, and Stop goes at the end: the keyboard stays in here, on what says how it goes.
  useLayoutEffect(() => {
    const has = document.activeElement;
    if (run && (!has || has === document.body || !root.current?.contains(has))) head.current?.focus();
  }, [!!run]);
  useLayoutEffect(() => { if (run && (!document.activeElement || document.activeElement === document.body)) head.current?.focus(); }, [run?.over]);
  return (
    <div ref={root} class="histpick every" role="dialog" aria-labelledby="every-title" onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing) { e.preventDefault(); e.stopPropagation(); if (!e.repeat) onClose(); } }}>
      <div class="every-head"><h2 id="every-title" ref={head} tabIndex={-1}>{title}</h2><IconButton icon="x" label="Close" onClick={onClose} /></div>
      {choose && <Choose {...choose} />}
      {run && <Results {...run} />}
    </div>
  );
}

function Choose({ command: first, projects, gone, ready, risk, onRun }: ChooseProps) {
  const [command, setCommand] = useState(first), [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const input = useRef<HTMLInputElement>(null), settled = useRef(false);
  useLayoutEffect(() => { input.current?.focus(); input.current?.select(); }, []);
  const can = projects.filter((p) => !gone.has(p.id)), chosen = can.filter((p) => !off.has(p.id)), why = risk(command);
  const tick = (id: string, on: boolean) => { const next = new Set(off); if (on) next.delete(id); else next.add(id); setOff(next); };
  return (
    <form class="every-form" onSubmit={(e) => {
      e.preventDefault();
      const now = input.current?.value ?? command;
      if (settled.current || !ready(now) || !chosen.length) return;
      settled.current = true;
      onRun(now, chosen.map((p) => p.id));
    }}>
      <input ref={input} class="inp histq every-cmd" type="text" aria-label="Command" aria-describedby={why ? "every-risk" : undefined} placeholder="Command to run in each project" spellcheck={false} autocomplete="off" autocapitalize="off"
        value={command} onInput={(e) => setCommand(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === "Enter" && (e.repeat || e.isComposing || e.keyCode === 229)) e.preventDefault(); }} />
      {why && <p class="every-risk" id="every-risk"><Icon name="warn" size={12} /><span>{why}</span></p>}
      <fieldset class="histlist every-projects">
        <legend class="sr-only">Projects</legend>
        {projects.map((p) => (
          <Checkbox key={p.id} checked={chosen.includes(p)} disabled={gone.has(p.id)} onChange={(on) => tick(p.id, on)}
            label={<span class="every-project"><ProjectSwatch color={p.color || "var(--muted)"} /><span class="every-name">{deskName(p)}</span>{gone.has(p.id) && <span class="muted">Its folder is gone</span>}</span>} />
        ))}
      </fieldset>
      <div class="every-foot">
        {can.length > 3 && <LinkButton tone="muted" onClick={() => setOff(new Set(chosen.length ? can.map((p) => p.id) : []))}>{chosen.length ? "Choose none" : "Choose all"}</LinkButton>}
        <Button size="sm" kind="primary" type="submit" disabled={!chosen.length || !ready(command)}>{`Run in ${projectsWord(chosen.length)}`}</Button>
      </div>
    </form>
  );
}

function Results({ command, over, rows, project, onVisit, onStop, onAgain, onAnother, onDismiss }: ResultsProps) {
  const list = useRef<HTMLUListElement>(null);
  return (<>
    <code class="every-ran" title={command}>{command}</code>
    {/* The arrow keys go between the buttons inside it, as Tab does. */}
    <ul class="histlist every-rows" ref={list} aria-label="How it went" onKeyDown={(e) => {
      const all = [...(list.current?.querySelectorAll<HTMLElement>("button") ?? [])], to = e.altKey || e.ctrlKey || e.metaKey || e.shiftKey ? null : listStep(e.key, all.indexOf(e.target as HTMLElement), all.length);
      if (to !== null) { e.preventDefault(); all[to]?.focus(); }
    }}>
      {rows.map((r) => {
        const p = project(r.id), words = stateWords(r), more = detail(r);
        const inside = (<>
          <ProjectSwatch color={p.color || "var(--muted)"} />
          <span class="every-name">{p.name}</span>
          <span class={`every-state${wentWrong(r) ? " bad" : ""}`}><span class="sr-only">, </span>{wentWrong(r) && <Icon name="danger" size={11} />}{words}</span>
          {more && <span class="every-line"><span class="sr-only">, </span>{more}</span>}
        </>);
        return (
          <li key={r.id} data-state={r.state}>
            {r.session && !r.closed
              ? <button type="button" class="every-row" title={[`Go to its terminal in ${p.name}`, more].filter(Boolean).join("\n")} onClick={() => onVisit(r.id)}>{inside}</button>
              : <div class="every-row" title={[r.closed ? "Its terminal is closed" : "", more].filter(Boolean).join("\n") || undefined}>{inside}</div>}
          </li>
        );
      })}
    </ul>
    <div class="every-foot">
      {!over ? <Button size="sm" onClick={onStop}>Stop</Button> : <>
        {onDismiss && <Button size="sm" kind="ghost" title="Takes this off the row of tabs. The terminals of what failed stay" onClick={onDismiss}>Dismiss</Button>}
        {onAnother && <Button size="sm" onClick={onAnother}>Run another command…</Button>}
        {rows.some(wentWrong) && <Button size="sm" kind="primary" onClick={onAgain}>Run again where it failed</Button>}
      </>}
    </div>
  </>);
}
