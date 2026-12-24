// Above the editor's form when it was filled in from an idea (../ideas.ts): where it came from, and what is left to do.
import type { IdeaNote } from "../ideas";

export function IdeaIntro({ note }: { note: IdeaNote }) {
  const steps = note.confirm.join(" and ");
  return (
    <div class="ri-intro" role="note" aria-label="Filled in from what you repeat">
      <div>Filled in from what you repeat. Nothing is saved or run until you press Save.</div>
      {note.fill.length > 0 && <div><b>Fill in below, under Steps:</b><ul>{note.fill.map((f) => <li key={f}>{f}</li>)}</ul></div>}
      {note.asks.length > 0 && <div>Each run asks you for:<ul>{note.asks.map((f) => <li key={f}>{f}</li>)}</ul></div>}
      {note.confirm.length > 0 && <div>{note.confirm.length === 1 ? `Step ${steps} sends data out, so it is` : `Steps ${steps} send data out, so they are`} set to ask you first on every run. For that the recipe is set to “Run every step”, and a prompt you add for the agent would run that way too.</div>}
    </div>
  );
}
