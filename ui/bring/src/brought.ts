// Files the person brought into Mini and chose this app for (`onBroughtFiles` in @mini/sdk/broughtFile, docs/CONTRACT.md § 5
// `file.bring`). An app opens its import window with them, as if they had been chosen there:
//
//   useBrought((take) => onBroughtFiles(mini, take), (files) => { setImporting(files); });
//   …
//   <ImportWindow brought={importing} … />
import { useEffect, useRef } from "preact/hooks";
import type { BroughtFile } from "./drop";

type Take = (files: BroughtFile[]) => unknown;

/** `take` gives back `false` while it is not ready, or a sentence that says why not, which Mini shows. The newest one is called. */
export function useBrought(listen: (take: Take) => () => void, take: Take): void {
  const now = useRef(take);
  now.current = take;
  useEffect(() => listen((files) => now.current(files)), []);
}

/** In an import window: chooses the files it was opened with, once for each time some are handed over. */
export function useGiven(brought: BroughtFile[] | null | undefined, choose: Take): void {
  const now = useRef(choose);
  now.current = choose;
  useEffect(() => { if (brought?.length) void now.current(brought); }, [brought]);
}

/** Whether a window is open in the app: something half written there is not covered by an import the person began elsewhere. */
export const windowOpen = (): boolean => !!document.querySelector('[role="dialog"], [role="alertdialog"]');
