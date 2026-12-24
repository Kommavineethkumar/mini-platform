// Make a PDF smaller (Labs): the work behind the sheet. Each PDF is opened and looked through, one after another; from then on
// every wish is answered with the real size of its copy.
import { useEffect, useRef, useState } from "preact/hooks";
import { explain } from "../api";
import { PdfProblem } from "../pdfpages/pdf/objects";
import { Stopped } from "../pdfpages/read";
import { Book } from "./book";
import { wantKey, type Plan, type Want } from "./plan";

export interface Chosen { path: string; name: string; size: number }
export interface One extends Chosen { book?: Book; problem?: string; ready?: boolean }
/** What is being done now, and how far it is from 0 to 1 when that is known. */
export interface Doing { words: string; share?: number }
export interface Work { all: One[]; doing: Doing | undefined; plan: (path: string, want: Want) => Plan | undefined }

/** `wants`: all that is shown, what matters most first. */
export function useSmaller(chosen: readonly Chosen[], wants: readonly Want[]): Work {
  const [all, setAll] = useState<One[]>(() => chosen.map((one) => ({ ...one })));
  const [doing, setDoing] = useState<Doing>();
  const [, repaint] = useState(0);
  const plans = useRef(new Map<string, Plan>());

  useEffect(() => {
    let live = true;
    const go = () => live, put = (path: string, more: Partial<One>) => { if (live) setAll((was) => was.map((one) => (one.path === path ? { ...one, ...more } : one))); };
    void (async () => {
      let held = 0;
      for (const { path, name } of chosen) {
        if (!live) return;
        const of = chosen.length > 1 ? ` ${name}` : "";
        try {
          setDoing({ words: `Opening${of}`, share: 0 });
          const book = await Book.open(path, held, go, (share) => { if (live) setDoing({ words: share < 0.6 ? `Opening${of}` : `Going through${of || " the pages"}`, share: share * 0.25 }); });
          held += book.size;
          put(path, { book, size: book.size });
          await book.crunch(go, (done, count) => { if (live && count) setDoing({ words: `Trying sizes for picture ${Math.min(done + 1, count)} of ${count}${of && ` in${of}`}`, share: 0.25 + (done / count) * 0.75 }); });
          put(path, { ready: true });
        } catch (error) {
          if (error instanceof Stopped || !live) return;
          put(path, { problem: error instanceof PdfProblem ? error.message : explain(error) });
        }
      }
      if (live) setDoing(undefined);
    })();
    return () => { live = false; };
  }, [chosen]);

  const wanted = wants.map(wantKey).join("\n"), latest = useRef(wants);
  latest.current = wants;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `wanted` says when the wishes differ, whichever way they were written down
  useEffect(() => {
    let live = true;
    void (async () => {
      // Another wish may follow at once: a size that is being typed.
      await new Promise((ok) => setTimeout(ok, 30));
      for (const want of latest.current) for (const { path, book, ready } of all) {
        if (!live) return;
        const key = `${path}\n${wantKey(want)}`;
        if (!book || !ready || plans.current.has(key)) continue;
        const plan = await book.plan(want);
        plans.current.set(key, plan);
        if (live) repaint((n) => n + 1);
        await new Promise((ok) => setTimeout(ok));
      }
    })().catch((error) => console.warn("Files: a smaller PDF could not be worked out.", error));
    return () => { live = false; };
  }, [all, wanted]);

  return { all, doing, plan: (path, want) => plans.current.get(`${path}\n${wantKey(want)}`) };
}
