// Data on the stage (ui/PreviewPane.tsx): whether the app on screen keeps anything, and Saved data (ui/DataView.tsx), which loads the
// first time it is looked at.
import { Skeleton } from "@mini/kit";
import { useEffect, useMemo, useState } from "preact/hooks";
import type { SavedData, StageSaved } from "./DataView";

export type { StageSaved };
const DECLARES = /(?:^|\s)data-mini-tables(?=[\s=>])/;

/** Whether the app keeps something: lists of its own, or words in its storage. */
export const useKeepsData = (html: string | undefined): boolean => useMemo(() => html !== undefined && (DECLARES.test(html) || /\blocalStorage\b/.test(html)), [html]);

let loaded: typeof SavedData | null = null;
export function DataStage(props: Parameters<typeof SavedData>[0]) {
  const [View, setView] = useState<typeof SavedData | null>(() => loaded);
  const [failed, setFailed] = useState(false);
  useEffect(() => { if (!loaded) void import("./DataView").then((m) => { loaded = m.SavedData; setView(() => m.SavedData); }, () => setFailed(true)); }, []);
  if (failed) return <p class="bd-dv muted" role="alert">Saved data could not be opened. Close Builder and open it again.</p>;
  return View ? <View key={props.place} {...props} /> : <div class="bd-dv" role="status" aria-label="Opening saved data"><Skeleton width="40%" height={16} /></div>;
}
