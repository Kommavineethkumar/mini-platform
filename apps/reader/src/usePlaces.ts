// Pins as places in the Reader, the view's half (place.ts holds the rules). A pinned PDF is a sidebar row with the place
// actions; its spot stays in the Reader's own storage on this device and is written only here, on the person's press (the
// More menu's Pin and "Remember this spot", or a row's menu in Mini's sidebar). Going back moves the view, and the page
// view's zoom, and nothing else: the document, its comments and its reviews are never touched. No action reads or writes
// the spot, and nothing of it goes into the entry.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { Fit } from "./core";
import { explain } from "./api";
import { hostPath } from "./policy";
import type { ReaderSession } from "./session";
import type { PageScrollerHandle } from "./view/PageScroller";
import {
  OpenedFrom, loadPlaces, pinnable, placeStateOf, resolveSpot, savePlaces, sidebarEntries, spotAt, spotNote, withoutPin, withoutSpot, withPin,
  type PinStatus, type Places, type PdfSpot,
} from "./place";

/** How long going back waits for a changed document's text to be read, to find the kept page by its words. */
const WORDS_WAIT_MS = 3000;
/** How long going back waits for the page view to be on screen after opening the PDF. */
const VIEW_WAIT_MS = 3000;

export interface PlacesDeps {
  session: ReaderSession;
  /** The page view's scroller, while it is mounted. */
  pages: { current: PageScrollerHandle | null };
  /** The document generation the page view last opened at its remembered page: a jump made before that would be undone by it. */
  openedAt(): number;
  /** The view on screen now: the page view or the reading view. */
  view(): "page" | "reflow";
  /** The page view's fit and zoom now, and a way to set them (saved as the reading preference). */
  sizing(): { fit: Fit; zoom: number };
  setSizing(s: { fit: Fit; zoom: number }): void;
  /** A quiet note to the person (a toast). */
  tell(text: string): void;
  /** Say it to a screen reader too. */
  say(text: string): void;
  /** A problem with a press, shown where the Reader shows its notices. */
  problem(text: string): void;
}

const frame = () => new Promise<void>((ok) => (typeof requestAnimationFrame === "function" ? requestAnimationFrame(() => ok()) : setTimeout(ok, 16)));
const sleep = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));
const workspaceNow = (): string | undefined => { try { return mini.context?.workspace || undefined; } catch { return undefined; } };
const sidebarApi = () => { try { return mini.sidebar; } catch { return undefined; } };
const kvApi = () => { try { return mini.kv; } catch { return undefined; } };

