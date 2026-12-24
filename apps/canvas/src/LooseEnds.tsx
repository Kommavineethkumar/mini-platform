// "Nothing came of these yet" in "What came of this board" (voteLeads.ts): what people voted for and nobody took further. Tick some and
// one press makes their tasks, for nobody yet; the list then offers to give each to someone. Someone who may only view reads it.
import { useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Button, Checkbox } from "@mini/kit";
import type { NewTask, Outcome } from "./boardTasks";
import type { Lead } from "./voteLeads";
import type { ShapeId } from "./model";
import { votesWords } from "./outcomes";

export const LOOSE = "Nothing came of these yet";
export type MakeOne = (shape: ShapeId, input: NewTask, back: boolean) => Promise<Outcome>;
const tasksWords = (n: number): string => `${n} ${n === 1 ? "task" : "tasks"}`;
const about = (l: Lead): string => `${votesWords(l.votes)}${l.workshop === null ? "" : l.workshop ? `, in the workshop “${l.workshop}”` : ", in a workshop"}`;

/** What came of a press, in one line, and what went wrong in another. `made`: tasks made now; `taken`: a teammate made it first. */
export function madeWords(out: readonly { title: string; is: Outcome }[]): { text: string; problem: string | null } {
  const made = out.filter((o) => o.is.is === "made").length, taken = out.filter((o) => o.is.is === "taken").length, bad = out.filter((o) => o.is.is === "refused" || o.is.is === "gone"), [first] = bad;
  const text = [made ? `${tasksWords(made)} added to the Board. Nobody has ${made === 1 ? "it" : "them"} yet.` : "", taken ? `Someone else made ${taken === 1 ? "one" : taken} of these first.` : ""].filter(Boolean).join(" ");
  if (!first) return { text, problem: null };
  const why = first.is.is === "refused" ? first.is.why : "This board is no longer open, so no task was made.";
  return { text, problem: bad.length === 1 ? `“${first.title}”: ${why}` : `${bad.length} were not made. ${why}` };
}

/** The ticks and the making, kept by the panel: a row leaves the section as soon as its task is on its way. */
export function useLooseEnds(leads: readonly Lead[], make: MakeOne | null, done: (words: { text: string; problem: string | null }) => void) {
  const [ticked, setTicked] = useState<ReadonlySet<ShapeId>>(new Set()), [at, setAt] = useState<{ n: number; of: number } | null>(null), busy = useRef(false);
  const chosen = leads.filter((l) => ticked.has(l.key));
  const run = async () => {
    if (busy.current || !make || !chosen.length) return;
    busy.current = true;
    const out: { title: string; is: Outcome }[] = [];
    // One after the other: each looks at the Board as the one before it left it.
    for (const [i, l] of chosen.entries()) {
      setAt({ n: i + 1, of: chosen.length });
      const is = await make(l.key, l.input, l.workshop === null).catch((): Outcome => ({ is: "refused", why: "No task was made. Try again." }));
      out.push({ title: l.title, is });
      if (is.is === "made" || is.is === "taken") setTicked((t) => new Set([...t].filter((k) => k !== l.key)));
      if (is.is === "gone") break;
    }
    busy.current = false;
    setAt(null);
    done(madeWords(out));
  };
  return { at, chosen: chosen.length, has: (l: Lead) => ticked.has(l.key), tick: (l: Lead, on: boolean) => setTicked((t) => { const next = new Set(t); if (on) next.add(l.key); else next.delete(l.key); return next; }), run };
}

export function LooseEnds({ leads, make, where, state, row }: {
  leads: readonly Lead[];
  /** Null for someone who may not make tasks, and without the Board: the rows are then only read. */
  make: MakeOne | null;
  where: string; state: ReturnType<typeof useLooseEnds>;
  /** A row that only leads to its place. */
  row(l: Lead, words: string): ComponentChildren;
}) {
  if (!leads.length && !state.at) return null;
  return (
    <section class="oc-part" aria-label={LOOSE}>
      <h3>{LOOSE}</h3>
      {make && leads.length > 0 && <p class="oc-hint">The most voted for. Tick what should become a task.</p>}
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back. */}
      <ul class="oc-list" role="list">{leads.map((l) => (
        <li key={l.key} class={make ? "oc-tick" : "oc-row"}>{make ? <Checkbox checked={state.has(l)} disabled={!!state.at} onChange={(on) => state.tick(l, on)} label={l.title} sub={about(l)} /> : row(l, about(l))}</li>
      ))}</ul>
      {make && (state.at || state.chosen > 0) && (
        <div class="oc-make">
          <Button size="sm" kind="primary" busy={!!state.at} disabled={!!state.at} onClick={() => void state.run()}>{state.at ? (state.at.of === 1 ? "Making the task…" : `Making task ${state.at.n} of ${state.at.of}…`) : `Make ${tasksWords(state.chosen)}`}</Button>
          <p class="oc-hint">On the Board in {where}, for nobody yet. You can give each to someone after.</p>
        </div>
      )}
    </section>
  );
}
