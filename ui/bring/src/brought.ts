// Files the person handed this app from Mini's page "Bring your things" (`mini.files`, docs/CONTRACT.md § 5). An app opens its import
// window with them, as if they had been chosen there:
//
//   useBrought(mini.files?.onBrought, (files) => { setImporting(files); });
//   …
//   <ImportWindow brought={importing} … />
import { useEffect, useRef } from "preact/hooks";
import type { BroughtFile } from "./drop";

type Take = (files: BroughtFile[]) => unknown;

/** `take` may answer `{ ok: false, reason }` in plain words, which Mini shows. The newest `take` is the one that is called. */
export function useBrought(listen: ((take: Take) => () => void) | undefined, take: Take): void {
  const now = useRef(take);
  now.current = take;
  useEffect(() => listen?.((files) => now.current(files)), []);
}

/** In an import window: chooses the files it was opened with, once for each time some are handed over. */
export function useGiven(brought: BroughtFile[] | null | undefined, choose: Take): void {
  const now = useRef(choose);
  now.current = choose;
  useEffect(() => { if (brought?.length) void now.current(brought); }, [brought]);
}
