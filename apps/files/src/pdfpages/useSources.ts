// Join and split PDFs (Labs): the files in the sheet. Each is read once and held while the sheet is open, so what is saved is what
// was looked at, also when the file changes or goes meanwhile.
import { useEffect, useRef, useState } from "preact/hooks";
import { explain } from "../api";
import { type Opened, Stopped } from "./build";
import { MOST_ALL, readFile } from "./disk";
import { isPicturePage, type SourceInfo } from "./model";
import { lib, openPdf, PageProblem, type PageShape } from "./pdf";
import { pictureShape } from "./picture";
import { Thumbs, thumbKey } from "./thumbs";

export interface Source extends SourceInfo { path: string; opened: Opened; shapes: PageShape[]; /** Which colour and mark it has. */ hue: number }
export interface NotIn { path: string; name: string; why: string }
export interface Reading { name: string; at: number; of: number; share: number }
/** A reason ready to show, whatever went wrong. */
export const reasonOf = (error: unknown): string => error instanceof PageProblem ? error.message : explain(error) || "It could not be opened.";

export interface Sources {
  all: ReadonlyMap<string, Source>;
  reading: Reading | undefined;
  thumbs: Thumbs;
  /** Reads these files, one after another. Files that can't go in come back with the reason. */
  open: (paths: readonly string[]) => Promise<{ added: Source[]; failed: NotIn[] }>;
}

export function useSources(): Sources {
  const [, paint] = useState(0), [reading, setReading] = useState<Reading>();
  const held = useRef<{ all: Map<string, Source>; bytes: number; live: boolean; thumbs: Thumbs }>();
  if (!held.current) {
    const all = new Map<string, Source>();
    held.current = { all, bytes: 0, live: true, thumbs: new Thumbs(async (key, go) => {
      const [id = "", at = "0"] = key.split("/"), pdf = all.get(id)?.opened;
      if (pdf?.kind !== "pdf") return undefined;
      const [{ thumbOfPage }, l] = await Promise.all([import("./draw"), lib()]);
      return thumbOfPage(l, pdf, Number(at), { go, rest: () => new Promise((ok) => { setTimeout(ok); }) });
    }) };
  }
  const kept = held.current;
  useEffect(() => { kept.live = true; return () => { kept.live = false; kept.thumbs.close(); kept.all.clear(); }; }, [kept]);

  const open: Sources["open"] = async (paths) => {
    const added: Source[] = [], failed: NotIn[] = [], live = () => kept.live;
    for (const [i, path] of paths.entries()) {
      if (!live()) break;
      const name = path.slice(path.lastIndexOf("/") + 1);
      const known = [...kept.all.values()].find((source) => source.path === path);
      if (known) { added.push(known); continue; }
      const say = (share: number) => { if (live()) setReading({ name, at: i, of: paths.length, share }); };
      say(0);
      try {
        const bytes = await readFile(path, MOST_ALL - kept.bytes, live, say), id = `s${kept.all.size}`, hue = kept.all.size;
        let source: Source;
        if (isPicturePage(path)) {
          const { picture, thumb } = await (await import("./draw")).openPicture(bytes);
          source = { id, name, path, kind: "picture", pages: 1, opened: picture, shapes: [pictureShape(picture)], hue };
          kept.thumbs.put(thumbKey(id, 0, "picture"), thumb);
        } else {
          const pdf = await openPdf(await lib(), bytes);
          source = { id, name, path, kind: "pdf", pages: pdf.leaves.length, opened: pdf, shapes: pdf.shapes, hue };
        }
        if (!live()) break;
        kept.bytes += bytes.length;
        kept.all.set(id, source);
        added.push(source);
      } catch (error) { if (error instanceof Stopped) break; failed.push({ path, name, why: reasonOf(error) }); }
    }
    if (live()) { setReading(undefined); paint((n) => n + 1); }
    return { added, failed };
  };
  return { all: kept.all, reading, thumbs: kept.thumbs, open };
}
