// "What it may do" (../mayDo.ts), folded: a few plain lines on what a recipe or a routine reads, changes and sends out, and what
// asks first. What could do harm is said beside the name, so nobody has to open it to know.
import { useId, useMemo } from "preact/hooks";
import type { Recipe } from "../core";
import { mayDo } from "../mayDo";
import type { ActionInfo } from "./api";

/** The most lines of one kind; the steps above name them all. */
const MOST = 6;

export function MayDo({ recipe, actions, values, allow, waits = false }: { recipe: Recipe; actions: readonly ActionInfo[]; values?: Readonly<Record<string, string>>; /** As a routine: its list of allowed steps (none: all of them). */ allow?: readonly string[]; /** As a routine that something starts: a step that asks waits for a yes, it is not left out. */ waits?: boolean }) {
  const id = useId();
  const may = useMemo(() => mayDo(recipe, actions, { ...(allow ? { routine: { allow, waits } } : {}), ...(values ? { values } : {}) }), [recipe, actions, JSON.stringify([values, allow, waits])]);
  if (!may) return null;
  // With a step nobody can tell of, "nothing" would be a promise.
  const or = (lines: string[], none: string) => (lines.length || may.unknown.length ? lines : [none]);
  const rows: [string, string[]][] = [
    ["Reads", or(may.reads, "Nothing")],
    ["Changes", or(may.changes, "Nothing")],
    ["May leave this computer", or(may.sends, "Its steps send nothing out")],
    ["Asks you first", may.asks],
    ["Left out", may.leftOut],
    ["Not known, because its app is not here", may.unknown],
  ];
  return (
    <details class="rc-more">
      <summary aria-describedby={may.risk ? `${id}-risk` : undefined}>What it may do{may.risk && <span class="rc-may-risk" id={`${id}-risk`}>· {may.risk}</span>}</summary>
      <dl class="rc-may rc-more-body">
        {rows.filter(([, l]) => l.length).map(([name, lines]) => (
          <div key={name}><dt>{name}</dt>{lines.slice(0, MOST).map((l) => <dd key={l}>{l}</dd>)}{lines.length > MOST && <dd class="rc-sub">and {lines.length - MOST} more</dd>}</div>
        ))}
      </dl>
    </details>
  );
}
