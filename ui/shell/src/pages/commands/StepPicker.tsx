// "Add a step": three things Mini does by itself on top, then every action of the person's apps, found by its words or its app.
import { useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ActionInfo } from "@mini/types";
import { AppIcon, Icon, IconButton, Pill } from "@mini/kit";
import type { LauncherStep } from "@mini/types/launcherSettings";
import { api } from "../../api/client";
import { plural } from "../common/format";
import { SaidWhenSettled } from "../common/said";

const SHOWN = 40;
export type Picked = { action: ActionInfo } | { step: LauncherStep };
interface Row { id: string; title: string; sub: string; icon?: string; appId?: string; careful?: boolean; hay: string; pick: Picked }

const words = (s: string) => s.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "");
/** Actions with these words, those whose name starts with them first; what makes something before what only reads. */
export function findRows(rows: readonly Row[], q: string): Row[] {
  const want = words(q).split(/\s+/).filter(Boolean);
  if (!want.length) return [...rows];
  const score = (r: Row): number => { const t = words(r.title); return want.every((w) => r.hay.includes(w)) ? 1 + want.reduce((n, w) => n + (t.startsWith(w) ? 4 : new RegExp(`\\b${w.replace(/[^\p{L}\p{N}]/gu, "")}`, "u").test(t) ? 2 : 0), 0) : 0; };
  return rows.map((r, i) => ({ r, i, s: score(r) })).filter((x) => x.s).sort((a, b) => b.s - a.s || a.i - b.i).map((x) => x.r);
}
const MAKES = /^(create|add|start|save|set|new|send|log|mark|open|take|write|put)\b/i;

export function StepPicker({ actions, first, apps, agent, onPick, onClose }: { actions: readonly ActionInfo[]; /** What the apps put in the command bar themselves: the everyday ones, so they lead. */ first: ReadonlySet<string>; apps: readonly { id: string }[]; agent: boolean; onPick: (p: Picked) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const uid = useId(), field = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null), box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { field.current?.focus({ preventScroll: true }); box.current?.scrollIntoView?.({ block: "nearest" }); }, []);
  const own = useMemo((): Row[] => [
    { id: "open", title: "Open an app", sub: "At the view you choose", icon: "window", hay: "open an app view show go to", pick: { step: { do: "open", app: apps[0]?.id ?? "" } } },
    { id: "link", title: "Open a link", sub: "A web page or a mail address", icon: "link", hay: "open a link web page address url site mail", pick: { step: { do: "link", url: "" } } },
    ...(agent ? [{ id: "ask", title: "Ask the Agent", sub: "Always the last step", icon: "agent", hay: "ask the agent ai prompt question assistant", pick: { step: { do: "ask", prompt: "" } } } satisfies Row] : []),
  ], [apps, agent]);
  const all = useMemo((): Row[] => [...actions].sort((a, b) => Number(first.has(b.id)) - Number(first.has(a.id)) || Number(MAKES.test(b.title)) - Number(MAKES.test(a.title)) || a.appName.localeCompare(b.appName) || a.title.localeCompare(b.title)).map((a) => ({
    id: a.id, title: a.title, sub: a.appName, appId: a.appId, careful: a.sideEffect === "external" || a.sideEffect === "destructive",
    hay: words(`${a.title} ${a.appName} ${a.description ?? ""}`), pick: { action: a },
  })), [actions, first]);
  const found = useMemo(() => [...findRows(own, q), ...findRows(all, q)], [own, all, q]);
  const rows = found.slice(0, SHOWN), at = Math.min(sel, rows.length - 1);
  const go = (i: number) => { const n = Math.max(0, Math.min(rows.length - 1, i)); setSel(n); list.current?.querySelectorAll('[role="option"]')[n]?.scrollIntoView?.({ block: "nearest" }); };
  return (
    <div class="cmd-picker line-in" role="group" aria-label="Add a step" ref={box}>
      <div class="cmd-picker-head">
        <Icon name="search" size={14} color="var(--muted)" />
        <input ref={field} value={q} placeholder="Find an action, like add an event" aria-label="Find an action" autocomplete="off" spellcheck={false} role="combobox" aria-expanded="true" aria-controls={`${uid}-list`} aria-activedescendant={rows[at] ? `${uid}-${at}` : undefined}
          onInput={(e) => { setQ(e.currentTarget.value); setSel(0); list.current?.scrollTo?.({ top: 0 }); }}
          onKeyDown={(e) => {
            if (e.isComposing) return;
            if (e.key === "ArrowDown") { e.preventDefault(); go(at + 1); } else if (e.key === "ArrowUp") { e.preventDefault(); go(at - 1); }
            else if (e.key === "Enter") { e.preventDefault(); if (rows[at]) onPick(rows[at]!.pick); }
            else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); }
          }} />
        <IconButton icon="x" label="Close" onClick={onClose} />
      </div>
      <SaidWhenSettled text={q.trim() ? (found.length ? plural(found.length, "action") : "No action matches.") : ""} />
      <div class="cmd-picker-list" id={`${uid}-list`} ref={list} role="listbox" aria-label="Actions">
        {rows.map((r, i) => (
          <button type="button" key={r.id} id={`${uid}-${i}`} role="option" aria-selected={i === at} tabIndex={-1} class="cmd-pick" onMouseMove={() => { if (i !== at) setSel(i); }} onClick={() => onPick(r.pick)}>
            <span class="cmd-pick-icon">{r.appId ? <AppIcon src={api.iconUrl(r.appId)} size={22} fallback="box" /> : <Icon name={r.icon ?? "zap"} size={16} />}</span>
            <span class="cmd-pick-text"><span>{r.title}</span><span class="muted">{r.sub}</span></span>
            {r.careful && <Pill kind="warn">Asks first</Pill>}
          </button>
        ))}
        {!rows.length && <p class="cmd-none">No action matches “{q.trim()}”.</p>}
        {found.length > SHOWN && <p class="cmd-none">{found.length - SHOWN} more. Type to find one.</p>}
      </div>
    </div>
  );
}
