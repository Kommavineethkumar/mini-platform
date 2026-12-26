// Choosing an exercise: the person's own first, then common names, then whatever they typed as a new one.
import { Button, Dialog, Field, Icon, ListRow, Radio } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { call, type Desk, messageOf } from "./api";
import { type Exercise, NAME_MAX, oneLine, pickFrom } from "./exercises";
import { type Kind, KIND_WORDS, KINDS } from "./sets";

/** Rows drawn; a word typed finds the rest. */
const ROWS = 60;
const KIND_EXAMPLE: Record<Kind, string> = { weight: "Bench press, a machine", reps: "Pull-ups, sit-ups", time: "Plank, yoga", distance: "Run, swim, cycle" };

export function PickExercise({ desk, title, onPick, onClose, stay, has }: {
  desk: Desk; title?: string; onPick: (e: Exercise) => void; onClose: () => void;
  /** Several are chosen one after another, as for a plan; `has`: those chosen already. */
  stay?: boolean; has?: ReadonlySet<string>;
}) {
  const [text, setText] = useState(""), [at, setAt] = useState(0), [naming, setNaming] = useState<{ name: string; kind: Kind } | null>(null), [error, setError] = useState(""), [said, setSaid] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const found = useMemo(() => pickFrom(desk.exercises, text), [desk.exercises, text]), name = oneLine(text, NAME_MAX);
  const rows: { e: Exercise; group: string }[] = [...found.own.map((e) => ({ e, group: "Yours" })), ...found.common.map((e) => ({ e, group: "Common names" }))].slice(0, ROWS);
  const canAdd = name !== "" && !found.exact, count = rows.length + (canAdd ? 1 : 0), active = Math.min(at, count - 1);
  useEffect(() => { list.current?.querySelector(`#pick-${active}`)?.scrollIntoView?.({ block: "nearest" }); }, [active]);

  async function pick(e: { id?: string; name: string; kind: Kind }): Promise<void> {
    try {
      const { exercise } = await call("workouts.exercise.save.v1", { name: e.name, kind: e.kind });
      onPick(exercise);
      if (!stay) return;
      setText(""); setAt(0); setNaming(null); setError(""); setSaid(`${exercise.name} added.`);
      void desk.refresh();
    } catch (x) { setError(messageOf(x)); }
  }
  const choose = (i: number): void => { const row = rows[i]; if (row) void pick(row.e); else if (canAdd) setNaming({ name, kind: "weight" }); };
  const keys = (e: KeyboardEvent): void => {
    if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setSaid(""); if (count) setAt((active + (e.key === "ArrowDown" ? 1 : count - 1)) % count); }
    if (e.key === "Enter") { e.preventDefault(); choose(active); }
  };

  if (naming) {
    return (
      <Dialog title={`Add ${naming.name}`} sub="What do you write down for it?" width={380} onClose={onClose} first="input" footer={<><Button onClick={() => setNaming(null)}>Back</Button><Button kind="primary" onClick={() => void pick(naming)}>Add exercise</Button></>}>
        <div class="kinds" role="radiogroup" aria-label="What to write down">
          {KINDS.map((k) => <Radio key={k} name="kind" checked={naming.kind === k} onChange={() => setNaming({ ...naming, kind: k })} label={KIND_WORDS[k]} sub={KIND_EXAMPLE[k]} />)}
        </div>
        {error && <p class="problem" role="alert">{error}</p>}
      </Dialog>
    );
  }
  let group = "";
  return (
    <Dialog title={title ?? (stay ? "Add exercises" : "Add exercise")} width={420} onClose={onClose} footer={stay ? <Button kind="primary" onClick={onClose}>Done</Button> : undefined}>
      <div class="pick">
        {/* biome-ignore lint/a11y/noStaticElementInteractions: the keys belong to the field inside; the list follows it */}
        <div onKeyDown={keys}><Field icon="search" ariaLabel="Find or name an exercise" placeholder="Bench press, run, plank…" value={text} onInput={(v) => { setText(v); setAt(0); setError(""); setSaid(""); }} autoFocus describedBy="pick-now" /></div>
        {/* What was just added is said until the next key; from then on, the row that Enter takes. */}
        <span id="pick-now" class="sr-only" aria-live="polite">{said || (rows[active]?.e.name ?? (canAdd ? `Add ${name}` : ""))}</span>
        <div ref={list} role="listbox" aria-label="Exercises" class="pick-list">
          {rows.map((r, i) => {
            const head = r.group !== group && rows.some((x) => x.group !== r.group), has_ = has?.has(r.e.id);
            group = r.group;
            return [
              head && <p key={r.group} class="pick-head" role="presentation">{r.group}</p>,
              <ListRow key={r.e.id} id={`pick-${i}`} role="option" active={i === active} selected={!!has_} title={r.e.name} meta={has_ ? <Icon name="check" size={14} /> : undefined} onMouseMove={() => { if (i !== active) setAt(i); }} onClick={() => choose(i)} />,
            ];
          })}
          {canAdd && <ListRow id={`pick-${rows.length}`} role="option" icon="plus" active={active === rows.length} title={`Add “${name}”`} onMouseMove={() => setAt(rows.length)} onClick={() => choose(rows.length)} />}
        </div>
        {error && <p class="problem" role="alert">{error}</p>}
      </div>
    </Dialog>
  );
}