export function usePlaces(d: PlacesDeps) {
  const deps = useRef(d); deps.current = d;
  /** The PDFs pinned in this workspace, for the More menu's Pin item. */
  const [pins, setPins] = useState<ReadonlySet<string>>(() => new Set());
  const pinsRef = useRef(pins); pinsRef.current = pins;
  /** Place changes run one at a time, so two presses never read and write the kept places over each other. */
  const turn = useRef<Promise<unknown>>(Promise.resolve());
  /** Only the newest sidebar publish is sent: an older one that finishes late is dropped. */
  const publishSeq = useRef(0);
  /** Kin: the other apps' rows PDFs were opened from this session, for the workspace they were opened in. */
  const kin = useRef<{ ws: string | undefined; from: OpenedFrom }>({ ws: undefined, from: new OpenedFrom() });

  const inTurn = <T,>(fn: () => Promise<T>): Promise<T> => { const run = turn.current.then(fn, fn); turn.current = run.catch(() => {}); return run; };

  /** How a pinned PDF stands: the file read again from the folder (size and modified time), never opened. */
  const statusOf = async (path: string, spot: PdfSpot | undefined): Promise<PinStatus> => {
    try {
      const st = await mini.fs.stat(hostPath(path)) as { exists?: boolean; kind?: string; size: number; mtime: number };
      if (st.exists === false || st.kind === "dir") return "missing";
      return placeStateOf(spot, { size: st.size, mtime: Number.isFinite(st.mtime) ? Math.max(0, Math.floor(st.mtime)) : 0 });
    } catch (e) { return (e as { code?: unknown })?.code === "not_found" ? "missing" : placeStateOf(spot, null); }
  };

  /** Publish every pinned PDF to Mini's sidebar. Never fails: the sidebar is a view. */
  const publish = async (places: Places, ws: string) => {
    const mine = ++publishSeq.current, sb = sidebarApi();
    if (!sb) return;
    const status = new Map<string, PinStatus>();
    await Promise.all(places.pins.map(async (p) => { status.set(p.path, await statusOf(p.path, p.spot)); }));
    if (mine !== publishSeq.current || workspaceNow() !== ws) return;
    const from = kin.current.ws === ws ? kin.current.from.of : undefined;
    try { await sb.set(sidebarEntries(places, (p) => status.get(p.path) ?? null, from)); } catch { /* the next change publishes again */ }
  };

  /** Read this workspace's places, show which PDFs are pinned, and publish them (only once something was ever pinned here). */
  const refresh = () => {
    const ws = workspaceNow(), kv = kvApi();
    if (!ws || !kv) { setPins(new Set()); return Promise.resolve(); }
    return inTurn(async () => {
      let r: Awaited<ReturnType<typeof loadPlaces>>;
      try { r = await loadPlaces(kv, ws); } catch { return; }
      if (workspaceNow() !== ws) return;
      setPins(new Set(r.places.pins.map((p) => p.path)));
      if (r.stored) await publish(r.places, ws);
    });
  };

  /** Change this workspace's places (a press: pin, unpin, keep or forget a spot), keep them, and publish them. */
  const changePlaces = (change: (p: Places) => Places) => {
    const ws = workspaceNow(), kv = kvApi();
    return inTurn(async () => {
      if (!kv || !ws) throw new Error("The Reader can't keep places here.");
      const { places } = await loadPlaces(kv, ws);
      if (workspaceNow() !== ws) throw new Error("The workspace changed. Try again.");
      const next = change(places);
      await savePlaces(kv, ws, next);
      if (workspaceNow() !== ws) return next;
      setPins(new Set(next.pins.map((p) => p.path)));
      await publish(next, ws);
      return next;
    });
  };

  /** The open PDF as a place: its path and title, when it is a workspace file that can be a sidebar row. */
  const openPdf = (): { path: string; title: string } | null => {
    const { session } = deps.current, s = session.state;
    return s.status === "ready" && s.path && session.fileStamp() && pinnable(s.path) ? { path: s.path, title: s.title } : null;
  };

  /** Where the person is in the open PDF `path` now: the page view's point, or the reading view's page. */
  const spotHere = (path: string): PdfSpot | null => {
    const { session, pages, view, sizing } = deps.current, s = session.state, stamp = session.fileStamp();
    if (s.status !== "ready" || s.path !== path || !stamp) return null;
    const v = view();
    const at = v === "page" ? pages.current?.where?.() ?? null : null;
    const page = at?.page ?? s.page;
    const text = (s.model ?? s.preview)?.pages[page - 1]?.text;
    return spotAt(at ? { ...at, view: "page" } : { page, y: 0, view: v }, sizing(), { ...stamp, pages: s.pages }, text);
  };

  /** More › Pin: pinning keeps where the person is in the PDF, quietly, before the sidebar row is published. */
  const togglePin = async () => {
    const pdf = openPdf();
    if (!pdf) return;
    const was = pinsRef.current.has(pdf.path);
    const spot = was ? null : spotHere(pdf.path);
    try {
      await changePlaces((p) => (was ? withoutPin(p, pdf.path) : withPin(p, pdf, spot)));
      deps.current.tell(was ? `Unpinned ${pdf.title}` : `Pinned ${pdf.title} to the sidebar`);
    } catch (e) { deps.current.problem(`Could not ${was ? "unpin" : "pin"} ${pdf.title}: ${explain(e)}`); }
  };

  /** Keep where the person is in the open pinned PDF `path` (More › Remember this spot, or the row's menu). */
  const keepSpot = async (path: string) => {
    const pdf = openPdf();
    if (!pdf || pdf.path !== path) throw new Error("Open this PDF first, then remember a spot in it.");
    if (!pinsRef.current.has(path)) throw new Error("Pin this PDF first: a pin is a place.");
    const spot = spotHere(path);
    if (!spot) throw new Error("Couldn't keep a spot in this PDF. Try again.");
    await changePlaces((p) => (p.pins.some((x) => x.path === path) ? withPin(p, pdf, spot) : p));
    deps.current.tell(`Mini will bring you back to page ${spot.page} of ${pdf.title}`);
  };
  const rememberSpot = async () => {
    const pdf = openPdf();
    if (!pdf) return;
    try { await keepSpot(pdf.path); } catch (e) { deps.current.problem(explain(e)); }
  };

  /** `sidebar.activate` on a pinned PDF: open it (at the page where the person last stopped, as Continue reading does). */
  const openPlace = async (id: string): Promise<boolean> => {
    const { session } = deps.current;
    const s = session.state;
    if (s.path === id && s.status === "ready") return true;
    try { await session.openPath(id); } catch { return false; }
    return session.state.path === id && session.state.status === "ready";
  };

  /** The page view on screen for the open document, or null after a short wait (the reading view, or it never came). */
  const pageView = async (generation: number): Promise<PageScrollerHandle | null> => {
    const { session, pages, view, openedAt } = deps.current;
    for (let waited = 0; waited < VIEW_WAIT_MS; waited += 50) {
      if (session.state.generation !== generation || view() !== "page") return null;
      if (pages.current && openedAt() === generation) return pages.current;
      await sleep(50);
    }
    return null;
  };

  /** Back to where you were in `id`: open it if need be, then put the view on the kept spot, or its page in a changed PDF. */
  const goBack = async (id: string): Promise<unknown> => {
    const ws = workspaceNow(), kv = kvApi();
    if (!await openPlace(id)) return { done: false };
    const { session } = deps.current;
    const generation = session.state.generation;
    let spot: PdfSpot | undefined;
    try { spot = kv && ws ? (await inTurn(() => loadPlaces(kv, ws))).places.pins.find((p) => p.path === id)?.spot : undefined; } catch { spot = undefined; }
    const stamp = session.fileStamp();
    if (session.state.generation !== generation || workspaceNow() !== ws || !stamp) return { done: false };
    if (!spot) return { done: true, found: "none" };
    const pages = session.state.pages;
    let model = session.state.model;
    const changed = resolveSpot(spot, { ...stamp, pages }).found !== "exact";
    // A changed document is looked through for the kept page's words, once its text is read (a long one is not waited for).
    if (changed && !model && !session.state.textless && spot.words) {
      model = await Promise.race([session.ensureModel(), sleep(WORDS_WAIT_MS).then(() => null)]);
      if (session.state.generation !== generation) return { done: false };
    }
    const at = resolveSpot(spot, { ...stamp, pages }, model ? (n) => model?.pages[n - 1]?.text : null);
    const { view, sizing, setSizing } = deps.current;
    if (view() === "page") {
      // The kept zoom comes back with the exact spot; a changed document keeps it too, since the page is what moved.
      if (spot.view === "page") {
        const now = sizing();
        if (now.fit !== spot.fit || now.zoom !== spot.zoom) { setSizing({ fit: spot.fit, zoom: spot.zoom }); await frame(); await frame(); }
      }
      const h = await pageView(generation);
      if (!h || session.state.generation !== generation) return { done: false };
      h.scrollToPage(at.page, at.pos ?? { y: 0 });
      session.observe(at.page); // a jump's own scroll is not reported, as with a link
    } else session.goto(at.page);
    const note = spotNote(at, spot);
    if (note) deps.current.tell(note);
    deps.current.say(note || `Back to page ${at.page}`);
    if (at.found !== "exact") void refresh();
    return { done: true, found: at.found };
  };

  /** The place actions on a pinned PDF's row (CONTRACT § 3.4), each the person's press in the sidebar. */
  const placeAction = async (id: string, action: string): Promise<unknown> => {
    if (action === "place") return goBack(id);
    if (action === "spot") { await keepSpot(id); return { done: true }; }
    if (action === "forgetSpot") { await changePlaces((p) => withoutSpot(p, id)); return { done: true }; }
    if (action === "unpin") { await changePlaces((p) => withoutPin(p, id)); return { done: true }; }
    return { done: false };
  };

  /**
   * Kin: `path` was just opened from another app's row (a hand-off that named it, its sender stamped by Mini). Remembered for
   * this session; a pinned PDF's row carries it at once.
   */
  const openedFrom = (path: string, link: { rel: string; id: string; appId?: string }) => {
    const ws = workspaceNow();
    if (!ws) return;
    if (kin.current.ws !== ws) kin.current = { ws, from: new OpenedFrom() };
    if (kin.current.from.note(path, link) && pinsRef.current.has(path)) void refresh();
  };

  const acts = useRef({ refresh, openPlace, placeAction });
  acts.current = { refresh, openPlace, placeAction };
  useEffect(() => {
    void acts.current.refresh();
    const sb = sidebarApi();
    const offs = [
      mini.on("context", () => { void acts.current.refresh(); }),
      ...(sb ? [
        sb.on("activate", async ({ id }) => ({ opened: await acts.current.openPlace(id) })),
        sb.on("action", ({ id, action }) => acts.current.placeAction(id, action ?? "")),
      ] : []),
    ];
    return () => { for (const off of offs) off(); };
  }, []);

  const pdf = openPdf();
  return {
    /** The open PDF can be pinned (a workspace file). */
    canPin: !!pdf,
    /** The open PDF is pinned. */
    pinned: !!pdf && pins.has(pdf.path),
    /** Kin: the sidebar row id of the PDF open now, read at the moment of asking, only while it is pinned (a row). */
    rowNow: (): string | undefined => { const p = openPdf(); return p && pinsRef.current.has(p.path) ? p.path : undefined; },
    togglePin,
    rememberSpot,
    openedFrom,
  };
}
