// "Add a step": what a recipe can do, by what it does in plain words (../stepChoices.ts), with a search that knows other words
// for the same thing. The plain steps of each app show at once and the rest behind "Show all". Nothing runs or is saved here:
// what is chosen becomes a step in the editor.
import { Button, Dialog, Empty, Field, Icon } from "@mini/kit";
import { useMemo, useRef, useState } from "preact/hooks";
import { type Choice, grouped, searchChoices } from "../stepChoices";
import { AppMark } from "./AppMark";

export function PickStep({ title, sub, choices, onPick, onClose }: { title: string; sub?: string; choices: readonly Choice[]; onPick: (id: string) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [all, setAll] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const looking = q.trim() !== "";
  const found = useMemo(() => (looking ? searchChoices(choices, q).slice(0, 40) : []), [choices, q]);
  const groups = useMemo(() => grouped(choices, all), [choices, all]);
  const more = groups.reduce((n, g) => n + g.more, 0) + (all ? 0 : new Set(choices.map((c) => c.app)).size - groups.length);
  const rows = () => [...box.current?.querySelectorAll<HTMLButtonElement>(".pk-row") ?? []];
  const input = () => box.current?.querySelector("input");
  // Up and down go through the rows, from the search and back to it.
  const keys = (e: KeyboardEvent) => {
    if (e.isComposing || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
    const list = rows(), at = list.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0 && document.activeElement !== input()) return;
    e.preventDefault();
    const to = at + (e.key === "ArrowDown" ? 1 : -1);
    (to < 0 ? input() : list[Math.min(to, list.length - 1)])?.focus();
  };
  const row = (c: Choice, app: boolean) => (
    <li key={c.id}>
      <button type="button" class="pk-row" onClick={() => onPick(c.id)}>
        <span class="pk-what"><span class="pk-t">{c.say}</span><span class="pk-d">{app ? `${c.app} · ${c.does}` : c.does}</span></span>
        <Icon name="plus" size={13} />
      </button>
    </li>
  );
  return (
    <Dialog title={title} sub={sub} width={460} onClose={onClose} class="rc-pick" first="input">
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys are a shortcut between the search and its rows, which Tab reaches too */}
      <div ref={box} onKeyDown={keys} class="rc-pick-in">
        <div class="rc-search"><Field value={q} onInput={setQ} icon="search" width="100%" ariaLabel="Search steps" placeholder="Search, like “to-dos” or “tell me”" onEnter={() => { const one = found[0]; if (one) onPick(one.id); }} /></div>
        <div class="sr-only" role="status">{looking ? `${found.length} ${found.length === 1 ? "step" : "steps"} found` : ""}</div>
        {looking ? (found.length
          ? <ul class="pk" aria-label="Steps found">{found.map((c) => row(c, true))}</ul>
          : <Empty icon="search" title="No step like that" sub="Try another word, or ask Mini’s agent for it in the recipe’s own text." action={<Button icon="x" onClick={() => { setQ(""); input()?.focus(); }}>Clear search</Button>} />)
          : <>
            {groups.map((g) => (
              <section key={g.app} aria-label={g.app}>
                <div class="rc-pick-app"><AppMark app={g.choices[0]?.appId ?? ""} icon={g.icon} size={12} />{g.app}</div>
                <ul class="pk">{g.choices.map((c) => row(c, false))}</ul>
              </section>
            ))}
            {!all && more > 0 && <div><Button kind="ghost" icon="more" onClick={() => { const at = rows().length; setAll(true); setTimeout(() => (rows()[at] ?? input())?.focus({ preventScroll: true }), 0); }}>Show everything the apps can do</Button></div>}
          </>}
      </div>
    </Dialog>
  );
}
