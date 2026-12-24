// One line under the box where someone describes an app: a teammate already shows one like it, or asked for one
// (docs/design/builder-team-apps.md, "Before two people make the same app"). It never holds anyone up.
import { Button, Icon, IconButton } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { TeamApp } from "../core/teamApps";
import type { TeamAsk } from "../core/teamAsks";
import { type Same, sameAs, sameId } from "../core/teamSame";
import "./TeamApps.css";

/** How long the words have to rest before they are looked at, so that nothing comes and goes while someone types. */
export const RESTS_MS = 500;

export interface TeamSameProps {
  text: string;
  apps: readonly TeamApp[];
  asks: readonly TeamAsk[];
  canWrite: boolean;
  onOpen: (app: TeamApp) => void;
  /** Make the app that a teammate asked for, from the words in the box. Absent where the person asks for an app themselves. */
  onMake?: (a: TeamAsk) => void;
  onWant: (a: TeamAsk) => void;
}

function lineOf(s: Same): string {
  if ("app" in s) return `${s.app.by} already shows ${s.app.name}, which may be what you need.`;
  const maker = s.ask.makers[0];
  return maker ? `${maker.by} is making an app that ${s.ask.by} asked for: “${s.ask.text}”` : `${s.ask.by} asked the team for an app: “${s.ask.text}”`;
}

export function TeamSame({ text, apps, asks, canWrite, onOpen, onMake, onWant }: TeamSameProps) {
  const [rested, setRested] = useState(text), [not, setNot] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    if (!text.trim()) { setRested(""); return; }
    const t = setTimeout(() => setRested(text), RESTS_MS);
    return () => clearTimeout(t);
  }, [text]);
  const same = rested ? sameAs(rested, apps, asks, not) : undefined;
  const line = same && lineOf(same), ask = same && "ask" in same ? same.ask : undefined, app = same && "app" in same ? same.app : undefined;
  // Dismissed: the keyboard goes back to the box above.
  const root = useRef<HTMLDivElement>(null);
  const dismiss = () => { if (same) setNot(new Set([...not, sameId(same)])); root.current?.previousElementSibling?.querySelector<HTMLElement>("textarea")?.focus(); };
  return (
    <div ref={root} class="bd-team-same" data-on={same ? "" : undefined}>
      {same && <Icon name="users" size={14} />}
      <span class="bd-team-same-text" role="status">{line}</span>
      {app && <Button size="sm" onClick={() => onOpen(app)}>Try {app.name}</Button>}
      {ask && canWrite && (onMake && !ask.makers.length
        ? <Button size="sm" onClick={() => onMake(ask)}>Make it for {ask.by === "A teammate" ? "them" : ask.by}</Button>
        : <Button size="sm" pressed={ask.wanted} onClick={() => onWant(ask)}>I want this too</Button>)}
      {same && <IconButton icon="x" size={14} label="Not what I mean" onClick={dismiss} />}
    </div>
  );
}
