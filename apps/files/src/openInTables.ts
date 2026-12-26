// "Open in Tables" for an Excel or CSV file, the way a PDF goes to Reader (App.tsx `openInReader`): the standard `open.file` intent,
// answered by whichever app opens such files. Files never names or requires that app, and says so when there is none.
import { mini } from "@mini/sdk";
import { handledIntent } from "./core";
import type { MoreRow } from "./MoreMenu";
import { pathSafety, WORKSPACE } from "./policy";

// Always as a table, the way "Open in Editor" always sends text (handoff/sends.ts): `text/csv` fits the Editor's `text/*` too, and
// Mini would then ask which app, after the person said Tables. Plain Open elsewhere still asks.
const TABLE = "application/csv";
const MIME: Record<string, string> = { csv: TABLE, tsv: TABLE, xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
const mimeOf = (path: string): string | undefined => MIME[/\.([a-z]+)$/i.exec(path)?.[1]?.toLowerCase() ?? ""];
const opening = new Set<string>();

async function openInTables(path: string): Promise<void> {
  const workspace = mini.context?.workspace, key = JSON.stringify([workspace, path]);
  if (opening.has(key)) return;
  opening.add(key);
  try {
    const outcome = handledIntent(await mini.intents.send({ intent: "open.file", data: { path: `${WORKSPACE}/${path}`, mime: mimeOf(path) } }).catch(() => null));
    if (workspace !== mini.context?.workspace) return;
    if (outcome === "unavailable") mini.ui.toast("Install Tables from the Library to open this file in Mini");
    else if (outcome === "unconfirmed") mini.ui.toastError("Couldn’t confirm the file opened. Check Tables before trying again.");
    else if (outcome === "pending") mini.ui.toast("Opening this file needs approval in Requests.");
    else if (outcome === "denied") mini.ui.toast("The request to open this file was declined.");
  } finally { opening.delete(key); }
}

/** The row for a file's menus, which is also the button of its empty preview. None for a file that is not a table. */
export const tablesRow = (path: string): MoreRow[] => (mimeOf(path) && !pathSafety(path).blocked
  ? [{ key: "open-tables", label: "Open in Tables", icon: "grid", onSelect: () => void openInTables(path) }] : []);
