// Whoever covers for somebody who is away, offered under the one chosen for a task: "Choose Ben instead" (useAway.ts says who). It only
// changes the choice, and the task goes to nobody before the person's own press.
import { Button } from "@mini/kit";
import type { Person } from "./core";

export function AwayInstead({ cover, name, disabled, onChoose }: { /** Who covers; nothing is shown for nobody. */ cover: Person | null; /** Whoever is away. */ name: string; disabled?: boolean; onChoose: (cover: Person) => void }) {
  return cover && <div><Button size="sm" disabled={disabled} label={`Choose ${cover.name}, who covers for ${name}`} onClick={() => onChoose(cover)}>Choose {cover.name} instead</Button></div>;
}
