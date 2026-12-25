// Who a message or a task is for: a box to type a name in, and under it the people that name fits, to be picked. A name that nobody
// is picked for goes as the word it is. And the way to tell that person: Mini's own "Hand to a teammate", which reaches their inbox.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { mini } from "@mini/sdk";
import { calledIn, fitting, type Person } from "../core/people";
import type { People } from "./useSaid";

const FEW = 6;

/** `children`: the box itself. `name`: what is in it, and `id` who was picked. */
export function WhoFor({ people, name, id, team, self, disabled, onPick, children }: { people: People; name: string; id?: string; /** What the workspace is called. */ team: string; /** It may be for the person who writes it. */ self?: boolean; disabled?: boolean; onPick: (p: Person) => void; children: ComponentChildren }) {
  const root = useRef<HTMLDivElement>(null), [asked, setAsked] = useState(false);
  const typed = name.trim(), others = self ? people.list : people.list.filter((p) => p.id !== people.me);
  const open = !id && !disabled && (asked || !!typed), fit = open ? fitting(typed, others) : [];
  useEffect(() => { if (asked || typed) people.ask(); }, [asked, !!typed]);
  const pick = (p: Person) => { root.current?.querySelector("input")?.focus(); onPick(p); };
  return (
    <div ref={root} class="who-for" onFocusIn={(e) => { if (e.target instanceof HTMLInputElement) setAsked(true); }}>
      {children}
      <p class="sub who-said" role="status">
        {id ? <><bdi>{id === people.me ? "You" : name}</bdi> {id === people.me ? "see" : "sees"} it as “For you”.</>
          : !typed || !open ? null
          : fit.length > 1 ? `${fit.length} people fit. Pick one, or type more of the name.`
          : fit.length === 0 && (people.whole ? <>Nobody {self ? "" : "else "}in <bdi>{team}</bdi> is called “<bdi>{typed}</bdi>”. It goes as it is written.</> : <>Voice does not know “<bdi>{typed}</bdi>” yet. It goes as it is written, for whoever is called that.</>)}
      </p>
      {fit.length > 0 && (
        // biome-ignore lint/a11y/useSemanticElements: a fieldset would put its own box and legend in a line of buttons
        <div class="btns who-pick" role="group" aria-label="People it can be for">
          {fit.slice(0, FEW).map((p) => { const called = p.id === people.me ? `${p.name} (you)` : calledIn(p, others); return <Button key={p.id} size="sm" label={`For ${called}`} onClick={() => pick(p)}><span class="ell" title={called}><bdi>{called}</bdi></span>{typed && fit.length === 1 && "?"}</Button>; })}
        </div>
      )}
      {fit.length > FEW && !typed && <p class="sub">Type a name to find someone else.</p>}
    </div>
  );
}

/** Opens Mini's "Hand to a teammate" for the message or handoff on screen, or null while Mini does not offer it. Mini sends the notice, once for each press there, and keeps to the quiet times of whoever gets it. */
export function useHandOver(on: boolean): (() => void) | null {
  const [can, setCan] = useState(false);
  useEffect(() => mini.shared?.onInfo?.((i) => setCan(i.available)), []);
  return on && can ? () => mini.shared.handOver() : null;
}

/** `names`: whom it is for. One of them is named; of several the person picks. Mini takes no name from an app, so it is picked there again, and that is said before the press. */
export function HandOver({ names, onClick }: { names: readonly string[]; onClick: () => void }) {
  const [one, ...more] = new Set(names), named = one && !more.length;
  return <>
    <Button class="who-tell" size="sm" icon="users" onClick={onClick}>{named ? <span class="ell">Hand it to <bdi>{one}</bdi>…</span> : "Hand it to a teammate…"}</Button>
    <span class="sub">{named ? <>Pick <bdi>{one}</bdi> in the list that opens. They get a notification.</> : "They get a notification."}</span>
  </>;
}
