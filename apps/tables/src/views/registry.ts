// The other ways to see a table. One view is one entry here and files of its own in this folder: the switcher in the bar (Switch.tsx),
// the place it is drawn in (App.tsx) and what is kept of it (look.ts) all follow from the entry. The order in the switcher is `place`.
import type { ComponentType, VNode } from "preact";
import type { Desk, OpenFile, SheetView } from "../desk";
import { boardSketch, BoardView } from "./board";
import { calendarSketch, CalendarView } from "./calendar";
import { cardsSketch, CardsView } from "./cards/index";
import { chartsSketch, ChartsView } from "./charts/index";
import type { Choices } from "./look";
import { summarySketch, SummaryView } from "./summary";

export interface ViewProps {
  desk: Desk; file: OpenFile;
  /** The sheet in front. `shown` is what to read, and `rows` which rows and in what order: Find, the conditions and the order are in it already. */
  view: SheetView;
  /** What the person chose in this view. From storage, so it is checked before it is used; columns are named by `Ref` (look.ts). */
  set: Choices;
  /** Changes some of it; undefined takes a choice away. It is kept with the sheet's place on this device. */
  onSet: (change: Record<string, unknown>) => void;
  /** Whether cells can be changed. Every change goes through the desk (`type`, `typeAll`, `addRow`), so Undo and Save know of it. */
  canType: boolean;
  /** Shows a row in the table. */
  onRow: (row: number, col?: number) => void;
  /** Opens a row by itself, to read and change all of it. */
  onOpen: (row: number) => void;
}
export interface ViewKind {
  /** Small letters only. It is kept with files, so it never changes. */
  id: string;
  /** In the switcher and on its button: one or two everyday words. */
  name: string;
  /** What it shows, in a few words under the name. */
  says: string;
  icon: string;
  /** Where it stands in the switcher; the table is 0. */
  place: number;
  /** A small picture of it, 56 by 36, drawn in currentColor and var(--accent). */
  sketch: () => VNode;
  View: ComponentType<ViewProps>;
}

const EVERY: ViewKind[] = [
  // sorted:begin
  { id: "board", name: "Board", says: "Cards under each value", icon: "kanban", place: 1, sketch: boardSketch, View: BoardView },
  { id: "calendar", name: "Calendar", says: "Rows on their days", icon: "cal", place: 2, sketch: calendarSketch, View: CalendarView },
  { id: "cards", name: "Cards", says: "A card for each row", icon: "layers", place: 3, sketch: cardsSketch, View: CardsView },
  { id: "charts", name: "Charts", says: "Figures as pictures", icon: "chart", place: 4, sketch: chartsSketch, View: ChartsView },
  { id: "summary", name: "Summary", says: "Figures for each kind, two ways", icon: "columns", place: 5, sketch: summarySketch, View: SummaryView },
  // sorted:end
];
export const VIEWS: readonly ViewKind[] = EVERY.sort((a, b) => a.place - b.place);
/** The view a sheet is looked at in, or undefined for the table. One that is not here any more is the table. */
export const viewOf = (id: string, all: readonly ViewKind[] = VIEWS): ViewKind | undefined => all.find((v) => v.id === id);
