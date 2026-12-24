// A PDF from the web, the view's half (webPdf.ts holds the rules): one at a time, stoppable, and opened with its address kept once
// it is in the workspace. The Browser's "Open in Reader" starts it at once, since the person pressed for it there; an address any
// other app names waits for a press here, so no app can make Mini ask a site for something by itself.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { sameWorkspace, activeContext } from "../api";
import { fileName } from "./fileName";
import { getPdf, homeFrom, keepPdf, whyNot, type CapStream, type KeptPdf, type WebPdf } from "./webPdf";
import type { WebHome } from "./home";

export interface WebPdfDeps {
  /** Open the PDF at `path` in the workspace; resolves with whether it is the one on screen now. */
  open(path: string): Promise<boolean>;
  arrived(path: string, web: WebHome): void;
  tell(text: string): void;
}
export interface WebPdfApi {
  now: WebPdf | null;
  get(url: string): void;
  /** Show the address with its button, and wait for the press. */
  ask(url: string): void;
  /** Stop, or put the message away. */
  stop(): void;
  /** The workspace path of a copy of the PDF at `full` in Downloads, or the line to show. */
  keep(full: string): Promise<{ path: string } | { say: string }>;
}

const savedLine = (pdf: KeptPdf) => (pdf.reused ? `${pdf.name} was in your PDFs folder already.` : `Saved in your PDFs folder as ${pdf.name}.`);

export function useWebPdf(d: WebPdfDeps): WebPdfApi {
  const deps = useRef(d);
  deps.current = d;
  const [now, setNow] = useState<WebPdf | null>(null);
  const running = useRef<AbortController | null>(null);

  const stop = useCallback(() => { running.current?.abort(); running.current = null; setNow(null); }, []);
  const ask = useCallback((url: string) => { stop(); setNow({ at: "asked", url, received: 0 }); }, [stop]);
  const get = useCallback((url: string) => {
    running.current?.abort();
    const mine = new AbortController(), context = activeContext();
    running.current = mine;
    const live = () => running.current === mine && !mine.signal.aborted;
    setNow({ at: "getting", url, received: 0 });
    void (async () => {
      const pdf = await getPdf(mini.capStream as CapStream, url, mine.signal, (received, total) => { if (live()) setNow({ at: "getting", url, received, total }); });
      if (!live()) return;
      running.current = null;
      setNow(null);
      if (!sameWorkspace(context, activeContext())) return;
      const web = homeFrom(url);
      if (await deps.current.open(pdf.path) && web) deps.current.arrived(pdf.path, web);
      deps.current.tell(savedLine(pdf));
    })().catch((e: unknown) => {
      if (!live()) return;
      running.current = null;
      setNow({ at: "failed", url, ...whyNot(e) });
    });
  }, []);
  const keep = useCallback(async (full: string): Promise<{ path: string } | { say: string }> => {
    try {
      const pdf = await keepPdf((c, o, a) => mini.cap(c, o, a), full);
      if (!pdf.reused) deps.current.tell(savedLine(pdf));
      return { path: pdf.path };
    } catch (e) {
      const { code, detail, message } = (e ?? {}) as { code?: string; message?: string; detail?: { reason?: string } };
      const known = detail?.reason && detail.reason !== "elsewhere" && message;
      return { say: known ? message : `${fileName(full)} is not in your workspace folder, so Reader can’t open it from there.${code === "capability_not_granted" ? " Reader isn’t allowed to save a copy." : ""} Choose it with “Open file…”.` };
    }
  }, []);

  // Another workspace has another folder: what was on its way to this one stops, and nothing of it is kept.
  useEffect(() => mini.on("context", stop), [stop]);
  useEffect(() => () => { running.current?.abort(); }, []);
  return { now, get, ask, stop, keep };
}
