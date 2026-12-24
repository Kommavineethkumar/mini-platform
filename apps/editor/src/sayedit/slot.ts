// Where "Change code by saying so" (Labs, `labsSayEdit`) sits in a buffer: empty until a question is open in that file.
import { Compartment } from "@codemirror/state";
export const saySlot = new Compartment();
