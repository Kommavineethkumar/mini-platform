// Files to come back to (Labs): a mark as it is drawn. Each has a shape of its own beside its colour, so the two never have to be told apart
// by colour alone; the name stands beside it, or in the hint and for a screen reader where there is no room.
import type { MarkId } from "./model";

const SHAPES: Record<MarkId, string> = {
  rose: "M6 .6 11.4 6 6 11.4.6 6Z",
  amber: "M6 1.1a4.9 4.9 0 1 1 0 9.8 4.9 4.9 0 0 1 0-9.8Z",
  blue: "M2.6 1.4h6.8a1.2 1.2 0 0 1 1.2 1.2v6.8a1.2 1.2 0 0 1-1.2 1.2H2.6a1.2 1.2 0 0 1-1.2-1.2V2.6a1.2 1.2 0 0 1 1.2-1.2Z",
  green: "M6 1.1 11.6 10.8H.4Z",
  violet: "m6 .4 1.7 3.6 3.9.5-2.9 2.7.8 3.9L6 9.2l-3.5 1.9.8-3.9L.4 4.5 4.3 4Z",
  grey: "M6 1.1a4.9 4.9 0 1 1 0 9.8 4.9 4.9 0 0 1 0-9.8Zm0 2a2.9 2.9 0 1 0 0 5.8 2.9 2.9 0 0 0 0-5.8Z",
};
export const MarkShape = ({ mark, size = 11 }: { mark: MarkId; size?: number }) => <svg class="flag-shape" data-mark={mark} width={size} height={size} viewBox="0 0 12 12" aria-hidden="true"><path d={SHAPES[mark]} fill="currentColor" fill-rule="evenodd" stroke="currentColor" stroke-width=".6" stroke-linejoin="round" /></svg>;
