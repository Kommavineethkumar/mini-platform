// The reference list of the open PDF, the view's half: found once the PDF's text is in (heading.ts says whether to look, read.ts
// reads it), kept while that PDF is open, with what is searched, ticked and gone to. Which entries are among the person's own PDFs
// is worked out when the list or a card first shows. Nothing is asked of the web before a press (next.ts lists the steps).
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini, sourceView } from "@mini/sdk";
import type { CiteStyle } from "@mini/sdk/cite";
import type { WordsKv } from "../findall/saved";
import type { Target } from "../labs/useReaderLabs";
import { blockWith } from "../passageSeek";
import type { PlacesKv } from "../place";
import { hostPath } from "../policy";
import type { DocState, ReaderSession } from "../session";
import { pagesWithHeading } from "./heading";
import type { OwnMatch, Step } from "./next";
import type { Ref, RefList } from "./read";

export interface RefsDeps {
  session: ReaderSession;
  /** Remember where the person is before they are taken to page `to`. */
  leave(to: number): void;
  /** Bring a passage into view and light it. */
  light(at: Target): void;
  /** Open a PDF of the workspace here. */
  open(path: string): void;
  /** Get a PDF from the web into the workspace (home/useWebPdf.ts). */
  get(url: string): void;
  /** Put away what else stands beside the page. */
  clear(): void;
  style(): CiteStyle;
  web(): string | undefined;
  tell(text: string): void;
  say(text: string): void;
  problem(text: string): void;
  focusPage(): void;
}
/** Where an entry was gone to: where the PDF cites it, or its own place in the list. */
export type Where = "cited" | "list";

export interface RefsApi {
  /** The entries, once a list was found; null before that and in a PDF without one. */
  list: RefList | null;
  open: boolean;
  show(): void;
  close(): void;
  query: string;
  setQuery(q: string): void;
  at: { id: string; where: Where } | null;
  go(r: Ref, where: Where): void;
  picked: ReadonlySet<string>;
  pick(ids: readonly string[], on: boolean): void;
  /** The entry a card is about: "12", on this page of the list. */
  numbered(label: string, page: number): Ref | undefined;
  copyOf(r: Ref): OwnMatch | null;
  steps(r: Ref): Step[];
  take(step: Step): void;
  /** Look which entries the person has already. Once for each PDF, however often it is asked. */
  look(): void;
  save(): void;
}

type Kv = PlacesKv & WordsKv;
type Next = typeof import("./next");
const NONE: ReadonlySet<string> = new Set();
const NO_BROWSER = "The Browser could not be opened. Check that Browser is installed.", NO_NOTES = "Notes could not be opened. Check that Notes is installed.";

/** Whether the file is there: only the host's own word says it is gone. */
async function gone(path: string): Promise<boolean> {
  try { return (await mini.fs.stat(hostPath(path))).exists === false; } catch (e) { return (e as { code?: unknown } | null)?.code === "not_found"; }
}

