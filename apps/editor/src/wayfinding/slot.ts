// Where finding your way (./wayField.ts) goes in a buffer: empty until its part of the Editor has loaded (useWayfinding.ts).
import { Compartment } from "@codemirror/state";
export const waySlot = new Compartment();
