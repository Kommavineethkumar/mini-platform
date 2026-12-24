// "Actions it may use" in the editor (../pickActions.ts): a search over the long list, with what the recipe may use already on top.
import { Checkbox, Field, Icon, IconButton, useKeepFocus } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useMemo, useRef, useState } from "preact/hooks";
import { appInfo } from "../core";
import { pickGroups } from "../pickActions";
import type { ActionInfo } from "./api";
import { AppMark } from "./AppMark";

/** A short list needs no search. */
const SEARCH_FROM = 12;

export function ActionPick({ byApp, picked, on, effect, onToggle, patterns }: {
  byApp: readonly (readonly [string, readonly ActionInfo[]])[]; picked: readonly string[];
  on: (id: string) => boolean; /** What it does to the person's things, in words. */ effect: (a: ActionInfo) => string; onToggle: (id: string, on: boolean) => void;
  /** The rows for "All Notes actions". */ patterns: ComponentChildren[];
}) {
  const [q, setQ] = useState("");
  // A pattern goes from the list when it is unticked.
  const box = useRef<HTMLDivElement>(null);
  useKeepFocus(box);
  const search = useRef<HTMLDivElement>(null);
  // Ticked now, as the list is drawn anew: a tick does not move its own row.
  const now = useRef(picked);
  now.current = picked;
  const { chosen, groups } = useMemo(() => pickGroups(byApp, new Set(now.current), q), [byApp, q]);
  const row = (a: ActionInfo) => <div key={a.id} title={a.id}><Checkbox checked={on(a.id)} label={a.title} sub={effect(a)} onChange={(v) => onToggle(a.id, v)} /></div>;
  const count = byApp.reduce((n, [, list]) => n + list.length, 0);
  const typed = q.trim();
  return (
    <>
      {count >= SEARCH_FROM && <div ref={search}><Field ariaLabel="Search actions" placeholder="Search actions, such as “add task”" icon="search" value={q} onInput={setQ}
        trailing={q ? <IconButton icon="x" size={12} label="Clear search" onClick={() => { setQ(""); search.current?.querySelector("input")?.focus(); }} /> : undefined} /></div>}
      <div ref={box} class="rc-checks">
        {!typed && (chosen.length > 0 || patterns.length > 0) && (
          <div class="rc-checks-app"><div class="rc-sub"><Icon name="check" size={12} />Ticked</div>{patterns}{chosen.map(row)}</div>
        )}
        {groups.map((g) => (
          <div key={g.id} class="rc-checks-app">
            <div class="rc-sub"><AppMark app={g.id} size={12} />{g.list[0]?.appName ?? appInfo(g.id).name}</div>
            {g.list.map(row)}
          </div>
        ))}
      </div>
      <div class="rc-sub" role="status">{typed && !groups.length ? `No action fits “${typed}”. Try the app’s name, or fewer words.` : ""}</div>
    </>
  );
}
