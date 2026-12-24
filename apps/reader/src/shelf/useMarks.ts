// The marks on the shelf, read from where Study keeps them, for the project's own PDFs and no other, and only with Study on. In the
// view, as the pages are (useShelf.ts): no action hands them out.
import { useEffect, useState } from "preact/hooks";
import { studyFrom, type PdfExcerpts } from "../study/library";
import { studyKey } from "../study/model";
import { storage } from "./keep";

const NONE: ReadonlyMap<string, PdfExcerpts> = new Map();

/** What is marked in each of `paths`, by path; read again with `at`. Left out when it can't be read: the shelf stands without it. */
export function useMarks(on: boolean, paths: readonly string[], workspace: string | undefined, at: string): ReadonlyMap<string, PdfExcerpts> {
  const [marks, setMarks] = useState(NONE);
  useEffect(() => {
    const kv = on && workspace ? storage() : undefined;
    if (!kv || !workspace) { setMarks(NONE); return; }
    let live = true;
    void Promise.all(paths.map(async (p) => studyFrom(p, await kv.get<unknown>(studyKey(workspace, p), workspace)))).then(
      (all) => { if (live) setMarks(new Map(all.flatMap((d) => (d ? [[d.path, d] as const] : [])))); },
      () => { if (live) setMarks(NONE); });
    return () => { live = false; };
  }, [on, workspace, at]);
  return marks;
}
