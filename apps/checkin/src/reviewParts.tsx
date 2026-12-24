// The small parts every step of the weekly review is made of. See ReviewPage.tsx.
import type { ComponentChildren } from "preact";
import { mini } from "@mini/sdk";
import { Icon, LinkButton } from "@mini/kit";
import { explain } from "./core";

/** One group on a page: a quiet heading, what goes beside it, and its rows. */
export function Card({ title, side, note, children }: { title: string; side?: ComponentChildren; note?: ComponentChildren; children?: ComponentChildren }) {
  return <section class="rev-card" aria-label={title}>
    <div class="rev-card-head"><h3>{title}</h3>{side}</div>
    {note && <p class="rev-note">{note}</p>}
    {children}
  </section>;
}

/** What became of a line, with a way back. */
export function Settled({ said, name, onUndo }: { said: string; name: string; onUndo?(): void }) {
  return <span class="rev-settled"><Icon name="check" size={14} color="var(--ok-ink)" /><span>{said}</span>{onUndo && <LinkButton label={`Undo: ${name}`} onClick={onUndo}>Undo</LinkButton>}</span>;
}

/** Opens a task on the Board; the words say why when it could not. */
export function openTask(task: string, onProblem: (text: string) => void): void {
  try { mini.ui.openView({ app: "dev.mini.teamboard", view: "main", params: { task } }); }
  catch (e) { onProblem(`Could not open the Board. ${explain(e)}`); }
}
