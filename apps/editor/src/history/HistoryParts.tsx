// See how a file got here (Labs, `labsHistory`): what sits in the Editor's own frame, small. The pages and the card load when they
// are first opened.
import { formatShortcut, Icon, ToolbarButton } from "@mini/kit";
import { lazyModule } from "../lazy";
import { FILE_KEY, type History } from "./useHistory";

const LazyView = lazyModule(() => import("./HistoryView").then((m) => m.HistoryView));
const LazyCard = lazyModule(() => import("./LineCard").then((m) => m.LineCard));

/** "History" in the status bar, for a folder that is kept in git. */
export function HistoryStatus({ history }: { history: History }) {
  if (history.repo === null) return null;
  const open = history.screens.length > 0, what = history.front ? "See how this file got here" : "See the latest commits";
  return <button type="button" class="sb ed-history" aria-expanded={open} title={`${what} (${formatShortcut(FILE_KEY)})`} onClick={open ? history.close : history.showFile}><Icon name="history" size={12} /><span>History</span></button>;
}
/** In the bar over a selection. */
export const HistoryAction = ({ history }: { history: History }) => (history.repo === null ? null : <ToolbarButton size="sm" kind="ghost" title={`Who changed these lines, when and why (${formatShortcut(FILE_KEY)})`} onClick={history.ofSelection}>History</ToolbarButton>);

export function HistoryPanels({ history, onLibrary }: { history: History; onLibrary(): void }) {
  return <>
    {history.screens.length > 0 && <LazyView history={history} onLibrary={onLibrary} />}
    {history.card && <LazyCard card={history.card} history={history} />}
  </>;
}
