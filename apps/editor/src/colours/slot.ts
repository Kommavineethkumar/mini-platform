// Where the swatches of ./field go in a buffer: empty until the first file that may hold colours is in front.
import { Compartment } from "@codemirror/state";
export const colourSlot = new Compartment();
