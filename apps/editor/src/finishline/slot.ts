// Where "Suggestions as you write" (Labs, `labsFinishLine`) sits in a buffer: empty while the switch is off.
import { Compartment } from "@codemirror/state";
export const finishSlot = new Compartment();
