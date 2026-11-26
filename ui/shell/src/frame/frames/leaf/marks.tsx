// The Pencil pack's hand-drawn list marks (ui/mock/designs/pencil.js MARKS): a dash for a tab, a wobbly circle for a chat, a box
// for an app, a dot for anything else. Drawn with the current colour, so leaf.css colours them by state (accent on the current
// row, ink2 otherwise). A ticked box has the mock's tick drawn inside it, for an app that is open.
import type { SbEntry } from "../../../state/sidebarModel";

export type MarkKind = "tab" | "chat" | "app" | "mark";

const PATHS: Record<Exclude<MarkKind, "mark">, string> = {
  tab: "M2 8.2 L12 6.8",
  chat: "M7.3 2.1 C10.5 1.7 12.6 4.3 12.2 7.2 C11.8 10.4 9 12.3 6.2 11.9 C3.2 11.4 1.6 8.8 2.1 5.9 C2.5 3.7 4.4 2.3 6.9 2",
  app: "M2.3 2.6 L11.7 2 L12 11.5 L2 12 Z",
};
const TICK = "M4 7.4 L6.4 10.2 L12.8 2.4";

/** The mark a list entry is written with: tabs and chats their own, everything else a dot. */
export function markOf(kind: SbEntry["kind"]): MarkKind {
  return kind === "tab" ? "tab" : kind === "chat" || kind === "run" ? "chat" : "mark";
}

export function Mark({ kind, ticked = false }: { kind: MarkKind; ticked?: boolean }) {
  return (
    <svg class="leaf-mk" viewBox="0 0 14 14" aria-hidden="true">
      {kind === "mark" ? <circle cx="7" cy="7" r="1.6" fill="currentColor" /> : <path d={PATHS[kind]} />}
      {ticked && <path class="leaf-mk-tick" d={TICK} />}
    </svg>
  );
}
