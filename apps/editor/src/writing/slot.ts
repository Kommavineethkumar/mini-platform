// Where the Markdown writing tools go in a buffer: empty until a Markdown file is in front (writing/useWriting.tsx).
import { Compartment } from "@codemirror/state";
export const writingSlot = new Compartment();
