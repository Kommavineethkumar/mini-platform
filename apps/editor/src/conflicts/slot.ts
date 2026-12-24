// Where the two sides of merge conflicts go in a buffer: empty until its text holds one (useConflicts.ts).
import { Compartment } from "@codemirror/state";
export const conflictsSlot = new Compartment();
