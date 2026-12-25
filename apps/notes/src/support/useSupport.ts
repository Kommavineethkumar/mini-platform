// What "Find support for this" lists (support/): passages of the person's other notes (here already), of their PDFs (the Reader, from
// the text it kept) and of the pages they highlighted or saved (`kept.items`, asked for two words at a time, since an app finds a
// thing only when every word is in it). Each shows as it comes, and other words sort what is here again at once. It lives in this
// view's memory while the panel is open; nothing is asked before. The kept calls and their time box are the shelf's (kept/client.ts).
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { pairsOf, termsOf } from "@mini/sdk/passages";
import type { NoteView } from "../core";
import { fromKept, type Gathered } from "../gather/model";
import { useAsked, wholeRow, type Trouble } from "../gather/useGather";
import type { KeptClient, KeptReason } from "../kept/client";
import { keptClient } from "../kept/host";
import { reasonWords } from "../shelf/model";
import { askPassages } from "./askReader";
import { fromPdf, ranked, supportInNotes, supportOf, type Support } from "./model";

/** Rows asked of an app for two words, and questions put to one app at a time. */
const ASK = 50, AT_ONCE = 2;
/** Rows held from the questions before: more than anyone reads, and few enough to sort at every word. */
const HELD = 1500;
const READER = { appId: "dev.mini.reader", app: "Reader" };

export interface Supporting {
  rows: Support[];
  /** How many PDFs the Reader could look in; null while it has not said, or where there is no Reader. */
  pdfs: number | null;
  loading: boolean;
  trouble: Trouble | null;
  retry: () => void;
  /** A highlight's words in full, asked of the app that keeps it. */
  whole: (g: Gathered) => Promise<Gathered>;
}

export function useSupport({ notes, openId, words, sentence, clientOf = keptClient, ask = askPassages }: {
  notes: readonly NoteView[] | null; openId: string | null; words: string; sentence: string; clientOf?: () => KeptClient; ask?: typeof askPassages;
}): Supporting {
  const [held, setHeld] = useState<ReadonlyMap<string, Gathered>>(new Map());
  const [pdfs, setPdfs] = useState<number | null>(null);
  const [asking, setAsking] = useState(0);
  const [failed, setFailed] = useState<ReadonlyMap<string, { app: string; reason: KeptReason }>>(new Map());
  const [attempt, setAttempt] = useState(0);
  // Another workspace keeps other things: everything is asked again.
  const visit = useRef(0);
  useEffect(() => mini.on?.("context", () => { visit.current++; setHeld(new Map()); setPdfs(null); setFailed(new Map()); setAttempt((n) => n + 1); }), []);
  useEffect(() => () => { visit.current = -1; }, []);
  // Back from the Reader, where the PDFs were looked in meanwhile, or from the page that was opened: what is kept may be more now.
  useEffect(() => mini.on?.("visibility", (seen) => { if (seen) { clientOf().refresh({ olderThan: 2_000 }); setAttempt((n) => n + 1); } }), []);

  const asked = useAsked(words.trim()), terms = useMemo(() => termsOf(asked), [asked]);
  useEffect(() => {
    if (!terms.length) return;
    let live = true;
    const mine = visit.current, here = () => live && visit.current === mine, client = clientOf(), pairs = pairsOf(terms);
    const hold = (rows: readonly Gathered[]) => { if (rows.length) setHeld((was) => new Map([...rows.map((g) => [`${g.key}\n${g.match ?? ""}`, g] as const), ...was].slice(0, HELD))); };
    const went = (appId: string, app: string, reason: KeptReason | null) => setFailed((was) => {
      const next = new Map(was);
      if (reason && reason !== "absent") next.set(appId, { app, reason }); else next.delete(appId);
      return next;
    });
    setAsking((n) => n + 1);
    const inPdfs = ask(asked, (found, n) => { if (here()) { setPdfs(n); hold(found.flatMap((p) => fromPdf(p) ?? [])); } }, here)
      .then((r) => { if (!here()) return; if (r.ok) setPdfs(r.pdfs); else setPdfs((n) => (r.reason === "absent" ? null : n)); went(`${READER.appId}#pdfs`, READER.app, r.ok ? null : r.reason); });
    const inKept = client.providers().then((all) => Promise.all(all.map(async (provider) => {
      const left = [...pairs];
      let bad: KeptReason | null = null;
      await Promise.all(Array.from({ length: AT_ONCE }, async () => {
        for (let query = left.shift(); query && !bad && here(); query = left.shift()) {
          const r = await client.list(provider, { limit: ASK, query });
          if (!here()) return;
          // One that is slow or says no is not asked five times more.
          if (!r.ok) { bad = r.reason; return; }
          const sources = new Map(r.value.sources.map((s) => [s.id, s]));
          hold(r.value.items.flatMap((i) => fromKept(i, provider, sources.get(i.source)) ?? []).filter((g) => g.place && (g.words || g.match)));
        }
      }));
      if (here()) went(provider.appId, provider.appName, bad);
    })));
    void Promise.allSettled([inPdfs, inKept]).then(() => { if (visit.current >= 0) setAsking((n) => n - 1); });
    return () => { live = false; };
  }, [terms, attempt]);

  const mine = useMemo(() => supportInNotes(notes ?? [], openId, terms, sentence), [notes, openId, terms, sentence]);
  const theirs = useMemo(() => [...held.values()].flatMap((g) => supportOf(g, terms) ?? []), [held, terms]);
  const rows = useMemo(() => ranked([...theirs, ...mine]), [theirs, mine]);
  const whole = useCallback((g: Gathered) => wholeRow(clientOf(), g), []);
  const retry = useCallback(() => { clientOf().refresh({ held: true }); setAttempt((n) => n + 1); }, []);
  const [appId, bad] = [...failed][0] ?? [], say = bad ? reasonWords(bad.reason, bad.app) : null;
  return { rows, pdfs, loading: asking > 0 || words.trim() !== asked, trouble: say && bad && appId ? { app: bad.app, appId, words: say.title, retry: say.retry } : null, retry, whole };
}
