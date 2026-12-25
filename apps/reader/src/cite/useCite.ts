// The open PDF's reference: its details, found once the text has been read (find.ts) and kept for a PDF of the workspace (kept.ts),
// the person's corrections, and the style they last chose. A PDF picked from the computer has no path to keep them by, so there a
// correction lasts until it is closed, and the form says so.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { formatCitation, isCiteStyle, parseCiteDetails, type CiteDetails, type CiteStyle } from "@mini/sdk/cite";
import type { PlacesKv } from "../place";
import type { DocState, ReaderSession } from "../session";
import { FRONT_PAGES, findDetails, type Found } from "./find";
import { STYLE_KEY, loadCite, saysMore, updateCite } from "./kept";

export interface CiteApi {
  details: CiteDetails;
  /** The person wrote these. */
  own: boolean;
  /** They come from a file of references the person brought (refsfile/). */
  given?: boolean;
  /** The year the file was made, when nothing says it is the year of the work. */
  madeIn?: string;
  /** Corrections are kept with the PDF. */
  keeps: boolean;
  style: CiteStyle;
  setStyle(s: CiteStyle): void;
  /** Write the person's own details, or go back to what the PDF itself says with null. Resolves with whether they were kept. */
  save(d: CiteDetails | null): Promise<boolean>;
  /** The reference in the chosen style; `on` for the pages some words are on. */
  text(on?: { page: number; pageTo?: number }): string;
}

const kvNow = (): PlacesKv | undefined => { try { return mini.kv as unknown as PlacesKv; } catch { return undefined; } };
const workspaceNow = (): string | undefined => { try { return mini.context?.workspace || undefined; } catch { return undefined; } };

/** The first pages as lines of text, from what the Reader has read already. */
function frontPages(session: ReaderSession): string[] {
  return Array.from({ length: Math.min(FRONT_PAGES, session.state.pages) }, (_, i) => {
    const items = session.itemsOf(i + 1);
    return items ? items.strs.map((s, k) => s + (items.eol[k] ? "\n" : "")).join("") : "";
  });
}

export function useCite(session: ReaderSession, s: DocState, web: string | undefined, moves: number): CiteApi {
  const [style, choose] = useState<CiteStyle>("apa");
  const [found, setFound] = useState<{ gen: number } & Partial<Found>>({ gen: -1 });
  const [own, setOwn] = useState<{ gen: number; details: CiteDetails | null; given?: CiteDetails }>({ gen: -1, details: null });
  const now = useRef(s.generation);
  now.current = s.generation;
  const ready = s.status === "ready", read = ready && (!!s.model || s.textless);
  const keeps = ready && !!s.path && session.inThisWorkspace();

  useEffect(() => {
    let live = true;
    void Promise.resolve(kvNow()?.get(STYLE_KEY, workspaceNow())).then((v) => { if (live && isCiteStyle(v)) choose(v); }).catch(() => { /* APA it is */ });
    return () => { live = false; };
  }, []);
  const setStyle = useCallback((next: CiteStyle) => {
    choose(next);
    void Promise.resolve(kvNow()?.set(STYLE_KEY, next, workspaceNow())).catch(() => { /* it holds for this visit */ });
  }, []);

  // The person's own first: what the file says is only the start of them.
  useEffect(() => {
    const kv = kvNow(), ws = workspaceNow(), gen = s.generation;
    if (!keeps || !kv || !ws) return;
    let live = true;
    void loadCite(kv, ws, s.path).then((k) => { if (live) setOwn({ gen, details: k.own ?? null, ...(k.given ? { given: k.given } : {}) }); }).catch(() => { /* the PDF's own words stand */ });
    return () => { live = false; };
  }, [keeps, s.generation, s.path, moves]);

  useEffect(() => {
    const doc = session.doc, gen = s.generation, path = s.path, ws = workspaceNow(), kv = kvNow();
    if (!read || !doc) return;
    let live = true;
    void (async () => {
      const meta = await doc.getMetadata().catch(() => null);
      if (!live) return;
      const xmp = meta?.metadata;
      const f = findDetails({ title: s.title, info: meta?.info ?? {}, xmp: xmp ? (name) => xmp.get(name) : undefined, pages: frontPages(session), web, now: new Date().getFullYear() });
      setFound({ gen, ...f });
      if (!keeps || !ws || !kv) return;
      await updateCite(kv, ws, path, ({ own: theirs, given: brought, to }) => ({ ...(saysMore(f.details) ? { found: f.details } : {}), ...(brought ? { given: brought } : {}), ...(theirs ? { own: theirs } : {}), ...(to && !theirs && !brought && !saysMore(f.details) ? { to } : {}) }));
    })().catch(() => { /* it is looked at again the next time it opens */ });
    return () => { live = false; };
  }, [read, s.generation, s.title, web, keeps]);

  const mine = own.gen === s.generation ? own.details : null;
  const brought = own.gen === s.generation ? own.given : undefined;
  const theirs = found.gen === s.generation ? found.details : undefined;
  const details = useMemo(() => mine ?? (brought ? { ...theirs, ...brought } : theirs) ?? parseCiteDetails({ title: s.title, url: web }), [mine, brought, theirs, s.title, web]);
  const save = useCallback(async (d: CiteDetails | null): Promise<boolean> => {
    const gen = now.current, { path } = session.state, kv = kvNow(), ws = workspaceNow(), next = d && parseCiteDetails(d);
    if (path && session.inThisWorkspace()) {
      if (!kv || !ws) return false;
      try { await updateCite(kv, ws, path, ({ own: _was, given, ...rest }) => (next ? { ...rest, ...(given ? { given } : {}), own: next } : rest)); } catch { return false; }
    }
    if (now.current === gen) setOwn((was) => ({ gen, details: next, ...(next && was.gen === gen && was.given ? { given: was.given } : {}) }));
    return true;
  }, [session]);
  const text = useCallback((on?: { page: number; pageTo?: number }) => formatCitation(on ? { ...details, ...parseCiteDetails(on) } : details, style), [details, style]);
  const madeIn = theirs && !details.year ? found.madeIn : undefined;
  return { details, own: !!mine, given: !mine && !!brought, madeIn, keeps, style, setStyle, save, text };
}
