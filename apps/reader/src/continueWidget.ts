// The "Continue reading" widget (worker.ts `reader.widget.continue.v1`). Pure: from the library, newest first, to WidgetData.
// Privacy (app-kinds § 7.4): what you read is private. Every row is marked, so a locked or shared screen shows bars there; the
// widget's own lines and its glance hold counts and a percentage, never a title.
import type { DocRecord } from "./core";

const APP = "dev.mini.reader";
const percent = (d: DocRecord) => Math.round(d.progress * 100);
/** Past its last page. A one-page PDF is read as soon as it is open, so it counts as finished too. */
export const isFinished = (d: Pick<DocRecord, "page" | "pages">): boolean => d.page >= d.pages;

export interface ContinueWidget {
  kind: "list" | "empty"; title: string; subtitle?: string; value?: number; updatedAt: number; private?: boolean;
  glance: { text: string; icon: string };
  items?: {
    id: string; title: string; subtitle: string; icon: string; time?: number; private: true;
    open: { app: string; view: string; params: { path: string; page: number } };
    action?: { id: string; label: string; input: { path: string }; done: string; undo: { id: string; input: Record<string, unknown> } };
  }[];
  empty?: { text: string };
}

export function continueWidget(docs: readonly DocRecord[], limit = 4, now = Date.now()): ContinueWidget {
  const title = "Continue reading";
  if (!docs.length) return { kind: "empty", title, updatedAt: now, glance: { text: "Reader", icon: "reader" }, empty: { text: "Nothing to continue yet. Open a PDF in Reader and it waits here at the page you left." } };
  // What is still to be read comes first, latest first; what is finished stays behind it until it is taken off.
  const open = docs.filter((d) => !isFinished(d));
  const shown = [...open, ...docs.filter(isFinished)].slice(0, limit);
  const [first] = open;
  const left = first ? first.pages - first.page : 0;
  const glance = first ? `Reading · ${percent(first)}%` : "All read";
  return {
    kind: "list", title, updatedAt: now, private: false, glance: { text: glance, icon: "reader" },
    // The figure is about the first row, the one to go on with.
    ...(first ? { value: left, subtitle: left === 1 ? "page left" : "pages left" } : { value: shown.length, subtitle: "finished" }),
    items: shown.map((d) => ({
      id: d.path.slice(-300), title: d.title, icon: "reader", private: true as const,
      // When it was read is left out of a finished row: its button needs the room.
      ...(isFinished(d) ? {} : { time: d.updatedAt }),
      subtitle: isFinished(d) ? `Finished · ${d.pages} ${d.pages === 1 ? "page" : "pages"}` : `Page ${d.page} of ${d.pages} · ${percent(d)}%`,
      open: { app: APP, view: "main", params: { path: d.path, page: d.page } },
      // Only a finished one can go from here: its place is its last page, so Undo puts back all there was. The file is not touched.
      ...(isFinished(d) ? { action: { id: "reader.forget.v1", label: "Take off", input: { path: d.path }, done: "Taken off the list", undo: { id: "reader.progress.save.v1", input: { path: d.path, title: d.title, page: d.page, pages: d.pages, ...(d.rotation === undefined ? {} : { rotation: d.rotation }) } } } } : {}),
    })),
  };
}