export function useRefs(deps: RefsDeps, s: DocState, covered: boolean): RefsApi {
  const now = useRef(deps);
  now.current = deps;
  const [found, setFound] = useState<{ gen: number; list: RefList; next: Next } | null>(null);
  const [own, setOwn] = useState<{ gen: number; copies: ReadonlyMap<string, OwnMatch> } | null>(null);
  const [opened, setOpened] = useState(-1);
  const [query, setQuery] = useState("");
  const [at, setAt] = useState<RefsApi["at"]>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(NONE);
  const generation = s.generation, model = s.status === "ready" ? s.model : null;
  const mine = found?.gen === generation && model ? found : null;

  useEffect(() => { setQuery(""); setAt(null); setPicked(NONE); }, [generation]);
  useEffect(() => {
    const { session } = now.current, { doc } = session;
    if (!model || model.partial || !doc) return;
    let live = true;
    // After the page has drawn: the list waits in a menu, and nobody waits for it.
    const timer = setTimeout(() => {
      const items = (n: number) => session.itemsOf(n);
      if (!pagesWithHeading(s.pages, items).length) return;
      void Promise.all([import("./read"), import("./next")]).then(async ([read, next]) => {
        const list = live ? await read.readRefs(doc, model, items, { cancelled: () => !live }) : null;
        if (live && list) setFound({ gen: generation, list, next });
      }).catch((e: unknown) => { if (live) console.warn("reader: the reference list could not be read", e); });
    }, 0);
    return () => { live = false; clearTimeout(timer); };
  }, [model, generation]);

  const open = opened === generation && !!mine && !covered;
  // What was opened over the list puts it away for good.
  useEffect(() => { if (covered) setOpened(-1); }, [covered]);

  const asked = useRef(-1);
  const look = useCallback(() => {
    const { session } = now.current;
    if (!mine || asked.current === mine.gen) return;
    asked.current = mine.gen;
    const { gen, list, next } = mine;
    void (async () => {
      const kv = mini.kv as unknown as Kv | undefined, workspace = mini.context?.workspace;
      if (!kv || !workspace) return;
      const all = await next.loadOwn(kv, workspace), here = session.state.path, copies = new Map<string, OwnMatch>();
      for (const r of list.refs) { const c = next.ownCopy(r, all, here); if (c) copies.set(r.id, c); }
      // One that was deleted since is not offered.
      const lost = new Set<string>();
      if (!session.folder.closed) await Promise.all([...new Set([...copies.values()].map((c) => c.path))].map(async (p) => { if (await gone(p)) lost.add(p); }));
      for (const [id, c] of copies) if (lost.has(c.path)) copies.delete(id);
      if (session.state.generation === gen) setOwn({ gen, copies });
    })().catch(() => { asked.current = -1; });
  }, [mine]);
  useEffect(() => { if (open) look(); }, [open, look]);

  const show = useCallback(() => { now.current.clear(); setOpened(now.current.session.state.generation); }, []);
  const close = useCallback(() => { setOpened(-1); now.current.focusPage(); }, []);
  const go = useCallback((r: Ref, want: Where) => {
    const d = now.current, st = d.session.state, where: Where = want === "cited" && r.cited ? "cited" : "list";
    if (st.status !== "ready") return;
    setAt({ id: r.id, where });
    const to = where === "cited" && r.cited ? r.cited : { page: r.page, text: r.on, blockId: blockWith(st.model?.pages[r.page - 1]?.blocks ?? [], r.on) ?? "" };
    d.leave(to.page);
    d.light({ ...to, brief: true });
    d.say(`Page ${st.model?.pages[to.page - 1]?.label || to.page}. ${where === "cited" ? "The place that cites it is marked." : "The entry is marked."}`);
  }, []);
  const pick = useCallback((ids: readonly string[], on: boolean) => setPicked((was) => { const next = new Set(was); for (const id of ids) if (on) next.add(id); else next.delete(id); return next; }), []);
  const take = useCallback((step: Step) => {
    const d = now.current;
    if (step.kind === "get") { d.get(step.url); return; }
    if (step.kind !== "open") { try { mini.ui.openView(sourceView({ kind: "page", url: step.url })); } catch { d.problem(NO_BROWSER); } return; }
    const gen = d.session.state.generation;
    void gone(step.path).then((lost) => {
      if (d.session.state.generation !== gen) return;
      if (!lost) { d.open(step.path); return; }
      setOwn((o) => o && { ...o, copies: new Map([...o.copies].filter(([, c]) => c.path !== step.path)) });
      d.tell("That PDF is not in your folder any more. It may have been moved or renamed.");
    });
  }, []);

  return useMemo((): RefsApi => {
    const copies = own?.gen === generation ? own.copies : undefined, list = mine?.list ?? null;
    const copyOf = (r: Ref) => copies?.get(r.id) ?? null;
    return {
      list, open, show, close, query, setQuery, at, go, picked, pick, look, take, copyOf,
      numbered: (label, page) => { const same = (list?.refs ?? []).filter((r) => r.label === label); return same.find((r) => r.page === page) ?? (same.length === 1 ? same[0] : undefined); },
      steps: (r) => mine?.next.stepsFor(r, copyOf(r)) ?? [],
      save: () => {
        const d = now.current, st = d.session.state, note = mine?.next.readingList((list?.refs ?? []).filter((r) => picked.has(r.id)), d.style(), { title: st.title || st.name, path: st.path, page: list?.page ?? 1, web: d.web() });
        if (!note) return;
        try { mini.ui.openView(note.target); } catch { d.problem(NO_NOTES); return; }
        if (note.left) d.tell(`This list is too long to send at once. ${note.left} at the end ${note.left === 1 ? "was" : "were"} left out.`);
      },
    };
  }, [mine, own, generation, open, query, at, picked]);
}
